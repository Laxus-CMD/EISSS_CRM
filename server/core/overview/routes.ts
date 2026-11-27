import { Router } from 'express'
import type { Db } from '../../db.ts'
import { actorOf } from '../../http.ts'
import { overview } from './service.ts'

export function overviewRoutes(db: Db): Router {
  const router = Router()
  router.get('/', async (req, res) => {
    res.json(await overview(db, actorOf(req), new Date()))
  })
  return router
}
