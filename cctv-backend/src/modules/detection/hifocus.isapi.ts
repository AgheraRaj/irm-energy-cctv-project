// src/modules/detection/hifocus.isapi.ts
//
// Channel discovery for the NEWER HiFocus NVR models, which no longer run the
// NVMS-9000 CGI web API (reqLogin/queryNodeList) and have no ONVIF. Their web
// UI uses a Hikvision-style ISAPI instead:
//
//   GET /ISAPI/ContentMgmt/InputProxy/channels/basic/status
//     -> <InputProxyChnBasicStatusList>
//          <InputProxyChnBasicStatus>
//            <id>1</id>
//            <sourceInputBasicDescriptor><enable>true</enable><channel>1</channel>
//              <channelName>Channel 1</channelName><adminProtocol>Onvif</adminProtocol>
//            </sourceInputBasicDescriptor>
//            <online>true</online><chnType>0</chnType>
//          </InputProxyChnBasicStatus> ...
//
// Auth is HTTP Digest (realm "CGI", qop=auth).
//
// IMPORTANT — fresh TCP connection per request: on this firmware the
// authenticated request hangs forever when it is sent on the same keep-alive
// socket that carried the 401 challenge (reproduced with curl). Node >= 19
// enables keep-alive on the global agent, so we use node:http with
// `agent: false` + `Connection: close` instead of axios here.
//
// RTSP for these models: /{ch}/1 (main), /{ch}/2 (sub) — see rtsp.generator.ts.

import http from 'http'
import crypto from 'crypto'
import { XMLParser } from 'fast-xml-parser'

import type { DiscoveredCamera } from './hikvision.discoverer.js'

export const HIFOCUS_ISAPI_PROTOCOL = 'HIFOCUS_ISAPI'

const STATUS_PATH = '/ISAPI/ContentMgmt/InputProxy/channels/basic/status'
const REQUEST_TIMEOUT_MS = 20000

/** The NVR answered, but does not speak this ISAPI dialect (e.g. an older CGI-based HiFocus). */
export class IsapiNotSupportedError extends Error {}

/** The NVR rejected the credentials (or has locked this client out after failed logins). */
export class IsapiAuthError extends Error {}

/** Hikvision-style 401 bodies say whether the client is locked out: <lockStatus>, <unlockTime>/<retryLoginTime>. */
const describeAuthFailure = (body: string): string => {
  const tag = (name: string) => body.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1]?.trim()
  const lock = tag('lockStatus')
  const unlock = tag('unlockTime') ?? tag('retryLoginTime')
  if (lock && lock.toLowerCase() === 'lock') {
    return `NVR has LOCKED this client after failed logins${unlock ? ` (unlocks in ${unlock}s)` : ''}`
  }
  const retries = tag('retryLoginTime')
  return `wrong NVR username/password saved in the app${retries ? ` (${retries} login attempts left before lockout)` : ''}`
}

const parser = new XMLParser({ ignoreAttributes: false, parseTagValue: false })

interface RawResponse {
  status: number
  headers: http.IncomingHttpHeaders
  body: string
}

const request = (
  ip: string,
  port: number,
  path: string,
  headers: Record<string, string>,
  method: 'GET' | 'POST' = 'GET',
  body?: string,
  timeoutMs: number = REQUEST_TIMEOUT_MS
): Promise<RawResponse> =>
  new Promise((resolve, reject) => {
    const bodyHeaders: Record<string, string> =
      body !== undefined
        ? { 'Content-Type': 'application/xml', 'Content-Length': String(Buffer.byteLength(body, 'utf8')) }
        : {}
    const req = http.request(
      {
        host: ip,
        port,
        path,
        method,
        agent: false,
        headers: { Connection: 'close', Accept: '*/*', ...bodyHeaders, ...headers },
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') })
        )
        res.on('error', reject)
      }
    )
    req.setTimeout(timeoutMs, () =>
      req.destroy(new Error(`${method} ${path} timed out after ${timeoutMs}ms`))
    )
    req.on('error', reject)
    if (body !== undefined) req.write(body)
    req.end()
  })

const md5 = (s: string): string => crypto.createHash('md5').update(s).digest('hex')

const buildDigestHeader = (
  challenge: string,
  path: string,
  username: string,
  password: string,
  method: 'GET' | 'POST' = 'GET'
): string => {
  const params: Record<string, string> = {}
  for (const m of challenge.matchAll(/(\w+)=(?:"([^"]*)"|([^\s,]+))/g)) {
    params[m[1].toLowerCase()] = m[2] ?? m[3]
  }
  const { realm = '', nonce = '', opaque } = params
  const algorithm = params.algorithm ?? 'MD5'
  const qop = params.qop?.split(',').map((s) => s.trim()).includes('auth') ? 'auth' : undefined
  const nc = '00000001'
  const cnonce = crypto.randomBytes(8).toString('hex')

  let ha1 = md5(`${username}:${realm}:${password}`)
  if (algorithm.toUpperCase() === 'MD5-SESS') ha1 = md5(`${ha1}:${nonce}:${cnonce}`)
  const ha2 = md5(`${method}:${path}`)
  const response = qop ? md5(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`) : md5(`${ha1}:${nonce}:${ha2}`)

  const parts = [
    `username="${username}"`,
    `realm="${realm}"`,
    `nonce="${nonce}"`,
    `uri="${path}"`,
    `algorithm=${algorithm}`,
    `response="${response}"`,
  ]
  if (opaque) parts.push(`opaque="${opaque}"`)
  if (qop) parts.push(`qop=${qop}`, `nc=${nc}`, `cnonce="${cnonce}"`)
  return `Digest ${parts.join(', ')}`
}

/** Send an ISAPI request with Digest (or Basic) auth, each request on its own connection. */
const isapiRequest = async (
  ip: string,
  port: number,
  path: string,
  username: string,
  password: string,
  method: 'GET' | 'POST' = 'GET',
  body?: string,
  timeoutMs: number = REQUEST_TIMEOUT_MS
): Promise<string> => {
  const first = await request(ip, port, path, {}, method, body, timeoutMs)

  let res = first
  if (first.status === 401) {
    const challenge = String(first.headers['www-authenticate'] ?? '')
    const authorization = /^digest /i.test(challenge)
      ? buildDigestHeader(challenge, path, username, password, method)
      : `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`
    res = await request(ip, port, path, { Authorization: authorization }, method, body, timeoutMs)
  }

  if (res.status === 401) {
    throw new IsapiAuthError(`HiFocus ISAPI ${path}: 401 Unauthorized — ${describeAuthFailure(res.body)}`)
  }
  // Older CGI-based HiFocus models answer ISAPI paths with 400/404.
  if ([400, 404, 405, 501].includes(res.status)) {
    throw new IsapiNotSupportedError(
      `HiFocus ISAPI ${method} ${path}: HTTP ${res.status}${res.body ? ` — ${res.body.slice(0, 300)}` : ''}`
    )
  }
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`HiFocus ISAPI ${method} ${path}: HTTP ${res.status}${res.body ? ` — ${res.body.slice(0, 300)}` : ''}`)
  }
  return res.body
}

const isapiGet = (ip: string, port: number, path: string, username: string, password: string): Promise<string> =>
  isapiRequest(ip, port, path, username, password, 'GET')

interface RawChannelStatus {
  id?: string | number
  online?: string | boolean
  sourceInputBasicDescriptor?: {
    enable?: string | boolean
    channel?: string | number
    channelName?: string
    adminProtocol?: string
  }
}

export const parseIsapiChannelStatus = (xml: string): DiscoveredCamera[] => {
  const parsed = parser.parse(xml)
  const list = parsed?.InputProxyChnBasicStatusList
  if (list === undefined) {
    throw new IsapiNotSupportedError('HiFocus ISAPI: response has no InputProxyChnBasicStatusList')
  }

  const raw = list?.InputProxyChnBasicStatus
  const items: RawChannelStatus[] = raw ? (Array.isArray(raw) ? raw : [raw]) : []

  const cameras: DiscoveredCamera[] = []
  for (const item of items) {
    const desc = item.sourceInputBasicDescriptor ?? {}
    if (String(desc.enable ?? 'true') === 'false') continue
    const channel = Number(desc.channel ?? item.id)
    if (!Number.isInteger(channel) || channel <= 0) continue
    cameras.push({
      channel,
      isOnline: String(item.online) === 'true',
      protocol: HIFOCUS_ISAPI_PROTOCOL,
    })
  }
  return cameras
}

export const discoverHifocusIsapiCameras = async (
  ip: string,
  httpPort: number,
  username: string,
  password: string
): Promise<DiscoveredCamera[]> => {
  const xml = await isapiGet(ip, httpPort, STATUS_PATH, username, password)
  return parseIsapiChannelStatus(xml)
}

// ── Recording calendar (newer ISAPI firmware) ────────────────────────────────
// Captured from the NVR's own web UI (playback calendar):
//   POST /ISAPI/ContentMgmt/record/tracks/{channel}/type/1/dailyDistribution
//   body: <trackDailyParam><year>2026</year><monthOfYear>11</monthOfYear></trackDailyParam>
//   -> <trackDailyDistribution><dayList><day><dayOfMonth>25</dayOfMonth><record>true</record></day>...
// NOTE: the capture was for channel 1 (tracks/1); assumed tracks/{channel} for others.

export const getHifocusIsapiRecordingDays = async (
  ip: string,
  httpPort: number,
  username: string,
  password: string,
  channel: number,
  year: number,
  month: number,
  // 'main' -> type/1 only, 'sub' -> type/2 only, undefined -> both combined.
  stream?: IsapiStreamType
): Promise<number[]> => {
  const body =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<trackDailyParam><year>${year}</year><monthOfYear>${month}</monthOfYear></trackDailyParam>`

  // type/1 = main stream (captured from the web UI), type/2 = sub stream.
  // Both are always asked and combined: some days can be main-only, others
  // sub-only, after the NVR's record-stream setting is changed.
  const fetchDays = async (type: number): Promise<number[]> => {
    const path = `/ISAPI/ContentMgmt/record/tracks/${channel}/type/${type}/dailyDistribution`
    const xml = await isapiRequest(ip, httpPort, path, username, password, 'POST', body, SEARCH_TIMEOUT_MS)

    const dayList = searchParser.parse(xml)?.trackDailyDistribution?.dayList
    if (dayList === undefined) {
      throw new Error(`HiFocus ISAPI dailyDistribution (type/${type}): unexpected response — ${xml.slice(0, 300)}`)
    }
    const raw = dayList?.day
    const items: any[] = raw ? (Array.isArray(raw) ? raw : [raw]) : []
    return items
      .filter((d) => String(d?.record).trim().toLowerCase() === 'true')
      .map((d) => Number(d?.dayOfMonth))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 31)
  }

  const days = new Set<number>()
  let usedType: string
  if (stream === 'main') {
    for (const d of await fetchDays(1)) days.add(d)
    usedType = '1'
  } else if (stream === 'sub') {
    for (const d of await fetchDays(2)) days.add(d)
    usedType = '2'
  } else {
    for (const d of await fetchDays(1)) days.add(d)
    usedType = '1'
    try {
      for (const d of await fetchDays(2)) days.add(d)
      usedType = '1+2'
    } catch (err) {
      console.warn(`HiFocus ISAPI ${ip} ch${channel}: dailyDistribution type/2 failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const sorted = [...days].sort((a, b) => a - b)
  console.log(`HiFocus ISAPI ${ip} ch${channel}: ${year}-${month} (type/${usedType}) has recordings on day(s) [${sorted.join(', ')}]`)
  return sorted
}


// ── Recording search for one day (newer ISAPI firmware) ──────────────────────
// This firmware answers the Hikvision /ISAPI/ContentMgmt/search with
// 403 "notSupport". Its own web UI uses dailySearch instead (captured):
//
//   POST /ISAPI/ContentMgmt/dailySearch
//   <CDailySearchDescription>
//     <day>2026-11-26</day>
//     <contentTypeList><contentType>video</contentType></contentTypeList>
//     <RecTypeList><recType>ALL</recType></RecTypeList>
//     <chanNo>0</chanNo>                       <- channel 1 (ZERO-based, see toChanNo)
//     <streamType>main</streamType>
//     <maxResults>300</maxResults>
//     <searchResultPostion>1</searchResultPostion>   <- 1-based (sic spelling)
//   </CDailySearchDescription>
//
//   -> <CDailySearchResult><numOfMatches>445</numOfMatches><matchList>
//        <matchElement><chanNo>0</chanNo><streamType>main</streamType><type>Alarm</type>
//          <timeSpan><startTime>2026-11-26T00:00:00Z</startTime><endTime>2026-11-26T00:00:27Z</endTime></timeSpan>
//        </matchElement> ...
//
// One request = one calendar day, so a multi-day range is searched day by day.

const SEARCH_TIMEOUT_MS = 60000
const DAILY_SEARCH_PATH = '/ISAPI/ContentMgmt/dailySearch'
const DAILY_PAGE_SIZE = 300 // what the NVR's own web UI asks for
const MAX_DAILY_PAGES = 40 // 12,000 clips/day — far above any real day
// Per day + stream. Keeps the Recordings timeline from loading "forever"
// when an NVR answers slowly; partial results are returned and logged.
const DAY_SEARCH_BUDGET_MS = 45_000

// dailySearch <chanNo> is ZERO-based (channel 1 -> chanNo 0), unlike the
// calendar's tracks/{channel} which is one-based. Evidence:
//  - web UI capture on 10.1.99.68: chanNo 0 returned channel 1's recordings;
//  - one-based (chanNo = channel) gave an EMPTY timeline for channel 3 while
//    its calendar (tracks/3) showed recordings — chanNo 3 is channel 4;
//  - the earlier "channel 1 is empty with chanNo 0" was the stream type
//    (that channel records on sub only), not the channel number.
const toChanNo = (channel: number): number => channel - 1

const searchParser = new XMLParser({ ignoreAttributes: false, parseTagValue: false })

// ── Time zone handling ───────────────────────────────────────────────────────
// This firmware sends its LOCAL wall-clock time with a fake "Z" suffix, e.g.
// midnight IST comes back as "2026-11-26T00:00:00Z". Taking the Z literally
// shifted the whole timeline by +5:30 (00:00 drawn at 05:30). So the Z is
// ignored and the wall-clock time is interpreted in the NVR's time zone.

/** Valid IANA zone from the request (browser zone), else the server's own zone. */
export const resolveTimeZone = (requested?: unknown): string => {
  if (typeof requested === 'string' && requested.trim()) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: requested.trim() })
      return requested.trim()
    } catch {
      /* invalid zone name — fall through */
    }
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

const wallClockParts = (d: Date, timeZone: string) => {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  })
  return Object.fromEntries(fmt.formatToParts(d).map((p) => [p.type, p.value])) as Record<string, string>
}

/** "YYYY-MM-DD[T ]HH:mm:ss" read as wall-clock time in `timeZone` -> real instant. */
export const zonedWallClockToDate = (value: string, timeZone: string): Date => {
  const m = String(value).trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}):(\d{2}))?/)
  if (!m) return new Date(NaN)
  const [, y, mo, d, h = '0', mi = '0', s = '0'] = m
  const wallAsUtc = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)
  let instant = wallAsUtc
  for (let i = 0; i < 2; i++) {
    const p = wallClockParts(new Date(instant), timeZone)
    const represented = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second)
    instant = wallAsUtc - (represented - instant)
  }
  return new Date(instant)
}

/** Real instant -> NVR-local calendar day "YYYY-MM-DD". */
const toZonedDay = (d: Date, timeZone: string): string => {
  const p = wallClockParts(d, timeZone)
  return `${p.year}-${p.month}-${p.day}`
}

// Any Z / offset suffix is ignored on purpose — see the note above.
const parseIsapiTime = (raw: string, timeZone: string): Date => zonedWallClockToDate(raw, timeZone)

// Recordings can be on the main stream, the sub stream ("2nd Stream" in the
// web UI), or both (when the NVR's record-stream setting was changed), so
// both are always searched.
export type IsapiStreamType = 'main' | 'sub'
const STREAM_TYPES: IsapiStreamType[] = ['main', 'sub']

/** 'main' | 'sub' from a query string value, else undefined (= both streams). */
export const parseIsapiStream = (value: unknown): IsapiStreamType | undefined =>
  value === 'main' || value === 'sub' ? value : undefined

const buildDailySearchXml = (day: string, chanNo: number, position: number, streamType: IsapiStreamType): string =>
  `<?xml version="1.0" encoding="UTF-8"?>` +
  `<CDailySearchDescription>` +
  `<day>${day}</day>` +
  `<contentTypeList><contentType>video</contentType></contentTypeList>` +
  `<RecTypeList><recType>ALL</recType></RecTypeList>` +
  `<chanNo>${chanNo}</chanNo>` +
  `<streamType>${streamType}</streamType>` +
  `<maxResults>${DAILY_PAGE_SIZE}</maxResults>` +
  `<searchResultPostion>${position}</searchResultPostion>` +
  `</CDailySearchDescription>`

export interface IsapiRecordingSegment {
  channel: number
  startTime: Date
  endTime: Date
}

const searchOneDay = async (
  ip: string,
  httpPort: number,
  username: string,
  password: string,
  channel: number,
  day: string,
  streamType: IsapiStreamType
): Promise<any[]> => {
  const chanNo = toChanNo(channel)
  const all: any[] = []
  const seen = new Set<string>() // dedupe by time span
  let position = 1 // 1-based, as the web UI sends it
  const startedAt = Date.now()
  let pages = 0
  let stopReason = 'complete'

  const spanKey = (item: any) => `${item?.timeSpan?.startTime}|${item?.timeSpan?.endTime}`

  for (let page = 0; page < MAX_DAILY_PAGES; page++) {
    // Never let one day's search run forever (the browser would show an
    // endless "loading" timeline) — return what we have so far instead.
    if (Date.now() - startedAt > DAY_SEARCH_BUDGET_MS) {
      stopReason = `time budget ${DAY_SEARCH_BUDGET_MS / 1000}s reached`
      break
    }

    const body = buildDailySearchXml(day, chanNo, position, streamType)
    const xml = await isapiRequest(ip, httpPort, DAILY_SEARCH_PATH, username, password, 'POST', body, SEARCH_TIMEOUT_MS)
    pages++

    const result = searchParser.parse(xml)?.CDailySearchResult
    if (result === undefined) {
      throw new Error(`HiFocus ISAPI dailySearch: unexpected response — ${xml.slice(0, 300)}`)
    }

    const rawList = result?.matchList?.matchElement
    const items: any[] = rawList ? (Array.isArray(rawList) ? rawList : [rawList]) : []

    // Some firmware ignores searchResultPostion for some streams and returns
    // the SAME first page again — keep only new items, and stop when a page
    // brings nothing new (otherwise this would loop through every page).
    let added = 0
    for (const item of items) {
      const key = spanKey(item)
      if (seen.has(key)) continue
      seen.add(key)
      all.push(item)
      added++
    }

    const total = Number(result?.numOfMatches)
    if (items.length === 0) break
    if (added === 0) {
      stopReason = 'NVR repeated the same page'
      break
    }
    if (Number.isFinite(total) ? all.length >= total : items.length < DAILY_PAGE_SIZE) break
    position += items.length
  }

  if (stopReason !== 'complete' || pages > 3) {
    console.log(
      `HiFocus ISAPI ${ip} ch${channel} ${day} ${streamType}: ${all.length} item(s) in ${pages} page(s), ` +
        `${Date.now() - startedAt}ms (${stopReason})`
    )
  }
  return all
}

export const searchHifocusIsapiRecordings = async (
  ip: string,
  httpPort: number,
  username: string,
  password: string,
  channel: number,
  startTime: Date,
  endTime: Date,
  timeZone: string,
  // 'main' or 'sub' -> only that stream; undefined -> both combined.
  stream?: IsapiStreamType
): Promise<IsapiRecordingSegment[]> => {
  const streamsToSearch: IsapiStreamType[] = stream ? [stream] : STREAM_TYPES
  // Every NVR-local calendar day touched by [startTime, endTime].
  const days: string[] = []
  const lastDay = toZonedDay(endTime, timeZone)
  let day = toZonedDay(startTime, timeZone)
  while (days.length < 62) {
    days.push(day)
    if (day >= lastDay) break
    const next = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10) + 1))
    day = next.toISOString().slice(0, 10)
  }

  // With no stream chosen, every day is searched on BOTH streams and the
  // results are combined: when the NVR's record-stream setting is changed,
  // part of a day can be in main and the rest in sub. Overlaps are merged
  // later by mergeIntervals().
  const items: any[] = []
  const usedStreams = new Set<IsapiStreamType>()
  for (const day of days) {
    for (const streamType of streamsToSearch) {
      const found = await searchOneDay(ip, httpPort, username, password, channel, day, streamType)
      if (found.length > 0) {
        items.push(...found)
        usedStreams.add(streamType)
      }
    }
  }

  const segments = items
    .map((item): IsapiRecordingSegment | null => {
      const start = item?.timeSpan?.startTime
      const end = item?.timeSpan?.endTime
      if (!start || !end) return null
      let s = parseIsapiTime(start, timeZone)
      let e = parseIsapiTime(end, timeZone)
      if (isNaN(s.getTime()) || isNaN(e.getTime()) || e <= startTime || s >= endTime) return null
      if (s < startTime) s = startTime
      if (e > endTime) e = endTime
      return { channel, startTime: s, endTime: e }
    })
    .filter((s): s is IsapiRecordingSegment => s !== null)

  const chanNos = [...new Set(items.map((i) => String(i?.chanNo)))].join(', ')
  console.log(
    `HiFocus ISAPI ${ip} ch${channel} tz=${timeZone} (chanNo sent=${toChanNo(channel)}, chanNo in reply=[${chanNos}], ` +
      `searched=[${streamsToSearch.join(', ')}], found in=[${[...usedStreams].join(', ') || 'none'}]): ` +
      `${items.length} item(s) over ${days.length} day(s) -> ${segments.length} segment(s)`
  )
  return segments
}
