// Local stdin/stdout interface for the Windows desktop launcher.
// Credentials never go to a command line or a campaign database.
import { execFileSync } from 'node:child_process'
import { createHash, randomInt, randomUUID } from 'node:crypto'
import { appendFileSync, createReadStream, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { maps } from '../windows/results.mjs'
import { approveClient, campaignCode, checkClient, customOptions, openCampaign } from '../custom/player.mjs'
import { luaCapabilities, supportsScript } from '../custom/lua.mjs'
import { openPack } from '../custom/pack.mjs'
import { NativeStore, request, setup } from './native.mjs'
import { checkInstall, play } from './game.mjs'
import { hubObjectives, playableDigest, sha256 } from './mission.mjs'
import { valuesHash } from './values.mjs'
import { Session } from './session.mjs'
import { desktopUpdates } from './update.mjs'
import { Library, missionPreview } from './library.mjs'
import { invitation } from './room.mjs'
import { connectionLog } from './diagnostics.mjs'

const root = resolve(import.meta.dirname, '..')
const bin = join(root, 'bin')
const require = createRequire(import.meta.url)
const luaClient = 'bin/lua/shieldbattery_64.dll'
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
  'bin/sc1-coop-route.exe', 'bin/coop-desktop.exe', 'runtime/native.mjs', 'runtime/game.mjs', 'runtime/mission.mjs',
  'runtime/room.mjs', 'runtime/network.mjs', 'runtime/session.mjs', 'runtime/sharing.mjs', 'runtime/values.mjs',
  'runtime/diagnostics.mjs', 'windows/results.mjs',
  'bin/coop-inspect.exe', 'custom/player.mjs', 'custom/pack.mjs', 'custom/scenario.mjs', 'custom/mod.mjs', 'custom/rules.mjs',
  'custom/client.mjs',
  'route/maps.tsv', 'route/bridge.tsv', 'route/records.tsv', 'route/events.tsv', 'route/views.tsv', 'route/difficulty.tsv',
  'lib/broodmap/pkg/broodmap_wasm_bg.wasm',
]

export async function verifyPlayerBuild() {
  const bytes = readFileSync(join(root, 'build.json'))
  const manifest = JSON.parse(bytes)
  // The Lua client is optional on older bases. Bind its hash to scripted
  // games at selection time so a change does not split ordinary rooms.
  const entries = Object.entries(manifest)
  if (Object.hasOwn(manifest, luaClient) && !/^[a-f0-9]{64}$/.test(manifest[luaClient])) {
    throw Error('Invalid Lua client in the launcher manifest.')
  }
  if (![...common, 'evidence/identity.json', 'Campaign Co-op.exe', 'runtime/launcher.mjs',
    'custom/lua.mjs', 'runtime/library.mjs', 'bin/coop-map.exe', 'bin/node.exe'].every(name => /^[a-f0-9]{64}$/.test(manifest[name]))) {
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
  let release
  if (Object.hasOwn(manifest, 'release.txt')) {
    release = readFileSync(join(root, 'release.txt'), 'utf8').trim()
    if (!/^v[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?$/.test(release)) {
      throw Error('Invalid release tag in the launcher manifest.')
    }
  }
  return { version: sha256(bytes), multiplayer, preview: Object.hasOwn(manifest, 'custom/preview.txt'), release }
}

export async function verifyPackage() {
  return (await verifyPlayerBuild()).version
}

export function localRuntime() {
  const manifest = JSON.parse(readFileSync(join(root, 'build.json')))
  return {
    protocol: require(join(root, 'lib', 'ws')),
    client: require(join(root, 'lib', 'stimpack')),
    reader: require(join(root, 'lib', 'broodmap')),
    relay: join(bin, 'coop-loopback.exe'),
    planner: join(bin, 'sc1-coop-route.exe'),
    helper: join(bin, 'coop-map.exe'),
    inspector: join(bin, 'coop-inspect.exe'),
    desktop: join(bin, 'coop-desktop.exe'),
    assetsSupported: readFileSync(join(bin, 'shieldbattery_64.dll')).includes('SC1_MOD_ASSETS'),
    dllPath: join(bin, 'shieldbattery_64.dll'),
    manifest,
    capabilities: manifest[luaClient] && luaCapabilities(readFileSync(join(root, luaClient))),
  }
}

export async function verifyInputs(install, archive) {
  if (!install) throw Error('Open Game settings and choose Find StarCraft or Browse to select the game folder.')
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
  const { relay, protocol, desktop, planner, client, dllPath } = runtime
  return {
    store, protocol, relay, planner, multiplayer, work, emit, views: preferences.views !== false,
    load(id, folder, views, difficulty = 'regular') {
      return request(desktop, 'stage', { id, folder, source: archive, views, level: difficulty })
    },
    launch({ id, loaded, game, seed, ...args }) {
      if (loaded.digest !== playableDigest(id, loaded.views, loaded.difficulty)) throw Error('Mission changed before launch')
      const config = setup(desktop, id, loaded, game, seed)
      return play({ ...args, client, protocol, dllPath, install, preferences, setup: config, desktop,
        replayInfo: { difficulty: loaded.difficulty, mapSha256: loaded.digest } })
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
      const role = args.solo ? 'solo' : args.role === 0 ? 'host' : 'guest'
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

// A campaign gets a durable local attempt. A standalone scenario has no store.
export async function runSolo(options, signal, returnSignal, input = {}) {
  const folder = mkdtempSync(join(options.work, 'solo-'))
  const { store } = options
  let active, settled
  try {
    const saved = store && input.campaign ? store.current(input.campaign) : null
    const id = store ? saved?.mission ?? input.mission ?? 'C01' : 'C01'
    const level = store ? input.difficulty ?? saved?.difficulty ?? 'regular' : 'regular'
    const loaded = await options.load(id, folder, false, level)
    signal.throwIfAborted()
    const resume = saved && store.values && !input.restart && saved.difficulty === level ? store.recovery(saved) : null
    if (store) active = store.start(saved ?? store.create(id), 'solo', level, resume)
    function notify(type, fields, evidence) {
      if (type === 'checkpoint' && active) {
        store.checkpoint(active, fields, valuesHash(fields.values))
        return
      }
      if (type === 'soloResult' && active) {
        signal.throwIfAborted()
        settled = store.soloResult(active, evidence)
        fields = { ...fields, ...settled.decision, campaign: settled.next?.id }
        active = null
      }
      options.emit(type, fields)
    }
    options.emit('starting', { id, solo: true })
    const report = await options.launch({ id, loaded, folder, signal, returnSignal, role: 0, solo: true,
      game: active?.active ?? randomUUID(), seed: randomInt(2147483647), notify, values: active?.values, resume })
    return settled ?? report
  } finally {
    try {
      if (active) store.settle(active, { kind: 'HOLD' })
    } finally {
      options.capture?.(folder)
      rmSync(folder, { recursive: true, force: true, maxRetries: 4 })
    }
  }
}

function scriptEntry(source) {
  return source?.assets?.files?.find(f => f.key === 'scmod/script.json')
}

// Recheck the script entry and client identity after a download.
export function usesBundledLua(source, manifest, capabilities) {
  const client = source?.mod?.client
  if (client?.api !== 'snapshot-v1' || !/^[a-f0-9]{64}$/.test(client.sha256) ||
      !/^[a-f0-9]{64}$/.test(manifest[luaClient])) return false
  const entry = scriptEntry(source)
  return !!entry && (client.sha256 === manifest[luaClient] ||
    supportsScript(entry, capabilities, source.mod.campaignValues))
}

// Only local UI/kit commands reach this gate. An offer or a pack can specify
// a requirement, but cannot provide the developer's independent approval.
export function clientFile(input, source, manifest, capabilities) {
  const client = source?.mod?.client
  if (!client || input.pack !== source.digest) throw Error('Reopen the mod before approving its client.')
  if (input.bundledLua === true) {
    if (input.file !== undefined || input.trustSha256 !== undefined || !usesBundledLua(source, manifest, capabilities)) {
      throw Error('This pack does not match the included Lua client. Reopen it with the matching launcher.')
    }
    return join(root, luaClient)
  }
  if (input.bundledLua !== undefined || typeof input.file !== 'string' || !input.file ||
      typeof input.trustSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(input.trustSha256) ||
      input.trustSha256 !== client.sha256) {
    throw Error('Native extensions require a separately verified SHA-256 in Developer options.')
  }
  return input.file
}

// A different included client changes the co-op handshake, never the pack
// sent to a guest, its code or its save directory. Give only the player a
// local view pinned to the actual DLL for approval, staging and launch.
export function playSelection(source, multiplayer, included) {
  if (!included || source.mod.client.sha256 === included) return { pack: source, multiplayer }
  const client = { api: 'snapshot-v1', sha256: included }
  return {
    pack: { ...source, mod: { ...source.mod, client } },
    multiplayer: sha256(JSON.stringify(['bundled-lua-1', multiplayer, included])),
  }
}

function displayOptions(value) {
  if (!value) return
  const { size, fps, sounds, motion, countdown = false } = value
  if ([0, 1024, 1280, 1600].includes(size) && [60, 90, 120, 144].includes(fps) &&
      [sounds, motion, countdown].every(v => typeof v === 'boolean')) return { size, fps, sounds, motion, countdown }
}

async function main() {
  let closing = false
  const send = (type, fields) => {
    log(type, fields)
    if (!closing) process.stdout.write(JSON.stringify({ type, ...fields }) + '\n')
  }
  const { version, multiplayer, preview, release: releaseTag } = await verifyPlayerBuild()
  // A paired HD audit isolates launcher data while StarCraft retains the
  // player's normal Windows profile. No account files are copied or read.
  const profile = join(process.env.COOP_TEST_PROFILE ?? process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'),
    preview ? 'StarCraft Co-op Preview' : 'StarCraft Co-op')
  const work = join(profile, 'Sessions')
  mkdirSync(work, { recursive: true })
  const log = connectionLog(profile, version)
  log('opened')
  const updates = !preview && process.argv.includes('--desktop') && releaseTag
    ? desktopUpdates(releaseTag, profile, send) : undefined
  const runtime = localRuntime()
  const reference = new NativeStore(runtime.desktop, profile)
  const config = join(profile, 'settings.json')
  let settings = {}
  try {
    const previous = JSON.parse(readFileSync(config))
    if (typeof previous.install === 'string' && typeof previous.archive === 'string') settings = previous
  } catch {}
  const library = new Library(profile)
  settings.display = displayOptions(settings.display)
  let room, custom, chosen, returnedSave
  function approve(input) {
    const source = custom.pack
    const file = clientFile(input, source, runtime.manifest, runtime.capabilities)
    const selection = playSelection(source, multiplayer, input.bundledLua && runtime.manifest[luaClient])
    return { ...selection, bundledLua: input.bundledLua === true, approval: approveClient(selection.pack, input.pack, file) }
  }
  function checkSelection() {
    if (custom) checkClient(chosen?.pack ?? custom.pack, chosen?.approval)
  }
  let sequence = Promise.resolve()
  if (settings.custom && (!process.argv.includes('--home') || !library.entries.some(e => e.file === settings.custom))) {
    try {
      custom = openCampaign(settings.custom, runtime, profile)
      if (process.argv.includes('--home')) {
        library.remember(custom.pack, custom.store?.list() ?? [])
        custom.close()
        custom = undefined
      }
    }
    catch { delete settings.custom }
  }
  function home(changed = false, event = 'home', selected) {
    const store = custom?.store ?? reference
    const source = custom?.pack
    const mod = source?.mod
    const solo = mod?.mode === 'solo'
    const catalog = source?.maps ?? store.catalog
    const melee = solo && !!catalog.get('C01')?.regular?.melee
    const luaHash = runtime.manifest[luaClient]
    const bundledLua = chosen?.bundledLua ?? usesBundledLua(source, runtime.manifest, runtime.capabilities)
    const selection = chosen ?? playSelection(source, multiplayer, bundledLua && luaHash)
    const code = source ? campaignCode(selection.multiplayer, source) : multiplayer
    const warnings = source ? [...source.all.values()].flatMap(v => v.warnings.map(w => v.name + '  ' + w)) : []
    const campaigns = solo && !custom.store ? [] : store.list().filter(c => !c.completed).map(c => ({
      ...c, difficulty: catalog.get(c.mission)?.easy === null ? 'regular' : c.difficulty,
      // Compatible save copies start at attempt zero, just like unused rooms.
      // The original player binding distinguishes a copy. Keep that identity local.
      copied: source?.save && c.attempt === 0 && !!store.current(c.id).guest,
      objectives: solo && catalog.has(c.mission) ? hubObjectives(catalog, c.mission, c.won).slice(0, 300) : undefined
    }))
    if (source) library.remember(source, campaigns)
    const interfaces = solo ? [] : request(runtime.desktop, 'interfaces')
    send(event, { version: version.slice(0, 10), multiplayer: code.slice(0, 10), release: releaseTag,
      updates: !!updates, autoUpdates: settings.autoUpdates !== false, askBeforeLua: settings.askBeforeLua === true,
      interfaces, preview, solo, selected, campaigns, display: settings.display,
      recent: library.entries, adapter: library.preferred(interfaces),
      returnedSave: !changed && campaigns.find(c => c.id === returnedSave && c.attempt > 0)?.id || undefined,
      soloCampaign: solo && !!custom.store, hubs: [...catalog.values()].some(m => m.hub),
      migrations: custom?.store?.previews() ?? [], savePack: source?.save && source.digest,
      melee, opponents: melee ? catalog.get('C01').regular.opponents : undefined,
      modVersion: mod?.version, modId: mod?.id, assetCount: source?.assets?.files.length ?? 0,
      campaignValues: mod?.campaignValues === 1, valuesSupported: true, graphicsTest: true,
      luaHash, bundledLua, hasScript: !!scriptEntry(source),
      clientApi: mod?.client?.api, clientHash: mod?.client?.sha256, clientApproved: !!chosen,
      clientPack: mod?.client ? source.digest : undefined,
      units: mod?.rules?.units.length ?? 0, weapons: mod?.rules?.weapons.length ?? 0,
      minerals: mod?.rules?.resourceBonus?.minerals ?? 0, gas: mod?.rules?.resourceBonus?.gas ?? 0, hd: !!mod?.hd,
      custom: !!source, packName: source?.title, packCode: source?.digest.slice(0, 10),
      packFile: source?.input, warning: warnings.slice(0, 2).join(' '), changed,
      archive: settings.archive ?? '', install: settings.install ?? '',
      muted: Boolean((mod && settings.modAudio?.[source.digest]) ?? settings.muted),
      extendedZoom: settings.extendedZoom === true,
      views: settings.views !== false,
      missions: [...catalog.values()].map(m => ({ id: m.id, title: m.title, objectives: solo && hubObjectives(catalog, m.id).slice(0, 300), easyAvailable: m.easy !== null,
        races: m.regular?.races ?? [m.first_race, m.second_race], slots: m.regular?.slots ?? [Number(m.first_slot), Number(m.second_slot)] })) })
    returnedSave = undefined
  }
  const release = async () => {
    const previous = room
    room = null
    await previous?.close()
    if (previous?.role === 0 && previous.store === (custom?.store ?? reference)) returnedSave = previous.saved?.id
  }
  function preferences(input) {
    const source = custom?.pack
    if (!source?.mod) return { muted: Boolean(input.muted), views: input.views !== false }
    return { modAudio: { ...settings.modAudio, [source.digest]: Boolean(input.muted) } }
  }
  async function act(input) {
    const { action, round } = input
    // Discovery runs independently so even a stalled connection can't block play.
    if (action === 'cancelUpdate') return updates?.cancel()
    if (updates?.busy) return
    if (!room && action === 'checkUpdates') { void updates?.check(); return }
    if (!room && action === 'installUpdate') { void updates?.install(input.tag); return }
    if (action === 'leave') {
      await release()
      log('leave')
      home()
      return
    }
    if (action === 'difficulty') return room?.changeDifficulty?.(round, input.difficulty)
    if (action === 'ready') return room?.ready?.(round)
    if (action === 'recover') return room?.recover?.(input.check, input.resume)
    if (action === 'advance') return room?.advance?.(round)
    if (action === 'return') return room?.returnToRoom()
    if (action === 'download') return room?.download?.(input.pack)
    if (action === 'downloadClient') return room?.useDownload?.(input.pack, input)
    if (!room && action === 'preferences') {
      if (typeof input.muted !== 'boolean' || typeof input.views !== 'boolean') throw Error('Invalid game settings.')
      settings = { install: '', archive: '', ...settings, ...preferences(input) }
      if (input.display) {
        const display = displayOptions(input.display)
        if (!display) throw Error('Invalid display settings.')
        settings.display = display
      }
      if (typeof input.install === 'string') settings.install = input.install
      if (typeof input.askBeforeLua === 'boolean') settings.askBeforeLua = input.askBeforeLua
      if (typeof input.extendedZoom === 'boolean') settings.extendedZoom = input.extendedZoom
      if (updates && typeof input.autoUpdates === 'boolean') settings.autoUpdates = input.autoUpdates
      writeFileSync(config, JSON.stringify(settings))
      return
    }
    if (!room && action === 'forget') {
      library.entries = library.entries.filter(e => e.digest !== input.digest)
      library.save()
      if (!library.entries.some(e => e.file === settings.custom)) {
        delete settings.custom
        writeFileSync(config, JSON.stringify(settings))
      }
      return home()
    }
    if (!room && action === 'preview') {
      const { serial } = input
      try {
        if (!custom) await verifyInputs(input.install, input.archive)
        const result = missionPreview({ ...runtime, catalog: maps }, work, custom?.pack,
          input.archive, input.mission, input.difficulty)
        send('preview', { serial, ...result })
      } catch (error) { send('preview', { serial, message: error.message }) }
      return
    }
    if (!room && action === 'select') {
      send('checking', {})
      const next = input.file ? openCampaign(input.file, runtime, profile) : null
      if (input.digest && next?.pack.digest !== input.digest) {
        next?.close()
        throw Error('This project changed. Your old save is separate. Open the original version to resume, or open the edited project as a new game.')
      }
      custom?.close()
      custom = next
      chosen = undefined
      return home(true)
    }
    if (!room && action === 'migrate') {
      if (!custom?.pack.save || input.pack !== custom.pack.digest) throw Error('Reopen the updated campaign.')
      const copy = custom.store.importSave(input.source, input.id, input.revision)
      return home(false, 'home', copy.id)
    }
    if (!room && action === 'client') {
      if (!custom?.pack.mod?.client || input.pack !== custom.pack.digest) throw Error('Select a mod requiring a client.')
      chosen = input.file === '' && input.bundledLua === undefined && input.trustSha256 === undefined
        ? undefined : approve(input)
      return home()
    }
    if (room || !['host', 'join', 'check', 'solo'].includes(action)) return
    if (action === 'join') invitation(input.invite)
    const solo = custom?.pack.mod?.mode === 'solo'
    checkSelection()
    if (action !== 'check' && solo !== (action === 'solo')) throw Error('Select the matching game mode.')
    log(action)
    const { install, archive } = input
    const store = custom?.store ?? reference
    const requested = { ...settings, install, archive: archive ?? '', custom: custom?.pack.input, ...preferences(input) }
    async function verify() {
      send('checking', {})
      if (custom) {
        request(runtime.desktop, 'install', { path: install })
        const fresh = openPack(custom.pack.input, runtime.reader, runtime.inspector)
        try {
          if (fresh.digest !== custom.pack.digest) {
            throw Error('Pack changed. Reopen the custom map or mod.')
          }
        } finally { fresh.dispose?.() }
      } else await verifyInputs(install, archive)
      settings = requested
      writeFileSync(config, JSON.stringify(settings))
      if (custom) library.remember(custom.pack, custom.store?.list() ?? [])
      if (room) send('localVerified')
    }
    if (action === 'check') {
      await verify()
      return send('checked', { maps: custom?.pack.maps.size ?? store.catalog.size })
    }
    // Don't invite another player to a broken setup. Still verify again after
    // the handshake, since the source can change while the room is open.
    if (action === 'host') await verify()
    if (!solo) send('connecting', { guest: action === 'join' })
    const running = execFileSync(join(process.env.SystemRoot, 'System32', 'tasklist.exe'),
      ['/FI', 'IMAGENAME eq StarCraft.exe', '/NH'], { encoding: 'utf8', windowsHide: true })
    if (/\bStarCraft\.exe\b/i.test(running)) throw Error('Close StarCraft before starting another game.')
    // Respect ShieldBattery's local background-launch setting when running
    // paired desktop checks. A remote guest cannot change focus preferences.
    const prefs = { muted: Boolean(input.muted), views: requested.views,
      extendedZoom: settings.extendedZoom === true, background: process.env.SB_GAME_BACKGROUND === '1' }
    // Only a local playtest requests a graphics mode. Keep this outside
    // persisted settings, pack identity and all room messages.
    if (custom && ['classic', 'hd'].includes(input.testGraphics)) prefs.testHd = input.testGraphics === 'hd'
    if (Number.isInteger(input.width)) prefs.width = Math.max(640, Math.min(input.width - 96, 1600))
    if (Number.isInteger(input.height)) prefs.height = Math.max(480, Math.min(input.height - 128, 1000))
    const display = requested.display
    if ([1024, 1280, 1600].includes(display?.size)) {
      prefs.width = Math.min(prefs.width ?? 1600, display.size)
      prefs.height = Math.min(prefs.height ?? 1000, display.size * 5 / 8)
    }
    if ([60, 90, 120, 144].includes(display?.fps)) prefs.fps = display.fps
    const publish = (type, fields) => {
      if (type === 'briefing' && action === 'host' && input.ip !== '127.0.0.1' &&
          library.adapter?.ip !== input.ip) {
        library.adapter = { ip: input.ip, name: input.networkName }
        library.save()
      }
      if (type === 'complete' && action === 'host' && custom?.store) {
        try { library.remember(custom.pack, custom.store.list()) }
        catch { /* An optional history update must never interrupt settlement. */ }
      }
      send(type, fields)
    }
    const selection = { install, archive, preferences: prefs, multiplayer, store, work, emit: publish }
    function customGame() {
      const pack = chosen?.pack ?? custom.pack
      return customOptions(runtime, { ...selection, store: custom.store,
        multiplayer: chosen?.multiplayer ?? multiplayer, approval: chosen?.approval }, pack)
    }
    if (action === 'solo' && input.melee != null) selection.melee = input.melee
    const options = custom ? customGame() : sessionOptions(runtime, selection)
    const logged = withGameLogs(options, profile, version, log)
    if (solo) {
      await verify()
      const cancel = new AbortController()
      const exit = new AbortController()
      const job = runSolo(logged, cancel.signal, exit.signal, input)
      const attempt = room = {
        returnToRoom() { exit.abort() },
        async close() { cancel.abort(); await job.catch(() => {}) },
      }
      job.then(result => {
        if (room !== attempt) return
        room = null
        log('leave')
        home(false, 'home', result?.next?.id)
      }).catch(error => {
        if (room !== attempt) return
        room = null
        send('failure', { message: error.message, code: error.code })
      })
      return
    }
    const sharing = {
      base: multiplayer, profile, runtime,
      pack: action === 'host' && input.sharePack === true ? custom?.pack : undefined,
      select(path, offer) {
        const next = openCampaign(path, runtime, profile)
        if (!next.store || next.pack.digest !== offer.digest) {
          next.close()
          throw Error('The downloaded pack changed. Rejoin your friend.')
        }
        custom?.close()
        custom = next
        chosen = undefined
        requested.custom = next.pack.input
        // The Join form describes the previously selected project. Keep
        // the incoming pack's own mute setting, even when it is false.
        prefs.muted = Boolean((next.pack.mod && settings.modAudio?.[next.pack.digest]) ?? settings.muted)
        Object.assign(requested, preferences({ ...input, muted: prefs.muted }))
        home(true, 'downloaded')
      },
      activate(offer, grant) {
        if (!custom || custom.pack.digest !== offer.digest) throw Error('Different downloaded pack.')
        if (grant) chosen = approve(grant)
        checkSelection()
        // Refresh the displayed CO-OP code if the guest chose the original
        // native extension instead of the suggested included client.
        if (chosen && !chosen.bundledLua && usesBundledLua(custom.pack, runtime.manifest, runtime.capabilities)) {
          home(false, 'downloaded')
        }
        return withGameLogs(customGame(), profile, version, log)
      },
    }
    room = new Session({ ...logged, verify, sharing })
    if (action === 'host') await room.host(input.ip, input)
    else await room.join(input.invite)
  }

  const ui = createInterface({ input: process.stdin })
  // Closing the desktop window can break either pipe during a map read.
  // Let the session stop its own game and hold any unfinished checkpoint.
  process.stdout.on('error', () => ui.close())
  process.stdin.on('error', () => ui.close())
  // The .NET Framework's redirected StandardInput can emit a UTF-8
  // preamble before the window installs its own writer. Accept it once,
  // only at the start of this local pipe. Other JSON stays strict.
  let firstLine = true
  ui.on('line', line => {
    if (firstLine && line.charCodeAt(0) === 0xfeff) line = line.slice(1)
    firstLine = false
    sequence = sequence.then(() => { if (!closing) return act(JSON.parse(line)) }).catch(async error => {
      await release()
      send('failure', { message: error.message, code: error.code })
    })
  })
  ui.once('close', async () => {
    closing = true
    updates?.close()
    await sequence
    await release()
    log('closed')
    custom?.close()
    reference.close()
  })
  if (!process.argv.includes('--original')) updates?.startup()
  home()
  updates?.activated()
}

if (import.meta.main) main().catch(() => {
  process.stdout.write(JSON.stringify({ type: 'failure',
    message: 'Could not open this co-op build. Extract the entire ZIP to a new folder and try again.' }) + '\n')
  process.exitCode = 1
})
