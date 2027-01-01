// Exercise the real localhost game bridge with a controlled client. The
// install check still runs. No StarCraft process is created by these tests.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { play } from '../runtime/game.mjs'
import { users } from '../runtime/mission.mjs'
import { install } from './probe.mjs'

const root = resolve(import.meta.dirname, '..')
const local = join(root, 'local')
const mode = process.env.COOP_PACKAGE ?? 'release'
const build = JSON.parse(readFileSync(join(local, mode === 'preview' ? 'custom.json' : mode + '-package.json')))
const host = mode === 'preview' ? build.app : build.host
const protocol = createRequire(import.meta.url)(join(host, 'lib', 'ws'))
const hash = 'a'.repeat(64)

async function exercise(t, type, muted = true, extendedZoom, fps) {
  const large = type.startsWith('large')
  const campaign = type === 'large-branch'
  const custom = campaign ? { soloCampaign: true, catalog: new Map([['C01', { next: 'branch' }]]),
    records: new Map([['a1b2c3d4', { roles: '1', destination: 'C02', record: '7', position: 2 }]]) } : undefined
  let evidence
  const width = large ? 512 : 128
  const map = { id: 'C01', hash, mapData: { width, height: width, isEud: false } }
  const setup = { map, users: users.slice(0, 1), host: { playerId: 2, userId: users[0].id } }
  const replayInfo = { difficulty: campaign ? 'regular' : 'easy', mapSha256: 'b'.repeat(64) }
  if (campaign) Object.assign(replayInfo, { campaignSha256: 'c'.repeat(64), clientSha256: 'd'.repeat(64) })
  if (campaign) setup.scenarioSaved = '{}'
  const folder = mkdtempSync(join(tmpdir(), 'game-solo-'))
  const priorSolo = process.env.SB_SOLO_SLOT
  const restored = process.env.SB_COOP_SLOTS
  const previousLayout = process.env.SB_COOP_LARGE_MAP
  const previousAssets = process.env.SB_COOP_ASSETS
  const cancel = new AbortController()
  const observed = [], commands = new Map()
  const exit = Promise.withResolvers()
  let socket
  t.after(() => {
    if (previousLayout === undefined) delete process.env.SB_COOP_LARGE_MAP
    else process.env.SB_COOP_LARGE_MAP = previousLayout
    if (priorSolo === undefined) delete process.env.SB_SOLO_SLOT
    else process.env.SB_SOLO_SLOT = priorSolo
    if (restored === undefined) delete process.env.SB_COOP_SLOTS
    else process.env.SB_COOP_SLOTS = restored
    if (previousAssets === undefined) delete process.env.SB_COOP_ASSETS
    else process.env.SB_COOP_ASSETS = previousAssets
    socket?.terminate()
    rmSync(folder, { recursive: true, force: true })
  })
  process.env.SB_SOLO_SLOT = '8'
  process.env.SB_COOP_SLOTS = '3,8'
  process.env.SB_COOP_LARGE_MAP = 'stale request'
  process.env.SB_COOP_ASSETS = 'unrelated directory'
  const client = {
    launch({ args }) {
      assert.equal(process.env.SB_COOP_SLOTS, undefined)
      assert.equal(process.env.SB_SOLO_SLOT, campaign ? '3' : undefined)
      assert.equal(process.env.SB_COOP_ASSETS, undefined)
      assert.equal(process.env.SB_COOP_LARGE_MAP, large ? JSON.stringify({ width, height: width, hash }) : undefined)
      if (type === 'failure' || type === 'large-failure') throw Error('simulated startup failure')
      const [, token, port] = args.match(/" ([a-f0-9-]{36}) (\d+) "/)
      socket = new protocol.WebSocket('ws://127.0.0.1:' + port, { origin: 'BROODWARS',
        headers: { 'x-game-id': token } })
      const send = (command, payload) => socket.send(JSON.stringify({ command: '/game/' + command, payload }))
      socket.on('message', data => {
        const { command, payload } = JSON.parse(data)
        commands.set(command, payload)
        if (['cleanup_and_quit', 'quit'].includes(command)) {
          exit.resolve(0)
          return
        }
        if (command !== 'setupGame') return
        if (type === 'cancel') return cancel.abort()
        if (type === 'proposal') return send('coop', ['SCRIPT_SAVED', '{}'])
        if (type === 'rejected') return send('setupProgress', { status: { extra: 'Invalid scenario asset snapshot' } })
        if (type !== 'missing') send('coop', ['ASSETS', type === 'changed' ? '0'.repeat(64) : hash])
        send('networkStatus', { transport: type === 'relay' ? 'netcodeV2' : 'native' })
        send('start')
        send('replaySaved', { path: '../bad.rep' })
        send('replaySaved', { path: 'D:\\Replays\\Last Replay.rep' })
        send('replaySaved', { path: 'D:\\Replays\\Later.rep' })
        if (type === 'large-regions') return send('coop', ['LARGE_MAP_ERROR', 'REGIONS'])
        if (type === 'large-init') return send('coop', ['LARGE_MAP_ERROR', 'INIT'])
        if (campaign) {
          send('coop', ['TRIG', '120 0 1 a1b2c3d4 0 0 1 1'])
          send('coop', ['TRIG', '240 0 1 a1b2c3d4 1 1 1 64'])
          send('coop', ['SCRIPT_SAVED', '{"west":true}'])
          send('result', { results: { [users[0].id]: { result: 3 } } })
        }
        send('finished')
      })
      return { id: randomUUID() }
    },
    waitForExit() { return exit.promise },
  }
  const game = play({ protocol, setup, replayInfo, custom, folder, client, install, solo: true, role: 0, signal: cancel.signal,
    preferences: { muted, hd: true, extendedZoom, fps }, assets: { path: join(folder, 'assets.pack'), sha256: hash },
    notify(event, fields, data) {
      if (event === 'soloResult') evidence = data
      observed.push(event)
    } })
  const errors = {
    'large-failure': /simulated startup failure/,
    'large-regions': { code: 'MAP_REGIONS', message: /5,000 pathing region limit/ },
    'large-init': { code: 'LARGE_MAP_INIT', message: /could not initialize this large map/ },
    failure: /simulated startup failure/, cancel: /Solo game closed/,
    changed: { code: 'MOD_ASSETS' }, missing: { code: 'MOD_ASSETS' },
    rejected: { code: 'MOD_ASSETS' }, relay: { code: 'GAME_SETUP' },
    proposal: /Unexpected campaign values/,
  }
  if (type === 'success' || type === 'large' || campaign) {
    assert.deepEqual(await game, { trace: 'solo' })
    if (campaign) {
      assert.equal(evidence.result, 3)
      assert.equal(evidence.proposal.values, '{"west":true}')
      assert.deepEqual(evidence.records, [7])
    }
    assert.ok(commands.has('cleanup_and_quit'))
    assert.deepEqual(JSON.parse(readFileSync(join(folder, 'replay.json'))), {
      format: 1, path: 'D:\\Replays\\Last Replay.rep', mission: 'C01', ...replayInfo,
      mode: 'solo', slots: [3], snapshotSha256: hash, largeMap: large,
    })
    assert.equal(commands.get('setupGame').map.hash, hash)
    for (const key of ['replayInfo', ...Object.keys(replayInfo)]) assert.ok(!(key in commands.get('setupGame')))
    assert.ok(observed.includes('playing') && !observed.includes('sample'))
    assert.equal(commands.get('settings').local.scenarioAssets.sha256, hash)
    assert.equal(commands.get('settings').local.extendedZoom, extendedZoom === true)
    assert.ok(!('extendedZoom' in commands.get('setupGame')))
    const { scr } = commands.get('settings')
    assert.equal(scr.hdGraphicsOn, true)
    assert.equal(scr.musicOn, !muted)
    assert.equal(scr.soundOn, !muted)
    assert.equal(scr.fpsLimitOn, true)
    assert.equal(scr.fpsLimit, fps ?? 90)
    const settings = JSON.parse(readFileSync(join(folder, 'settings.json')))
    assert.equal(settings.HDPreferences, true)
    assert.equal(settings.MusicEnabled, !muted)
    assert.equal(settings.SfxEnabled, !muted)
    assert.equal(settings.FPSLimitEnabled, true)
    assert.equal(settings.FPSLimit, scr.fpsLimit)
  } else {
    await assert.rejects(game, errors[type])
    assert.equal(observed.includes('playing'), ['large-regions', 'large-init'].includes(type))
    assert.ok(!observed.includes('soloResult'))
  }
  assert.equal(process.env.SB_COOP_SLOTS, '3,8')
  assert.equal(process.env.SB_SOLO_SLOT, '8')
  assert.equal(process.env.SB_COOP_LARGE_MAP, 'stale request')
  assert.equal(process.env.SB_COOP_ASSETS, 'unrelated directory')
  assert.ok(!commands.has('netcodeV2Setup'))
}

test('solo game bridge - unmuted', { timeout: 20000 }, t => exercise(t, 'success', false))
test('solo game bridge - extended zoom stays local', { timeout: 20000 }, t => exercise(t, 'success', true, true))
test('solo game bridge - selected frame limit', { timeout: 20000 }, t => exercise(t, 'success', true, undefined, 120))

for (const type of ['large', 'large-branch', 'large-failure', 'large-regions', 'large-init', 'success', 'cancel', 'failure', 'relay', 'changed', 'missing', 'rejected', 'proposal']) {
  test('solo game bridge - ' + type, { timeout: 20000 }, t => exercise(t, type))
}
