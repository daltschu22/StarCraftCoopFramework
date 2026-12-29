// Local stdin/stdout interface for the Windows desktop launcher.
// Credentials never go to a command line or a campaign database.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { maps } from '../windows/results.mjs'
import { CampaignStore } from './checkpoint.mjs'
import { checkInstall, play } from './game.mjs'
import { gameSetup, playableDigest, sha256, stage } from './mission.mjs'
import { interfaces } from './room.mjs'
import { Session } from './session.mjs'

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
  'runtime/room.mjs', 'runtime/session.mjs', 'windows/results.mjs',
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
  return { version: sha256(bytes), multiplayer }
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
    dllPath: join(bin, 'shieldbattery_64.dll'),
  }
}

export async function verifyInputs(install, archive) {
  if (!install) throw Error('Choose your StarCraft folder or use Find files to look for it.')
  checkInstall(install)
  const wrong = 'Put ' + pack + ' beside the launcher and select Find files, or choose your installed maps with Folder.'
  if (!archive) throw Error(wrong)
  let info
  try {
    info = statSync(archive)
  } catch { throw Error('Cannot find the maps. Select ZIP or Folder to locate them again.') }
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

async function main() {
  let closing = false
  const send = (type, fields) => {
    if (!closing) process.stdout.write(JSON.stringify({ type, ...fields }) + '\n')
  }
  const profile = join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'StarCraft Co-op')
  const work = join(profile, 'Sessions')
  mkdirSync(work, { recursive: true })
  const store = new CampaignStore(profile)
  const config = join(profile, 'settings.json')
  let settings = {}
  try {
    const previous = JSON.parse(readFileSync(config))
    if (typeof previous.install === 'string' && typeof previous.archive === 'string') settings = previous
  } catch {}
  let room
  let sequence = Promise.resolve()
  const { version, multiplayer } = await verifyPlayerBuild()
  const runtime = localRuntime()
  function home() {
    send('home', { version: version.slice(0, 10), multiplayer: multiplayer.slice(0, 10), interfaces: interfaces(),
      archive: settings.archive ?? '', install: settings.install ?? '', muted: Boolean(settings.muted),
      views: settings.views !== false, campaigns: store.list().filter(c => !c.completed),
      missions: [...maps.values()].map(m => ({ id: m.id, title: m.title, races: [m.first_race, m.second_race] })) })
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
      home()
      return
    }
    if (action === 'difficulty') return room?.changeDifficulty(round, input.difficulty)
    if (action === 'ready') return room?.ready(round)
    if (action === 'advance') return room?.advance(round)
    if (action === 'return') return room?.returnToRoom()
    if (room || !['host', 'join', 'check'].includes(action)) return
    const { install, archive } = input
    send('checking', {})
    await verifyInputs(install, archive)
    settings = { install, archive, muted: Boolean(input.muted), views: input.views !== false }
    writeFileSync(config, JSON.stringify(settings))
    if (action === 'check') return send('checked', { maps: maps.size })
    const running = execFileSync(join(process.env.SystemRoot, 'System32', 'tasklist.exe'),
      ['/FI', 'IMAGENAME eq StarCraft.exe', '/NH'], { encoding: 'utf8', windowsHide: true })
    if (/\bStarCraft\.exe\b/i.test(running)) throw Error('Close StarCraft before opening the co-op room.')
    // Respect ShieldBattery's local background-launch setting when running
    // paired desktop checks. A remote guest cannot change focus preferences.
    const preferences = { muted: settings.muted, views: settings.views, background: process.env.SB_GAME_BACKGROUND === '1' }
    if (Number.isInteger(input.width)) preferences.width = Math.max(640, Math.min(input.width - 96, 1600))
    if (Number.isInteger(input.height)) preferences.height = Math.max(480, Math.min(input.height - 128, 1000))
    const options = sessionOptions(runtime, { install, archive, preferences, multiplayer, store, work, emit: send })
    room = new Session(options)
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
      send('failure', { message: error.message })
    })
  })
  ui.once('close', async () => {
    closing = true
    await sequence
    await release()
    store.close()
  })
  home()
}

if (import.meta.main) main().catch(() => {
  process.stdout.write(JSON.stringify({ type: 'failure',
    message: 'Could not open this co-op build. Extract the entire ZIP to a new folder and try again.' }) + '\n')
  process.exitCode = 1
})
