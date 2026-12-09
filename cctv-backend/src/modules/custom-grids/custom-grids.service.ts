// Custom camera grids — a user's saved live-view layouts.
//
// Grids are PRIVATE to the user who created them (every query is scoped by
// userId). A cell stores (nvrId, channel); camera name, online state and the
// NVR/station details are resolved live on every read, so a saved grid always
// shows current data and survives a camera being re-discovered.

import prisma from '../../config/db.js'
import { AppError } from '../../middleware/errorHandler.js'

export const GRID_LAYOUTS = ['1x1', '2x2', '3x3', '4x4'] as const
export type GridLayout = (typeof GRID_LAYOUTS)[number]

export const slotCount = (layout: GridLayout): number =>
  ({ '1x1': 1, '2x2': 4, '3x3': 9, '4x4': 16 })[layout]

export const MAX_GRIDS_PER_USER = 50

export interface GridCellInput {
  position: number
  nvrId: string
  channel: number
}

export interface GridInput {
  name: string
  layout: GridLayout
  cells: GridCellInput[]
}

// What the frontend needs to render a cell, including station details.
export interface GridCellDTO {
  position: number
  nvrId: string
  channel: number
  camera: {
    id: string
    name: string
    isOnline: boolean
    isActive: boolean
    lastSeenAt: Date | null
    offlineSince: Date | null
    protocol: string | null
  } | null // null = camera no longer exists on that NVR
  nvr: {
    id: string
    name: string
    type: string
    status: string // 'ONLINE' | 'OFFLINE'
  }
  station: {
    id: string
    name: string
    city: string
  }
}

export interface GridDTO {
  id: string
  name: string
  layout: GridLayout
  createdAt: Date
  updatedAt: Date
  cameraCount: number
  cells: GridCellDTO[]
}

const gridInclude = {
  cells: {
    orderBy: { position: 'asc' as const },
    include: {
      nvr: {
        select: {
          id: true,
          name: true,
          type: true,
          status: true,
          station: { select: { id: true, name: true, city: true } },
          cameras: {
            select: {
              id: true,
              channel: true,
              name: true,
              isOnline: true,
              isActive: true,
              lastSeenAt: true,
              offlineSince: true,
              protocol: true,
            },
          },
        },
      },
    },
  },
}

type GridWithCells = NonNullable<
  Awaited<ReturnType<typeof prisma.customGrid.findFirst<{ include: typeof gridInclude }>>>
>

const toDTO = (grid: GridWithCells): GridDTO => {
  const cells: GridCellDTO[] = grid.cells.map((cell) => {
    const cam = cell.nvr.cameras.find((c) => c.channel === cell.channel) ?? null
    return {
      position: cell.position,
      nvrId: cell.nvrId,
      channel: cell.channel,
      camera: cam
        ? {
            id: cam.id,
            name: cam.name,
            isOnline: cam.isOnline,
            isActive: cam.isActive,
            lastSeenAt: cam.lastSeenAt,
            offlineSince: cam.offlineSince,
            protocol: cam.protocol,
          }
        : null,
      nvr: { id: cell.nvr.id, name: cell.nvr.name, type: cell.nvr.type, status: cell.nvr.status },
      station: cell.nvr.station,
    }
  })

  return {
    id: grid.id,
    name: grid.name,
    layout: grid.layout as GridLayout,
    createdAt: grid.createdAt,
    updatedAt: grid.updatedAt,
    cameraCount: cells.length,
    cells,
  }
}

/** Throws 400 if cells don't fit the layout, repeat a position/camera, or point at unknown NVRs. */
const validateCells = async (layout: GridLayout, cells: GridCellInput[]): Promise<void> => {
  const slots = slotCount(layout)
  const positions = new Set<number>()
  const cameras = new Set<string>()

  for (const cell of cells) {
    if (cell.position < 0 || cell.position >= slots) {
      throw new AppError(400, `Cell ${cell.position + 1} does not exist in a ${layout} grid.`)
    }
    if (positions.has(cell.position)) {
      throw new AppError(400, `Cell ${cell.position + 1} has more than one camera.`)
    }
    const key = `${cell.nvrId}:${cell.channel}`
    if (cameras.has(key)) {
      throw new AppError(400, 'The same camera is placed in more than one cell.')
    }
    positions.add(cell.position)
    cameras.add(key)
  }

  const nvrIds = [...new Set(cells.map((c) => c.nvrId))]
  if (nvrIds.length === 0) return

  const found = await prisma.nVR.findMany({ where: { id: { in: nvrIds } }, select: { id: true } })
  if (found.length !== nvrIds.length) {
    throw new AppError(400, 'One or more selected cameras belong to an NVR that no longer exists.')
  }

  const existing = await prisma.camera.findMany({
    where: { OR: cells.map((c) => ({ nvrId: c.nvrId, channel: c.channel })) },
    select: { nvrId: true, channel: true },
  })
  if (existing.length !== cells.length) {
    throw new AppError(400, 'One or more selected cameras no longer exist.')
  }
}

const isUniqueNameError = (err: unknown): boolean =>
  typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002'

export const listGrids = async (userId: string): Promise<GridDTO[]> => {
  const grids = await prisma.customGrid.findMany({
    where: { userId },
    orderBy: { updatedAt: 'desc' },
    include: gridInclude,
  })
  return grids.map(toDTO)
}

export const getGrid = async (userId: string, id: string): Promise<GridDTO> => {
  const grid = await prisma.customGrid.findFirst({ where: { id, userId }, include: gridInclude })
  if (!grid) throw new AppError(404, 'Grid not found.')
  return toDTO(grid)
}

export const createGrid = async (userId: string, input: GridInput): Promise<GridDTO> => {
  await validateCells(input.layout, input.cells)

  const count = await prisma.customGrid.count({ where: { userId } })
  if (count >= MAX_GRIDS_PER_USER) {
    throw new AppError(400, `You can save up to ${MAX_GRIDS_PER_USER} grids. Delete one to save a new grid.`)
  }

  try {
    const grid = await prisma.customGrid.create({
      data: {
        userId,
        name: input.name,
        layout: input.layout,
        cells: { create: input.cells.map((c) => ({ position: c.position, nvrId: c.nvrId, channel: c.channel })) },
      },
      include: gridInclude,
    })
    return toDTO(grid)
  } catch (err) {
    if (isUniqueNameError(err)) throw new AppError(409, `You already have a grid named "${input.name}".`)
    throw err
  }
}

export const updateGrid = async (userId: string, id: string, input: GridInput): Promise<GridDTO> => {
  const existing = await prisma.customGrid.findFirst({ where: { id, userId }, select: { id: true } })
  if (!existing) throw new AppError(404, 'Grid not found.')

  await validateCells(input.layout, input.cells)

  try {
    // Replace all cells atomically with the new arrangement.
    const grid = await prisma.$transaction(async (tx) => {
      await tx.customGridCell.deleteMany({ where: { gridId: id } })
      return tx.customGrid.update({
        where: { id },
        data: {
          name: input.name,
          layout: input.layout,
          cells: { create: input.cells.map((c) => ({ position: c.position, nvrId: c.nvrId, channel: c.channel })) },
        },
        include: gridInclude,
      })
    })
    return toDTO(grid)
  } catch (err) {
    if (isUniqueNameError(err)) throw new AppError(409, `You already have a grid named "${input.name}".`)
    throw err
  }
}

export const deleteGrid = async (userId: string, id: string): Promise<void> => {
  const result = await prisma.customGrid.deleteMany({ where: { id, userId } })
  if (result.count === 0) throw new AppError(404, 'Grid not found.')
}
