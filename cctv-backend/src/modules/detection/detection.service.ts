import prisma from '../../config/db.js'
import { decrypt } from '../../utils/crypto.js'
import { discoverHikvisionCameras } from './hikvision.discoverer.js'
import { discoverHifocusCameras } from './hifocus.discoverer.js'
import { isNvrHostReachable } from './nvr.heartbeat.js'
import { releaseLiveStream } from '../streams/streams.service.js'
import type { DiscoveredCamera } from './hikvision.discoverer.js'

import {
  emitNvrStatus,
  emitCameraStatus,
  emitCameraNew,
} from '../../services/socketService.js'

// ═══════════════════════════════════════════════════════════════════
// TIER 1 — NVR HEARTBEAT
// Cheap, ONVIF-independent reachability check. This — and only this —
// decides NVR online/offline. Scheduled on its own always-on BullMQ
// queue (nvr-heartbeat-queue). Nothing UI-session-scoped ever calls
// this on a start/stop basis; it runs from the moment an NVR is
// created until the moment it's deleted.
// ═══════════════════════════════════════════════════════════════════

export const runNvrHeartbeat = async (nvrId: string): Promise<void> => {
  const nvr = await prisma.nVR.findUnique({
    where: { id: nvrId },
    select: { id: true, ip: true, httpPort: true, status: true, offlineSince: true },
  })

  if (!nvr) {
    console.warn(`Heartbeat skipped — NVR ${nvrId} not found in DB`)
    return
  }

  const heartbeatOk = await isNvrHostReachable(nvr.ip, nvr.httpPort)
  const updatedNvr = await updateNVRStatus(nvrId, heartbeatOk, nvr.status, nvr.offlineSince)

  emitNvrStatus({
    nvrId,
    status: updatedNvr.status as 'ONLINE' | 'OFFLINE',
    lastSeenAt: updatedNvr.lastSeenAt,
    offlineSince: updatedNvr.offlineSince,
  })
}

const updateNVRStatus = async (
  nvrId: string,
  isReachable: boolean,
  previousStatus: 'ONLINE' | 'OFFLINE',
  currentOfflineSince: Date | null
) => {
  if (isReachable) {
    return prisma.nVR.update({
      where: { id: nvrId },
      data: {
        status: 'ONLINE',
        lastSeenAt: new Date(),
        offlineSince: null,
      },
      select: { status: true, lastSeenAt: true, offlineSince: true },
    })
  } else {
    const [updatedNvr] = await prisma.$transaction([
      prisma.nVR.update({
        where: { id: nvrId },
        data: {
          status: 'OFFLINE',
          offlineSince: currentOfflineSince ?? new Date(),
        },
        select: { status: true, lastSeenAt: true, offlineSince: true },
      }),
      // When the NVR host itself is confirmed unreachable, all its cameras
      // are effectively offline too. Mark them all so the frontend never
      // shows a camera as online under an offline NVR.
      prisma.camera.updateMany({
        where: { nvrId, isOnline: true },
        data: { isOnline: false, offlineSince: new Date() },
      }),
    ])

    if (previousStatus === 'ONLINE') {
      // Tear down on-demand RTSP paths without delaying the NVR status event.
      void prisma.camera.findMany({ where: { nvrId }, select: { channel: true } })
        .then((cameras) => Promise.allSettled(cameras.map(({ channel }) => releaseLiveStream(nvrId, channel))))
        .catch((err) => console.warn(`Failed to release live paths for offline NVR ${nvrId}:`, err))
    }

    return updatedNvr
  }
}

// ═══════════════════════════════════════════════════════════════════
// TIER 2 — CAMERA STATUS + DISCOVERY
// Both vendor adapters (ISAPI channels/status for Hikvision;
// queryNodeList + queryRecStatus for HiFocus) return the channel list
// AND live per-channel status in the same call — there is no separate
// cheap "just health" endpoint to call instead. So this single function
// serves both "update known camera status" and "detect new/removed
// channels" simultaneously; that's a property of the vendor APIs, not
// a scheduling shortcut.
//
// What IS independently controlled is scheduling: this runs on its own
// always-on queue (camera-status-queue), separate from the NVR
// heartbeat queue, and is NEVER started or stopped by the frontend's
// page-visit endpoints. Leaving the NVR page no longer has any way to
// affect this.
// ═══════════════════════════════════════════════════════════════════

/** Outcome of one camera status check (returned to the manual refresh endpoint for diagnosis). */
export interface CameraStatusCheckResult {
  ok: boolean
  channelsFound?: number
  error?: string
}

export const runCameraStatusCheck = async (nvrId: string): Promise<CameraStatusCheckResult> => {
  const nvr = await prisma.nVR.findUnique({
    where: { id: nvrId },
    include: { cameras: true },
  })

  if (!nvr) {
    console.warn(`Camera status check skipped — NVR ${nvrId} not found in DB`)
    return { ok: false, error: 'NVR not found' }
  }

  // Skip cameras work for an NVR the heartbeat has already declared
  // OFFLINE — its cameras were already cascaded to offline in the same
  // transaction (see updateNVRStatus above), and probing a dead host
  // would just burn a full ONVIF/ISAPI timeout for a result we already
  // know. This is the one place the two tiers intentionally talk to
  // each other, via the DB's `status` column — not via a shared timer
  // or shared queue.
  if (nvr.status === 'OFFLINE') return { ok: false, error: 'NVR is offline (heartbeat cannot reach its HTTP port)' }

  const decryptedPassword = decrypt(nvr.password)
  let discovered: DiscoveredCamera[] | null = null

  try {
    discovered =
      nvr.type === 'HIKVISION'
        ? await discoverHikvisionCameras(nvr.ip, nvr.httpPort, nvr.username, decryptedPassword)
        : await discoverHifocusCameras(nvr.ip, nvr.httpPort, nvr.username, decryptedPassword)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    console.warn(
      `Camera status check failed for reachable NVR ${nvr.name} (${nvr.ip}:${nvr.httpPort}) — ` +
        `leaving existing camera statuses unchanged this cycle: ${message}`
    )
    return { ok: false, error: message }
  }

  if (discovered !== null) {
    await reconcileCameras(nvrId, discovered, nvr.cameras)
  }
  return { ok: true, channelsFound: discovered?.length ?? 0 }
}

// ─── Camera Reconciliation ───────────────────────────────
// Unchanged from the original implementation.

const reconcileCameras = async (
  nvrId: string,
  discovered: DiscoveredCamera[],
  existingCameras: {
    id: string
    channel: number
    isOnline: boolean
    lastSeenAt: Date | null
    offlineSince: Date | null
  }[]
): Promise<void> => {
  const discoveredMap = new Map(discovered.map((c) => [c.channel, c]))
  const existingMap = new Map(existingCameras.map((c) => [c.channel, c]))

  const now = new Date()

  for (const [channel, discoveredCam] of discoveredMap) {
    const existing = existingMap.get(channel)

    if (!existing) {
      const newCamera = await prisma.camera.create({
        data: {
          nvrId,
          channel,
          name: `Channel ${channel}`,
          isActive: true,
          isOnline: discoveredCam.isOnline,
          lastSeenAt: discoveredCam.isOnline ? now : null,
          offlineSince: discoveredCam.isOnline ? null : now,
          protocol: discoveredCam.protocol ?? null,
        },
      })

      console.log(`New camera discovered on NVR ${nvrId} — channel ${channel}`)

      emitCameraNew({
        camera: {
          id: newCamera.id,
          nvrId,
          channel,
          name: newCamera.name,
          isOnline: newCamera.isOnline,
        },
      })
      continue
    }

    const goingOffline = !discoveredCam.isOnline && existing.isOnline
    const comingOnline = discoveredCam.isOnline && !existing.isOnline

    const updatedCamera = await prisma.camera.update({
      where: { id: existing.id },
      data: {
        isOnline: discoveredCam.isOnline,
        lastSeenAt: discoveredCam.isOnline ? now : undefined,
        offlineSince: comingOnline ? null : goingOffline ? now : existing.offlineSince,
        protocol: discoveredCam.protocol ?? undefined,
      },
      select: { id: true, isOnline: true, lastSeenAt: true, offlineSince: true },
    })

    if (goingOffline || comingOnline) {
      if (goingOffline) {
        void releaseLiveStream(nvrId, channel).catch((err) =>
          console.warn(`Failed to release stream for offline camera ${existing.id}:`, err)
        )
      }
      emitCameraStatus({
        cameraId: existing.id,
        nvrId,
        channel,
        isOnline: updatedCamera.isOnline,
        lastSeenAt: updatedCamera.lastSeenAt,
        offlineSince: updatedCamera.offlineSince,
      })
    }
  }

  for (const [channel, existing] of existingMap) {
    if (!discoveredMap.has(channel) && existing.isOnline) {
      await prisma.camera.update({
        where: { id: existing.id },
        data: {
          isOnline: false,
          offlineSince: existing.offlineSince ?? now,
        },
      })

      console.log(`Camera channel ${channel} on NVR ${nvrId} went offline`)

      void releaseLiveStream(nvrId, channel).catch((err) =>
        console.warn(`Failed to release stream for offline camera ${existing.id}:`, err)
      )

      emitCameraStatus({
        cameraId: existing.id,
        nvrId,
        channel,
        isOnline: false,
        lastSeenAt: existing.lastSeenAt,
        offlineSince: existing.offlineSince ?? now,
      })
    }
  }
}
