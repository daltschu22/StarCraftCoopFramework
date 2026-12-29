// One local StarCraft session. The only remote inputs are the shared seed,
// match UUID, and the guest's slot credentials from the private room.
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { observed, outcome } from '../windows/results.mjs'
import { roles, sha256, users } from './mission.mjs'
import { problem, setupFailure } from './diagnostics.mjs'

const root = resolve(import.meta.dirname, '..')
const identity = JSON.parse(readFileSync(join(root, 'evidence', 'identity.json')))

export function checkInstall(install, arch = 'x86_64') {
  if (!['x86_64', 'x86'].includes(arch)) throw Error('Choose a supported StarCraft version')
  const appPath = resolve(install, arch, 'StarCraft.exe')
  let fingerprint
  try { fingerprint = sha256(readFileSync(appPath)) } catch {
    throw Error('Select the StarCraft installation folder containing ' + arch + '\\StarCraft.exe')
  }
  if (fingerprint !== identity[arch].pe_sha) {
    throw Error('This build needs StarCraft 1.23.10.13515. Your game files were left unchanged.')
  }
  return appPath
}

// Compare the entire sequence at the end. Omit the local dialog and roster
// from the shared fingerprint. Their semantics are checked independently.
export function summarize(id, rows, result, samples, custom) {
  const report = outcome(id, rows, result, custom)
  if (report.trace === 'unknown') return report
  const { states, triggers } = observed(id, rows, custom)
  if (states.some(s => s.state.force[0] !== s.state.force[1])) {
    return { trace: 'unknown', reason: 'players assigned to different teams' }
  }
  const through = samples.filter(([frame]) => frame <= report.frame)
  if (through.length !== 1 + Math.floor(report.frame / 240) ||
      through.some(([frame], index) => index * 240 !== frame)) {
    return { trace: 'unknown', reason: 'missing simulation samples' }
  }
  const shared = rows.filter(([type, value]) =>
    type === 'STATE' ? JSON.parse(value).frame <= report.frame :
    type === 'TRIG' && Number(value.split(' ')[0]) <= report.frame)
  return { ...report, samples: through.length, events: triggers.filter(t => t.row && t.frame <= report.frame).length,
    digest: sha256(JSON.stringify([through, shared])) }
}

function configure(send, role, setup, credentials, folder, preferences) {
  const { muted = false, width = 1280, height = 800, x = 40, y = 40 } = preferences
  const settingsFilePath = join(folder, 'settings.json')
  writeFileSync(settingsFilePath, JSON.stringify({
    WindowMode: 0, MusicEnabled: !muted, SfxEnabled: !muted,
    FPSLimitEnabled: true, FPSLimit: muted ? 30 : 90, SoundInBackground: false,
  }))
  send('localUser', users[role])
  send('blockedUsers', [])
  send('serverConfig', { serverUrl: 'http://127.0.0.1:1' })
  send('settings', {
    local: { gameWinX: x, gameWinY: y, gameWinWidth: width, gameWinHeight: height },
    scr: { displayMode: 0, musicOn: !muted, soundOn: !muted, selectedSkin: 'default',
      showBonusSkins: false, fpsLimitOn: true, fpsLimit: muted ? 30 : 90 },
    settingsFilePath, language: 'en',
  })
  send('netcodeV2Setup', credentials)
  send('setupGame', setup)
}

async function slowExit(exit, ms) {
  return Promise.race([exit.then(() => false), wait(ms, true, { ref: false })])
}

export function triggerChange(id, value, custom) {
  const [change] = observed(id, [['TRIG', value]], custom).triggers
  if (change.row) return { frame: change.frame, role: change.role,
    record: Number(change.row.record), cursor: change.action }
}

export async function play({ client, protocol, dllPath, install, arch, folder, role, setup,
  credentials, signal, returnSignal, custom, preferences = {}, notify = () => {} }) {
  signal.throwIfAborted()
  const id = setup.map.id
  const appPath = checkInstall(install, arch)
  const expected = roles(id, custom?.catalog)
  const token = randomUUID()
  const samples = [], rows = []
  const done = Promise.withResolvers()
  let ws, game, exit, result, report, timer, crashCheck, error, objectives
  let connected = false, mapped = false, started = false, playing = false, finished = false
  function send(command, payload) {
    if (ws?.readyState === 1) ws.send(JSON.stringify({ command, payload }))
  }
  const stop = message => {
    error ??= message instanceof Error ? message : Error(message)
    done.resolve()
  }
  const cancel = () => stop('Session closed. The mission is available to retry.')
  const returnFromResult = () => {
    if (!report || finished) return
    finished = true
    send('quit')
    done.resolve()
  }
  const check = () => {
    if (mapped && connected && started && samples.length && !playing) {
      clearTimeout(timer)
      playing = true
      notify('playing', { slots: expected })
    }
    if (playing && result && !report && rows.some(r => r[0] === 'DIALOG')) {
      report = summarize(id, rows, result, samples, custom)
      notify('result', report)
    }
  }
  function receive(data) {
    const { command, payload } = JSON.parse(data)
    if (command === '/game/networkStatus') {
      connected = payload.transport === 'netcodeV2' && !payload.error
      if (!connected) throw problem('RELAY_CONNECT')
      notify('gameNetwork', {})
    } else if (command === '/game/start') {
      started = true
      notify('gameStart', {})
    } else if (command === '/game/coop') {
      const [kind, value] = payload
      if (kind === 'ROSTER') {
        const [index, players] = JSON.parse(value)
        if (index !== role || JSON.stringify(players) !== JSON.stringify(expected)) {
          throw Error('The game assigned the wrong player slots')
        }
        mapped = true
        notify('slots', {})
      } else if (kind === 'SYNC') {
        const [frame, timer, hash] = value.split(' ')
        if (Number(frame) !== samples.length * 240 || !/^[a-f0-9]{16}$/.test(hash)) {
          throw Error('Incomplete simulation evidence at frame ' + frame)
        }
        samples.push([Number(frame), timer, hash])
        notify('sample', { frame: Number(frame), stamp: timer + '/' + hash })
      } else if (['TRIG', 'DIALOG', 'STATE'].includes(kind)) {
        rows.push([kind, value])
        if (kind === 'TRIG') {
          const change = triggerChange(id, value, custom)
          if (change) notify('trigger', change)
        }
        if (kind === 'STATE') {
          const state = JSON.parse(value)
          if (state.state.drop.some(Boolean)) throw Error('A player dropped from the game')
          if (String(state.state.objectives) !== objectives) {
            objectives = String(state.state.objectives)
            notify('objectives', state.state.objectives)
          }
          if (state.frame % 240 === 0) notify('state', state)
        }
      }
    } else if (command === '/game/setupProgress' && payload.status?.extra) {
      throw setupFailure(payload.status.extra)
    } else if (command === '/game/result') {
      result = users.map(u => payload.results[u.id]?.result)
    } else if (command === '/game/finished') {
      finished = true
      send('cleanup_and_quit')
      done.resolve()
    }
    check()
  }
  mkdirSync(join(folder, 'logs'), { recursive: true })
  const server = new protocol.WebSocketServer({ host: '127.0.0.1', port: 0,
    verifyClient: ({ req }) => !ws && req.headers.origin === 'BROODWARS' && req.headers['x-game-id'] === token })
  try {
    await once(server, 'listening')
    signal.throwIfAborted()
    signal.addEventListener('abort', cancel, { once: true })
    returnSignal?.addEventListener('abort', returnFromResult)
    server.on('connection', socket => {
      ws = socket
      notify('gameSocket', {})
      ws.on('error', () => stop('Local game connection failed'))
      ws.on('close', () => { if (!finished) stop('Game closed before completing the mission') })
      ws.on('message', data => {
        try { receive(data) } catch (e) { stop(e) }
      })
      configure(send, role, setup, credentials, folder, preferences)
    })
    process.env.SB_COOP_SLOTS = expected.join(',')
    delete process.env.SB_COOP_PROBE_ONLY
    delete process.env.SB_COOP_PROBE
    if (preferences.background) process.env.SB_GAME_BACKGROUND = '1'
    else delete process.env.SB_GAME_BACKGROUND
    timer = setTimeout(() => stop(problem('GAME_TIMEOUT')), 120000)
    game = await client.launch({ appPath, dllPath, currentDir: install, dllFunc: 'OnInject',
      args: '"' + appPath + '" ' + token + ' ' + server.address().port + ' "' + folder + '" -launch -log-name=coop',
      logCallback: () => {} })
    notify('process', {})
    exit = client.waitForExit(game).then(code => {
      if (!finished) stop(problem('GAME_EXIT'))
      return code
    }, () => stop('Lost the local game process'))
    // A crash dialog can leave the process and socket open indefinitely.
    // Each attempt has its own folder. Never read or share the dump.
    const dump = join(folder, 'logs', 'latest_crash.dmp')
    crashCheck = setInterval(() => {
      if (!finished && existsSync(dump)) stop('StarCraft crashed. Resume the mission from the last checkpoint.')
    }, 2000)
    await done.promise
    if (error) throw error
    if (!report) throw Error('Missing the final co-op result')
    return report
  } finally {
    clearTimeout(timer)
    clearInterval(crashCheck)
    signal.removeEventListener('abort', cancel)
    returnSignal?.removeEventListener('abort', returnFromResult)
    try {
      if (!finished) send('quit')
      if (game && exit && await slowExit(exit, 10000)) {
        // Terminate only the process we started. A concurrent normal exit
        // can cause the native function to fail, so verify via the handle.
        try { client.terminate(game) } catch {}
        if (await slowExit(exit, 60000)) throw Error('StarCraft is still closing')
      }
    } finally {
      ws?.terminate()
      server.close()
    }
  }
}
