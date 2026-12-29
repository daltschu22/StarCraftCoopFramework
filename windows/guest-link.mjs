// Only for the local two-process room audit. Keep the QUIC payloads opaque.
// Both endpoints are on loopback. All application and relay checks remain on.
import assert from 'node:assert/strict'
import { createSocket } from 'node:dgram'
import { once } from 'node:events'

const loopback = '127.0.0.1'
export async function guestLink(setup, fail) {
  assert.equal(setup.homeRelay.addrs.length, 1)
  const [address, target] = setup.homeRelay.addrs[0].split(':')
  assert.equal(address, loopback)
  const relay = Number(target)
  assert.ok(Number.isInteger(relay) && relay >= 1024 && relay <= 65535)
  const socket = createSocket('udp4')
  const queue = new Set()
  const counters = { up: 0, down: 0, dropped: 0, delivered: 0 }
  let guest, closed = false
  const stop = error => { if (!closed) fail(error) }
  socket.on('error', stop)
  socket.on('message', (bytes, endpoint) => {
    if (closed || endpoint.address !== loopback) return
    const inbound = endpoint.port === relay
    if (!inbound && !guest) guest = endpoint.port
    if (!guest || (!inbound && endpoint.port !== guest)) return
    const index = ++counters[inbound ? 'down' : 'up']
    // Delay both directions by 28-44 ms. After connection establishment
    // also drop one datagram in each run of 101 per direction.
    if (index > 50 && index % 101 === 0) { ++counters.dropped; return }
    const timer = setTimeout(() => {
      queue.delete(timer)
      socket.send(bytes, inbound ? guest : relay, loopback, err => {
        if (err) stop(err)
        else ++counters.delivered
      })
    }, 28 + (index * 7) % 17)
    queue.add(timer)
  })
  socket.bind(0, loopback)
  await once(socket, 'listening')
  return {
    counters,
    setup: { ...setup, homeRelay: { ...setup.homeRelay, addrs: [loopback + ':' + socket.address().port] } },
    close() {
      if (closed) return
      closed = true
      for (const timer of queue) clearTimeout(timer)
      queue.clear()
      socket.close()
    },
  }
}
