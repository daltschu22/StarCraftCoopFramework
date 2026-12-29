// Run the two sides of a real UMS lobby on this computer. Nothing listens off-host.
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { dependency, install, launcher, verifyBuild, waitForPlayer } from './probe.mjs'
import { checkRun } from './checks.mjs'
import { maps, observed, table } from './results.mjs'
import { gameSetup, stage, users } from '../runtime/mission.mjs'

const root = resolve(import.meta.dirname, '..')
const local = join(root, 'local')
const host = '127.0.0.1'

async function scenario(id, peer, reader, test, views) {
  const source = maps.get(id)
  if (!source) throw Error('Unknown co-op map')
  if (test && test !== 'idle') {
    const { stdout } = await promisify(execFile)('python',
      [join(root, 'windows', 'fixture.py'), id, test, peer.dir, ...(views ? ['--story-views'] : [])],
      { windowsHide: true, encoding: 'utf8' })
    const fixture = JSON.parse(stdout)
    if (fixture.source !== source.map_sha256 || fixture.sha256 === source.map_sha256) throw Error('Unverified fixture')
    peer.scenario = fixture.scenario
    peer.proofs.push(...fixture.steps)
    return gameSetup(id, fixture.path, reader, fixture.sha256)
  }
  const archive = join(local, 'CoopCampaign_v1.2.3.35.zip')
  // Baseline openings deliberately measure the untouched source, including
  // missions that receive timing corrections in the playable copy.
  const mission = await stage(id, join(peer.dir, 'map'), archive, join(local, 'runtime', 'bin', 'coop-map.exe'),
    !views, views)
  peer.scenario = views ? table('views').find(r => r.map === id).scenario_sha256 : source.scenario_sha256
  peer.briefHash = mission.briefHash
  return gameSetup(id, mission.file, reader, mission.digest)
}

function send(peer, command, payload) {
  if (peer.ws?.readyState === 1) peer.ws.send(JSON.stringify({ command, payload }))
}

function configure(peer, setup, credentials) {
  const index = peer.index
  const settingsFilePath = join(peer.dir, 'settings.json')
  writeFileSync(settingsFilePath, JSON.stringify({
    WindowMode: 0, MusicEnabled: false, SfxEnabled: false, HDPreferences: 0,
    FPSLimitEnabled: true, FPSLimit: 30, SoundInBackground: false,
  }))
  send(peer, 'localUser', users[index])
  send(peer, 'blockedUsers', [])
  send(peer, 'serverConfig', { serverUrl: 'http://127.0.0.1:1' })
  send(peer, 'settings', {
    // Skip the HD texture cache in disposable trigger tests. Leave the
    // camera audit and both packaged players on their usual graphics path.
    local: { gameWinX: 20 + index * 660, gameWinY: 60, gameWinWidth: 640, gameWinHeight: 480,
      disableHd: peer.lowMemory },
    scr: { displayMode: 0, musicOn: false, soundOn: false, selectedSkin: 'default',
      ...(peer.lowMemory ? { hdGraphicsOn: false } : {}),
      showBonusSkins: false, fpsLimitOn: true, fpsLimit: 30 }, settingsFilePath, language: 'en',
  })
  send(peer, 'netcodeV2Setup', credentials)
  send(peer, 'setupGame', setup)
}

function inspect(peer) {
  const path = join(peer.dir, 'logs', 'pair.0.log')
  if (!existsSync(path)) return {}
  const log = readFileSync(path, 'utf8')
  const observations = [...log.matchAll(/\[src[\\/]rollback[\\/]snapshot[\\/]campaign\.rs:\d+\]\[INFO\] SC1_COOP_(TRIG|DIALOG|STATE) ([^\r\n]+)\r?\n/g)]
  for (const [, kind, value] of observations.slice(peer.read ?? 0)) {
    if (kind === 'DIALOG') peer.dialog = value
    if (process.env.COOP_VERBOSE === '1') console.log(peer.index, kind, value)
    peer.observations.push([kind, value])
  }
  peer.read = observations.length
  const slots = log.match(/Slots after randomization: (.+)/)?.[1]
  const actual = [...(slots ?? '').matchAll(/(\d+): id \d+ type (\d+) storm (\d+)/g)]
  const humans = [0, 1].map(i => actual.find(m => m[3] === String(i) && m[2] === '2')?.[1])
  for (const [, frame, timer, hash] of log.matchAll(/Sync probe: frame (\d+) .*?trigger_timer (\d+) hash ([0-9a-f]{16})\b/g)) {
    peer.checkpoints.set(Number(frame), timer + '/' + hash)
  }
  return {
    initialized: log.includes('Found all necessary BW data'),
    connected: peer.transport === 'netcodeV2',
    started: peer.started, loop: log.includes('Game loop running'),
    dialog: peer.dialog, result: peer.result,
    mapped: humans.map(s => s === undefined ? null : Number(s) + 1),
    local: peer.turn?.localSlot,
    link: peer.turn?.netStats?.linkUp ?? false,
    roster: peer.turn?.slots?.map(s => [s.slot, s.userId, s.stormId, s.required]),
    frame: Math.max(-1, ...peer.checkpoints.keys()),
    error: log.includes('[CRASH]') ? 'StarCraft crashed' :
      log.match(/Error handling message: Invalid ([a-zA-Z ]+)/)?.[1] ??
      log.match(/Panic at [\w\\/.]+?(\w+\.rs:\d+)/)?.[1],
  }
}

export async function run(id, arch, goal, test, onViews) {
  if (!Number.isSafeInteger(goal) || goal < 240 || goal > 14400 || goal % 240) throw Error('Expected a frame goal divisible by 240')
  const supervised = process.connected && process.env.COOP_CAPTURE === '1'
  waitForPlayer(supervised ? Number(process.env.COOP_SIBLING_PID) : 0)
  if (supervised && !process.connected) throw Error('Cancelled')
  const client = await launcher()
  const views = typeof onViews === 'function'
  const binaries = verifyBuild(arch, views)
  const reader = await dependency('@shieldbattery/broodmap', '0.3.0')
  const { WebSocketServer } = await dependency('ws', '8.22.0')
  const work = mkdtempSync(join(local, 'pair-'))
  const peers = users.map((user, index) => ({ index, dir: join(work, 'client' + index),
    lowMemory: !views && process.env.COOP_CAPTURE === '1',
    key: randomUUID(), started: false, checkpoints: new Map(), observations: [], proofs: [],
    liveSamples: new Map(), channel: [] }))
  let relay
  let cancelled = false
  const stop = () => { cancelled = true }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  if (supervised) process.on('disconnect', stop)
  try {
    // Stage independent copies concurrently. Both writers must exit before
    // cleanup can remove the pair directory, including on a partial failure.
    const sides = await Promise.allSettled(peers.map(p => scenario(id, p, reader, test, views)))
    for (const side of sides) if (side.status === 'rejected') throw side.reason
    const [setup, guest] = sides.map(side => side.value)
    if (peers[0].briefHash !== peers[1].briefHash) throw Error('Different mission briefings')
    if (peers[0].scenario !== peers[1].scenario) throw Error('Different scenario inputs')
    if (JSON.stringify(peers[0].proofs) !== JSON.stringify(peers[1].proofs)) throw Error('Different test inputs')
    if (guest.map.hash !== setup.map.hash || JSON.stringify(guest.slots) !== JSON.stringify(setup.slots)) {
      throw Error('Local clients disagree on map or roster')
    }
    const expected = setup.slots.filter(p => p.type === 'human').map(p => p.playerId + 1)
    console.log(id, arch, 'expected UMS slots', expected)
    relay = spawn(join(root, 'relay', 'target', 'debug', 'coop-loopback.exe'), ['--pair'],
      { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true })
    const input = createInterface({ input: relay.stdout })
    const line = await Promise.race([once(input, 'line'), once(relay, 'exit').then(() => null)])
    if (!line) throw Error('Private relay stopped during startup')
    const credentials = JSON.parse(line[0])
    process.env.SB_GAME_BACKGROUND = '1'
    process.env.SB_COOP_SLOTS = expected.join(',')
    delete process.env.SB_COOP_PROBE_ONLY
    delete process.env.SB_COOP_PROBE
    for (const p of peers) {
      if (cancelled) throw Error('Cancelled')
      mkdirSync(join(p.dir, 'logs'), { recursive: true })
      p.server = new WebSocketServer({ host, port: 0, verifyClient: ({ req }) =>
        !p.ws && req.headers.origin === 'BROODWARS' && req.headers['x-game-id'] === p.key })
      await once(p.server, 'listening')
      p.server.on('connection', ws => {
        p.ws = ws
        ws.on('error', () => { p.failed = true })
        ws.on('message', data => {
          const { command, payload } = JSON.parse(data)
          if (command === '/game/start') p.started = true
          if (command === '/game/result') p.result = users.map(u => payload.results[u.id]?.result)
          if (command === '/game/networkStatus') p.transport = payload.transport
          if (command === '/game/debug/state') p.turn = payload.turnState
          if (command === '/game/coop') {
            const [kind, value] = payload
            if (kind === 'ROSTER') p.mapping = JSON.parse(value)
            else if (kind === 'SYNC') {
              const [frame, timer, hash] = value.split(' ')
              p.liveSamples.set(Number(frame), timer + '/' + hash)
            } else p.channel.push([kind, value])
          }
          if (command === '/game/setupProgress' && payload.status?.extra) {
            console.log('Setup', p.index, payload.status.state,
              String(payload.status.extra).replaceAll(work, '<session>').slice(0, 180))
            p.failed = true
          }
          if (command === '/game/finished') send(p, 'cleanup_and_quit')
        })
        configure(p, { ...setup, mapPath: p.index ? guest.mapPath : setup.mapPath }, credentials[p.index])
      })
      const port = p.server.address().port
      p.process = await client.launch({ ...binaries, currentDir: install, dllFunc: 'OnInject',
        args: '"' + binaries.appPath + '" ' + p.key + ' ' + port + ' "' + p.dir + '" -launch -log-name=pair',
        logCallback: () => {} })
      p.exit = client.waitForExit(p.process).then(code => { p.code = code })
    }
    if (supervised) process.send('launched')
    let last, live = false, loaded = false
    function finish() {
      const evidence = checkRun(id, test, goal, peers)
      const relevant = ([kind, data]) => kind === 'DIALOG' ||
        (kind === 'STATE' ? JSON.parse(data).frame : Number(data.split(' ')[0])) <= evidence.frame
      for (const p of peers) {
        if (JSON.stringify(p.mapping) !== JSON.stringify([p.index, expected])) throw Error('Incorrect live roster')
        for (let f = 0; f <= evidence.frame; f += 240) {
          if (p.liveSamples.get(f) !== p.checkpoints.get(f)) throw Error('Live sample differs at ' + f)
        }
        if (JSON.stringify(p.observations.filter(relevant)) !== JSON.stringify(p.channel.filter(relevant))) {
          throw Error('The launcher received a different trigger history')
        }
      }
      if (views) {
        onViews(peers.map(p => {
          const log = readFileSync(join(p.dir, 'logs', 'pair.0.log'), 'utf8')
          const frames = [...log.matchAll(/SC1_COOP_VIEW (\d+) (\d+) (\d+) (\d+) (\d+)\r?\n/g)]
            .map(m => m.slice(1).map(Number))
          return { frames, scenario: p.scenario, observations: p.observations, proofs: p.proofs,
            dialog: p.dialog, result: p.result, checkpoints: [...p.checkpoints] }
        }), evidence)
      }
      if (process.env.COOP_CAPTURE === '1') {
        // Keep just enough information to rerun the assertions on an
        // interrupted sweep. Never include credentials, paths or user logs.
        const traces = peers.map(({ observations, proofs, dialog, result, checkpoints }) =>
          ({ observations, proofs, dialog, result, checkpoints: [...checkpoints] }))
        console.log('CAPTURE', JSON.stringify({ scenario: peers[0].scenario, traces }))
      }
      console.log('PASS', JSON.stringify(evidence))
      return evidence
    }
    const story = test === 'relief' || test?.startsWith('story-')
    // Keep long cutscenes and the boarding sequence intact. Short journeys
    // can report a missed objective shortly after the last scheduled step.
    const stopAt = story ? ({
      P01: 235, BP01: 215, P05: 180, Z01: 265, Z02: 250, P09: 200, P07: 290, Z06: 245,
      BZ07: 245, BT07: 850, BT02: 900, BT08: 720, BZbonus: 700,
    }[id] ?? 450) : 210
    const full = ['full-clock', 'story-vigil', 'story-garrison', 'idle'].includes(test)
    const limit = full ? 2700 : test ? stopAt + 120 : 180 + goal / 12
    for (let i = 0; i < limit; ++i) {
      await sleep(1000)
      if (cancelled) throw Error('Cancelled')
      for (const p of peers) send(p, 'debugControl', { type: 'queryState' })
      const states = peers.map(inspect)
      if (supervised && !loaded && states.every(s => s.loop && s.connected && s.started)) {
        loaded = true
        process.send('loaded')
      }
      const status = JSON.stringify(states)
      if (last !== status && process.env.COOP_VERBOSE === '1') console.log(status)
      last = status
      if (peers.some(p => p.code !== undefined || p.failed) || states.some(s => s.error)) break
      const ready = states.every((s, index) => s.initialized && s.connected && s.local === index && s.started && s.loop && s.link &&
        String(s.mapped) === String(expected) && s.roster?.length === 2 &&
        new Set(s.roster.map(r => r[0])).size === 2 &&
        s.roster.every(([slot, user, storm, required]) => users[slot]?.id === user && storm === slot && required))
      let complete = true
      for (let frame = 0; frame <= goal; frame += 240) {
        const [a, b] = peers.map(p => p.checkpoints.get(frame))
        if (a && b && a !== b) throw Error('Simulation mismatch at frame ' + frame)
        if (!a || !b) complete = false
      }
      if (ready && complete && peers.every(p => p.observations.length)) live = true
      if (test && !full && peers[0].proofs.length &&
          states.every(s => s.frame >= 16 * stopAt && !s.dialog)) break
      if (test && peers.every(p => p.dialog && p.result && p.channel.some(([k]) => k === 'DIALOG'))) {
        if (!live) throw Error('Game ended before the required samples')
        console.log('Observed', id, test, peers.map(p => [p.dialog, p.result]))
        return finish()
      }
      if (!test && live && peers.every(p => p.liveSamples.has(goal) &&
          [p.channel, p.observations].every(rows => rows.some(([k,v]) => k === 'STATE' && JSON.parse(v).frame === goal)))) {
        return finish()
      }
    }
    if (!live) throw Error('Two-client startup did not pass')
    // A stalled mission after the two games synchronized needs a different
    // diagnosis from a lobby that never started. Show both clients and keep
    // the game log, trigger text and player details out of the summary.
    const progress = peers.map(p => {
      const { states, triggers } = observed(id, p.observations)
      const done = new Set(triggers.filter(t => !t.row && t.action === 64).map(t => t.signature))
      const pending = p.proofs.find(([, key]) => !done.has(key))
      const entry = triggers.findLast(t => t.row)
      return ['client ' + (p.index + 1), 'frame ' + (states.at(-1)?.frame ?? '?'),
        pending ? 'waiting for ' + pending[0] : test ? 'waiting for result' : 'waiting for opening sample',
        entry && 'last record ' + entry.row.record + ' at ' + entry.frame,
        p.dialog && 'dialog ' + p.dialog, inspect(p).error].filter(Boolean).join(', ')
    })
    throw Error('Incomplete run after sync. ' + progress.join(' / '))
  } finally {
    for (const p of peers) send(p, 'quit')
    const stopped = await Promise.allSettled(peers.map(async p => {
      const waiting = ms => Promise.race([p.exit.then(() => false), sleep(ms, true, { ref: false })])
      try {
        if (p.process && await waiting(10000)) {
          // The process may be finishing between the timeout and the call.
          // Only a confirmed exit counts as successful cleanup.
          let problem
          try { if (p.code === undefined) client.terminate(p.process) } catch (error) { problem = error }
          if (await waiting(60000)) {
            throw problem ?? Error('Timed out waiting for a diagnostic client to exit')
          }
        }
      } finally {
        p.ws?.terminate()
        p.server?.close()
      }
    }))
    relay?.stdin.end()
    const failed = stopped.find(s => s.status === 'rejected')
    if (failed) throw failed.reason
    rmSync(work, { recursive: true, force: true, maxRetries: 4 })
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
    if (supervised) process.off('disconnect', stop)
  }
}

if (import.meta.main) run(process.argv[2] ?? 'T02', process.argv[3] ?? 'x86_64',
  Number(process.argv[4] ?? 480), process.argv[5]).catch(error => {
  console.error(error.message)
  process.exitCode = 1
  setTimeout(() => process.exit(1), 3000).unref()
})
