import { Router, type NextFunction, type Request, type Response } from 'express'
import { z } from 'zod'
import { todayIn } from '../../shared/dates.ts'
import type { Config } from '../config.ts'
import type { Db } from '../db.ts'
import { actorOf, forbidden, HttpError, parse } from '../http.ts'
import { likePattern, uuid, version } from '../validation.ts'
import { checkTaggable, createProject, getDocumentTag, getProject, listProjects, projectCreateInput, projectSummary, projectUpdateInput, PROJECT_STATUSES, setProjectArchived, tagDocument, tagInput, updateProject } from './projects.ts'

const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(PROJECT_STATUSES).optional(),
  archived: z.enum(['true', 'false']).default('false'),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
})
const summaryQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
})
const versionBody = z.strictObject({ version })

const idOf = (raw: unknown) => {
  const id = uuid.safeParse(raw)
  if (!id.success) throw new HttpError(404, 'That project does not exist or you cannot see it.')
  return id.data.toLowerCase()
}

/** Mounted at /api/operations/projects. Reads need projectsRead and see every row. Writes need projectsWrite. */
export function projectRoutes(db: Db, config: Config): Router {
  const router = Router()
  // Role checks come first, so a denied request answers 403 before any body or id is looked at.
  router.use((req, _res, next) => {
    if (!actorOf(req).caps.projectsRead) throw forbidden()
    next()
  })
  const needWrite = (req: Request, _res: Response, next: NextFunction) => {
    if (!actorOf(req).caps.projectsWrite) throw forbidden()
    next()
  }

  router.get('/', async (req, res) => {
    const q = parse(listQuery, req.query)
    res.json(await listProjects(db, actorOf(req), { status: q.status, pattern: likePattern(q.q), archived: q.archived === 'true', limit: q.limit, offset: q.offset }))
  })

  // The project a document is tagged to, for the Accounting document screen.
  router.get('/documents/:documentId', async (req, res) => {
    const documentId = uuid.safeParse(req.params.documentId)
    if (!documentId.success) throw new HttpError(404, 'That document does not exist or you cannot see it.')
    res.json({ tag: await getDocumentTag(db, actorOf(req), documentId.data.toLowerCase()) })
  })

  router.get('/:id', async (req, res) => {
    res.json({ project: await getProject(db, actorOf(req), idOf(req.params.id)) })
  })

  router.get('/:id/summary', async (req, res) => {
    const q = parse(summaryQuery, req.query)
    res.json(await projectSummary(db, actorOf(req), idOf(req.params.id), todayIn(config.COMPANY_TIMEZONE), q))
  })

  router.post('/', needWrite, async (req, res) => {
    const body = parse(projectCreateInput, req.body)
    res.status(201).json({ project: await db.tx((t) => createProject(t, actorOf(req), body, req.ip)) })
  })

  router.patch('/:id', needWrite, async (req, res) => {
    const id = idOf(req.params.id)
    const { version: v, ...patch } = parse(projectUpdateInput, req.body)
    res.json({ project: await db.tx((t) => updateProject(t, actorOf(req), id, v, patch, req.ip)) })
  })

  router.post('/:id/archive', needWrite, async (req, res) => {
    const id = idOf(req.params.id)
    const { version: v } = parse(versionBody, req.body)
    res.json({ project: await db.tx((t) => setProjectArchived(t, actorOf(req), id, v, true, req.ip)) })
  })

  router.post('/:id/restore', needWrite, async (req, res) => {
    const id = idOf(req.params.id)
    const { version: v } = parse(versionBody, req.body)
    res.json({ project: await db.tx((t) => setProjectArchived(t, actorOf(req), id, v, false, req.ip)) })
  })

  // Finance staff tag an unposted bill or expense. 403 first, then 404 for a missing project, then the body.
  router.post('/:id/documents', async (req, res) => {
    const actor = actorOf(req)
    if (!actor.caps.journalPost) throw forbidden()
    const id = idOf(req.params.id)
    await db.tx((t) => checkTaggable(t, actor, id))
    const body = parse(tagInput, req.body)
    const out = await db.tx((t) => tagDocument(t, actor, { ...body, projectId: id }, req.ip))
    res.status(out.created ? 201 : 200).json({ tag: out.tag })
  })

  return router
}
