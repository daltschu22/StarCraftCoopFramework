// Explicitly build a solo test mod. The ordinary launcher and Lua capability
// checks are unchanged. Neither a replay path nor a turn command is sent.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { stagedScenario } from '../author.mjs'
import { initMod, openPack } from '../pack.mjs'
import { sections } from '../scenario.mjs'
import { scriptPack } from '../scripts.mjs'
import { check, fresh, sha } from './files.mjs'
import { verifiedRecording } from './index.mjs'

const permitted = new Set(['info', 'helpers', 'diagnostics', 'targeting', 'hud', 'world',
  'orders', 'soft-edits', 'nearby', 'switches'])
const adapter = join(import.meta.dirname, 'demo.lua')

// The recording only describes the opening setup. Reject mismatched physical
// unit placements, including a missing producer, before staging a demo.
function placements(raw) {
  check(raw && raw.length % 36 === 0, 'Expected ordinary UNIT placements.')
  const list = []
  for (let pos = 0; pos < raw.length; pos += 36) {
    const slot = raw[pos + 16] + 1, kind = raw.readUInt16LE(pos + 8)
    if (slot > 8 || kind === 214) continue
    list.push([slot, kind, raw.readUInt16LE(pos + 4), raw.readUInt16LE(pos + 6)])
  }
  return list.sort()
}

export function demoPlan(verified, variant, raw) {
  const { record, report, rehearse } = verified
  const info = report.info
  check(info.humans.length === 1 && variant.slots.length === 1 && !variant.melee &&
    info.humans[0] === variant.slots[0] && info.width === variant.width && info.height === variant.height &&
    info.mission === 'C01' && info.difficulty === 'regular' && !report.resumed,
  'Choose a fresh C01 Regular solo recording with the same human slot and map dimensions.')
  check(report.requires.every(cap => permitted.has(cap)) &&
    Object.keys(record.files).every(name => ['main.lua', 'config/script.json', 'field.json'].includes(name)),
  'Use a self-contained solo script without imports, saves, selections, external assets or native overrides.')
  const field = JSON.parse(record.files['field.json'] ?? '{}')
  check(Object.keys(field).every(k => ['units', 'resources', 'actions'].includes(k)) &&
    Array.isArray(field.actions) && field.actions.length >= 1 && field.actions.length <= 512 &&
    !report.actionsIgnored && report.actionsAccepted === field.actions.length &&
    report.unitEvents.length === report.unitEventCount && record.frames <= 14400,
  'Use initial units and banks plus 1–512 accepted button events over at most 14400 frames. No simulated changes.')
  const roster = (field.units ?? []).map(u => [u.slot, u.kind, u.x, u.y]).sort()
  check(isDeepStrictEqual(placements(raw), roster), 'Fixture unit types, owners or positions differ from this map.')

  const slot = info.humans[0]
  let delivered = -1, previous = -1
  const actions = field.actions.map(a => {
    check(a.slot === slot && Number.isInteger(a.id) && a.id > 0 && a.id <= 65535 &&
      Number.isInteger(a.frame) && a.frame > delivered && a.frame <= record.frames &&
      Number.isInteger(a.issued) && a.issued > previous && a.issued < a.frame && a.frame - a.issued <= 240 &&
      (a.x === undefined && a.y === undefined || Number.isInteger(a.x) && Number.isInteger(a.y) &&
        a.x >= 0 && a.y >= 0 && a.x < info.width && a.y < info.height && report.requires.includes('targeting')),
    'Only ordered, valid button deliveries by this solo player can be demonstrated.')
    delivered = a.frame
    previous = a.issued
    return { slot, id: a.id, frame: a.frame, issued: a.issued, x: a.x, y: a.y }
  })
  delete field.actions
  const schedule = { slot, width: info.width, height: info.height, last: record.frames, actions }
  const config = { requires: [...new Set([...report.requires, 'info', 'modules', 'hud', 'orders', 'diagnostics'])],
    sources: { scene: 'scene.lua' }, data: ['replay.json'] }
  // No Lua generation. The adapter is fixed, the original source is
  // byte-for-byte unchanged and the schedule is a separate JSON asset.
  const files = { 'main.lua': readFileSync(adapter, 'utf8'), 'config/script.json': JSON.stringify(config),
    'config/scene.lua': record.files['main.lua'], 'field.json': JSON.stringify(field),
    'data/replay.json': JSON.stringify(schedule) }
  const wrapped = rehearse(files)
  const deliveries = wrapped.notes.filter(n => n.text.startsWith('Replay input '))
  check(isDeepStrictEqual(deliveries, actions.map(a => ({ frame: a.frame, text: 'Replay input P' + slot + ' button ' + a.id }))) &&
    !wrapped.notes.some(n => n.text.startsWith('Replay stopped ')) &&
    wrapped.firstOverlay?.some(row => row.Text?.text.startsWith('SOLO REPLAY')) &&
    !wrapped.firstOverlay.some(row => row.Button), 'The replay adapter failed its solo rehearsal.')
  for (const key of ['unitEvents', 'unitEventCount', 'units', 'switches', 'counters']) {
    check(isDeepStrictEqual(wrapped[key], report[key]), 'Replay effects differ in ' + key + '.')
  }
  return { files, deliveries }
}

export async function demoPack(pack, output, options, reader, helper, describe) {
  check(options['--recording'], 'Specify --recording RECORD.json.')
  if (output) fresh(output, '.zip')
  const base = dirname(pack.input)
  const mission = pack.maps.get('C01')
  check(/\.sc[mx]$/i.test(pack.input) && pack.maps.size === 1 && mission?.regular.slots.length === 1 &&
    pack.mod?.mode === 'solo' && !mission.easy && !mission.regular.melee &&
    !['mod.json', 'campaign.json', 'bin/shieldbattery_64.dll'].some(name => existsSync(join(base, name))),
  'Select one independent solo Use Map Settings map outside any mod or campaign folder.')
  const verified = verifiedRecording(options['--recording'])
  const { parts } = sections(stagedScenario(mission, 'regular', reader, helper))
  const { files, deliveries } = demoPlan(verified, mission.regular, parts.get('UNIT'))
  const work = mkdtempSync(join(tmpdir(), 'scmod-demonstration-'))
  try {
    const project = join(work, 'project')
    initMod(pack, project, reader, helper)
    const manifest = join(project, 'mod.json')
    const mod = JSON.parse(readFileSync(manifest, 'utf8'))
    const data = join(project, 'assets', 'scmod', 'data')
    mkdirSync(data, { recursive: true })
    writeFileSync(join(data, 'replay.json'), files['data/replay.json'], { flag: 'wx' })
    writeFileSync(manifest, JSON.stringify({ ...mod, assets: true,
      title: 'Solo replay test ' + verified.sha256.slice(0, 10), id: 'demo-' + verified.sha256.slice(0, 16) }))
    const write = (name, key) => {
      const path = join(work, name)
      writeFileSync(path, files[key], { flag: 'wx' })
      return path
    }
    write('scene.lua', 'config/scene.lua')
    const args = { '--lua': write('demo.lua', 'main.lua'), '--config': write('config.json', 'config/script.json'),
      '--units': write('field.json', 'field.json'), '--frames': String(verified.record.frames) }
    const result = await scriptPack(openPack(project, reader, helper), output, args, reader, helper, describe)
    return { ...result, demo: { soloOnly: true, recordingSha256: verified.sha256,
      sourceSha256: sha(files['config/scene.lua']), deliveries, mapSha256: mission.regular.playHash } }
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 4 })
  }
}
