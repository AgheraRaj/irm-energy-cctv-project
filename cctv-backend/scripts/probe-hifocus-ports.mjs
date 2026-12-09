// HiFocus (new ISAPI firmware) - identify the unknown open ports.
//
// 1. Prints the FULL /ISAPI/Security/adminAccesses list (protocol name -> port).
// 2. For each port: reads any greeting banner, then tries HTTP and RTSP
//    requests and shows what comes back.
//
// Usage (on the server PC, from cctv-backend folder):
//   node scripts/probe-hifocus-ports.mjs --ip 10.1.99.69 --port 8081 --user admin --pass "xxx"
//   optional: --ports 3001,3002,30020,30040,30110
//
// Output: scripts/hifocus-port-probe-<time>/results.txt  (never contains the password)

import http from 'node:http'
import net from 'node:net'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const argv = process.argv.slice(2)
const arg = (name, def) => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : def
}
const IP = arg('ip')
const HTTP_PORT = Number(arg('port', '8081'))
const USER = arg('user', 'admin')
const PASS = arg('pass')
const PORTS = arg('ports', '3001,3002,30020,30040,30110').split(',').map(Number).filter(Boolean)
if (!IP || !PASS) {
  console.error('Usage: node scripts/probe-hifocus-ports.mjs --ip <ip> --port 8081 --user admin --pass <password>')
  process.exit(1)
}

const here = path.dirname(fileURLToPath(import.meta.url))
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
const outDir = path.join(here, `hifocus-port-probe-${stamp}`)
fs.mkdirSync(outDir, { recursive: true })
const logFile = path.join(outDir, 'results.txt')
const log = (line = '') => {
  console.log(line)
  fs.appendFileSync(logFile, line + '\n')
}
const printable = (buf, max = 400) =>
  buf.subarray(0, max).toString('latin1').replace(/\r?\n/g, ' | ').replace(/[^\x20-\x7E]/g, '.')
const hex = (buf, max = 48) => buf.subarray(0, max).toString('hex').replace(/(..)/g, '$1 ').trim()

// ── Digest GET on a fresh connection (same as backend) ───────────────────────
const raw = (reqPath, headers) =>
  new Promise((resolve) => {
    const req = http.request(
      { host: IP, port: HTTP_PORT, path: reqPath, method: 'GET', agent: false, headers: { Connection: 'close', ...headers } },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }))
      },
    )
    req.setTimeout(20000, () => req.destroy(new Error('timeout')))
    req.on('error', (e) => resolve({ error: e.message }))
    req.end()
  })
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex')
const digestGet = async (reqPath) => {
  const first = await raw(reqPath, {})
  if (first.error || first.status !== 401) return first
  const ch = [first.headers['www-authenticate']].flat().find((h) => /digest/i.test(h ?? ''))
  const get = (k) => ch.match(new RegExp(`${k}="?([^",]+)"?`, 'i'))?.[1]
  const [realm, nonce, qop, opaque] = ['realm', 'nonce', 'qop', 'opaque'].map(get)
  const ha1 = md5(`${USER}:${realm}:${PASS}`)
  const ha2 = md5(`GET:${reqPath}`)
  const cnonce = crypto.randomBytes(8).toString('hex')
  const response = qop ? md5(`${ha1}:${nonce}:00000001:${cnonce}:auth:${ha2}`) : md5(`${ha1}:${nonce}:${ha2}`)
  const auth =
    `Digest username="${USER}", realm="${realm}", nonce="${nonce}", uri="${reqPath}", response="${response}"` +
    (qop ? `, qop=auth, nc=00000001, cnonce="${cnonce}"` : '') +
    (opaque ? `, opaque="${opaque}"` : '')
  return raw(reqPath, { Authorization: auth })
}

// ── raw TCP: connect, optionally send, collect reply ─────────────────────────
const tcp = (port, payload, waitMs = 2500) =>
  new Promise((resolve) => {
    const chunks = []
    const s = net.connect({ host: IP, port })
    let settled = false
    const finish = (note) => {
      if (settled) return
      settled = true
      s.destroy()
      resolve({ data: Buffer.concat(chunks), note })
    }
    s.on('connect', () => {
      if (payload) s.write(payload)
      setTimeout(() => finish('timeout-wait'), waitMs)
    })
    s.on('data', (c) => chunks.push(c))
    s.on('end', () => finish('closed-by-nvr'))
    s.on('error', (e) => finish(`error ${e.message}`))
    s.setTimeout(waitMs + 2000, () => finish('timeout'))
  })

// ── 1. full adminAccesses ────────────────────────────────────────────────────
log(`HiFocus port probe ${stamp}  NVR=${IP}  http=${HTTP_PORT}  ports=${PORTS.join(',')}`)
log('')
log('== /ISAPI/Security/adminAccesses (protocol -> port) ==')
const aa = await digestGet('/ISAPI/Security/adminAccesses')
if (aa.error) log(`  ERROR ${aa.error}`)
else {
  log(`  HTTP ${aa.status}`)
  const items = [...aa.body.matchAll(/<AdminAccessProtocol>([\s\S]*?)<\/AdminAccessProtocol>/g)]
  for (const [, inner] of items) {
    const t = (n) => inner.match(new RegExp(`<${n}>([^<]*)</${n}>`))?.[1]?.trim() ?? ''
    log(`  ${t('protocol').padEnd(20)} port=${t('portNo').padEnd(6)} enabled=${t('enabled')}`)
  }
  if (!items.length) log(`  raw: ${aa.body.replace(/\s+/g, ' ')}`)
}
log('')

// ── 2. probe each port ───────────────────────────────────────────────────────
for (const port of PORTS) {
  log(`== Port ${port} ==`)
  const banner = await tcp(port, null, 2500)
  log(`  silent connect : ${banner.data.length} bytes (${banner.note})`)
  if (banner.data.length) {
    log(`    text: ${printable(banner.data)}`)
    log(`    hex : ${hex(banner.data)}`)
  }

  const httpReply = await tcp(port, `GET / HTTP/1.1\r\nHost: ${IP}:${port}\r\nConnection: close\r\n\r\n`)
  log(`  HTTP GET /     : ${httpReply.data.length} bytes (${httpReply.note})`)
  if (httpReply.data.length) {
    log(`    text: ${printable(httpReply.data)}`)
    log(`    hex : ${hex(httpReply.data)}`)
  }

  const rtspReply = await tcp(port, `OPTIONS rtsp://${IP}:${port}/ RTSP/1.0\r\nCSeq: 1\r\nUser-Agent: probe\r\n\r\n`)
  log(`  RTSP OPTIONS   : ${rtspReply.data.length} bytes (${rtspReply.note})`)
  if (rtspReply.data.length) {
    log(`    text: ${printable(rtspReply.data)}`)
    log(`    hex : ${hex(rtspReply.data)}`)
  }

  const wsReply = await tcp(
    port,
    `GET / HTTP/1.1\r\nHost: ${IP}:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
      `Sec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`,
  )
  log(`  WebSocket      : ${wsReply.data.length} bytes (${wsReply.note})`)
  if (wsReply.data.length) log(`    text: ${printable(wsReply.data)}`)
  log('')
}

log(`Done. Send me results.txt from: ${outDir}`)
