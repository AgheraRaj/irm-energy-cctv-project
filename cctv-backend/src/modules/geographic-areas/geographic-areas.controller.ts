import type { NextFunction, Response } from 'express'
import { z } from 'zod'
import type { AuthRequest } from '../../middleware/auth.js'
import { AppError } from '../../middleware/errorHandler.js'
import { createGeographicArea, listGeographicAreas } from './geographic-areas.service.js'

const createGeographicAreaSchema = z.object({
  name: z.string().trim().min(1, 'Geographic area name is required.').max(100),
})

export const getAll = async (_req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    res.status(200).json(await listGeographicAreas())
  } catch (error) {
    next(error)
  }
}

export const create = async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
  try {
    const parsed = createGeographicAreaSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError(400, parsed.error.issues[0].message)

    res.status(201).json(await createGeographicArea(parsed.data.name))
  } catch (error) {
    next(error)
  }
}
