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

export function readRules(input) {
  if (input === undefined) return
  fields(input, ['units', 'weapons', 'resourceBonus'])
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
  if (!units.length && !weapons.length && !resourceBonus) throw Error('Add gameplay rules or omit rules.')
  return { units, weapons, resourceBonus }
}

export function missionRules(shared, input) {
  if (input === undefined) return shared
  const local = readRules(input)
  if (!shared) return local
  const merge = key => {
    const rows = new Map(shared[key].map(row => [row.id, row]))
    for (const row of local[key]) rows.set(row.id, { ...rows.get(row.id), ...row })
    return [...rows.values()].sort((a, b) => a.id - b.id)
  }
  return { units: merge('units'), weapons: merge('weapons'), resourceBonus: local.resourceBonus ?? shared.resourceBonus }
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

export function applyRules(input, rules) {
  const data = Buffer.from(input)
  const found = new Set()
  const { parts } = sections(data, (name, bytes) => {
    if (name !== 'UNIx' && name !== 'UNIS') return
    if (found.has(name)) throw Error('Duplicate unit settings.')
    found.add(name)
    if (rules.units.length || rules.weapons.length) settings(bytes, name === 'UNIx' ? 130 : 100, rules)
  })
  if (!found.size && (rules.units.length || rules.weapons.length)) throw Error('Export unit settings in the map editor first.')
  if (!found.has('UNIx') && rules.weapons.some(w => w.id >= 100)) throw Error('This weapon needs Brood War unit settings.')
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
