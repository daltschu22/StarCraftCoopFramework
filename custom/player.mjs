import { join } from 'node:path'
import { CampaignStore } from '../runtime/checkpoint.mjs'
import { gameSetup, sha256 } from '../runtime/mission.mjs'
import { play } from '../runtime/game.mjs'
import { openPack, stageCustom } from './pack.mjs'

// Inputs are local data only. A map cannot supply a program, remote path,
// JS plugin, executable argument or a next mission outside this catalog.
export function customDecision(catalog, id, attempt, reports) {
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
  if (next === 'end') return { kind: 'END' }
  return catalog.has(next) ? { kind: 'NEXT', next } : hold('Unknown next mission')
}

export function openCampaign(input, runtime, profile) {
  const pack = openPack(input, runtime.reader, runtime.inspector)
  try {
    const store = new CampaignStore(join(profile, 'Custom', pack.digest), pack.maps)
    return {
      pack, store,
      close() {
        try { store.close() } finally { pack.dispose?.() }
      },
    }
  } catch (error) { pack.dispose?.(); throw error }
}

export function campaignCode(build, pack) {
  return sha256(JSON.stringify(['custom-1', build, pack.digest]))
}

export function customOptions(runtime, { install, preferences, multiplayer, store, work, emit }, pack) {
  const { protocol, client, dllPath, relay, reader } = runtime
  const catalog = pack.maps
  return {
    store, protocol, relay, work, emit, views: false, multiplayer: campaignCode(multiplayer, pack),
    planner: (id, attempt, reports) => customDecision(catalog, id, attempt, reports),
    load: (id, folder, views, difficulty) => stageCustom(catalog.get(id), folder, difficulty),
    launch({ id, game, seed, loaded, ...args }) {
      const variant = catalog.get(id)[loaded.difficulty]
      if (variant.hash !== loaded.digest) throw Error('Mission changed before launch.')
      const setup = gameSetup(id, loaded.file, reader, variant.hash, game, seed, catalog)
      const custom = { catalog, records: variant.records }
      return play({ ...args, client, protocol, dllPath, install, preferences, setup, custom })
    },
  }
}
