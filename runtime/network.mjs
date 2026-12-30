// Verify the actual QUIC relay, with no player tokens. If direct UDP fails,
// carry the game's still-encrypted datagrams inside the private room.
import { execFile } from 'node:child_process'
import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import { problem } from './diagnostics.mjs'

export function probeRelay(program, { ip, port, cert }, signal) {
  return new Promise(resolve => {
    const child = execFile(program, ['--check'], {
      windowsHide: true, timeout: 7000, signal, maxBuffer: 1024,
    }, (error, text) => resolve(!error && text.trim() === 'connected'))
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify([ip + ':' + port, cert]))
  })
}

// The host can send only to the relay it spawned. The guest can reply only
// to its own loopback client. No peer can specify a forwarding destination.
export async function roomRoute(ws, id, localRelay, fail) {
  const socket = createSocket('udp4')
  const tag = Buffer.from(id.replaceAll('-', ''), 'hex')
  const limit = 8192
  let client, closed = false
  const close = () => {
    if (closed) return
    closed = true
    try { socket.close() } catch {}
  }
  try {
    if (localRelay) {
      socket.connect(localRelay.port, localRelay.ip)
      await once(socket, 'connect')
    } else {
      socket.bind(0, '127.0.0.1')
      await once(socket, 'listening')
    }
  } catch {
    close()
    throw problem('UDP_BIND')
  }
  socket.on('error', () => { if (!closed) fail(problem('ROOM_RELAY')) })
  socket.on('message', (bytes, from) => {
    if (closed || !bytes.length || bytes.length > limit || ws.readyState !== 1) return
    if (!localRelay) {
      if (from.address !== '127.0.0.1' || from.port < 1024) return
      if (client === undefined) {
        // The first datagram of each new QUIC connection is an Initial.
        if (bytes.length < 1200 || (bytes[0] & 0xc0) !== 0xc0) return
        client = from.port
      }
      if (from.port !== client) return
    }
    // Drop excess datagrams instead of building an unbounded TCP backlog.
    if (ws.bufferedAmount < 256 * 1024) ws.send(Buffer.concat([tag, bytes]), { compress: false })
  })
  return {
    port: socket.address().port, close,
    releaseProbe() { client = undefined },
    deliver(frame) {
      if (closed || frame.length <= tag.length || frame.length > tag.length + limit ||
          !frame.subarray(0, tag.length).equals(tag)) return
      const payload = frame.subarray(tag.length)
      if (localRelay) socket.send(payload)
      else if (client) socket.send(payload, client, '127.0.0.1')
    },
  }
}
