import { Router } from 'express'
import { z } from 'zod'
import type { Db } from '../../db.ts'
import { actorOf, parse } from '../../http.ts'
import { email, likePattern, line, optionalLine, personName, uuid, version } from '../../validation.ts'
import { idOf } from '../accounts/routes.ts'
import {
  createDepartment,
  createEmployee,
  getEmployee,
  listDepartments,
  listEmployees,
  renameDepartment,
  setDepartmentArchived,
  updateEmployee,
} from './service.ts'

const status = z.enum(['active', 'inactive'])
const createBody = z.strictObject({
  fullName: personName,
  workEmail: email,
  jobTitle: optionalLine(120, 'Job title').default(null),
  departmentId: uuid.nullable().default(null),
  managerId: uuid.nullable().default(null),
  status: status.default('active'),
  userId: uuid.nullable().default(null),
})
const updateBody = z
  .strictObject({
    version,
    fullName: personName.optional(),
    workEmail: email.optional(),
    jobTitle: optionalLine(120, 'Job title').optional(),
    departmentId: uuid.nullable().optional(),
    managerId: uuid.nullable().optional(),
    status: status.optional(),
    userId: uuid.nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 1, 'Nothing to change.')
const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: status.optional(),
  department: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
})

export function employeeRoutes(db: Db): Router {
  const router = Router()

  router.get('/', async (req, res) => {
    const q = parse(listQuery, req.query)
    res.json(await listEmployees(db, actorOf(req), { pattern: likePattern(q.q), status: q.status, departmentId: q.department, limit: q.limit, offset: q.offset }))
  })

  router.post('/', async (req, res) => {
    const body = parse(createBody, req.body)
    res.status(201).json({ employee: await db.tx((t) => createEmployee(t, actorOf(req), body, req.ip)) })
  })

  router.get('/:id', async (req, res) => {
    res.json({ employee: await getEmployee(db, actorOf(req), idOf(req.params.id, 'employee')) })
  })

  router.patch('/:id', async (req, res) => {
    const id = idOf(req.params.id, 'employee')
    const { version: v, ...patch } = parse(updateBody, req.body)
    res.json({ employee: await db.tx((t) => updateEmployee(t, actorOf(req), id, v, patch, req.ip)) })
  })

  return router
}

const nameBody = z.strictObject({ name: line(80, 'Name').min(1, 'Enter a name.') })
const renameBody = z.strictObject({ version, name: line(80, 'Name').min(1, 'Enter a name.') })
const versionBody = z.strictObject({ version })

/** Everyone signed in can read department names. Only HR changes them. */
export function departmentRoutes(db: Db): Router {
  const router = Router()

  router.get('/', async (req, res) => {
    res.json({ departments: await listDepartments(db, req.query.archived === 'true') })
  })

  router.post('/', async (req, res) => {
    const { name } = parse(nameBody, req.body)
    res.status(201).json({ department: await db.tx((t) => createDepartment(t, actorOf(req), name, req.ip)) })
  })

  router.patch('/:id', async (req, res) => {
    const id = idOf(req.params.id, 'department')
    const body = parse(renameBody, req.body)
    res.json({ department: await db.tx((t) => renameDepartment(t, actorOf(req), id, body.version, body.name, req.ip)) })
  })

  router.post('/:id/archive', async (req, res) => {
    const id = idOf(req.params.id, 'department')
    const { version: v } = parse(versionBody, req.body)
    res.json({ department: await db.tx((t) => setDepartmentArchived(t, actorOf(req), id, v, true, req.ip)) })
  })

  router.post('/:id/restore', async (req, res) => {
    const id = idOf(req.params.id, 'department')
    const { version: v } = parse(versionBody, req.body)
    res.json({ department: await db.tx((t) => setDepartmentArchived(t, actorOf(req), id, v, false, req.ip)) })
  })

  return router
}
