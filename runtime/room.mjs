// Private campaign control over TLS. In-game turns use the pinned two-slot
// Rally Point relay over QUIC. There is no discovery or central room service.
import { spawn, execFileSync } from 'node:child_process'
import { createHash, randomBytes, timingSafeEqual, X509Certificate } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:https'
import { isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { createInterface } from 'node:readline'
import { connect as connectTls } from 'node:tls'
import { problem } from './diagnostics.mjs'

const servername = 'room.coop.invalid'
const maxPayload = 16384
const fingerprint = cert => createHash('sha256').update(cert.raw).digest()

export function privateAddress(ip) {
  if (!isIPv4(ip)) return false
  const [a, b] = ip.split('.').map(Number)
  return ip === '127.0.0.1' || a === 10 || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
}

export function interfaces() {
  return Object.entries(networkInterfaces()).flatMap(([name, entries]) =>
    entries.filter(n => !n.internal && privateAddress(n.address))
      .map(n => ({ name, ip: n.address })))
}

function checkBind(ip) {
  if (ip !== '127.0.0.1' && !interfaces().some(n => n.ip === ip)) {
    throw Error('Choose a private network on this PC')
  }
}

function listenForLife(ws) {
  let alive = true
  const interval = setInterval(() => {
    if (!alive) return ws.terminate()
    alive = false
    if (ws.readyState === 1) ws.ping()
  }, 15000)
  ws.on('pong', () => { alive = true })
  ws.once('close', () => clearInterval(interval))
  ws.on('error', () => ws.terminate())
}

export async function hostRoom({ protocol, relay, ip }) {
  checkBind(ip)
  const identity = JSON.parse(execFileSync(relay, ['--identity'], {
    input: '', windowsHide: true, encoding: 'utf8', timeout: 15000,
  }))
  const secret = randomBytes(32)
  const server = createServer({ ...identity, minVersion: 'TLSv1.3', handshakeTimeout: 5000,
    requestTimeout: 8000, headersTimeout: 8000 }, (_req, res) => { res.writeHead(404).end() })
  let peer
  const sockets = new Set()
  server.maxConnections = 6
  server.on('connection', s => {
    sockets.add(s)
    s.once('close', () => sockets.delete(s))
  })
  const wss = new protocol.WebSocketServer({ server, maxPayload, path: '/campaign',
    perMessageDeflate: false,
    verifyClient: ({ req }) => {
      if (peer || req.headers.origin) return false
      const value = req.headers['x-room-ticket']
      if (typeof value !== 'string' || value.length > 64) return false
      const bytes = Buffer.from(value, 'base64url')
      return bytes.length === secret.length && timingSafeEqual(bytes, secret)
    },
  })
  wss.on('connection', ws => {
    peer = ws
    listenForLife(ws)
    ws.once('close', () => { if (peer === ws) peer = null })
  })
  server.listen({ host: ip, port: 0, exclusive: true })
  await once(server, 'listening')
  const address = Buffer.alloc(6)
  address.set(ip.split('.').map(Number))
  address.writeUInt16BE(server.address().port, 4)
  const pin = fingerprint(new X509Certificate(identity.cert))
  const invite = 'SC2-' + Buffer.concat([address, secret, pin]).toString('base64url')
  return { invite, wss, close() {
    wss.close()
    server.close()
    for (const socket of sockets) socket.destroy()
    secret.fill(0)
  } }
}

export function invitation(text) {
  if (typeof text !== 'string' || text.length > 4096) throw problem('INVITE')
  const code = text.trim()
  if (/^SC1C1~[^~]+~\d+~[A-Za-z0-9_-]{43}~[A-Za-z0-9_-]{120,3000}$/.test(code)) throw problem('OLD_INVITE')
  if (!/^SC2-[A-Za-z0-9_-]{94}$/.test(code)) throw problem('INVITE')
  const bytes = Buffer.from(code.slice(4), 'base64url')
  const ip = bytes.subarray(0, 4).join('.')
  const port = bytes.readUInt16BE(4)
  if (bytes.toString('base64url') !== code.slice(4) || !privateAddress(ip) || port < 1024) throw problem('INVITE')
  return { ip, port, ticket: bytes.subarray(6, 38).toString('base64url'), pin: bytes.subarray(38) }
}

// Fetch only the public certificate. This socket never transmits a ticket
// or application data. The invitation authenticates the exact certificate
// before it becomes the sole trust root of the separate room connection.
async function pinnedCertificate(ip, port, pin) {
  const socket = connectTls({ host: ip, port, servername, minVersion: 'TLSv1.3', rejectUnauthorized: false })
  const timer = setTimeout(() => socket.destroy(problem('ROOM_UNREACHABLE')), 8500)
  try {
    await once(socket, 'secureConnect')
    const cert = socket.getPeerX509Certificate()
    if (!cert || !timingSafeEqual(fingerprint(cert), pin) ||
        !cert.checkHost(servername) || !cert.verify(cert.publicKey)) throw problem('ROOM_CERT')
    return cert.toString()
  } finally {
    clearTimeout(timer)
    socket.destroy()
  }
}

export async function joinRoom(protocol, text) {
  const { ip, port, ticket, pin } = invitation(text)
  let ws
  try {
    const cert = await pinnedCertificate(ip, port, pin)
    ws = new protocol.WebSocket('wss://' + ip + ':' + port + '/campaign', {
      ca: cert, servername, rejectUnauthorized: true, minVersion: 'TLSv1.3',
      headers: { 'X-Room-Ticket': ticket }, followRedirects: false, agent: false,
      perMessageDeflate: false, handshakeTimeout: 8500, maxPayload,
    })
    await once(ws, 'open')
  } catch (error) {
    if (['ROOM_CERT', 'ROOM_UNREACHABLE'].includes(error.code)) throw error
    if (error.code === 'ECONNREFUSED') throw problem('ROOM_REFUSED')
    if (/Unexpected server response/.test(error.message)) throw problem('ROOM_REJECTED')
    if (['EHOSTUNREACH', 'ENETUNREACH', 'ETIMEDOUT'].includes(error.code) || /timed out/.test(error.message)) {
      throw problem('ROOM_UNREACHABLE')
    }
    throw problem('ROOM_UNAVAILABLE')
  }
  listenForLife(ws)
  return { ws, ip }
}

export function relayAddress(relay, ip) {
  const endpoint = relay?.addrs?.[0]
  const addr = typeof endpoint === 'string' ? endpoint.split(':') : null
  if (!privateAddress(ip) || addr?.[0] !== ip || addr.length !== 2 || !/^\d{1,5}$/.test(addr[1]) ||
      Number(addr[1]) < 1024 || Number(addr[1]) > 65535 || !Array.isArray(relay.addrs) || relay.addrs.length !== 1 ||
      relay.serverName !== 'localhost' || relay.relayId !== 1 || typeof relay.cert !== 'string' ||
      relay.cert.length > 4096 || !/^[A-Za-z0-9+/]+=*$/.test(relay.cert)) {
    throw Error('Unexpected private relay address')
  }
  return { ip, port: Number(addr[1]), cert: relay.cert }
}

export function credential(setup, role, ip) {
  const relay = setup?.homeRelay
  relayAddress(relay, ip)
  if (setup.rollback !== false || !Array.isArray(setup.roster) || setup.roster.length !== 2 || !setup.roster.every((p, i) =>
        p.slot === i && p.userId === 1001 + i && p.homeRelayId === 1) || ![0, 1].includes(role)) {
    throw Error('Unexpected private match configuration')
  }
  for (const v of [setup.token, setup.clientPrivateKey]) {
    if (typeof v !== 'string' || v.length > 4096 || !/^[A-Za-z0-9+/]+=*$/.test(v)) {
      throw Error('Invalid private match credentials')
    }
  }
  return {
    token: setup.token, clientPrivateKey: setup.clientPrivateKey, roster: setup.roster,
    homeRelay: { relayId: 1, addrs: relay.addrs, cert: relay.cert, serverName: 'localhost' },
    rollback: false, initialBufferTurns: ip === '127.0.0.1' ? 2 : 4,
  }
}

export async function startRelay(program, ip) {
  checkBind(ip)
  const child = spawn(program, ['--pair', ip], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
  const lines = createInterface({ input: child.stdout })
  const timer = setTimeout(() => child.kill(), 15000)
  child.stdin.on('error', () => {})
  try {
    const first = await Promise.race([once(lines, 'line'), once(child, 'exit').then(() => null)])
    if (!first) throw Error('The private relay could not start')
    const pair = JSON.parse(first[0])
    return { child, created: performance.now(), credentials: [0, 1].map(i => credential(pair[i], i, ip)),
      close() { child.stdin.end() } }
  } catch (error) {
    child.stdin.end()
    throw error
  } finally {
    clearTimeout(timer)
    lines.close()
  }
}
