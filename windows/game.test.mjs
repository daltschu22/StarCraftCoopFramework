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
const { host } = JSON.parse(readFileSync(join(local, mode + '-package.json')))
const protocol = createRequire(import.meta.url)(join(host, 'lib', 'ws'))
const setup = { map: { id: 'C01' }, users: users.slice(0, 1), host: { playerId: 2, userId: users[0].id } }
const hash = 'a'.repeat(64)

async function exercise(t, type, muted = true) {
  const folder = mkdtempSync(join(tmpdir(), 'game-solo-'))
  const restored = process.env.SB_COOP_SLOTS
  const previousAssets = process.env.SB_COOP_ASSETS
  const cancel = new AbortController()
  const observed = [], commands = new Map()
  const exit = Promise.withResolvers()
  let socket
  t.after(() => {
    if (restored === undefined) delete process.env.SB_COOP_SLOTS
    else process.env.SB_COOP_SLOTS = restored
    if (previousAssets === undefined) delete process.env.SB_COOP_ASSETS
    else process.env.SB_COOP_ASSETS = previousAssets
    socket?.terminate()
    rmSync(folder, { recursive: true, force: true })
  })
  process.env.SB_COOP_SLOTS = '3,8'
  process.env.SB_COOP_ASSETS = 'unrelated directory'
  const client = {
    launch({ args }) {
      assert.equal(process.env.SB_COOP_SLOTS, undefined)
      assert.equal(process.env.SB_COOP_ASSETS, undefined)
      if (type === 'failure') throw Error('simulated startup failure')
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
        send('finished')
      })
      return { id: randomUUID() }
    },
    waitForExit() { return exit.promise },
  }
  const game = play({ protocol, setup, folder, client, install, solo: true, role: 0, signal: cancel.signal,
    preferences: { muted, hd: true }, assets: { path: join(folder, 'assets.pack'), sha256: hash },
    notify(event) { observed.push(event) } })
  const errors = {
    failure: /simulated startup failure/, cancel: /Solo game closed/,
    changed: { code: 'MOD_ASSETS' }, missing: { code: 'MOD_ASSETS' },
    rejected: { code: 'MOD_ASSETS' }, relay: { code: 'GAME_SETUP' },
    proposal: /Unexpected campaign values/,
  }
  if (type === 'success') {
    assert.deepEqual(await game, { trace: 'solo' })
    assert.ok(commands.has('cleanup_and_quit'))
    assert.ok(observed.includes('playing') && !observed.includes('sample'))
    assert.equal(commands.get('settings').local.scenarioAssets.sha256, hash)
    const { scr } = commands.get('settings')
    assert.equal(scr.hdGraphicsOn, true)
    assert.equal(scr.musicOn, !muted)
    assert.equal(scr.soundOn, !muted)
    assert.equal(scr.fpsLimitOn, true)
    assert.equal(scr.fpsLimit, 90)
    const settings = JSON.parse(readFileSync(join(folder, 'settings.json')))
    assert.equal(settings.HDPreferences, true)
    assert.equal(settings.MusicEnabled, !muted)
    assert.equal(settings.SfxEnabled, !muted)
    assert.equal(settings.FPSLimitEnabled, true)
    assert.equal(settings.FPSLimit, scr.fpsLimit)
  } else {
    await assert.rejects(game, errors[type])
    assert.ok(!observed.includes('playing'))
  }
  assert.equal(process.env.SB_COOP_SLOTS, '3,8')
  assert.equal(process.env.SB_COOP_ASSETS, 'unrelated directory')
  assert.ok(!commands.has('netcodeV2Setup'))
}

test('solo game bridge - unmuted', { timeout: 20000 }, t => exercise(t, 'success', false))

for (const type of ['success', 'cancel', 'failure', 'relay', 'changed', 'missing', 'rejected', 'proposal']) {
  test('solo game bridge - ' + type, { timeout: 20000 }, t => exercise(t, type))
}
