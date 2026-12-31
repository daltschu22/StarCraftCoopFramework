// Two isolated launchers, a real private TLS room and the real Rust QUIC
// helper. A silent socket models UDP loss without changing the firewall.
import assert from 'node:assert/strict'
import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { CampaignStore } from '../runtime/checkpoint.mjs'
import { setupFailure } from '../runtime/diagnostics.mjs'
import { NativeStore } from '../runtime/native.mjs'
import { Session } from '../runtime/session.mjs'
import { probeRelay } from '../runtime/network.mjs'
import { hostRoom, invitation, joinRoom } from '../runtime/room.mjs'

const root = resolve(import.meta.dirname, '..')
const local = join(root, 'local')
const pkg = JSON.parse(readFileSync(join(local, (process.env.COOP_PACKAGE ?? 'lab') + '-package.json')))
const protocol = createRequire(import.meta.url)(join(pkg.host, 'lib', 'ws'))
const relay = join(root, 'relay', 'target', 'x86_64-pc-windows-msvc', 'release', 'coop-loopback.exe')
const ip = '127.0.0.1'
const version = 'a'.repeat(64)

test('compact invitation pins the certificate before sending the room ticket', async t => {
  const room = await hostRoom({ ip, relay, protocol })
  t.after(() => room.close())
  assert.equal(room.invite.length, 98)
  assert.equal(invitation(room.invite).ip, ip)
  assert.throws(() => invitation(room.invite.slice(0, -1)), { code: 'INVITE' })
  assert.throws(() => invitation('SC1C1~127.0.0.1~1234~' + 'a'.repeat(43) + '~' + 'a'.repeat(200)), { code: 'OLD_INVITE' })
  function modified(index) {
    const raw = Buffer.from(room.invite.slice(4), 'base64url')
    raw[index] ^= 1
    return 'SC2-' + raw.toString('base64url')
  }
  await assert.rejects(joinRoom({}, modified(38)), { code: 'ROOM_CERT' })
  await assert.rejects(joinRoom(protocol, modified(6)), { code: 'ROOM_REJECTED' })
  const { ws } = await joinRoom(protocol, room.invite)
  t.after(() => ws.terminate())
  await assert.rejects(joinRoom(protocol, room.invite), { code: 'ROOM_REJECTED' })
})

async function pair(t, guestProbe, hostProbe, { mismatch = false, native = false } = {}) {
  const work = mkdtempSync(join(local, 'net-test-'))
  const events = [[], []]
  const errors = []
  const stores = [pkg.host, pkg.guest].map((dir, role) => {
    const profile = join(work, String(role))
    return native ? new NativeStore(join(dir, 'bin', 'coop-desktop.exe'), profile) : new CampaignStore(profile)
  })
  let invite
  const sides = stores.map((store, role) => new Session({
    work, store, protocol, relay, multiplayer: mismatch && role ? 'b'.repeat(64) : version,
    probe: role ? guestProbe : hostProbe,
    emit(type, data) {
      if (type === 'hosting') invite = data.invite
      if (type === 'failure') errors.push(data.code)
      events[role].push(type + (type === 'verified' ? data.room ? 'Room' : 'Direct' : ''))
    },
    verify() { events[role].push('files') },
    load: async () => ({ digest: version, briefHash: version, difficulty: 'regular' }),
    launch: ({ signal }) => new Promise((_, reject) => {
      events[role].push('launch')
      signal.addEventListener('abort', () => reject(Error('Stopped test')), { once: true })
    }),
  }))
  t.after(async () => {
    await Promise.all(sides.map(s => s.close()))
    stores.forEach(s => s.close())
    rmSync(work, { recursive: true, force: true, maxRetries: 3 })
  })
  const [host, guest] = sides
  await host.host(ip, { mission: 'BP01' })
  await guest.join(invite)
  async function until(event) {
    for (let i = 0; i < 1500; i++) {
      if (events.every(list => list.includes(event))) return
      if (errors.length && event !== 'failure') break
      await wait(10)
    }
    assert.fail(JSON.stringify({ event, events, errors }))
  }
  async function ready() {
    await until('briefing')
    await Promise.all(sides.map(s => s.ready(s.round)))
  }
  return { host, guest, events, errors, ready, until }
}

test('both clients verify before files and repeat before launch, renewing an old relay', async t => {
  const { host, ready, until, events } = await pair(t)
  await until('briefing')
  const relay = host.link
  relay.created -= 10 * 60 * 1000
  await ready()
  await until('launch')
  assert.notEqual(host.link, relay)
  for (const list of events) {
    assert.ok(list.indexOf('verifiedDirect') < list.indexOf('files'))
    assert.ok(list.lastIndexOf('verifiedDirect') > list.indexOf('ready'))
    assert.ok(list.lastIndexOf('verifiedDirect') < list.indexOf('launch'))
  }
})

test('unanswered UDP switches to a verified private room and stays there at Ready', async t => {
  const sink = createSocket('udp4')
  sink.bind(0, ip)
  await once(sink, 'listening')
  t.after(() => sink.close())
  let probes = 0
  const { ready, until, events } = await pair(t, (program, target, signal) =>
    probeRelay(program, ++probes === 1 ? { ...target, port: sink.address().port } : target, signal))
  await ready()
  await until('launch')
  for (const list of events) assert.equal(list.filter(e => e === 'verifiedRoom').length, 2)
})

test('no route leaves both players out of the mission without creating a save', async t => {
  const { errors, host, until, events } = await pair(t, async () => false)
  await until('failure')
  assert.deepEqual(errors, ['ROOM_RELAY', 'ROOM_RELAY'])
  assert.ok(events.every(list => !list.includes('files') && !list.includes('loading') && !list.includes('launch')))
  assert.equal(host.store.list().length, 0)
})

test('route lost during a briefing prevents both game launches and preserves the attempt', async t => {
  let calls = 0
  const { errors, host, until, events, ready } = await pair(t, (...args) => ++calls === 1 && probeRelay(...args))
  await ready()
  await until('failure')
  assert.deepEqual(errors, ['ROOM_RELAY', 'ROOM_RELAY'])
  assert.ok(events.every(list => !list.includes('launch')))
  assert.equal(host.store.list()[0].attempt, 0)
})

test('wrong builds notify both players before the network check', async t => {
  const { errors, until, events } = await pair(t, undefined, undefined, { mismatch: true })
  await until('failure')
  assert.deepEqual(errors, ['VERSION', 'VERSION'])
  assert.ok(events.every(list => !list.includes('network')))
})

test('native room reports a script hit overflow to both players and holds the checkpoint', async t => {
  const { host, guest, errors, until, ready } = await pair(t, undefined, undefined, { native: true })
  await ready()
  await until('launch')
  guest.fail(setupFailure('The mod script failed. HIT_LIMIT'))
  await until('failure')
  await Promise.all([host.close(), guest.close()])
  assert.deepEqual(errors, ['SCRIPT_HIT_LIMIT', 'SCRIPT_HIT_LIMIT'])
  const saved = host.store.list()[0]
  assert.equal(saved.mission, 'BP01')
  assert.equal(saved.attempt, 1)
  assert.equal(host.store.current(saved.id).active, null)
})

test('native room preserves the rejection when the launcher closes its command pipe', async t => {
  // Exercise both processes repeatedly. The close reason and command EOF can
  // reach the Rust event loop in the same turn.
  for (let i = 0; i < 12; i++) {
    const { errors, until, events } = await pair(t, undefined, undefined, { mismatch: true, native: true })
    await until('failure')
    assert.deepEqual(errors, ['VERSION', 'VERSION'])
    assert.ok(events.every(list => !list.includes('network')))
  }
})
