import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { NativeStore, setup } from '../runtime/native.mjs'
import { sha256 } from '../runtime/mission.mjs'
import { play } from '../runtime/game.mjs'
import { openPack, stageCustom } from './pack.mjs'
import { inspectClient } from './client.mjs'
import { scanAssets, snapshotAssets, stageDirectory, stageMissionAssets } from './mod.mjs'

// Inputs are local data only. A map cannot supply a program, remote path,
// JS plugin, executable argument or a next mission outside this catalog.
export function customDecision(catalog, id, attempt, reports, won = []) {
  const map = catalog.get(id)
  const hold = reason => ({ kind: 'HOLD', reason })
  if (!map || !Number.isSafeInteger(attempt) || attempt < 1 || reports.length !== 2) {
    return hold('Missing campaign attempt')
  }
  const [a, b] = reports
  if (!Number.isSafeInteger(a.frame) || a.frame < 0 || a.frame !== b.frame || a.trace !== b.trace ||
      !Number.isSafeInteger(a.samples) || a.samples !== Math.floor(a.frame / 240) + 1 || a.samples !== b.samples ||
      !Number.isSafeInteger(a.events) || a.events < 0 || a.events !== b.events ||
      !/^[0-9a-f]{64}$/.test(a.digest) || a.digest !== b.digest) return hold('Different results')
  if (a.trace === 'loss') return { kind: 'RETRY', next: id }
  let next = map.next
  if (next === 'branch') {
    next = map.targets.get(a.record)
    if (!next || a.record !== b.record || a.trace !== 'win,record:' + a.record ||
        next !== a.destination || next !== b.destination) return hold('Different or missing branch choices')
  } else if (a.trace !== 'win') return hold('Two confirmed wins required')
  const hub = catalog.get(next)?.hub
  if (hub && hub.requires.every(required => required === id || won.includes(required))) next = hub.then
  if (next === 'end') return { kind: 'END' }
  return catalog.has(next) ? { kind: 'NEXT', next } : hold('Unknown next mission')
}

export function openCampaign(input, runtime, profile) {
  const pack = openPack(input, runtime.reader, runtime.inspector)
  try {
    if (pack.assets && !pack.mod?.client && !runtime.assetsSupported) throw Error('This game client cannot load mod assets. Use a mod-capable player build.')
    const solo = pack.mod?.mode === 'solo'
    const store = solo && pack.mod.entry !== 'campaign.json' ? null : new NativeStore(runtime.desktop,
      join(profile, solo ? 'Solo' : 'Custom', pack.digest), pack.maps, pack.mod?.campaignValues === 1)
    if (pack.save) {
      store.bind(pack.save)
      // A guest must keep the same player identity across compatible updates,
      // including when the new ZIP was downloaded through the room.
      if (!solo) store.identity = new NativeStore(runtime.desktop, join(profile, 'Players', pack.save.family)).identity
    }
    return {
      pack, store,
      close() {
        try { store?.close() } finally { pack.dispose?.() }
      },
    }
  } catch (error) { pack.dispose?.(); throw error }
}

export function campaignCode(build, pack) {
  return sha256(JSON.stringify(['custom-1', build, pack.digest]))
}

// Approval lives only in the local launcher for this selection. Neither a
// remote player nor an author can put an approval or a file path in a pack.
export function approveClient(pack, digest, file) {
  const required = pack.mod?.client
  if (!required || digest !== pack.digest) throw Error('Reopen the mod before choosing its client.')
  const { client, bytes } = inspectClient(file)
  if (required.sha256 !== client.sha256 || required.api !== client.api) {
    throw Error('Client mismatch. Choose the exact build requested by this mod.')
  }
  return { digest, bytes }
}

export function checkClient(pack, approval) {
  if (pack.mod?.client && (approval?.digest !== pack.digest || sha256(approval.bytes) !== pack.mod.client.sha256)) {
    throw Error('Choose and approve the required game client before starting this mod.')
  }
}

function stageClient(runtime, pack, approval, folder) {
  if (!pack.mod?.client) return runtime.dllPath
  checkClient(pack, approval)
  const dir = mkdtempSync(join(folder, 'client-'))
  const path = join(dir, 'shieldbattery_64.dll')
  mkdirSync(join(dir, 'fonts'))
  for (const name of ['sb_init_64.dll', 'fonts/NotoSansKR-Hangul.ttf', 'fonts/NotoSansSC-GB2312.ttf']) {
    const bytes = readFileSync(join(dirname(runtime.dllPath), name))
    if (sha256(bytes) !== runtime.manifest['bin/' + name]) throw Error('Damaged game support files. Extract the launcher again.')
    writeFileSync(join(dir, name), bytes, { flag: 'wx' })
  }
  writeFileSync(path, approval.bytes, { flag: 'wx' })
  if (sha256(readFileSync(path)) !== pack.mod.client.sha256) throw Error('Staged game client changed.')
  return path
}

// Only a local solo attempt can change its lobby. Never change the map,
// shared catalog, on-disk settings or the agreed roster of a room.
export function soloLobby(config, { race, count, opponents }) {
  if (config.gameType !== 'melee' || config.users.length !== 1 || config.slots[0]?.type !== 'human' ||
      !config.slots.slice(1).every(s => s.type === 'computer') ||
      !Number.isInteger(count) || count < 1 || count > 7 || count >= config.slots.length ||
      !['z', 't', 'p'].includes(race) || !['*', 'z', 't', 'p'].includes(opponents)) {
    throw Error('Choose a valid race and opponent count for this solo melee map.')
  }
  const slots = config.slots.slice(0, count + 1).map((s, i) =>
    ({ ...s, race: i === 0 ? race : opponents === '*' ? s.race : opponents }))
  const mapData = { ...config.map.mapData, slots: slots.length }
  return { ...config, slots, host: slots[0], map: { ...config.map, mapData } }
}

export function customOptions(runtime, { install, preferences, multiplayer, store, work, emit, approval, melee }, pack) {
  const { protocol, client, relay, desktop } = runtime
  const catalog = pack.maps
  const solo = pack.mod?.mode === 'solo'
  const directory = pack.mod?.client?.api === 'directory-v1'
  let assets, mission
  return {
    store, protocol, relay, work, emit, views: false, multiplayer: campaignCode(multiplayer, pack),
    planner: (id, attempt, reports, won) => customDecision(catalog, id, attempt, reports, won),
    load(id, folder, views, difficulty) {
      checkClient(pack, approval)
      const variant = stageCustom(catalog.get(id), folder, difficulty)
      if (pack.assets && mission !== folder) {
        const replacements = catalog.get(id).resources
        const selection = replacements ? stageMissionAssets(replacements, folder) : pack.assets
        assets = directory ? stageDirectory(selection, folder) : snapshotAssets(selection, folder)
      }
      mission = folder
      return variant
    },
    launch({ id, game, seed, loaded, values, resume, ...args }) {
      const map = catalog.get(id)
      const variant = map[loaded.difficulty]
      if (variant.playHash !== loaded.digest || (pack.assets && !assets)) throw Error('Mission changed before launch.')
      const staged = setup(desktop, id, loaded, game, seed, map, solo)
      const config = melee === undefined ? staged : soloLobby(staged, melee)
      const mode = variant.melee ? (solo ? 'melee' : 'topVBottom') : 'ums'
      if (config.gameType !== mode) throw Error('Game mode differs from the staged map.')
      config.scenarioDifficulty = loaded.difficulty
      if (pack.mod?.campaignValues === 1) {
        if (typeof values !== 'string' || (solo && !store)) throw Error('This pack needs a campaign values launcher.')
        config.scenarioSaved = resume?.values ?? values
        config.scenarioResumed = !!resume
      }
      const custom = { catalog, records: variant.records, soloCampaign: solo && !!store }
      if (directory && scanAssets(assets.directory).sha256 !== assets.sha256) throw Error('Staged client assets changed.')
      const dllPath = stageClient(runtime, pack, approval, mission)
      const bundledLua = pack.mod?.client?.api === 'snapshot-v1' &&
        pack.mod.client.sha256 === runtime.manifest['bin/lua/shieldbattery_64.dll']
      return play({ ...args, opening: values, client, protocol, dllPath, install, setup: config, custom, desktop, assets, solo,
        replayInfo: { difficulty: loaded.difficulty, mapSha256: loaded.digest,
          campaignSha256: pack.digest, clientSha256: pack.mod?.client?.sha256 },
        separateClient: !!pack.mod?.client && !bundledLua,
        preferences: { ...preferences, hd: pack.mod?.hd } })
    },
  }
}
