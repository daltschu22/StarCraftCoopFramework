// Local stdin/stdout interface for the Windows desktop launcher.
// Credentials never go to a command line or a campaign database.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, createReadStream, mkdirSync, mkdtempSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { maps } from '../windows/results.mjs'
import { campaignCode, customOptions, openCampaign } from '../custom/player.mjs'
import { CampaignStore } from './checkpoint.mjs'
import { checkInstall, play } from './game.mjs'
import { gameSetup, playableDigest, sha256, stage } from './mission.mjs'
import { interfaces } from './room.mjs'
import { Session } from './session.mjs'
import { connectionLog } from './diagnostics.mjs'

const root = resolve(import.meta.dirname, '..')
const bin = join(root, 'bin')
const require = createRequire(import.meta.url)
const pack = 'CoopCampaign_v1.2.3.35.zip'
const packHash = '977e0364b308d15e4b213a360f4a59dadd8552799a814d85f75e9d4a921e2953'

async function digest(file) {
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(file, { highWaterMark: 1024 * 1024 })) hash.update(bytes)
  return hash.digest('hex')
}

// A launcher refresh or a new guide must not strand the other commander.
// These inputs determine the simulation, transport, route and result rules.
// Each staged map and briefing is additionally checked in the ready exchange.
const common = [
  'bin/shieldbattery_64.dll', 'bin/sb_init_64.dll', 'bin/coop-loopback.exe',
  'bin/sc1-coop-route.exe', 'runtime/game.mjs', 'runtime/mission.mjs',
  'runtime/room.mjs', 'runtime/network.mjs', 'runtime/session.mjs', 'runtime/diagnostics.mjs', 'windows/results.mjs',
  'bin/coop-inspect.exe', 'custom/player.mjs', 'custom/pack.mjs', 'custom/scenario.mjs',
  'route/maps.tsv', 'route/bridge.tsv', 'route/records.tsv', 'route/events.tsv', 'route/views.tsv', 'route/difficulty.tsv',
  'lib/broodmap/pkg/broodmap_wasm_bg.wasm',
]

export async function verifyPlayerBuild() {
  const bytes = readFileSync(join(root, 'build.json'))
  const manifest = JSON.parse(bytes)
  const entries = Object.entries(manifest)
  if (![...common, 'evidence/identity.json', 'Campaign Co-op.exe', 'runtime/launcher.mjs',
    'bin/coop-map.exe', 'bin/node.exe'].every(name => /^[a-f0-9]{64}$/.test(manifest[name]))) {
    throw Error('Incomplete co-op build')
  }
  for (const [path, hash] of entries) {
    const file = resolve(root, path)
    if (!file.startsWith(root + '\\') || await digest(file) !== hash) {
      throw Error('Damaged package. Extract the launcher again. File ' + path)
    }
  }
  const game = JSON.parse(readFileSync(join(root, 'evidence', 'identity.json'))).x86_64.pe_sha
  const multiplayer = sha256(JSON.stringify(['campaign-room-1', game, common.map(n => [n, manifest[n]])]))
  return { version: sha256(bytes), multiplayer, preview: Object.hasOwn(manifest, 'custom/preview.txt') }
}

export async function verifyPackage() {
  return (await verifyPlayerBuild()).version
}

export function localRuntime() {
  return {
    protocol: require(join(root, 'lib', 'ws')),
    client: require(join(root, 'lib', 'stimpack')),
    reader: require(join(root, 'lib', 'broodmap')),
    relay: join(bin, 'coop-loopback.exe'),
    planner: join(bin, 'sc1-coop-route.exe'),
    helper: join(bin, 'coop-map.exe'),
    inspector: join(bin, 'coop-inspect.exe'),
    dllPath: join(bin, 'shieldbattery_64.dll'),
  }
}

export async function verifyInputs(install, archive) {
  if (!install) throw Error('Choose your StarCraft folder or use Find files to look for it.')
  checkInstall(install)
  const wrong = 'Select ' + pack + ' with Choose map ZIP, or use Installed maps to select the campaign folders.'
  if (!archive) throw Error(wrong)
  let info
  try {
    info = statSync(archive)
  } catch { throw Error('Cannot find the maps. Use Choose map ZIP or Installed maps to locate them again.') }
  if (info.isDirectory()) {
    // An existing installation can supply the same maps without another
    // download. Check the complete set before admitting a player. The
    // native reader checks the chosen file again on every mission load.
    for (const map of maps.values()) {
      const file = resolve(archive, map.relative_path)
      const top = resolve(archive)
      if (!file.startsWith(top.endsWith('\\') ? top : top + '\\')) throw Error('Unexpected campaign path')
      let sum
      try {
        const item = statSync(file)
        if (item.isFile() && item.size > 0 && item.size <= 64 * 1024 * 1024) sum = await digest(file)
      } catch {}
      if (sum !== map.map_sha256) {
        throw Error('Missing or different ' + map.id + '. Select the folder containing CoopCampaign and CoopCampaignbw, or the original v1.2.3.35 ZIP.')
      }
    }
    return
  }
  if (!info.isFile() || info.size !== 516918152) throw Error(wrong)
  const hash = await digest(archive).catch(() => { throw Error('Cannot read the campaign ZIP. Finish downloading it to a local folder and try again.') })
  if (hash !== packHash) throw Error('This ZIP differs from the verified campaign. Download ' + pack + ' again from ModDB.')
}

export function sessionOptions(runtime, { install, archive, preferences, multiplayer, store, work, emit }) {
  const { relay, protocol, reader, planner, helper, client, dllPath } = runtime
  return {
    store, protocol, relay, planner, multiplayer, work, emit, views: preferences.views !== false,
    async load(id, folder, views, difficulty = 'regular') {
      const voices = join(folder, difficulty === 'easy' ? 'easy' : 'map')
      const loaded = await stage(id, voices, archive, helper, false, views, difficulty)
      return { ...loaded, voices }
    },
    launch({ id, loaded, game, seed, ...args }) {
      if (loaded.digest !== playableDigest(id, loaded.views, loaded.difficulty)) throw Error('Mission changed before launch')
      const setup = gameSetup(id, loaded.file, reader, loaded.digest, game, seed)
      return play({ ...args, client, protocol, dllPath, install, preferences, setup })
    },
  }
}

// Give the native client a durable output directory from the start. The map,
// briefing and room files still live in the disposable mission directory.
export function withGameLogs(options, profile, version, log) {
  let output
  function record(text) {
    if (!output) return
    try {
      appendFileSync(join(output, 'launcher.log'), new Date().toISOString() + ' ' + text + '\r\n')
    } catch { /* Disk errors must not mask the original failure. */ }
  }
  return {
    ...options,
    async launch(args) {
      const role = args.role === 0 ? 'host' : 'guest'
      const mission = /^[A-Z]{1,2}\d{2,4}[a-z]?$/.test(args.id) ? args.id : 'game'
      const stamp = new Date().toISOString().replaceAll(':', '-')
      try {
        const root = join(profile, 'GameLogs')
        mkdirSync(root, { recursive: true })
        output = mkdtempSync(join(root, stamp + '-' + role + '-' + mission + '-'))
      } catch {
        try {
          appendFileSync(join(profile, 'connection.log'), new Date().toISOString() + ' Could not create GameLogs. Full game log unavailable.\r\n')
        } catch {}
        return options.launch(args)
      }
      record(version.slice(0, 10) + ' ' + role + ' ' + mission + ' ' + args.loaded.difficulty)
      try {
        return await options.launch({ ...args, folder: output })
      } catch (error) {
        record('Game error: ' + error.message)
        throw error
      }
    },
    emit(type, fields) {
      if (type === 'failure') record((fields.peer ? 'Peer' : 'Local') + ' failure: ' + fields.message)
      options.emit(type, fields)
    },
    capture(folder) {
      log.capture(output ?? folder)
      if (!output) return
      for (const name of ['settings.json', 'logs/latest_crash.dmp']) {
        try { unlinkSync(join(output, name)) } catch { /* Optional temporary files. */ }
      }
      output = undefined
    },
  }
}

async function main() {
  let closing = false
  const send = (type, fields) => {
    log(type, fields)
    if (!closing) process.stdout.write(JSON.stringify({ type, ...fields }) + '\n')
  }
  const { version, multiplayer, preview } = await verifyPlayerBuild()
  const profile = join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'),
    preview ? 'StarCraft Co-op Preview' : 'StarCraft Co-op')
  const work = join(profile, 'Sessions')
  mkdirSync(work, { recursive: true })
  const log = connectionLog(profile, version)
  log('opened')
  const reference = new CampaignStore(profile)
  const config = join(profile, 'settings.json')
  let settings = {}
  try {
    const previous = JSON.parse(readFileSync(config))
    if (typeof previous.install === 'string' && typeof previous.archive === 'string') settings = previous
  } catch {}
  let room, custom
  let sequence = Promise.resolve()
  const runtime = localRuntime()
  if (settings.custom) {
    try { custom = openCampaign(settings.custom, runtime, profile) }
    catch { delete settings.custom }
  }
  function home(changed = false) {
    const store = custom?.store ?? reference
    const source = custom?.pack
    const code = source ? campaignCode(multiplayer, source) : multiplayer
    const warnings = source ? [...source.all.values()].flatMap(v => v.warnings.map(w => v.name + '  ' + w)) : []
    send('home', { version: version.slice(0, 10), multiplayer: code.slice(0, 10), interfaces: interfaces(), preview,
      custom: !!source, packName: source?.title, packCode: source?.digest.slice(0, 10),
      packFile: source?.input, warning: warnings.slice(0, 2).join(' '), changed,
      archive: settings.archive ?? '', install: settings.install ?? '', muted: Boolean(settings.muted),
      views: settings.views !== false, campaigns: store.list().filter(c => !c.completed).map(c =>
        store.catalog.get(c.mission)?.easy === null ? { ...c, difficulty: 'regular' } : c),
      missions: [...store.catalog.values()].map(m => ({ id: m.id, title: m.title, easyAvailable: m.easy !== null,
        races: [m.first_race, m.second_race] })) })
  }
  const release = async () => {
    const previous = room
    room = null
    await previous?.close()
  }
  async function act(input) {
    const { action, round } = input
    if (action === 'leave') {
      await release()
      log('leave')
      home()
      return
    }
    if (action === 'difficulty') return room?.changeDifficulty(round, input.difficulty)
    if (action === 'ready') return room?.ready(round)
    if (action === 'advance') return room?.advance(round)
    if (action === 'return') return room?.returnToRoom()
    if (!room && action === 'preferences') {
      if (typeof input.muted !== 'boolean' || typeof input.views !== 'boolean') throw Error('Invalid game settings.')
      settings = { install: '', archive: '', ...settings, muted: input.muted, views: input.views }
      writeFileSync(config, JSON.stringify(settings))
      return
    }
    if (!room && action === 'select') {
      send('checking', {})
      const next = input.file ? openCampaign(input.file, runtime, profile) : null
      custom?.close()
      custom = next
      return home(true)
    }
    if (room || !['host', 'join', 'check'].includes(action)) return
    log(action)
    const { install, archive } = input
    const store = custom?.store ?? reference
    const requested = { install, archive: archive ?? '', custom: custom?.pack.input,
      muted: Boolean(input.muted), views: input.views !== false }
    async function verify() {
      send('checking', {})
      if (custom) {
        checkInstall(install)
        const fresh = openCampaign(custom.pack.input, runtime, profile)
        try {
          if (fresh.pack.digest !== custom.pack.digest) {
            throw Error('Campaign changed. Reopen the custom map or pack on both PCs.')
          }
        } finally { fresh.close() }
      } else await verifyInputs(install, archive)
      settings = requested
      writeFileSync(config, JSON.stringify(settings))
    }
    if (action === 'check') {
      await verify()
      return send('checked', { maps: store.catalog.size })
    }
    send('connecting', { guest: action === 'join' })
    const running = execFileSync(join(process.env.SystemRoot, 'System32', 'tasklist.exe'),
      ['/FI', 'IMAGENAME eq StarCraft.exe', '/NH'], { encoding: 'utf8', windowsHide: true })
    if (/\bStarCraft\.exe\b/i.test(running)) throw Error('Close StarCraft before opening the co-op room.')
    // Respect ShieldBattery's local background-launch setting when running
    // paired desktop checks. A remote guest cannot change focus preferences.
    const preferences = { muted: requested.muted, views: requested.views, background: process.env.SB_GAME_BACKGROUND === '1' }
    if (Number.isInteger(input.width)) preferences.width = Math.max(640, Math.min(input.width - 96, 1600))
    if (Number.isInteger(input.height)) preferences.height = Math.max(480, Math.min(input.height - 128, 1000))
    const selection = { install, archive, preferences, multiplayer, store, work, emit: send }
    const options = custom ? customOptions(runtime, selection, custom.pack) : sessionOptions(runtime, selection)
    room = new Session({ ...withGameLogs(options, profile, version, log), verify })
    if (action === 'host') await room.host(input.ip, input)
    else await room.join(input.invite)
  }

  const ui = createInterface({ input: process.stdin })
  // Closing the desktop window can break either pipe during a map read.
  // Let the session stop its own game and hold any unfinished checkpoint.
  process.stdout.on('error', () => ui.close())
  process.stdin.on('error', () => ui.close())
  ui.on('line', line => {
    sequence = sequence.then(() => { if (!closing) return act(JSON.parse(line)) }).catch(async error => {
      await release()
      send('failure', { message: error.message, code: error.code })
    })
  })
  ui.once('close', async () => {
    closing = true
    await sequence
    await release()
    log('closed')
    custom?.close()
    reference.close()
  })
  home()
}

if (import.meta.main) main().catch(() => {
  process.stdout.write(JSON.stringify({ type: 'failure',
    message: 'Could not open this co-op build. Extract the entire ZIP to a new folder and try again.' }) + '\n')
  process.exitCode = 1
})
