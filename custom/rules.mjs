// A small, typed subset of editor settings. No offsets, scripts or paths
// come from the manifest. Preserve original trigger indices for branch votes.
import { execFileSync } from 'node:child_process'
import { sections } from './scenario.mjs'

function fields(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(k => !allowed.includes(k))) throw Error('Invalid or unknown gameplay rule.')
}
function number(value, key, max, min = 0) {
  if (!Number.isInteger(value) || value < min || value > max) throw Error('Set ' + key + ' between ' + min + ' and ' + max + '.')
  return value
}

function table(list = [], max, schema) {
  if (!Array.isArray(list) || list.length > max + 1) throw Error('Invalid rule list.')
  const ids = new Set()
  return list.map(row => {
    fields(row, ['id', ...Object.keys(schema)])
    const id = number(row.id, 'id', max)
    if (ids.has(id)) throw Error('Duplicate rule for id ' + id)
    ids.add(id)
    const item = { id }
    for (const [key, [limit, min]] of Object.entries(schema)) {
      if (Object.hasOwn(row, key)) item[key] = number(row[key], key, limit, min)
    }
    if (Object.keys(item).length === 1) throw Error('Specify at least one field for id ' + id + '.')
    return item
  }).sort((a, b) => a.id - b.id)
}

// Column order matches the CHK (maximum level comes before starting level).
// A hybrid map can contain both the classic and expansion versions.
const playerTables = {
  availability: { layouts: { PUNI: 228 }, columns: ['enabled'] },
  research: { layouts: { PTEC: 24, PTEx: 44 }, columns: ['available', 'researched'] },
  upgradeLevels: { layouts: { UPGR: 46, PUPx: 61 }, columns: ['max', 'start'] },
}
const costTables = {
  techCosts: { layouts: { TECS: 24, TECx: 44 }, columns: ['minerals', 'gas', 'time', 'energy'] },
  upgradeCosts: { layouts: { UPGS: 46, UPGx: 61 }, columns: ['minerals', 'mineralFactor', 'gas', 'gasFactor', 'time', 'timeFactor'] },
}

function playerRows(rows, count, columns) {
  if (!Array.isArray(rows) || rows.length > 8 * count) throw Error('Invalid list of player rules.')
  const seen = new Set()
  return rows.map(row => {
    fields(row, ['slot', 'id', ...columns])
    const slot = number(row.slot, 'slot', 8, 1)
    const id = number(row.id, 'id', count - 1)
    const key = slot * count + id
    if (seen.has(key)) throw Error('Duplicate rule for P' + slot + ', id ' + id)
    seen.add(key)
    const item = { slot, id }
    for (const key of columns) {
      if (key === 'start' || key === 'max') item[key] = number(row[key], key, 255)
      else {
        if (typeof row[key] !== 'boolean') throw Error('Set ' + key + ' to true or false.')
        item[key] = row[key]
      }
    }
    if (item.start !== undefined && item.start > item.max) throw Error('Starting level exceeds maximum level for upgrade ' + id)
    return item
  }).sort((a, b) => a.slot - b.slot || a.id - b.id)
}

export function readRules(input) {
  if (input === undefined) return
  fields(input, ['units', 'weapons', 'resourceBonus', ...Object.keys(playerTables), ...Object.keys(costTables), 'deposits'])
  const units = table(input.units, 227, { hitPoints: [8388607, 1], shields: [65535], armor: [255],
    buildTime: [65535, 1], minerals: [65535], gas: [65535] })
  const weapons = table(input.weapons, 129, { damage: [65535], bonus: [65535] })
  const bonus = input.resourceBonus
  let resourceBonus
  if (bonus !== undefined) {
    fields(bonus, ['minerals', 'gas'])
    const { minerals = 0, gas = 0 } = bonus
    resourceBonus = { minerals: number(minerals, 'minerals', 1000000), gas: number(gas, 'gas', 1000000) }
    if (!minerals && !gas) throw Error('Add a nonzero resource bonus.')
  }
  // Absent settings must not change the identity of existing packs.
  const rules = {}
  for (const [name, { layouts, columns }] of Object.entries(playerTables)) {
    if (input[name] === undefined) continue
    const rows = playerRows(input[name], Math.max(...Object.values(layouts)), columns)
    if (rows.length) rules[name] = rows
  }
  for (const [name, { layouts, columns }] of Object.entries(costTables)) {
    if (input[name] === undefined) continue
    const schema = Object.fromEntries(columns.map(key => [key, [65535]]))
    const rows = table(input[name], Math.max(...Object.values(layouts)) - 1, schema)
    if (rows.length) rules[name] = rows
  }
  if (input.deposits !== undefined) {
    fields(input.deposits, ['minerals', 'gas'])
    rules.deposits = {}
    for (const key of ['minerals', 'gas']) {
      if (Object.hasOwn(input.deposits, key)) rules.deposits[key] = number(input.deposits[key], key, 65535, 1)
    }
    if (!Object.keys(rules.deposits).length) throw Error('Specify a mineral or gas deposit amount.')
  }
  if (!units.length && !weapons.length && !resourceBonus && !Object.keys(rules).length) {
    throw Error('Add gameplay rules or omit rules.')
  }
  return { units, weapons, resourceBonus, ...rules }
}

// The same id can have different permissions for each physical map slot.
// Normalize new settings after combining campaign and mission overrides.
export function missionRules(shared, input) {
  if (input === undefined) return shared
  const local = readRules(input)
  if (!shared) return local
  const merged = { resourceBonus: local.resourceBonus ?? shared.resourceBonus }
  if (shared.deposits || local.deposits) merged.deposits = { ...shared.deposits, ...local.deposits }
  for (const key of ['units', 'weapons', ...Object.keys(playerTables), ...Object.keys(costTables)]) {
    const rows = new Map()
    for (const row of [...(shared[key] ?? []), ...(local[key] ?? [])]) {
      const id = row.slot === undefined ? row.id : row.slot + '/' + row.id
      rows.set(id, { ...rows.get(id), ...row })
    }
    if (rows.size) merged[key] = [...rows.values()]
  }
  const rules = readRules(merged)
  // Existing campaigns hash unit and weapon rows with shared fields first,
  // followed by any fields introduced by the mission. Keep that order.
  for (const key of ['units', 'weapons']) {
    if (merged[key]) rules[key] = merged[key].sort((a, b) => a.id - b.id)
  }
  return rules
}

function settings(data, count, { units, weapons }) {
  // UNIS and UNIx store columns for 228 units followed by two weapon arrays.
  if (data.length !== 3648 + count * 4) throw Error('Unexpected unit settings size.')
  for (const u of units) {
    // One flag selects the entire engine row. The unused bytes in a
    // default row may be zero, stale, or overridden by a custom units.dat.
    if (data[u.id] && Object.keys(u).length !== 7) {
      throw Error('Unit ' + u.id + ' uses game defaults. Export its custom settings in the editor or supply all six fields.')
    }
    data[u.id] = 0
    if (u.hitPoints !== undefined) data.writeUInt32LE(u.hitPoints * 256, 228 + u.id * 4)
    if (u.shields !== undefined) data.writeUInt16LE(u.shields, 1140 + u.id * 2)
    if (u.armor !== undefined) data[1596 + u.id] = u.armor
    if (u.buildTime !== undefined) data.writeUInt16LE(u.buildTime, 1824 + u.id * 2)
    if (u.minerals !== undefined) data.writeUInt16LE(u.minerals, 2280 + u.id * 2)
    if (u.gas !== undefined) data.writeUInt16LE(u.gas, 2736 + u.id * 2)
  }
  for (const w of weapons) {
    if (w.id >= count) continue
    if (w.damage !== undefined) data.writeUInt16LE(w.damage, 3648 + w.id * 2)
    if (w.bonus !== undefined) data.writeUInt16LE(w.bonus, 3648 + (count + w.id) * 2)
  }
}

function playerSettings(bytes, name, count, columns, rows) {
  // Twelve players per column, one global default per column, then
  // twelve players' default selectors. Preserve every global default.
  const selectors = 13 * columns.length * count
  if (bytes.length !== selectors + 12 * count) throw Error('Unexpected ' + name + ' size.')
  for (const row of rows) {
    if (row.id >= count) continue
    const cell = (row.slot - 1) * count + row.id
    if (bytes[selectors + cell] > 1) throw Error('Invalid ' + name + ' default selector.')
    bytes[selectors + cell] = 0
    for (const [i, key] of columns.entries()) bytes[i * 12 * count + cell] = Number(row[key])
  }
}

function costSettings(bytes, name, count, columns, rows) {
  const base = count + (name === 'UPGx' ? 1 : 0) // One padding byte after the 61 flags.
  if (bytes.length !== base + 2 * count * columns.length) throw Error('Unexpected ' + name + ' size.')
  for (const row of rows) {
    if (row.id >= count) continue
    if (bytes[row.id] > 1) throw Error('Invalid ' + name + ' default selector.')
    if (bytes[row.id] && columns.some(key => row[key] === undefined)) {
      throw Error(name + ' id ' + row.id + ' uses game defaults. Supply all cost fields or export custom settings.')
    }
    bytes[row.id] = 0
    for (const [i, key] of columns.entries()) {
      if (row[key] !== undefined) bytes.writeUInt16LE(row[key], base + 2 * (i * count + row.id))
    }
  }
}

function editTables(tables, version, { layouts, columns }, rows, edit) {
  const [classic, expansion] = Object.keys(layouts)
  const extended = expansion && rows.some(row => row.id >= layouts[classic])
  if (extended && (version === 59 || !tables.has(expansion))) throw Error('This id needs Brood War ' + expansion + ' settings.')
  if (!tables.has(classic) && !tables.has(expansion)) throw Error('Export ' + Object.keys(layouts).join(' or ') + ' settings first.')
  if (expansion && (version === 205 || version === 206) && !tables.has(expansion)) {
    throw Error('Export ' + expansion + ' settings for this Brood War map.')
  }
  if (version === 59 && !tables.has(classic)) throw Error('Export ' + classic + ' settings for this classic map.')
  for (const [name, count] of Object.entries(layouts)) {
    if (tables.has(name)) edit(tables.get(name), name, count, columns, rows)
  }
}

function deposits(units, amounts) {
  if (!units || units.length % 36) throw Error('Export complete UNIT placements for resource deposits.')
  const missing = new Set(Object.keys(amounts))
  for (let pos = 0; pos < units.length; pos += 36) {
    const id = units.readUInt16LE(pos + 8)
    const key = id === 188 ? 'gas' : id >= 176 && id <= 178 ? 'minerals' : undefined
    if (key && amounts[key] !== undefined) {
      units[pos + 14] |= 16 // Resource amount is a valid property.
      units.writeUInt32LE(amounts[key], pos + 20)
      missing.delete(key)
    }
  }
  if (missing.size) throw Error('No matching deposits for ' + [...missing].join(' and ') + '.')
}

export function applyRules(input, rules) {
  const data = Buffer.from(input)
  const found = new Set()
  const tables = new Map()
  const requested = new Set()
  for (const [name, group] of Object.entries({ ...playerTables, ...costTables })) {
    if (rules[name]) for (const tag of Object.keys(group.layouts)) requested.add(tag)
  }
  if (requested.size) requested.add('VER ')
  const { parts } = sections(data, (name, bytes) => {
    if (requested.has(name)) {
      if (tables.has(name)) throw Error('Duplicate map section ' + name)
      tables.set(name, bytes)
    }
    if (name !== 'UNIx' && name !== 'UNIS') return
    if (found.has(name)) throw Error('Duplicate unit settings.')
    found.add(name)
    if (rules.units.length || rules.weapons.length) settings(bytes, name === 'UNIx' ? 130 : 100, rules)
  })
  if (!found.size && (rules.units.length || rules.weapons.length)) throw Error('Export unit settings in the map editor first.')
  if (!found.has('UNIx') && rules.weapons.some(w => w.id >= 100)) throw Error('This weapon needs Brood War unit settings.')
  let version
  if (tables.has('VER ')) {
    const header = tables.get('VER ')
    if (header.length !== 2 || ![59, 63, 64, 205, 206].includes(header.readUInt16LE())) throw Error('Invalid map version.')
    version = header.readUInt16LE()
  }
  for (const [name, group] of Object.entries(playerTables)) {
    if (rules[name]) editTables(tables, version, group, rules[name], playerSettings)
  }
  for (const [name, group] of Object.entries(costTables)) {
    if (rules[name]) editTables(tables, version, group, rules[name], costSettings)
  }
  if (rules.deposits) deposits(parts.get('UNIT'), rules.deposits)
  const bonus = rules.resourceBonus
  if (!bonus) return data
  const owners = parts.get('OWNR')
  if (!owners || owners.length < 8) throw Error('Missing map player assignments.')
  const record = Buffer.alloc(2408)
  record.write('TRIG')
  record.writeUInt32LE(2400, 4)
  const trigger = record.subarray(8)
  trigger[15] = 22 // Always, once per human
  for (let i = 0; i < 8; i++) if (owners[i] === 6) trigger[2372 + i] = 1
  let offset = 320
  for (const [kind, amount] of [bonus.minerals, bonus.gas].entries()) {
    if (!amount) continue
    trigger.writeUInt32LE(13, offset + 16) // Current Player
    trigger.writeUInt32LE(amount, offset + 20)
    trigger.writeUInt16LE(kind, offset + 24)
    trigger[offset + 26] = 26 // Modify Resources
    trigger[offset + 27] = 8 // Add
    offset += 32
  }
  return Buffer.concat([data, record])
}

export function writeVariant(helper, source, target, rules) {
  const options = { maxBuffer: 32 * 1024 * 1024, timeout: 30000, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
  const original = execFileSync(helper, [source], options)
  const input = applyRules(original, rules)
  try { execFileSync(helper, ['--variant', source, target], { ...options, input }) }
  catch { throw Error('Could not apply and verify the mod rules on a temporary map copy.') }
}
