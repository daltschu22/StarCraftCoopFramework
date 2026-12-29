// Run the two sides of a real UMS lobby on this computer. Nothing listens off-host.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { dependency, install, launcher, verifyBuild } from './probe.mjs'
import { checkRun } from './checks.mjs'

const root = resolve(import.meta.dirname, '..')
const local = join(root, 'local')
const users = [{ id: 1001, name: 'PilotOne' }, { id: 1002, name: 'PilotTwo' }]
const host = '127.0.0.1'

function scenario(id, dir, reader, test) {
  const catalog = readFileSync(join(root, 'route', 'maps.tsv'), 'utf8').trim().split(/\r?\n/)
  const row = catalog.slice(1).map(line => line.split('\t')).find(row => row[0] === id)
  if (!row) throw Error('Unknown co-op map')
  const fixture = test && JSON.parse(execFileSync('python',
    [join(root, 'windows', 'fixture.py'), id, test, dir], { windowsHide: true, encoding: 'utf8' }))
  if (test && (fixture.source !== row[6] || fixture.sha256 === row[6])) throw Error('Unverified fixture')
  const file = fixture?.path ?? execFileSync('python', ['-c', [
    'from session import prepare,PACK,MAPS',
    'from pathlib import Path',
    'import sys',
    'm = sys.argv[1]',
    'print(prepare(Path(sys.argv[2]),PACK,m,MAPS[m]["map_sha256"])[0])',
  ].join('\n'), id, dir], { cwd: join(root, 'route'), windowsHide: true, encoding: 'utf8',
    env: { ...process.env, PYTHONUTF8: '1' } }).trim()
  const bytes = readFileSync(file)
  if (createHash('sha256').update(bytes).digest('hex') !== (fixture?.sha256 ?? row[6])) throw Error('Different map bytes')
  const summary = JSON.parse(reader.summarizeMapJson(bytes, '{}'))
  const slots = []
  const forces = Array.from({ length: 4 }, () => ({ players: [] }))
  let player = 0
  for (const [i, p] of summary.players.entries()) {
    if (p.controller < 1 || p.controller > 7) continue
    const race = ['z', 't', 'p', 't', 't', 'any'][p.race] ?? 't'
    const human = p.controller === 6
    if (human && (Number(row[2 + player]) !== i + 1 || row[4 + player] !== race.toUpperCase())) {
      throw Error('Map player order or race differs from the campaign catalog')
    }
    slots.push({ id: 's' + i, playerId: i, typeId: p.controller, teamId: p.force + 1, race,
      type: human ? 'human' : 'umsComputer', userId: human ? users[player++].id : undefined })
    forces[p.force].players.push({ id: i, race })
  }
  if (player !== 2) throw Error('Expected two humans')
  const mapData = {
    height: summary.height, width: summary.width, tileset: summary.tileset,
    slots: slots.length, umsSlots: 2, umsForces: forces.filter(f => f.players.length),
    isEud: summary.usesEud,
  }
  const hash = createHash('sha256').update(file.slice(-3).toLowerCase()).update(bytes).digest('hex')
  return {
    map: { id, hash, name: row[9], description: '', mapData, imageVersion: 0 },
    name: 'Coop ' + id, mapPath: file, gameType: 'ums', slots, users, seed: 431953,
    host: slots.find(s => s.userId === users[0].id), turnRate: 24, gameId: randomUUID(),
  }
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
    local: { gameWinX: 20 + index * 660, gameWinY: 60, gameWinWidth: 640, gameWinHeight: 480 },
    scr: { displayMode: 0, musicOn: false, soundOn: false, selectedSkin: 'default',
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
    error: log.match(/Error handling message: Invalid ([a-zA-Z ]+)/)?.[1] ??
      log.match(/Panic at [\w\\/.]+?(\w+\.rs:\d+)/)?.[1],
  }
}

export async function run(id, arch, goal, test) {
  if (!Number.isSafeInteger(goal) || goal < 240 || goal > 14400 || goal % 240) throw Error('Expected a frame goal divisible by 240')
  if (/\bStarCraft\.exe\b/i.test(execFileSync('tasklist.exe', ['/FI', 'IMAGENAME eq StarCraft.exe', '/NH'],
    { encoding: 'utf8', windowsHide: true }))) throw Error('Close StarCraft before the paired check')
  const client = await launcher()
  const binaries = verifyBuild(arch)
  const reader = await dependency('@shieldbattery/broodmap', '0.3.0')
  const { WebSocketServer } = await dependency('ws', '8.22.0')
  const work = mkdtempSync(join(local, 'pair-'))
  const peers = users.map((user, index) => ({ index, dir: join(work, 'client' + index),
    key: randomUUID(), started: false, checkpoints: new Map(), observations: [] }))
  let relay
  let cancelled = false
  const stop = () => { cancelled = true }
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  try {
    const setup = scenario(id, peers[0].dir, reader, test)
    const guest = scenario(id, peers[1].dir, reader, test)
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
    let last, live = false
    for (let i = 0; i < (test ? 240 : 90 + goal / 12); ++i) {
      await sleep(1000)
      if (cancelled) throw Error('Cancelled')
      for (const p of peers) send(p, 'debugControl', { type: 'queryState' })
      const states = peers.map(inspect)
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
      if (test && peers.every(p => p.dialog && p.result)) {
        if (!live) throw Error('Game ended before the required samples')
        console.log('Observed', id, test, peers.map(p => [p.dialog, p.result]))
        const evidence = checkRun(id, test, goal, peers)
        console.log('PASS', JSON.stringify(evidence))
        return evidence
      }
      if (!test && live && peers.every(p => p.observations.some(([k,v]) => k === 'STATE' && JSON.parse(v).frame === goal))) {
        const evidence = checkRun(id, null, goal, peers)
        console.log('PASS', JSON.stringify(evidence))
        return evidence
      }
    }
    throw Error('Two-client startup did not pass')
  } finally {
    for (const p of peers) send(p, 'quit')
    await Promise.all(peers.map(async p => {
      if (p.process && await Promise.race([p.exit.then(() => false), sleep(3000).then(() => true)])) {
        if (p.code === undefined) client.terminate(p.process)
        await p.exit
      }
      p.ws?.terminate()
      p.server?.close()
    }))
    relay?.stdin.end()
    rmSync(work, { recursive: true, force: true, maxRetries: 4 })
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
  }
}

if (import.meta.main) run(process.argv[2] ?? 'T02', process.argv[3] ?? 'x86_64',
  Number(process.argv[4] ?? 480), process.argv[5]).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
