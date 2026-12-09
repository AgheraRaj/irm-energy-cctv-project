import prisma from "../../config/db.js";
import { AppError } from "../../middleware/errorHandler.js";
import { encrypt, decrypt } from "../../utils/crypto.js";
import { NVRType } from "@prisma/client";
import { checkLicense, BASE_NVR_LIMIT } from "../../services/license.service.js";

interface NVRPayload {
  name: string
  ip: string
  type: NVRType
  rtspPort?: number
  httpPort?: number
  username: string
  password: string
  stationName: string
  stationCity: string
}

const nvrSelect = {
  id: true,
  name: true,
  ip: true,
  type: true,
  username: true,
  httpPort: true,
  rtspPort: true,
  status: true,
  lastSeenAt: true,
  offlineSince: true,

  station: {
    select: {
      id: true,
      name: true,
      city: true,
    },
  },

  _count: {
    select: {
      cameras: true,
    },
  },
}

/** Returns the currently effective NVR limit (200 base, or 300 with a valid license). */
const getMaxNVRs = (): number => checkLicense().maxNVRs

export const getAllNVRs = async () => {
  return prisma.nVR.findMany({
    orderBy: {
      createdAt: 'desc',
    },

    select: nvrSelect,
  })
}

export const getNVRsByStation = async (stationId: string) => {
  return prisma.nVR.findMany({
    where: {
      stationId,
    },

    orderBy: {
      createdAt: 'desc',
    },

    select: nvrSelect,
  })
}

export const getNVRById = async (id: string) => {
  const nvr = await prisma.nVR.findUnique({
    where: { id },

    select: nvrSelect,
  })

  if (!nvr) {
    throw new AppError(404, 'NVR not found.')
  }

  return nvr
}

/**
 * NVR web-interface login (username + DECRYPTED password) for NVR models whose
 * recordings can only be played/downloaded in the NVR's own web UI.
 * Callers must restrict this to ADMIN / SUPER_ADMIN (see nvrs.routes.ts).
 */
export const getNVRWebCredentials = async (id: string) => {
  const nvr = await prisma.nVR.findUnique({
    where: { id },
    select: { id: true, ip: true, httpPort: true, username: true, password: true },
  })
  if (!nvr) {
    throw new AppError(404, 'NVR not found.')
  }

  const port = nvr.httpPort && nvr.httpPort !== 80 ? `:${nvr.httpPort}` : ''
  return {
    nvrId: nvr.id,
    webUrl: `http://${nvr.ip}${port}/`,
    username: nvr.username,
    password: decrypt(nvr.password),
  }
}

export const createNVR = async (data: NVRPayload) => {
  const maxNVRs = getMaxNVRs()
  const totalNVRs = await prisma.nVR.count()
  if (totalNVRs >= maxNVRs) {
    throw new AppError(
      429,
      `NVR limit reached. The system supports a maximum of ${maxNVRs} NVRs.`
    )
  }

  const existingNVR = await prisma.nVR.findFirst({
    where: { ip: data.ip },
  })

  if (existingNVR) {
    throw new AppError(409, 'NVR with this IP already exists.')
  }

  return prisma.$transaction(async (tx) => {
    let station = await tx.station.findUnique({
      where: {
        name_city: {
          name: data.stationName,
          city: data.stationCity,
        },
      },
    })

    if (!station) {
      station = await tx.station.create({
        data: {
          name: data.stationName,
          city: data.stationCity,
        },
      })
    }

    const nvr = await tx.nVR.create({
      data: {
        stationId: station.id,
        name: data.name,
        ip: data.ip,
        type: data.type,
        rtspPort: data.rtspPort ?? 554,
        httpPort: data.httpPort ?? 80,
        username: data.username,
        password: encrypt(data.password),
      },
      select: nvrSelect
    })

    return nvr
  })
}

export const updateNVR = async (
  id: string,
  data: Partial<NVRPayload>
) => {
  const existing = await prisma.nVR.findUnique({
    where: { id },
    include: {
      station: true,
    },
  })

  if (!existing) {
    throw new AppError(404, 'NVR not found.')
  }

  return prisma.$transaction(async (tx) => {
    let stationId = existing.stationId

    if (data.stationName || data.stationCity) {
      const stationName = data.stationName ?? existing.station.name
      const stationCity = data.stationCity ?? existing.station.city

      let station = await tx.station.findUnique({
        where: {
          name_city: {
            name: stationName,
            city: stationCity,
          },
        },
      })

      if (!station) {
        station = await tx.station.create({
          data: {
            name: stationName,
            city: stationCity,
          },
        })
      }

      stationId = station.id
    }

    const updatedNVR = await tx.nVR.update({
      where: { id },

      data: {
        stationId,
        name: data.name,
        ip: data.ip,
        type: data.type,
        rtspPort: data.rtspPort,
        httpPort: data.httpPort,
        username: data.username,
        password: data.password
          ? encrypt(data.password)
          : undefined,
      },
      select: nvrSelect
    })

    const oldStationNVRCount = await tx.nVR.count({
      where: {
        stationId: existing.stationId,
      },
    })

    if (oldStationNVRCount === 0) {
      await tx.station.delete({
        where: {
          id: existing.stationId,
        },
      })
    }

    return updatedNVR
  })
}

export const deleteNVR = async (id: string) => {
  const existing = await prisma.nVR.findUnique({
    where: { id },
  })

  if (!existing) {
    throw new AppError(404, 'NVR not found.')
  }

  return prisma.$transaction(async (tx) => {
    await tx.nVR.delete({
      where: { id },
    })

    const remainingNVRs = await tx.nVR.count({
      where: {
        stationId: existing.stationId,
      },
    })

    if (remainingNVRs === 0) {
      await tx.station.delete({
        where: {
          id: existing.stationId,
        },
      })
    }
  })
}

export const getNVRCount = async (): Promise<{
  total: number
  limit: number
  remaining: number
  hasValidLicense: boolean
  licenseCount: number
  machineId: string
  baseLimitReached: boolean
}> => {
  const { maxNVRs, hasValidLicense, licenseCount, machineId } = checkLicense()
  const total = await prisma.nVR.count()
  return {
    total,
    limit: maxNVRs,
    remaining: Math.max(0, maxNVRs - total),
    hasValidLicense,
    licenseCount,
    machineId,
    baseLimitReached: !hasValidLicense && total >= BASE_NVR_LIMIT,
  }
}