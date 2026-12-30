// Exercise the packaged game clients when only the room can reach the
// host. Drop the guest's initial direct check locally without firewall edits.
import assert from 'node:assert/strict'
import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { install, waitForPlayer } from './probe.mjs'

const [mode = 'release'] = process.argv.slice(2)
assert.ok(['lab', 'release'].includes(mode))
waitForPlayer()
const local = resolve(import.meta.dirname, '..', 'local')
const pkg = JSON.parse(readFileSync(join(local, mode + '-package.json')))
const work = mkdtempSync(join(local, 'room-transport-'))
const sinks = createSocket('udp4')
const peers = [], stores = [], logs = [], synced = [0, 0]
const done = Promise.withResolvers()
const deadline = setTimeout(() => done.reject(Error('Paired relay check timed out')), 160000)
const passed = [[], []]
let dropped = false, invite
try {
  sinks.bind(0, '127.0.0.1')
  await once(sinks, 'listening')
  for (const [index, folder] of [pkg.host, pkg.installed ?? pkg.guest].entries()) {
    const load = name => import(pathToFileURL(join(folder, 'runtime', name + '.mjs')))
    const { localRuntime, sessionOptions, verifyPlayerBuild } = await load('launcher')
    const { Session } = await load('session')
    const { CampaignStore } = await load('checkpoint')
    const { connectionLog } = await load('diagnostics')
    const { probeRelay } = await load('network')
    const { version, multiplayer } = await verifyPlayerBuild()
    assert.equal(version, pkg.version)
    const profile = join(work, String(index))
    const store = new CampaignStore(profile)
    stores.push(store)
    const log = connectionLog(profile, version)
    logs.push(join(profile, 'connection.log'))
    log(index ? 'join' : 'host')
    const options = sessionOptions(localRuntime(), {
      install, archive: join(local, 'CoopCampaign_v1.2.3.35.zip'), multiplayer, store, work: profile,
      preferences: { muted: true, background: true, width: 640, height: 480 },
      emit(type, data) {
        log(type, data)
        if (type === 'hosting') invite = data.invite
        if (type === 'failure') done.reject(Error('Side ' + index + ' reported ' + data.code))
        if (type === 'verified') passed[index].push(data.room)
        if (type === 'briefing') peers[index].ready(data.round)
        if (type === 'synced') {
          synced[index] = data.frame
          if (synced.every(n => n >= 240)) done.resolve()
        }
        if (['verified', 'briefing', 'gameNetwork', 'playing'].includes(type)) {
          console.log(index ? 'Guest' : 'Host', type, type === 'verified' && data.room ? 'over room' : '')
        }
      },
    })
    options.capture = log.capture
    if (index) options.probe = (program, target, signal) => {
      if (dropped) return probeRelay(program, target, signal)
      dropped = true
      return probeRelay(program, { ...target, port: sinks.address().port }, signal)
    }
    peers.push(new Session(options))
  }
  await peers[0].host('127.0.0.1', { mission: 'BP01' })
  await peers[1].join(invite)
  await done.promise
  assert.deepEqual(passed, [[true, true], [true, true]])
  assert.ok(dropped && peers.every(p => p.route))
  await Promise.all(peers.map(side => side.close()))
  for (const file of logs) {
    const data = readFileSync(file, 'utf8')
    assert.match(data, /game relay connected/)
    assert.match(data, /playing/)
    assert.ok(!data.includes(invite) && !data.includes('127.0.0.1'))
  }
  assert.ok(readdirSync(work).length === 2 && stores[0].list()[0].mission === 'BP01')
  console.log('PASS BP01 P3/P7 at frame 240 through the room after UDP loss, both game logs retained')
} finally {
  clearTimeout(deadline)
  await Promise.allSettled(peers.map(side => side.close()))
  stores.forEach(store => store.close())
  sinks.close()
  rmSync(work, { recursive: true, force: true, maxRetries: 5 })
}
