import { Router } from 'express'
import { z } from 'zod'
import type { Config } from '../../config.ts'
import type { Db } from '../../db.ts'
import { actorOf, forbidden, HttpError, parse } from '../../http.ts'
import { hashPassword } from '../../password.ts'
import { email, likePattern, listQuery, password, personName, roleList, uuid, version } from '../../validation.ts'
import { createUser, getUser, listUsers, resetPassword, setActive, setRoles, updateUser } from './service.ts'

const createBody = z.strictObject({ email, name: personName, password, roles: roleList })
const updateBody = z
  .strictObject({ version, email: email.optional(), name: personName.optional() })
  .refine((b) => b.email !== undefined || b.name !== undefined, 'Nothing to change.')
const rolesBody = z.strictObject({ version, roles: roleList })
const versionBody = z.strictObject({ version })
const passwordBody = z.strictObject({ version, password })

const idOf = (raw: unknown) => {
  const id = uuid.safeParse(raw)
  if (!id.success) throw new HttpError(404, 'That user does not exist.')
  return id.data
}

/** Users, roles and access. Admins only: the check is in every service function too. */
export function userRoutes(db: Db, config: Config): Router {
  const router = Router()
  const scrypt = { N: config.SCRYPT_N, r: 8, p: 1 }

  router.use((req, _res, next) => {
    if (!actorOf(req).caps.usersAdmin) throw forbidden()
    next()
  })

  router.get('/', async (req, res) => {
    const q = parse(listQuery, req.query)
    res.json(await listUsers(db, actorOf(req), { pattern: likePattern(q.q), limit: q.limit, offset: q.offset }))
  })

  router.post('/', async (req, res) => {
    const body = parse(createBody, req.body)
    const passwordHash = await hashPassword(body.password, scrypt)
    const user = await db.tx((t) => createUser(t, actorOf(req), { ...body, passwordHash }, req.ip))
    res.status(201).json({ user })
  })

  router.get('/:id', async (req, res) => {
    res.json({ user: await getUser(db, actorOf(req), idOf(req.params.id)) })
  })

  router.patch('/:id', async (req, res) => {
    const id = idOf(req.params.id)
    const { version: v, ...patch } = parse(updateBody, req.body)
    res.json({ user: await db.tx((t) => updateUser(t, actorOf(req), id, v, patch, req.ip)) })
  })

  router.put('/:id/roles', async (req, res) => {
    const id = idOf(req.params.id)
    const body = parse(rolesBody, req.body)
    res.json({ user: await db.tx((t) => setRoles(t, actorOf(req), id, body.version, body.roles, req.ip)) })
  })

  router.post('/:id/disable', async (req, res) => {
    const id = idOf(req.params.id)
    const body = parse(versionBody, req.body)
    res.json({ user: await db.tx((t) => setActive(t, actorOf(req), id, body.version, false, req.ip)) })
  })

  router.post('/:id/enable', async (req, res) => {
    const id = idOf(req.params.id)
    const body = parse(versionBody, req.body)
    res.json({ user: await db.tx((t) => setActive(t, actorOf(req), id, body.version, true, req.ip)) })
  })

  router.post('/:id/password', async (req, res) => {
    const id = idOf(req.params.id)
    const body = parse(passwordBody, req.body)
    const hash = await hashPassword(body.password, scrypt)
    res.json({ user: await db.tx((t) => resetPassword(t, actorOf(req), id, body.version, hash, req.ip)) })
  })

  return router
}
