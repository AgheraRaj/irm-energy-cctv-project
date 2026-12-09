import axios, { AxiosError } from 'axios'
import { XMLParser } from 'fast-xml-parser'
import crypto from 'crypto'

export interface DiscoveredCamera {
  channel: number
  isOnline: boolean
  protocol?: string
}

interface HikvisionChannel {
  id: number
  online: boolean
  sourceInputPortDescriptor?: {
    proxyProtocol?: string
  }
}

interface HikvisionResponse {
  InputProxyChannelStatusList?: {
    InputProxyChannelStatus?: HikvisionChannel | HikvisionChannel[]
  }
}

const parser = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: true,
})

// ─── HTTP Digest Auth ──────────────────────────────────────────────────
// Hikvision NVRs require Digest Authentication (RFC 7616).
// axios's built-in `auth` option sends Basic Auth — rejected with 401.
// We implement the two-step handshake manually using Node's crypto module:
//   Step 1 — unauthenticated request → NVR responds with 401 + WWW-Authenticate
//   Step 2 — compute MD5 digest from the challenge → resend with Authorization header
const digestGet = async (
  url: string,
  username: string,
  password: string,
  timeoutMs: number
): Promise<string> => {
  // Step 1: unauthenticated probe to harvest the Digest challenge
  let wwwAuth: string
  try {
    await axios.get<string>(url, { responseType: 'text', timeout: timeoutMs })
    // If the NVR responds 200 without auth (unusual), just re-fetch below
    // with an empty header — same code path, just returns early here.
    wwwAuth = ''
  } catch (err) {
    const axiosErr = err as AxiosError
    if (axiosErr.response?.status === 401) {
      wwwAuth = (axiosErr.response.headers['www-authenticate'] as string) ?? ''
    } else {
      throw err
    }
  }

  // If no digest challenge was returned (e.g. server accepts no-auth),
  // fall back to a plain request — discovery will succeed or fail naturally.
  if (!wwwAuth.toLowerCase().startsWith('digest ')) {
    const fallback = await axios.get<string>(url, { responseType: 'text', timeout: timeoutMs })
    return fallback.data
  }

  // Step 2: parse realm / nonce / qop from the challenge
  const realm = wwwAuth.match(/realm="([^"]+)"/i)?.[1] ?? ''
  const nonce = wwwAuth.match(/nonce="([^"]+)"/i)?.[1] ?? ''
  const qop   = wwwAuth.match(/qop="?([^",\s]+)"?/i)?.[1]  // e.g. "auth"

  const uri = new URL(url).pathname

  const ha1 = crypto.createHash('md5').update(`${username}:${realm}:${password}`).digest('hex')
  const ha2 = crypto.createHash('md5').update(`GET:${uri}`).digest('hex')

  let authHeader: string

  if (qop) {
    const nc     = '00000001'
    const cnonce = crypto.randomBytes(8).toString('hex')
    const resp   = crypto.createHash('md5')
      .update(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`)
      .digest('hex')
    authHeader =
      `Digest username="${username}", realm="${realm}", nonce="${nonce}", uri="${uri}", ` +
      `qop=${qop}, nc=${nc}, cnonce="${cnonce}", response="${resp}"`
  } else {
    const resp = crypto.createHash('md5').update(`${ha1}:${nonce}:${ha2}`).digest('hex')
    authHeader =
      `Digest username="${username}", realm="${realm}", nonce="${nonce}", uri="${uri}", response="${resp}"`
  }

  const response = await axios.get<string>(url, {
    headers: { Authorization: authHeader },
    responseType: 'text',
    timeout: timeoutMs,
  })

  return response.data
}

// ─── Camera Discovery ─────────────────────────────────────────────────

export const discoverHikvisionCameras = async (
  ip: string,
  httpPort: number,
  username: string,
  password: string
): Promise<DiscoveredCamera[]> => {
  const url = `http://${ip}:${httpPort}/ISAPI/ContentMgmt/InputProxy/channels/status`

  let responseData: string

  try {
    responseData = await digestGet(url, username, password, 60000)
  } catch (err) {
    const axiosErr = err as AxiosError

    // 404 means the NVR has no IP cameras added yet — it's reachable, just empty.
    // Any other HTTP error (401, 500) or network error is a real failure — rethrow
    // so the caller marks the NVR as offline.
    if (axiosErr.response?.status === 404) {
      return []
    }

    throw err
  }

  const parsed = parser.parse(responseData) as HikvisionResponse
  const list = parsed?.InputProxyChannelStatusList?.InputProxyChannelStatus

  if (!list) return []

  // Normalize to array — single camera returns object, multiple return array
  const channels = Array.isArray(list) ? list : [list]

  return channels.map((ch) => ({
    channel: Number(ch.id),
    isOnline: ch.online === true || String(ch.online) === 'true',
    protocol: ch.sourceInputPortDescriptor?.proxyProtocol ?? undefined,
  }))
}