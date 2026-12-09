// HiFocus (new ISAPI firmware) - HTTP download probe + full TCP port scan.
//
// Why this exists: curl's Digest auth reuses the connection after the 401,
// and this firmware hangs on that (curl reported "000"). This script does
// Digest exactly like the backend does: a NEW connection per request,
// agent:false, "Connection: close".
//
// Usage (on the server PC, from cctv-backend folder):
//   node scripts/probe-hifocus-http.mjs --ip 10.1.99.68 --port 8080 --user admin --pass "xxx" --ch 1 --minutes-ago 120
//   add --no-scan to skip the port scan
//
// Output: scripts/hifocus-http-probe-<time>/  (results.txt + every response body)
// results.txt never contains the password - safe to paste back.

import http from 'node:http'
import net from 'node:net'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// ── args ─────────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2)
const arg = (name, def) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : def
}
const IP = arg('ip')
const PORT = Number(arg('port', '8080'))
const USER = arg('user', 'admin')
const PASS = arg('pass')
const CH = Number(arg('ch', '1'))
const MINUTES_AGO = Number(arg('minutes-ago', '120'))
const CLIP_SECONDS = 30
const SCAN = !argv.includes('--no-scan')
if (!IP || !PASS) {
  console.error('Usage: node scripts/probe-hifocus-http.mjs --ip <ip> --port 8080 --user admin --pass <password> --ch 1 --minutes-ago 120')
  process.exit(1)
}

const here = path.dirname(fileURLToPath(import.meta.url))
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
const outDir = path.join(here, `hifocus-http-probe-${stamp}`)
fs.mkdirSync(outDir, { recursive: true })
const logFile = path.join(outDir, 'results.txt')
const log = (line = '') => {
  console.log(line)
  fs.appendFileSync(logFile, line + '\n')
}

// ── times (local wall clock with fake "Z", like this firmware uses) ──────────
const start = new Date(Date.now() - MINUTES_AGO * 60_000)
const end = new Date(start.getTime() + CLIP_SECONDS * 1000)
const pad = (n) => String(n).padStart(2, '0')
const compact = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}Z`
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}Z`
const startUnix = Math.floor(start.getTime() / 1000)
const endUnix = Math.floor(end.getTime() / 1000)

// ── one raw HTTP request on a fresh connection ───────────────────────────────
const rawRequest = (method, reqPath, headers, body, timeoutMs = 30000) =>
  new Promise((resolve) => {
    const buf = body ? Buffer.from(body, 'utf8') : null
    const req = http.request(
      {
        host: IP,
        port: PORT,
        method,
        path: reqPath,
        agent: false,
        headers: {
          Connection: 'close',
          ...(buf ? { 'Content-Type': 'application/xml', 'Content-Length': buf.length } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = []
        let size = 0
        res.on('data', (c) => {
          size += c.length
          if (size <= 5 * 1024 * 1024) chunks.push(c) // keep first 5 MB
        })
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks), size }))
        res.on('error', (e) => resolve({ error: e.message }))
      },
    )
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`timeout ${timeoutMs}ms`)))
    req.on('error', (e) => resolve({ error: e.message }))
    if (buf) req.write(buf)
    req.end()
  })

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex')
const digestHeader = (challenge, method, uri) => {
  const get = (k) => challenge.match(new RegExp(`${k}="?([^",]+)"?`, 'i'))?.[1]
  const realm = get('realm')
  const nonce = get('nonce')
  const qop = get('qop')
  const opaque = get('opaque')
  const ha1 = md5(`${USER}:${realm}:${PASS}`)
  const ha2 = md5(`${method}:${uri}`)
  const nc = '00000001'
  const cnonce = crypto.randomBytes(8).toString('hex')
  const response = qop ? md5(`${ha1}:${nonce}:${nc}:${cnonce}:auth:${ha2}`) : md5(`${ha1}:${nonce}:${ha2}`)
  return (
    `Digest username="${USER}", realm="${realm}", nonce="${nonce}", uri="${uri}", response="${response}"` +
    (qop ? `, qop=auth, nc=${nc}, cnonce="${cnonce}"` : '') +
    (opaque ? `, opaque="${opaque}"` : '')
  )
}

const authRequest = async (method, reqPath, body) => {
  const first = await rawRequest(method, reqPath, {}, body)
  if (first.error || first.status !== 401) return first
  const challenge = [first.headers['www-authenticate']].flat().find((h) => /digest/i.test(h ?? ''))
  if (!challenge) return first
  return rawRequest(method, reqPath, { Authorization: digestHeader(challenge, method, reqPath) }, body)
}

const probe = async (name, method, reqPath, body) => {
  log(`${name.padEnd(30)} ${method.padEnd(4)} ${reqPath}`)
  const r = await authRequest(method, reqPath, body)
  if (r.error) {
    log(`    -> ERROR ${r.error}`)
    return
  }
  const type = r.headers['content-type'] ?? ''
  log(`    -> HTTP ${r.status}  type=${type}  bytes=${r.size}`)
  const file = path.join(outDir, `${name}.bin`)
  fs.writeFileSync(file, r.body)
  const preview = r.body.subarray(0, 300).toString('latin1').replace(/[^\x20-\x7E]/g, '.')
  if (preview) log(`    -> first bytes: ${preview}`)
}

// ── HTTP candidates ──────────────────────────────────────────────────────────
log(`HiFocus HTTP probe ${stamp}  NVR=${IP}:${PORT} ch=${CH}`)
log(`Clip: ${iso(start)} .. ${iso(end)} (NVR-local, fake Z)  unix=${startUnix}..${endUnix}`)
log('')
log('== Sanity: known-working calls (must be HTTP 200) ==')
await probe('ok-channel-status', 'GET', '/ISAPI/ContentMgmt/InputProxy/channels/basic/status')
await probe('ok-rebuild-index', 'GET', '/CGI/ContentMgmt/Storage/RebuildIndexStatus')
log('')

const tracks = `${CH}02`
const pbUri = `rtsp://${IP}/Streaming/tracks/${tracks}/?starttime=${compact(start)}&amp;endtime=${compact(end)}`
const pbUriPlain = pbUri.replace(/&amp;/g, '&')
const dlXml = `<?xml version="1.0" encoding="UTF-8"?><downloadRequest version="1.0" xmlns="http://www.isapi.org/ver20/XMLSchema"><playbackURI>${pbUri}</playbackURI></downloadRequest>`
const dlXmlCh0 = dlXml.replace(`/tracks/${tracks}/`, `/tracks/${CH - 1}/`)
const dlTimeXml =
  `<?xml version="1.0" encoding="UTF-8"?><downloadRequest><chanNo>${CH - 1}</chanNo><streamType>sub</streamType>` +
  `<startTime>${iso(start)}</startTime><endTime>${iso(end)}</endTime></downloadRequest>`

log('== Download / playback candidates ==')
await probe('isapi-download-POST', 'POST', '/ISAPI/ContentMgmt/download', dlXml)
await probe('isapi-download-POST-ch0', 'POST', '/ISAPI/ContentMgmt/download', dlXmlCh0)
await probe('isapi-download-GET', 'GET', `/ISAPI/ContentMgmt/download?playbackURI=${encodeURIComponent(pbUriPlain)}`)
await probe('isapi-download-time-POST', 'POST', '/ISAPI/ContentMgmt/download', dlTimeXml)
await probe('cgi-download-POST', 'POST', '/CGI/ContentMgmt/download', dlXml)
await probe('cgi-download-time-POST', 'POST', '/CGI/ContentMgmt/download', dlTimeXml)
await probe('isapi-record-download', 'POST', `/ISAPI/ContentMgmt/record/tracks/${CH}/download`, dlTimeXml)
await probe('everfocus-backupClip', 'GET', `/record/backupVideoClip?ChannelID=${CH}&stream=1&startTime=${startUnix}&endTime=${endUnix}`)
log('')
log('== Capability / info endpoints (tell us what this firmware offers) ==')
await probe('isapi-system-deviceInfo', 'GET', '/ISAPI/System/deviceInfo')
await probe('isapi-streaming-channels', 'GET', '/ISAPI/Streaming/channels')
await probe('isapi-security-adminAccesses', 'GET', '/ISAPI/Security/adminAccesses')
await probe('isapi-network-ports', 'GET', '/ISAPI/System/Network/ports')
await probe('cgi-storage-caps', 'GET', '/CGI/ContentMgmt/Storage/capabilities')
await probe('isapi-record-tracks', 'GET', '/ISAPI/ContentMgmt/record/tracks')
log('')

// ── full TCP port scan (finds the plugin's private playback port) ────────────
if (SCAN) {
  log('== Full TCP port scan 1-65535 (takes ~2-4 minutes) ==')
  const open = []
  const tryPort = (p) =>
    new Promise((resolve) => {
      const s = net.connect({ host: IP, port: p })
      const done = (ok) => {
        s.destroy()
        resolve(ok)
      }
      s.setTimeout(1200, () => done(false))
      s.once('connect', () => done(true))
      s.once('error', () => done(false))
    })
  let next = 1
  const worker = async () => {
    while (next <= 65535) {
      const p = next++
      if (await tryPort(p)) {
        open.push(p)
        console.log(`  open: ${p}`)
      }
    }
  }
  await Promise.all(Array.from({ length: 400 }, worker))
  open.sort((a, b) => a - b)
  log(`  OPEN PORTS: ${open.join(', ') || '(none)'}`)
}

log('')
log(`Done. Send me results.txt from: ${outDir}`)
