import { Prisma } from '@prisma/client'
import prisma from '../../config/db.js'
import { AppError } from '../../middleware/errorHandler.js'

export type GeographicArea = {
  id: string
  name: string
  createdAt: Date
  updatedAt: Date
}

export const listGeographicAreas = async (): Promise<GeographicArea[]> =>
  prisma.$queryRaw<GeographicArea[]>(
    Prisma.sql`SELECT "id", "name", "createdAt", "updatedAt" FROM "GeographicArea" ORDER BY "name" ASC`
  )

export const createGeographicArea = async (name: string): Promise<GeographicArea> => {
  const id = crypto.randomUUID()

  try {
    const [area] = await prisma.$queryRaw<GeographicArea[]>(
      Prisma.sql`
        INSERT INTO "GeographicArea" ("id", "name", "updatedAt")
        VALUES (${id}, ${name}, CURRENT_TIMESTAMP)
        RETURNING "id", "name", "createdAt", "updatedAt"
      `
    )
    return area
  } catch (error: any) {
    if (error?.code === '23505') {
      throw new AppError(409, 'A geographic area with this name already exists.')
    }
    throw error
  }
}
