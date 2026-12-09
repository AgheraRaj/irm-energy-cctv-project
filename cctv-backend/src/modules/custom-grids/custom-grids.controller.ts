import type { NextFunction, Response } from 'express'
import { z } from 'zod'
import type { AuthRequest } from '../../middleware/auth.js'
import { AppError } from '../../middleware/errorHandler.js'
import {
  GRID_LAYOUTS,
  createGrid,
  deleteGrid,
  getGrid,
  listGrids,
  updateGrid,
} from './custom-grids.service.js'

const gridSchema = z.object({
  name: z.string().trim().min(1, 'Grid name is required.').max(60, 'Grid name must be 60 characters or less.'),
  layout: z.enum(GRID_LAYOUTS, { message: 'Layout must be 1x1, 2x2, 3x3 or 4x4.' }),
  cells: z
    .array(
      z.object({
        position: z.number().int().min(0).max(15),
        nvrId: z.string().min(1),
        channel: z.number().int().min(1).max(256),
      }),
    )
    .max(16),
})

const userIdOf = (req: AuthRequest): string => {
  const id = req.user?.id
  if (!id) throw new AppError(401, 'Not authenticated.')
  return id
}

const parseBody = (req: AuthRequest) => {
  const parsed = gridSchema.safeParse(req.body)
  if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message)
  return parsed.data
}

// GET /api/custom-grids
export const getAll = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    res.status(200).json(await listGrids(userIdOf(req)))
  } catch (err) {
    next(err)
  }
}

// GET /api/custom-grids/:id
export const getOne = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    res.status(200).json(await getGrid(userIdOf(req), req.params.id as string))
  } catch (err) {
    next(err)
  }
}

// POST /api/custom-grids
export const create = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    res.status(201).json(await createGrid(userIdOf(req), parseBody(req)))
  } catch (err) {
    next(err)
  }
}

// PUT /api/custom-grids/:id
export const update = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    res.status(200).json(await updateGrid(userIdOf(req), req.params.id as string, parseBody(req)))
  } catch (err) {
    next(err)
  }
}

// DELETE /api/custom-grids/:id
export const remove = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    await deleteGrid(userIdOf(req), req.params.id as string)
    res.status(204).send()
  } catch (err) {
    next(err)
  }
}
