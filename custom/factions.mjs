// Project IDs never enter the game's fixed-width indexes. Resolve each army
// against its declared native chassis before writing a disposable UMS copy.
import { sections } from './scenario.mjs'
import { applyRules, readRules } from './rules.mjs'
import { editScenario, placeFormations } from './formations.mjs'

const check = (ok, message) => { if (!ok) throw Error(message) }
const natural = (id, min, max) => Number.isSafeInteger(id) && id >= min && id <= max
const label = value => typeof value === 'string' && /^[ -~]{1,48}$/.test(value) && value === value.trim()
function shape(row, fields) {
  check(row && typeof row === 'object' && !Array.isArray(row) &&
    Object.keys(row).every(key => fields.includes(key)), 'Unexpected or invalid faction field.')
}
function list(rows, max, name) {
  check(Array.isArray(rows) && rows.length && rows.length <= max, 'Invalid list of ' + name + '.')
  return rows
}

// Keep every prior string index, payload byte and shared offset. STR and
// STRx have different directory widths. Unit name references remain u16.
export function appendNames(table, width, names) {
  check([2, 4].includes(width) && table?.length >= width, 'Missing map strings.')
  const count = table.readUIntLE(0, width)
  const end = (count + 1) * width
  check(end <= table.length && count + names.length <= 65535, 'Map string directory is full or truncated.')
  const bytes = names.map(n => {
    check(label(n), 'Use 1 to 48 printable ASCII characters per unit name.')
    return Buffer.from(n + '\0', 'ascii')
  })
  const delta = bytes.length * width
  const length = table.length + delta + bytes.reduce((n, b) => n + b.length, 0)
  check(length <= (width === 2 ? 65535 : 32 * 1024 * 1024), 'Export as STRx or shorten the map strings.')
  const out = Buffer.alloc(length)
  out.writeUIntLE(count + names.length, 0, width)
  const last = table.lastIndexOf(0)
  for (let i = 1; i <= count; i++) {
    const old = table.readUIntLE(i * width, width)
    check(old === 0 || (old >= end && old <= last), 'Export a conventional uncompressed string table.')
    if (old) out.writeUIntLE(old + delta, i * width, width)
  }
  table.copy(out, end + delta, end)
  let cursor = table.length + delta
  for (const [i, b] of bytes.entries()) {
    out.writeUIntLE(cursor, end + i * width, width)
    cursor += b.copy(out, cursor)
  }
  return { table: out, first: count + 1 }
}

export function compileFactions(scenario, recipe) {
  const { data, summary } = scenario
  shape(recipe, ['sourceSha256', 'races', 'units', 'formations', 'extended'])
  check(summary.usesEud === false, 'Choose a standard UMS map without EUDs.')
  const { parts } = sections(data)
  const owners = parts.get('OWNR'), sides = parts.get('SIDE'), placed = parts.get('UNIT')
  check(!parts.has('SCMF') && owners?.length === 12 && sides?.length === 12 && placed && placed.length % 36 === 0,
    'Choose a UMS map with player assignments, sides and placements.')
  const units = new Map(), races = new Map(), players = new Map(), slots = new Set()
  const bindings = [], availability = [], stats = [], warnings = []
  for (const unit of list(recipe.units, 176, 'units')) {
    shape(unit, ['id', 'name', 'native', 'stats', 'replacePlaced'])
    check(natural(unit.id, 256, 65535) && !units.has(unit.id), 'Choose unique project unit IDs from 256 to 65535.')
    check(natural(unit.native, 0, 175) && !slots.has(unit.native), 'Each project unit needs a distinct native slot from 0 to 175.')
    check(label(unit.name) && [undefined, true, false].includes(unit.replacePlaced), 'Invalid unit name or placement policy.')
    const fields = ['hitPoints', 'shields', 'armor', 'buildTime', 'minerals', 'gas']
    shape(unit.stats, fields)
    check(fields.every(k => Object.hasOwn(unit.stats, k)), 'Supply all six stats for each new unit type.')
    let existing = 0
    for (let at = 0; at < placed.length; at += 36) {
      if (placed.readUInt16LE(at + 8) === unit.native) existing++
    }
    check(!existing || unit.replacePlaced === true, 'Slot ' + unit.native + ' already has placements. Review all owners before setting replacePlaced.')
    if (existing) warnings.push('Slot ' + unit.native + ' changes ' + existing + ' preplaced units across all players.')
    stats.push({ id: unit.native, ...unit.stats })
    units.set(unit.id, unit)
    slots.add(unit.native)
    bindings.push({ id: unit.id, name: unit.name, native: unit.native, existing })
  }
  const claimed = new Set()
  for (const race of list(recipe.races, 8, 'races')) {
    shape(race, ['id', 'name', 'base', 'players', 'units', 'disable'])
    check(natural(race.id, 16, 65535) && !races.has(race.id), 'Choose unique project race IDs from 16 to 65535.')
    const side = ['zerg', 'terran', 'protoss'].indexOf(race.base)
    check(side >= 0 && label(race.name), 'Supply a race name and a native base of zerg, terran or protoss.')
    const roster = new Set(list(race.units, 176, 'roster IDs'))
    check(roster.size === race.units.length && [...roster].every(id => units.has(id)), 'Unknown or duplicate roster ID.')
    for (const id of roster) claimed.add(id)
    const disable = race.disable ?? []
    check(Array.isArray(disable) && disable.length <= 228 && disable.every(id => natural(id, 0, 227) && !slots.has(id)) &&
      new Set(disable).size === disable.length, 'A disabled stock unit may not also be a project unit.')
    for (const player of list(race.players, 8, 'players')) {
      check(natural(player, 1, 8) && !players.has(player) && [5, 6].includes(owners[player - 1]) &&
        sides[player - 1] === side && summary.players[player - 1]?.controller === owners[player - 1],
      'Choose each active player once and match the fixed map race.')
      players.set(player, race)
      for (const u of units.values()) availability.push({ slot: player, id: u.native, enabled: roster.has(u.id) })
      for (const id of disable) availability.push({ slot: player, id, enabled: false })
    }
    races.set(race.id, race)
  }
  check(claimed.size === units.size, 'Each new unit needs a race roster.')
  for (let i = 0; i < 8; i++) {
    if ([5, 6].includes(owners[i]) && !players.has(i + 1)) {
      warnings.push('P' + (i + 1) + ' keeps map production permissions. Global unit stats and names still apply.')
    }
  }
  const revised = applyRules(data, readRules({ units: stats, availability }))
  const settings = []
  const { parts: tables } = sections(revised, (name, bytes) => {
    if (name === 'UNIS' || name === 'UNIx') settings.push(bytes)
  })
  check(!(tables.has('STRx') && tables.has('STR ')), 'Export a map with one active string table.')
  const text = tables.get('STRx') ?? tables.get('STR ')
  const names = appendNames(text, tables.has('STRx') ? 4 : 2, bindings.map(u => u.name))
  for (const row of settings) {
    for (const [i, u] of bindings.entries()) row.writeUInt16LE(names.first + i, 3192 + 2 * u.native)
  }
  const at = text.byteOffset - revised.byteOffset
  revised.writeUInt32LE(names.table.length, at - 4)
  let output = Buffer.concat([revised.subarray(0, at), names.table, revised.subarray(at + text.length)])
  const report = { races: [...races.values()], bindings, rosterWarnings: warnings }
  if (recipe.formations !== undefined) {
    const formations = list(recipe.formations, 128, 'formations').map(grid => {
      const u = units.get(grid?.type)
      check(u && players.get(grid.slot)?.units.includes(u.id), 'Formation unit ID is outside this player’s roster.')
      return { ...grid, type: u.native }
    })
    const edit = placeFormations({ data: output, summary }, { formations, extended: recipe.extended })
    output = edit.revised
    Object.assign(report, edit.report)
  } else check(recipe.extended === undefined, 'Extended is only used with formations.')
  return { revised: output, report }
}

export function factions(input, recipePath, output, reader, helper) {
  return editScenario(input, recipePath, output, reader, helper, compileFactions)
}
