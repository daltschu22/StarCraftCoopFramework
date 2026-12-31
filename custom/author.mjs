// Optional authoring helpers. The player never loads edits or this module.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { constants, copyFileSync, existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join } from 'node:path'
import { sections, actions, readScenario, readText, inspect } from './scenario.mjs'
import { stageCustom } from './pack.mjs'

const digest = bytes => createHash('sha256').update(bytes).digest('hex')
function requireThat(ok, message) {
  if (!ok) throw Error(message)
}
function read(path, limit) {
  requireThat(/^[a-z]:\\/i.test(path) && !path.slice(2).includes(':'), 'Use a local path.')
  const stat = lstatSync(path)
  requireThat(stat.isFile() && stat.size > 0 && stat.size <= limit, 'Invalid or oversized authoring input.')
  return readFileSync(path)
}
function mapFile(path) {
  requireThat(/\.sc[mx]$/i.test(path), 'Select one SCM or SCX map.')
  return read(path, 64 * 1024 * 1024)
}
function fields(obj, keys) {
  requireThat(obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).every(k => keys.includes(k)), 'Expected an edit object using only ' + keys.join(', '))
}
function ids(list, count) {
  requireThat(Array.isArray(list) && new Set(list).size === list.length &&
    list.every(n => Number.isInteger(n) && n >= 1 && n <= count), 'Use distinct, one-based record numbers.')
  return list
}
function placements(bytes) {
  requireThat(bytes && bytes.length % 36 === 0 && bytes.length <= 36 * 4096, 'Expected ordinary unit placements.')
  return Array.from({ length: bytes.length / 36 }, (_, i) => bytes.subarray(i * 36, i * 36 + 36))
}

// Changing the owner of a trigger also changes the meaning of Current Player.
// Allow only terminal actions with global timer/switch or fixed player conditions.
function canShare(t) {
  if (t[2368] & 8) return false
  const active = [...actions(t)]
  if (active.length !== 1 || ![1, 2].includes(active[0].kind)) return false
  for (let pos = 0; pos < 320 && t[pos + 15]; pos += 20) {
    if (t[pos + 17] & 2) continue
    const kind = t[pos + 15]
    if ([1, 11, 12, 22].includes(kind)) continue
    if (![2, 3, 4, 5, 15, 21].includes(kind) || t.readUInt32LE(pos + 4) > 11) return false
  }
  return true
}

export function details(file, data) {
  const { parts, triggers } = sections(data)
  const owners = parts.get('OWNR')
  const units = placements(parts.get('UNIT'))
  return {
    sourceSha256: digest(mapFile(file)),
    inactive: [...(owners?.subarray(0, 8) ?? [])].flatMap((v, i) => v === 0 ? [i + 1] : []),
    units: units.map((u, i) => ({ record: i + 1, slot: u[16] + 1, type: u.readUInt16LE(8),
      x: u.readUInt16LE(4), y: u.readUInt16LE(6) })),
    endings: triggers.flatMap((t, i) => {
      if (t[2368] & 8) return []
      const results = [...actions(t)].flatMap(a => a.kind === 1 ? ['win'] : a.kind === 2 ? ['loss'] : [])
      return !results.length ? [] : [{ record: i + 1, results, simple: canShare(t),
        ownerIndices: [...t.subarray(2372, 2399)].flatMap((v, j) => v ? [j] : []) }]
    }),
  }
}

function compare(a, b) {
  const hashes = data => {
    const groups = new Map()
    sections(data, (name, bytes) => {
      if (!groups.has(name)) groups.set(name, [])
      groups.get(name).push(digest(bytes))
    })
    return groups
  }
  const left = hashes(a), right = hashes(b)
  const changedSections = [...new Set([...left.keys(), ...right.keys()])].filter(n =>
    String(left.get(n)) !== String(right.get(n)))
  const records = (oldRows, newRows) => Array.from({ length: Math.max(oldRows.length, newRows.length) },
    (_, i) => i).filter(i => !oldRows[i] || !newRows[i] || !oldRows[i].equals(newRows[i])).map(i => i + 1)
  const before = sections(a), after = sections(b)
  return { changedSections,
    changedUnits: records(placements(before.parts.get('UNIT')), placements(after.parts.get('UNIT'))),
    changedTriggers: records(before.triggers, after.triggers),
    changedBriefings: records(before.briefing, after.briefing) }
}

export function compareWith(before, data, reader, helper) {
  const hash = digest(mapFile(before))
  const source = readScenario(before, reader, helper)
  requireThat(source.data && data, 'Comparison requires two ordinary maps.')
  return { sourceSha256: hash, ...compare(source.data, data) }
}

// The source archive is also used to pin encounter recipes. Retain that
// identity separately from the exact bytes inspected after applying rules.
export function stagedScenario(map, difficulty, reader, helper) {
  const work = mkdtempSync(join(tmpdir(), 'coop-inspect-'))
  try {
    const { file } = stageCustom(map, work, difficulty)
    const { data } = readScenario(file, reader, helper)
    requireThat(data, 'Use an ordinary map without EUD triggers.')
    return data
  } finally { rmSync(work, { recursive: true, force: true, maxRetries: 3 }) }
}

export function mapLocations(data, names = false) {
  let area
  const { parts } = sections(data, (key, bytes) => {
    if (key === 'MRGN') area = bytes
  })
  if (!area) return []
  requireThat(area.length % 20 === 0 && area.length <= 255 * 20, 'Invalid map location table.')
  const text = readText(parts)
  return Array.from({ length: area.length / 20 }, (_, i) => {
    const p = i * 20
    return { left: area.readInt32LE(p), top: area.readInt32LE(p + 4),
      right: area.readInt32LE(p + 8), bottom: area.readInt32LE(p + 12), flags: area.readUInt16LE(p + 18),
      ...(names && { id: i + 1, name: text(area.readUInt16LE(p + 16)).slice(0, 160) || 'Location ' + (i + 1) }) }
  })
}

const conditionNames = ['None', 'Countdown Timer', 'Command', 'Bring', 'Accumulate', 'Kills',
  'Command the Most', 'Command the Most At', 'Most Kills', 'Highest Score', 'Most Resources',
  'Switch', 'Elapsed Time', 'Mission Briefing', 'Opponents', 'Deaths', 'Command the Least',
  'Command the Least At', 'Least Kills', 'Lowest Score', 'Least Resources', 'Score', 'Always', 'Never']
const actionNames = ['None', 'Victory', 'Defeat', 'Preserve Trigger', 'Wait', 'Pause Game', 'Unpause Game',
  'Transmission', 'Play WAV', 'Display Text', 'Center View', 'Create Unit with Properties',
  'Set Mission Objectives', 'Set Switch', 'Set Countdown Timer', 'Run AI Script', 'Run AI Script At',
  'Leaderboard Control', 'Leaderboard Control At', 'Leaderboard Resources', 'Leaderboard Kills',
  'Leaderboard Score', 'Kill Unit', 'Kill Unit At', 'Remove Unit', 'Remove Unit At', 'Set Resources',
  'Set Score', 'Minimap Ping', 'Talking Portrait', 'Mute Unit Speech', 'Unmute Unit Speech',
  'Leaderboard Computers', 'Leaderboard Goal Control', 'Leaderboard Goal Control At',
  'Leaderboard Goal Resources', 'Leaderboard Goal Kills', 'Leaderboard Goal Score', 'Move Location',
  'Move Unit', 'Leaderboard Greed', 'Set Next Scenario', 'Set Doodad State', 'Set Invincibility',
  'Create Unit', 'Set Deaths', 'Order', 'Comment', 'Give Units', 'Modify Unit HP', 'Modify Unit Energy',
  'Modify Unit Shields', 'Modify Unit Resources', 'Modify Unit Hangar Count', 'Pause Timer',
  'Unpause Timer', 'Draw', 'Set Alliance', 'Disable Debug Mode', 'Enable Debug Mode']
const actionAreas = new Set([7, 10, 11, 16, 18, 23, 25, 28, 34, 38, 39, 42, 43, 44, 46, 48, 49, 50, 51, 52, 53])

// One-based map records. Raw owner/condition/action codes stay distinct
// from the two human roles used in the live observer.
export function triggerReport(variant, record, data) {
  const { triggers } = sections(data)
  const locations = mapLocations(data, true)
  const referenced = new Set()
  function area(id) {
    if (!id) return
    if (locations[id - 1]) referenced.add(id)
    return locations[id - 1]?.name ?? 'Unknown location ' + id
  }
  const selected = record === undefined ? undefined : Number(record)
  requireThat(selected === undefined || Number.isInteger(selected) && selected >= 1 &&
    selected <= triggers.length, 'Choose an existing one-based trigger record.')
  const observed = new Set([...variant.records.values()].map(v => Number(v.record)))
  const list = []
  for (const [index, t] of triggers.entries()) {
    if (selected !== undefined && index + 1 !== selected) continue
    const conditions = [], ops = []
    for (let p = 0; p < 320 && t[p + 15]; p += 20) {
      conditions.push({ kind: t[p + 15], disabled: !!(t[p + 17] & 2), player: t.readUInt32LE(p + 4),
        unit: t.readUInt16LE(p + 12), comparison: t[p + 14], amount: t.readUInt32LE(p + 8),
        location: t.readUInt32LE(p), resource: t[p + 16] })
    }
    for (let p = 320; p < 2368 && t[p + 26]; p += 32) {
      ops.push({ kind: t[p + 26], disabled: !!(t[p + 28] & 2), player: t.readUInt32LE(p + 16),
        unit: t.readUInt16LE(p + 24), modifier: t[p + 27], value: t.readUInt32LE(p + 20),
        location: t.readUInt32LE(p), string: t.readUInt32LE(p + 4), time: t.readUInt32LE(p + 12) })
    }
    for (const c of conditions) {
      c.name = conditionNames[c.kind] ?? 'Condition ' + c.kind
      if ([3, 7, 17].includes(c.kind)) c.locationName = area(c.location)
      if (c.kind === 11) c.switch = c.resource + 1
    }
    for (const a of ops) {
      a.name = actionNames[a.kind] ?? 'Action ' + a.kind
      if (actionAreas.has(a.kind)) a.locationName = area(a.location)
      if ([38, 39, 46].includes(a.kind)) a.destinationName = area(a.value)
      if (a.kind === 13) a.switch = a.value + 1
    }
    list.push({ record: index + 1, disabled: !!(t[2368] & 8), tracked: observed.has(index + 1),
      conditionNames: conditions.map(c => c.name), actionNames: ops.map(a => a.name),
      locationIds: [...new Set([...conditions, ...ops].flatMap(op =>
        [op.locationName && op.location, op.destinationName && op.value]).filter(Boolean))],
      ownerIndices: [...t.subarray(2372, 2399)].flatMap((v, i) => v ? [i] : []),
      conditions: selected ? conditions : conditions.map(c => c.kind),
      actions: selected ? ops : ops.map(a => a.kind) })
  }
  return { sourceSha256: variant.hash, stagedSha256: variant.playHash,
    locations: locations.filter(r => referenced.has(r.id) || (!selected && (r.name !== 'Location ' + r.id ||
      r.left || r.top || r.right || r.bottom))), triggerCount: triggers.length, triggers: list }
}

// Change only a disposable map copy. Keep placement serials unique and
// leave every existing unit, trigger, branch and start location in place.
export function addUnits(input, rows) {
  const data = Buffer.from(input)
  const { parts } = sections(data)
  const dim = parts.get('DIM '), owners = parts.get('OWNR'), units = parts.get('UNIT')
  const existing = placements(units)
  requireThat(dim?.length === 4 && owners?.length === 12, 'Missing dimensions or player slots.')
  requireThat(Array.isArray(rows) && rows.length >= 1 && rows.length <= 64 && existing.length + rows.length <= 1700,
    'Use 1 to 64 additional units and at most 1700 placements.')
  const used = new Set(existing.map(u => u.readUInt32LE(0)))
  const added = Buffer.alloc(rows.length * 36)
  let serial = 1
  for (const [i, row] of rows.entries()) {
    fields(row, ['slot', 'type', 'x', 'y'])
    const { slot, type, x, y } = row
    requireThat([slot, type, x, y].every(Number.isInteger) && slot >= 1 && slot <= 8 &&
      [5, 6].includes(owners[slot - 1]) && type >= 0 && type < 176 &&
      x >= 0 && x < dim.readUInt16LE(0) * 32 && y >= 0 && y < dim.readUInt16LE(2) * 32,
    'Use active slots, unit IDs 0-175 and pixel coordinates inside the map.')
    while (used.has(serial)) serial++
    const at = i * 36
    added.writeUInt32LE(serial++, at)
    added.writeUInt16LE(x, at + 4)
    added.writeUInt16LE(y, at + 6)
    added.writeUInt16LE(type, at + 8)
    added[at + 16] = slot - 1
  }
  const offset = units.byteOffset - data.byteOffset
  data.writeUInt32LE(units.length + added.length, offset - 4)
  const end = offset + units.length
  return Buffer.concat([data.subarray(0, end), added, data.subarray(end)])
}

export function encounter(variant, recipeFile, output, reader, helper) {
  const recipe = JSON.parse(read(recipeFile, 65536).toString('utf8').replace(/^\uFEFF/, ''))
  fields(recipe, ['sourceSha256', 'units'])
  requireThat(recipe.sourceSha256 === variant.hash && digest(mapFile(variant.path)) === variant.hash,
    'Encounter map changed. Check the selected mission and difficulty.')
  const { data } = readScenario(variant.path, reader, helper)
  requireThat(data, 'Use an ordinary map without EUD triggers.')
  const revised = addUnits(data, recipe.units)
  const chk = output + '.chk'
  writeFileSync(chk, revised, { flag: 'wx' })
  execFileSync(join(dirname(helper), 'coop-edit-copy.exe'), [variant.path, chk, output],
    { timeout: 30000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  requireThat(readScenario(output, reader, helper).data?.equals(revised), 'Could not verify encounter placements.')
  return { sourceSha256: variant.hash, units: recipe.units, mapSha256: digest(mapFile(output)) }
}

function edit(original, recipe) {
  const data = Buffer.from(original)
  const { parts, triggers } = sections(data)
  const owners = parts.get('OWNR'), editor = parts.get('IOWN'), races = parts.get('SIDE'), forces = parts.get('FORC')
  const units = parts.get('UNIT'), rows = placements(units)
  requireThat(owners?.length === 12 && races?.length === 12 && forces?.length === 20,
    'Export complete player, force and race settings first.')
  const humans = [...owners.subarray(0, 8)].flatMap((v, i) => v === 6 ? [i] : [])
  const host = humans[0], team = forces[host]
  requireThat(team < 4 && humans.length === (recipe.guest ? 1 : 2),
    'Use two human slots or supply guest for a one-human map.')
  let start
  if (recipe.guest) {
    fields(recipe.guest, ['slot', 'race', 'takeUnits'])
    const { slot, race, takeUnits } = recipe.guest
    const guest = slot - 1
    requireThat(Number.isInteger(slot) && guest > host && guest < 8 && owners[guest] === 0 &&
      editor?.length === 12 && editor[guest] === 0 && rows.every(u => u[16] !== guest),
    'Choose an unused, higher-numbered guest slot with no placements.')
    requireThat(['Z', 'T', 'P'].includes(race), 'Specify guest race Z, T or P.')
    const chosen = ids(takeUnits, rows.length).map(n => rows[n - 1])
    requireThat(chosen.length > 0 && chosen.every(u => u[16] === host && u.readUInt16LE(8) < 176 &&
      !u.readUInt16LE(10) && !u.readUInt32LE(32)), 'Select unlinked units from the host army.')
    const marker = rows.find(u => u[16] === host && u.readUInt16LE(8) === 214)
    requireThat(marker && rows.length < 1700, 'Keep the original start and room for a guest start.')
    start = Buffer.from(marker)
    start.writeUInt32LE(1 + Math.max(...rows.map(u => u.readUInt32LE(0))), 0)
    chosen[0].copy(start, 4, 4, 8)
    start[16] = guest
    for (const u of chosen) u[16] = guest
    requireThat(rows.some(u => u[16] === host && u.readUInt16LE(8) < 176), 'Leave units for the host.')
    owners[guest] = editor[guest] = 6
    races[guest] = ['Z', 'T', 'P'].indexOf(race)
    humans.push(guest)
  }
  const guest = humans[1]
  requireThat([...owners.subarray(0, 8)].every((v, i) => !v || humans.includes(i) || forces[i] !== team),
    'The host force contains another active player. Review the alliance in the editor.')
  forces[guest] = team
  forces[16 + team] = (forces[16 + team] | 2) & ~1
  if (Object.hasOwn(recipe, 'sharedVision')) {
    requireThat(typeof recipe.sharedVision === 'boolean', 'sharedVision must be a boolean.')
    forces[16 + team] = (forces[16 + team] & ~8) | (recipe.sharedVision ? 8 : 0)
  }
  for (const n of ids(recipe.shareEndings ?? [], triggers.length)) {
    const t = triggers[n - 1]
    requireThat(canShare(t) && t[2372 + host] === 1 &&
      [...t.subarray(2372, 2399)].every((v, i) => !v || i === host),
    'Trigger ' + n + ' needs author review. Only simple host-only endings can be shared.')
    t[2372 + guest] = 1
  }
  if (!start) return data
  const offset = units.byteOffset - data.byteOffset
  data.writeUInt32LE(units.length + 36, offset - 4)
  return Buffer.concat([data.subarray(0, offset + units.length), start, data.subarray(offset + units.length)])
}

// Preview and export run the exact same rewrite, re-open and readiness checks.
export function adapt(input, recipeFile, output, reader, helper) {
  const ext = extname(input).toLowerCase()
  requireThat(!output || (/^[a-z]:\\/i.test(output) && !output.slice(2).includes(':') &&
    extname(output).toLowerCase() === ext && !existsSync(output)), 'Use a new local map name with the same extension.')
  const source = mapFile(input)
  const recipe = JSON.parse(read(recipeFile, 65536).toString('utf8').replace(/^\uFEFF/, ''))
  fields(recipe, ['sourceSha256', 'guest', 'sharedVision', 'shareEndings'])
  requireThat(recipe.sourceSha256 === digest(source), 'Source changed. Inspect it again before applying edits.')
  const work = mkdtempSync(join(tmpdir(), 'coop-edit-'))
  try {
    const from = join(work, 'source' + ext), to = join(work, 'copy' + ext), chk = join(work, 'map.chk')
    writeFileSync(from, source, { flag: 'wx' })
    const { data } = readScenario(from, reader, helper)
    requireThat(data, 'Use a standard map without EUD triggers.')
    const revised = edit(data, recipe)
    requireThat(!data.equals(revised), 'No edits needed. Use the existing map.')
    writeFileSync(chk, revised, { flag: 'wx' })
    execFileSync(join(dirname(helper), 'coop-edit-copy.exe'), [from, chk, to],
      { timeout: 30000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const review = {}
    const updated = readScenario(to, reader, helper)
    requireThat(updated.data?.equals(revised), 'Edited data changed while saving.')
    const map = inspect(to, reader, helper, review, updated)
    const missing = map.warnings.filter(w => w.includes('no active'))
    requireThat(!missing.length, missing.join(' ') + ' Review the mission endings in the editor.')
    const result = { preview: !output, output, sourceSha256: recipe.sourceSha256, mapSha256: digest(mapFile(to)),
      changes: compare(data, updated.data), ...review, warnings: map.warnings }
    result.reviewInGame.push('Test both players winning and losing, all scripted arrivals, force triggers and any transferred units.')
    requireThat(digest(mapFile(input)) === recipe.sourceSha256, 'The original changed during editing.')
    if (output) copyFileSync(to, output, constants.COPYFILE_EXCL)
    return result
  } finally { rmSync(work, { recursive: true, force: true, maxRetries: 3 }) }
}
