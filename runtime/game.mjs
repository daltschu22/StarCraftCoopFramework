// One local StarCraft session. The room supplies the shared seed, match
// UUID, guest slot credentials and optional checked campaign values.
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { observed, outcome, parseTrigger } from '../windows/results.mjs'
import { roles, sha256, users } from './mission.mjs'
import { problem, setupFailure } from './diagnostics.mjs'
import { summary } from './native.mjs'
import { validateValues, valuesHash } from './values.mjs'

const root = resolve(import.meta.dirname, '..')
const identity = JSON.parse(readFileSync(join(root, 'evidence', 'identity.json')))

// Flush only pre-verdict rows. Both PCs hash every row in the same order,
// regardless of when the local dialog appears. The desktop validates every
// block and identifies the evidence that must survive until route selection.
export class MatchHistory {
  constructor(id, custom, desktop) {
    Object.assign(this, { id, custom, desktop })
    this.rows = []
    this.retained = []
    this.dialogs = []
    this.events = this.size = this.latest = 0
  }

  push(kind, value, state) {
    if (kind === 'DIALOG') {
      this.dialogs.push([kind, value])
      return
    }
    if (kind === 'STATE') {
      this.lastState = [kind, value]
      if (state.state.result.every(v => v === 2 || v === 3)) this.terminal = true
    }
    this.rows.push([kind, value])
    this.size += Buffer.byteLength(value) + 16
    if (!this.desktop || this.size < 2 * 1024 * 1024 || this.terminal) return
    const block = summary(this.desktop, this.id, this.rows, [], null, this.custom, true)
    this.prefix = sha256(JSON.stringify([this.prefix ?? 'history-v1', block.digest]))
    this.latest = Math.max(this.latest, block.latest)
    if (block.lastState != null) this.lastFlushedState = Math.max(this.lastFlushedState ?? 0, block.lastState)
    this.events += block.events
    for (const i of block.keep) this.retained.push(this.rows[i])
    this.rows = []
    this.size = 0
  }

  finish(result, samples, teamRole) {
    // Preserve the final draw if it landed at the very end of a block.
    if (!this.terminal && this.lastState && !this.rows.some(([kind]) => kind === 'STATE'))
      this.rows.push(this.lastState)
    const report = summarize(this.id, this.retained.concat(this.rows, this.dialogs), result, samples, this.custom, this.desktop, teamRole)
    if (this.prefix && report.trace !== 'unknown') {
      if (report.frame < this.latest || report.frame <= this.lastFlushedState) throw Error('Mission history extends beyond the result')
      report.events += this.events
      report.digest = sha256(JSON.stringify([this.prefix, report.digest]))
    }
    return report
  }
}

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
export function summarize(id, rows, result, samples, custom, desktop, teamRole) {
  const report = outcome(id, rows, result, custom, teamRole)
  if (report.trace === 'unknown') return report
  if (desktop) {
    const verified = summary(desktop, id, rows, samples, result, custom, false, teamRole)
    if (verified.trace !== report.trace || verified.frame !== report.frame ||
        verified.record !== report.record || verified.destination !== report.destination) {
      return { trace: 'unknown', reason: 'The game observations did not confirm the same result.' }
    }
    return verified
  }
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

function configure(send, role, setup, credentials, folder, preferences, assets) {
  const { muted = false, width = 1280, height = 800, x = 40, y = 40 } = preferences
  const fpsLimit = preferences.fps ?? 90
  const hd = preferences.testHd ?? (assets?.directory ? preferences.hd : preferences.hd || undefined)
  const settingsFilePath = join(folder, 'settings.json')
  writeFileSync(settingsFilePath, JSON.stringify({
    WindowMode: 0, MusicEnabled: !muted, SfxEnabled: !muted, HDPreferences: hd,
    FPSLimitEnabled: true, FPSLimit: fpsLimit, SoundInBackground: false,
  }))
  send('localUser', users[role])
  send('blockedUsers', [])
  send('serverConfig', { serverUrl: 'http://127.0.0.1:1' })
  send('settings', {
    local: { gameWinX: x, gameWinY: y, gameWinWidth: width, gameWinHeight: height,
      extendedZoom: preferences.extendedZoom === true,
      scenarioAssets: assets?.path && { path: assets.path, sha256: assets.sha256 } },
    scr: { displayMode: 0, musicOn: !muted, soundOn: !muted, selectedSkin: 'default',
      unitPortraits: assets?.directory && hd ? 2 : undefined,
      hdGraphicsOn: hd,
      showBonusSkins: false, fpsLimitOn: true, fpsLimit },
    settingsFilePath, language: 'en',
  })
  if (credentials) send('netcodeV2Setup', credentials)
  send('setupGame', setup)
}

async function slowExit(exit, ms) {
  return Promise.race([exit.then(() => false), wait(ms, true, { ref: false })])
}

// Setup comes from the staged CHK. Each mission starts a fresh game, so
// the built-in client can choose its storage before the first map read.
// Separately approved clients keep their own map support and limits.
export function largeMapRequest(map, { solo, arch = 'x86_64', separateClient, rollback }) {
  if (separateClient) return
  const { width, height, isEud } = map.mapData ?? {}
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 512)) {
    throw Error('The built-in client supports map dimensions up to 512 × 512.')
  }
  if (width <= 256 && height <= 256) return
  if ((!solo && rollback !== false) || arch !== 'x86_64' || isEud !== false) {
    throw Error('Experimental large maps require x64 solo or lockstep co-op without EUD.')
  }
  if (!/^[a-f0-9]{64}$/.test(map.hash)) throw Error('Missing staged large map hash.')
  return JSON.stringify({ width, height, hash: map.hash })
}

// Each worker starts one process at a time. Restore the environment even
// on startup errors so one mission cannot change the next one's layout.
async function launchGame(client, args, slots, background, directory, largeMap) {
  const values = { SB_COOP_ASSETS: directory, SB_COOP_SLOTS: slots?.length === 2 ? slots.join(',') : undefined,
    SB_SOLO_SLOT: slots?.length === 1 ? String(slots[0]) : undefined, SB_COOP_PROBE_ONLY: undefined,
    SB_COOP_PROBE: undefined, SB_GAME_BACKGROUND: background ? '1' : undefined, SB_COOP_LARGE_MAP: largeMap }
  const previous = {}
  const assign = (key, value) => {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  for (const [key, value] of Object.entries(values)) {
    previous[key] = process.env[key]
    assign(key, value)
  }
  try { return await client.launch(args) }
  finally { for (const [key, value] of Object.entries(previous)) assign(key, value) }
}

export function triggerChange(id, value, custom) {
  const change = parseTrigger(id, value, custom)
  if (change.row) return { frame: change.frame, role: change.role,
    record: Number(change.row.record), cursor: change.action }
}

export async function play({ client, protocol, dllPath, install, arch, folder, role, setup, replayInfo, separateClient = false,
  credentials, signal, returnSignal, custom, opening, preferences = {}, notify = () => {}, desktop, assets, solo = false }) {
  signal.throwIfAborted()
  const id = setup.map.id
  const appPath = checkInstall(install, arch)
  const largeMap = largeMapRequest(setup.map, {
    solo, arch, separateClient, rollback: credentials?.rollback,
  })
  const expected = solo ? [setup.host.playerId + 1] : roles(id, custom?.catalog)
  const soloBranch = solo && custom?.soloCampaign && custom.catalog.get(id).next === 'branch'
  const records = new Set()
  const teams = setup.gameType === 'topVBottom'
  let teamSlots
  if (solo ? (credentials || role !== 0 || setup.users.length !== 1 || setup.host.userId !== users[0].id) :
    (!credentials || setup.users.length !== 2)) throw Error('Invalid player setup for this game mode.')
  const token = randomUUID()
  const samples = [], history = new MatchHistory(id, custom, desktop)
  let proposal
  const from = setup.scenarioSaved === undefined ? undefined : valuesHash(opening ?? setup.scenarioSaved)
  const done = Promise.withResolvers()
  let ws, game, exit, result, report, timer, crashCheck, error, objectives
  let connected = false, mapped = false, started = false, playing = false, finished = false
  // Directory clients predate the snapshot handshake. Their files are
  // checked locally. Never report a game-side snapshot confirmation here.
  let assetsReady = !assets || !!assets.directory
  function send(command, payload) {
    if (ws?.readyState === 1) ws.send(JSON.stringify({ command, payload }))
  }
  const stop = message => {
    error ??= message instanceof Error ? message : Error(message)
    done.resolve()
  }
  const cancel = () => stop(solo ? 'Solo game closed.' : 'Session closed. The mission is available to retry.')
  const returnFromResult = () => {
    if (!report || finished) return
    finished = true
    send('quit')
    done.resolve()
  }
  const check = () => {
    if (assetsReady && connected && started && (solo || mapped && samples.length) && !playing) {
      clearTimeout(timer)
      playing = true
      notify('playing', { slots: expected })
    }
    if (solo && playing && result && !report) {
      report = { trace: 'solo' }
      const outcome = { result: result[0] ?? 0 }
      if (custom?.soloCampaign) notify('soloResult', outcome, { ...outcome, records: [...records], proposal })
      else notify('soloResult', outcome)
    } else if (!solo && playing && result && !report && history.dialogs.length &&
        (!teams || history.terminal || finished)) {
      // Top vs Bottom sends an individual defeat while the other commander
      // can still win. Keep checking sync while the eliminated player watches.
      // If they leave, preserve the ordinary hold for incomplete evidence.
      report = history.finish(result, samples, teams ? role : undefined)
      notify('result', report)
    }
  }
  function receive(data) {
    const { command, payload } = JSON.parse(data)
    if (command === '/game/networkStatus') {
      connected = payload.transport === (solo ? 'native' : 'netcodeV2') && !payload.error
      if (!connected) throw problem(solo ? 'GAME_SETUP' : 'RELAY_CONNECT')
      notify('gameNetwork', {})
    } else if (command === '/game/start') {
      started = true
      notify('gameStart', {})
    } else if (command === '/game/replaySaved' && started && assetsReady && replayInfo) {
      // The path comes from the game. Never open it, send it to the room or
      // use it as an output path. A missing replay must not affect a save.
      const path = payload?.path
      if (typeof path === 'string' && path.length <= 32767 &&
          /^[a-z]:[\\/][^:*?"<>|\x00-\x1f]+\.rep$/i.test(path) && !path.split(/[\\/]/).includes('..')) {
        try {
          // The game protocol hash also covers the filename extension.
          // For local comparisons use the verified digest of the staged file.
          const replay = { format: 1, path, mission: id, difficulty: replayInfo.difficulty,
            mode: solo ? 'solo' : 'coop', slots: expected, mapSha256: replayInfo.mapSha256,
            campaignSha256: replayInfo.campaignSha256, clientSha256: replayInfo.clientSha256,
            snapshotSha256: assets?.directory ? undefined : assets?.sha256, largeMap: !!largeMap }
          writeFileSync(join(folder, 'replay.json'), JSON.stringify(replay, null, 2) + '\n', { flag: 'wx' })
        } catch { /* Best effort local metadata. */ }
      }
    } else if (command === '/game/coop') {
      const [kind, value] = payload
      if (kind === 'ASSETS') {
        if (!assets?.path || value !== assets.sha256) throw problem('MOD_ASSETS')
        assetsReady = true
        notify('assets', {})
      } else if (kind === 'DATA' && assets?.directory) {
        notify('clientData', {})
      } else if (kind === 'LARGE_MAP_ERROR' && largeMap) {
        throw problem(value === 'REGIONS' ? 'MAP_REGIONS' : 'LARGE_MAP_INIT')
      } else if (kind === 'SCRIPT_CHECKPOINT') {
        const split = typeof value === 'string' ? value.indexOf(' ') : -1
        if (!from || proposal || result || split < 1 || !/^\d{1,10}$/.test(value.slice(0, split)))
          throw Error('Unexpected mission checkpoint.')
        notify('checkpoint', { frame: Number(value.slice(0, split)), values: validateValues(value.slice(split + 1)) })
      } else if (kind === 'SCRIPT_SAVED') {
        if (!from || proposal || result) throw Error('Unexpected campaign values from the game.')
        proposal = { from, values: validateValues(value) }
      } else if (solo) {
        if (soloBranch && kind === 'TRIG' && !result) {
          const event = parseTrigger(id, value, custom)
          if (event.role !== 0) throw Error('Unexpected solo trigger owner.')
          if (event.crossed) records.add(Number(event.row.record))
        }
        return
      }
      else if (kind === 'ROSTER') {
        const [index, players] = JSON.parse(value)
        // Top vs Bottom shuffles physical colors. Pin the ordered Storm
        // mapping in every shared sample, retaining logical host/guest roles.
        const valid = teams ? Array.isArray(players) && players.length === 2 &&
          players.every(p => Number.isInteger(p) && p >= 1 && p <= 8) && players[0] !== players[1]
          : JSON.stringify(players) === JSON.stringify(expected)
        if (index !== role || !valid || (teams && mapped)) {
          throw Error('The game assigned the wrong player slots')
        }
        if (teams) teamSlots = players
        mapped = true
        notify('slots', {})
      } else if (kind === 'SYNC') {
        const [frame, timer, hash] = value.split(' ')
        if (Number(frame) !== samples.length * 240 || !/^[a-f0-9]{16}$/.test(hash)) {
          throw Error('Incomplete simulation evidence at frame ' + frame)
        }
        if (teams && !teamSlots) throw Error('Missing melee roster')
        const stamp = teams ? sha256(JSON.stringify([teamSlots, hash])).slice(0, 16) : hash
        samples.push([Number(frame), timer, stamp])
        notify('sample', { frame: Number(frame), stamp: timer + '/' + stamp })
      } else if (['TRIG', 'DIALOG', 'STATE'].includes(kind)) {
        const state = kind === 'STATE' ? JSON.parse(value) : undefined
        if (teams && state && (!state.state.force.every(f => f === 1) ||
            !state.state.allies.every(a => a === 2) || !state.state.vision.every(Boolean))) {
          throw Error('The two melee commanders do not share a team and vision.')
        }
        history.push(kind, value, state)
        if (kind === 'TRIG') {
          const change = triggerChange(id, value, custom)
          if (change) notify('trigger', change)
        }
        if (kind === 'STATE') {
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
      result = setup.users.map(u => payload.results[u.id]?.result)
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
      configure(send, role, setup, credentials, folder, preferences, assets)
    })
    timer = setTimeout(() => stop(problem('GAME_TIMEOUT')), 120000)
    game = await launchGame(client, { appPath, dllPath, currentDir: install, dllFunc: 'OnInject',
      args: '"' + appPath + '" ' + token + ' ' + server.address().port + ' "' + folder + '" -launch -log-name=coop',
      logCallback: () => {} }, solo && !soloBranch ? undefined : expected, preferences.background, assets?.directory, largeMap)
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
    if (!assetsReady) throw problem('MOD_ASSETS')
    if (solo) {
      if (!playing || !finished) throw problem('GAME_EXIT')
      return { trace: 'solo' }
    }
    if (!report) throw Error('Missing the final co-op result')
    // Keep proposals off the UI pipe and out of diagnostic reports. The
    // room will hold an attempt if either final message is missing.
    return proposal ? { ...report, proposal } : report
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
