import { Router } from 'express'
import { authenticate } from '../../middleware/auth.js'
import { create, getAll, getOne, remove, update } from './custom-grids.controller.js'

// Every signed-in user (any role) manages their OWN grids; the service scopes
// all queries by the logged-in user's id.
const router = Router()

router.get('/', authenticate, getAll)
router.get('/:id', authenticate, getOne)
router.post('/', authenticate, create)
router.put('/:id', authenticate, update)
router.delete('/:id', authenticate, remove)

export default router
