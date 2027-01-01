// Map Kit only. Transform a private project copy before the ordinary pack
// pass. Runtime, room, and guest see just the usual verified asset snapshot.
import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { initMod, openPack, exportPack } from './pack.mjs'

const sha = b => createHash('sha256').update(b).digest('hex')
// Fixed, column-major classic DAT layouts. Offsets, widths and file names
// never come from a recipe. See ARSENAL.md for layout references and units.
const layouts = {
  units: { file: 'arr/units.dat', count: 228, bytes: 19876, columns: {
    shieldsEnabled: [2472, 1, 1], shields: [2700, 2, 65535], hitPoints256: [3156, 4, 0x7fffffff, 1],
    groundWeapon: [5892, 1, 130], groundHits: [6120, 1, 255],
    airWeapon: [6348, 1, 130], airHits: [6576, 1, 255],
    acquireTiles: [7944, 1, 255], sightTiles: [8172, 1, 11],
    armorUpgrade: [8400, 1, 61], armor: [8856, 1, 255],
    minerals: [14860, 2, 65535], gas: [15316, 2, 65535], buildTime: [15772, 2, 65535, 1],
    supplyProvidedHalf: [16912, 1, 255], supplyRequiredHalf: [17140, 1, 255],
    buildScore: [17824, 2, 65535], destroyScore: [18280, 2, 65535],
  } },
  weapons: { file: 'arr/weapons.dat', count: 130, bytes: 5460, columns: {
    minRange: [1170, 4, 16384], maxRange: [1690, 4, 16384], damageUpgrade: [2210, 1, 61],
    innerSplash: [2860, 2, 65535], middleSplash: [3120, 2, 65535], outerSplash: [3380, 2, 65535],
    damage: [3640, 2, 65535], bonus: [3900, 2, 65535], cooldown: [4160, 1, 255, 1],
    damageFactor: [4290, 1, 255, 1], attackAngle: [4420, 1, 255],
  } },
  movement: { file: 'arr/flingy.dat', count: 209, bytes: 3135, columns: {
    speed256: [418, 4, 0x7fffffff], acceleration: [1254, 2, 65535],
    haltDistance: [1672, 4, 0x7fffffff], turnRadius: [2508, 1, 255],
  } },
}
function check(condition, why) { if (!condition) throw Error(why) }
function record(v) { return v && typeof v === 'object' && !Array.isArray(v) }
function validId(v, count) { return Number.isInteger(v) && v >= 0 && v < count }

// Reference another slot's existing resources without copying unit identity,
// footprint, selection group, orders or production behavior. Voices above
// 105 have no ready/command ranges in the classic table.
function borrow(source, target, id, key, from) {
  check(validId(from, 228), 'Use a unit ID from 0 to 227.')
  const flags = i => source.readUInt32LE(7032 + 4 * i)
  check(((flags(from) ^ flags(id)) & 5) === 0, 'Match buildings, ground units and air units to their own kind.')
  if (key === 'appearanceFrom') {
    check(source[from] < 209, 'Invalid movement ID on the source unit.')
    target[id] = source[from]
    target.writeUInt16LE(source.readUInt16LE(14404 + 2 * from), 14404 + 2 * id)
  } else {
    check((id < 106) === (from < 106), 'Match voice sets within the same unit or building table.')
    const voice = [9524, 9980]
    if (id < 106) voice.push(9312, 10436, 10648, 10860, 11072)
    for (const base of voice) target.writeUInt16LE(source.readUInt16LE(base + 2 * from), base + 2 * id)
  }
}

export function tuneTable(type, source, rows) {
  check(Object.hasOwn(layouts, type), 'Unknown DAT table.')
  const { file, count, bytes, columns } = layouts[type]
  check(source.length === bytes, 'Expected a classic ' + file + ' of ' + bytes + ' bytes.')
  check(Array.isArray(rows) && rows.length && rows.length <= count, 'Use a nonempty list of ' + type + '.')
  const data = Buffer.from(source)
  const seen = new Set()
  for (const row of rows) {
    check(record(row) && Object.keys(row).length > 1 && validId(row.id, count) && !seen.has(row.id),
      'Use distinct ' + type + ' IDs with at least one edit.')
    const { id, ...changes } = row
    seen.add(id)
    for (const [key, value] of Object.entries(changes)) {
      if (type === 'units' && ['appearanceFrom', 'voiceFrom'].includes(key)) {
        borrow(source, data, id, key, value)
        continue
      }
      check(Object.hasOwn(columns, key), 'Unknown ' + type + ' field ' + key)
      const [offset, stride, max, min = 0] = columns[key]
      check(Number.isInteger(value) && value >= min && value <= max,
        'Use an integer from ' + min + ' to ' + max + ' for ' + key + '.')
      data.writeUIntLE(value, offset + stride * id, stride)
    }
    if (type === 'weapons') {
      const get = key => {
        const [offset, width] = columns[key]
        return data.readUIntLE(offset + id * width, width)
      }
      if ('minRange' in row || 'maxRange' in row) check(get('minRange') <= get('maxRange'), 'Minimum range exceeds maximum.')
      if (['innerSplash', 'middleSplash', 'outerSplash'].some(k => k in row)) {
        check(get('innerSplash') <= get('middleSplash') && get('middleSplash') <= get('outerSplash'),
          'Order the three splash radii from smallest to largest.')
      }
    }
  }
  return data
}

export function arsenal(pack, recipePath, output, reader, helper) {
  check(pack.mod && pack.assets, 'Use a mod with declared DAT assets.')
  const tables = Object.entries(layouts).map(([name, layout]) => {
    const file = pack.assets.files.find(f => f.key === layout.file)
    return { name, path: layout.file, present: !!file, classic: file?.size === layout.bytes,
      rows: layout.count, fields: Object.keys(layout.columns).concat(name === 'units' ? ['appearanceFrom', 'voiceFrom'] : []) }
  })
  if (!recipePath) {
    check(!output, 'Supply --edits to create a new ZIP.')
    return { ok: true, sourceSha256: pack.digest, tables }
  }
  const stat = lstatSync(recipePath)
  check(stat.isFile() && stat.size <= 256 * 1024, 'Use a local recipe up to 256 KiB.')
  const recipe = JSON.parse(readFileSync(recipePath, 'utf8').replace(/^\uFEFF/, ''))
  check(record(recipe) && recipe.sourceSha256 === pack.digest, 'Recheck the original pack and supply its full sourceSha256.')
  const { sourceSha256, ...edits } = recipe
  check(Object.keys(edits).length && Object.keys(edits).every(k => Object.hasOwn(layouts, k)), 'Choose units, weapons or movement.')
  const temp = mkdtempSync(join(tmpdir(), 'coop-arsenal-'))
  try {
    const folder = join(temp, 'project')
    initMod(pack, folder, reader, helper)
    const files = []
    for (const [type, rows] of Object.entries(edits)) {
      const { file } = layouts[type]
      const asset = pack.assets.files.find(f => f.key === file)
      check(asset, 'Missing declared asset ' + file)
      const path = join(folder, 'assets', asset.name)
      const source = readFileSync(path)
      const changed = tuneTable(type, source, rows)
      writeFileSync(path, changed)
      files.push({ file, ids: rows.map(r => r.id), before: sha(source), after: sha(changed) })
    }
    const next = openPack(folder, reader, helper)
    check(next.digest !== pack.digest, 'The recipe changed no bytes.')
    if (output) exportPack(next, output, reader, helper)
    return { ok: true, sourceSha256, campaignSha256: next.digest, files, preview: !output, output }
  } finally { rmSync(temp, { recursive: true, force: true, maxRetries: 3 }) }
}
