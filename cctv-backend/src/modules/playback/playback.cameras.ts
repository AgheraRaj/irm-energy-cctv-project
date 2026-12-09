// src/modules/playback/playback.cameras.ts
//
// GET /api/playback/cameras — every camera of every NVR, with its NVR and
// station, in ONE query. Feeds the Recordings / Download / Custom Grids pages.
//
// Replaces the old frontend approach (1 NVR list + 1 request per NVR to the
// 16-slot /nvrs/:id/cameras endpoint, then slice(0, cameraCount)), which:
//   - kept the FIRST N slots, not the real cameras (cameras on channels 5 and 9
//     came back as empty slots 1 and 2),
//   - never returned channels above 16,
//   - sent 1 + (number of NVRs) requests per page load (rate limit).
//
// Response shape = the frontend's PlaybackCamera type, so consumers and the
// socket cache patches (SocketProvider) keep working unchanged.

import type { Response, NextFunction } from 'express'
import type { AuthRequest } from '../../middleware/auth.js'
import prisma from '../../config/db.js'

export const playbackCameras = async (
  _req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const cameras = await prisma.camera.findMany({
      orderBy: [{ nvrId: 'asc' }, { channel: 'asc' }],
      select: {
        id: true,
        nvrId: true,
        channel: true,
        name: true,
        isOnline: true,
        protocol: true,
        nvr: {
          select: {
            id: true,
            name: true,
            ip: true,
            httpPort: true,
            type: true,
            status: true,
            station: { select: { id: true, name: true, city: true } },
          },
        },
      },
    })

    res.status(200).json(
      cameras.map((cam) => ({
        cameraId: cam.id,
        nvrId: cam.nvrId,
        channel: cam.channel,
        cameraName: cam.name,
        isOnline: cam.isOnline,
        protocol: cam.protocol,
        nvr: {
          id: cam.nvr.id,
          name: cam.nvr.name,
          ip: cam.nvr.ip,
          httpPort: cam.nvr.httpPort,
          type: cam.nvr.type,
          status: cam.nvr.status.toLowerCase(), // 'online' | 'offline'
          station: cam.nvr.station,
        },
      })),
    )
  } catch (err) {
    next(err)
  }
}
