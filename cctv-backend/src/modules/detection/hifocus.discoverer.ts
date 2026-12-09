// src/modules/detection/hifocus.discoverer.ts
//
// Channel discovery for HiFocus NVRs. Two firmware families exist under the
// same HIFOCUS type, and they speak different APIs:
//
//  • OLDER models (NVMS-9000 web UI) — native CGI: reqLogin/doLogin, then
//    queryNodeList (channel list) + queryRecStatus (live status). Cameras are
//    tagged protocol 'HIFOCUS_CGI'; RTSP: /?chID={ch}&streamType=...
//    (Previously used the `onvif` npm package; dropped after three separate
//    crashes in that library's response parsing on this device's edge-case
//    shapes — disconnected-channel profiles missing expected fields.)
//
//  • NEWER models — no CGI, no ONVIF. Hikvision-style ISAPI with Digest auth
//    (see hifocus.isapi.ts). Cameras are tagged protocol 'HIFOCUS_ISAPI';
//    RTSP: /{ch}/{1=main|2=sub}. rtsp.generator.ts picks the URL
//    format from the camera's protocol, so no NVR-type/DB change is needed.
//
// Which family an NVR is gets auto-detected: ISAPI is tried first (older
// models reject it instantly with HTTP 400), then CGI. The result is cached
// per ip:port so steady-state status checks make exactly one round of calls.

import { DiscoveredCamera } from './hikvision.discoverer.js'
import { login } from '../playback/hifocus.reclog.js'
import { fetchNodeList, parseNodeListResponse } from './hifocus.nodelist.js'
import { fetchRecStatus, parseRecStatusResponse } from './hifocus.recstatus.js'
import crypto from 'crypto'
import { discoverHifocusIsapiCameras, IsapiAuthError, IsapiNotSupportedError } from './hifocus.isapi.js'

type HifocusFamily = 'ISAPI' | 'CGI'

/** ip:port -> detected firmware family. In-memory; re-detected after a restart. */
const familyCache = new Map<string, HifocusFamily>()

// After the NVR rejects the credentials we stop logging in for a while: the
// status worker runs every 15s, and HiFocus/Hikvision firmware locks the client
// IP after a handful of failed logins — retrying would keep it locked forever.
// Keyed on the credentials too, so saving a corrected password retries at once.
const AUTH_BACKOFF_MS = 5 * 60_000
const authBackoff = new Map<string, { until: number; message: string }>()

const discoverHifocusCgiCameras = async (
  ip: string,
  httpPort: number,
  username: string,
  password: string
): Promise<DiscoveredCamera[] | null> => {
  const session = await login(ip, httpPort, username, password)

  const channels = parseNodeListResponse(await fetchNodeList(ip, httpPort, session))
  if (channels.length === 0) {
    console.warn(`Hifocus queryNodeList returned no channels for NVR ${ip}`)
    return null
  }

  // Live per-channel status — if this specific call fails, we still know
  // the channel list from queryNodeList above, so fall back to `true`
  // (online) per channel rather than losing discovery entirely over a
  // status-check hiccup.
  let liveStatus = new Map<number, boolean>()
  try {
    liveStatus = parseRecStatusResponse(await fetchRecStatus(ip, httpPort, session))
  } catch (err) {
    console.warn(`Failed to fetch live channel status for Hi-Focus NVR ${ip}, defaulting all discovered channels to online: ${err instanceof Error ? err.message : String(err)}`)
  }

  return channels.map(({ channel }) => ({
    channel,
    isOnline: liveStatus.get(channel) ?? true,
    protocol: 'HIFOCUS_CGI',
  }))
}

export const discoverHifocusCameras = async (
  ip: string,
  httpPort: number,
  username: string,
  password: string
): Promise<DiscoveredCamera[] | null> => {
  const key = `${ip}:${httpPort}`
  const known = familyCache.get(key)

  const credKey = `${key}:${username}:${crypto.createHash('sha256').update(password).digest('hex')}`
  const blocked = authBackoff.get(credKey)
  if (blocked && blocked.until > Date.now()) {
    const mins = Math.ceil((blocked.until - Date.now()) / 60_000)
    throw new Error(`${blocked.message} — paused logins for ${mins} more min to avoid an NVR lockout (save corrected credentials to retry now)`)
  }

  if (known !== 'CGI') {
    try {
      const cameras = await discoverHifocusIsapiCameras(ip, httpPort, username, password)
      if (known !== 'ISAPI') console.log(`Hi-Focus NVR ${key}: detected newer ISAPI firmware (${cameras.length} channel(s))`)
      familyCache.set(key, 'ISAPI')
      authBackoff.delete(credKey)
      return cameras.length ? cameras : null
    } catch (err) {
      if (err instanceof IsapiAuthError) {
        authBackoff.set(credKey, { until: Date.now() + AUTH_BACKOFF_MS, message: err.message })
        familyCache.set(key, 'ISAPI') // it IS an ISAPI NVR; never fall back to CGI logins here
        throw err
      }
      // Only fall back to CGI when the NVR clearly doesn't speak ISAPI.
      // Timeouts / 401s on a known-ISAPI NVR are real failures: rethrow so the
      // caller keeps existing statuses (and we don't hammer logins -> lockout).
      if (known === 'ISAPI' || !(err instanceof IsapiNotSupportedError)) throw err
    }
  }

  const cameras = await discoverHifocusCgiCameras(ip, httpPort, username, password)
  if (known !== 'CGI') console.log(`Hi-Focus NVR ${key}: detected older CGI (NVMS-9000) firmware`)
  familyCache.set(key, 'CGI')
  return cameras
}
