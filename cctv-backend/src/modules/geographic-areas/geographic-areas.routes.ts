import { Router } from 'express'
import { authenticate } from '../../middleware/auth.js'
import { requireAdmin } from '../../middleware/requireAdmin.js'
import { create, getAll } from './geographic-areas.controller.js'

const router = Router()

router.get('/', authenticate, getAll)
router.post('/', authenticate, requireAdmin, create)

export default router
