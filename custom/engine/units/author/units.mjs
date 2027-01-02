// Offline SAMASE Dat+ unit tables. See README.md for the format and reader pins.
// No game access, table publication, injection or dependency on a local install.
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const STOCK = 228, FIRST = 261, CLASSIC = 19876, MAX = 64 * 1024 * 1024
// Vanilla column stride. The three rectangles contain 2, 2 and 4 u16 values.
const strides = [
  1, 2, 2, 2, 4, 1, 1, 2, 4, 1, 1, 1, 1, 1, 1, 1,
  1, 1, 1, 1, 1, 1, 4, 1, 1, 1, 1, 1, 1, 2, 2, 2,
  2, 2, 2, 2, 4, 4, 8, 2, 2, 2, 2, 2, 1, 1, 1, 1,
  1, 2, 2, 2, 1, 2,
]
const edits = {
  shieldsEnabled: [6, 0, 1], shields: [7, 0, 65535], hitPoints256: [8, 1, 0x7fffffff],
  groundWeapon: [17, 0, 130], groundHits: [18, 0, 255], airWeapon: [19, 0, 130],
  airHits: [20, 0, 255], acquireTiles: [23, 0, 255], sightTiles: [24, 1, 11],
  armorUpgrade: [25, 0, 61], armor: [27, 0, 255], minerals: [40, 0, 65535],
  gas: [41, 0, 65535], buildTime: [42, 1, 65535], supplyProvidedHalf: [45, 0, 255],
  supplyRequiredHalf: [46, 0, 255], buildScore: [49, 0, 65535], destroyScore: [50, 0, 65535],
}
const references = { wireframeFrom: [0x41, 0x42], iconFrom: [0x43], buttonsFrom: [0x44, 0x45] }
const valid = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi
const object = v => v && typeof v === 'object' && !Array.isArray(v)
const hex = id => '0x' + id.toString(16)
const variable = field => field === 0x40 || (field >= 0x50 && field <= 0x52)
const box = field => field >= 36 && field <= 38
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
function check(ok, why) { if (!ok) throw Error(why) }

function get(col, row) { return col.bytes.readUIntLE(row * col.stride, col.stride) }
function set(col, row, value) {
  check(valid(value, 0, 2 ** (8 * col.stride) - 1), 'Integer does not fit the source column.')
  col.bytes.writeUIntLE(value, row * col.stride, col.stride)
}

function column(field, flags, bytes) {
  check(flags <= 2, 'Unsupported flags in field ' + hex(field))
  if (box(field)) check(flags === 1, 'Expected u16 rectangle elements.')
  return { flags, bytes, stride: box(field) ? strides[field] : 1 << flags }
}

function classicColumns(src, fields) {
  check(Buffer.isBuffer(src) && src.length === CLASSIC, 'Expected a 19,876-byte classic units.dat.')
  let pos = 0
  for (const [field, width] of strides.entries()) {
    const building = field === 3 || field === 37
    const first = building ? 106 : 0
    const rows = building ? 96 : [29, 32, 33, 34, 35].includes(field) ? 106 : STOCK
    if (field !== 43 || !fields.has(0x40)) {
      const target = fields.get(field)
      for (let n = 0; n < rows; n++) {
        const start = pos + n * width
        if (target.stride === width) src.copy(target.bytes, (first + n) * width, start, start + width)
        else set(target, first + n, src.readUIntLE(start, width))
      }
    }
    pos += rows * width
  }
  check(pos === CLASSIC, 'Invalid classic layout.')
}

// Match Tatti3's classic import defaults. Its separate Firegraft and button
// loaders supply the missing lists. Never make up stock creation opcodes.
function fromClassic(src) {
  const fields = new Map()
  for (const [field, width] of strides.entries()) {
    const stride = [0, 17, 19, 25].includes(field) ? 4 : width
    const flags = box(field) ? 1 : Math.log2(stride)
    fields.set(field, column(field, flags, Buffer.alloc(FIRST * stride)))
  }
  for (let row = 0; row < FIRST; row++) set(fields.get(3), row, 228)
  classicColumns(src, fields)
  for (let row = STOCK; row < FIRST; row++) {
    for (const f of [1, 2]) set(fields.get(f), row, 228)
    for (const f of [12, 13, 14, 15, 16]) set(fields.get(f), row, 23)
    for (const f of [17, 19]) set(fields.get(f), row, 130)
    set(fields.get(24), row, 1)
    set(fields.get(25), row, 60)
  }
  const mode = Buffer.alloc(FIRST)
  for (const [lo, hi] of [[35, 58], [89, 98], [130, 153], [176, 179]]) mode.fill(1, lo, hi)
  for (const id of [59, 62, 63, 68, 76, 103, 173, 187, 188, 194, 197, 201, 216, 220, 226, 227]) mode[id] = 1
  fields.set(0x41, column(0x41, 0, mode))
  for (const f of [0x42, 0x43]) {
    const col = column(f, 1, Buffer.alloc(FIRST * 2))
    for (let row = 0; row < FIRST; row++) set(col, row, row)
    fields.set(f, col)
  }
  // Use the v4 defaults for reserved IDs. Later Tatti3 readers populate
  // subsequent minor-version defaults for any optional fields missing here.
  return { fields, entries: FIRST, minor: 4 }
}

function readDat(src) {
  check(Buffer.isBuffer(src) && src.length >= 16 && src.length <= MAX, 'Invalid input size.')
  if (src.length === CLASSIC) return fromClassic(src)
  const minor = src.readUInt16LE(6)
  check(src.toString('latin1', 0, 4) === 'Dat+' && src.readUInt16LE(4) === 1 && valid(minor, 4, 10),
    'Expected classic units.dat or a Dat+ 1.4–1.10 table.')
  const entries = src.readUInt32LE(8), count = src.readUInt32LE(12)
  const header = 16 + count * 12
  check(valid(entries, FIRST, 65535) && valid(count, 54, 1024) && header <= src.length, 'Invalid Dat+ header.')
  const fields = new Map(), spans = []
  for (let i = 0; i < count; i++) {
    const at = 16 + 12 * i
    const id = src.readUInt16LE(at), flags = src.readUInt16LE(at + 2)
    const start = src.readUInt32LE(at + 4), end = start + src.readUInt32LE(at + 8)
    check(id < 54 || valid(id, 0x40, 0x55), 'Unsupported unit field ' + hex(id))
    check(!fields.has(id) && start >= header && end <= src.length, 'Duplicate or invalid field ' + hex(id))
    if (end > start) spans.push([start, end])
    const col = column(id, flags, src.subarray(start, end))
    check(variable(id) ? col.bytes.length % col.stride === 0 : col.bytes.length === col.stride * entries,
      'Invalid field length ' + hex(id))
    fields.set(id, col)
  }
  spans.sort(([a], [b]) => a - b)
  for (let i = 1; i < spans.length; i++) check(spans[i][0] >= spans[i - 1][1], 'Overlapping fields.')
  for (const id of [...strides.keys(), 0x41, 0x42, 0x43]) check(fields.has(id), 'Missing field ' + hex(id))
  check(fields.has(0x44) === fields.has(0x45), 'Missing button reference field.')
  check(fields.get(43).stride === 2, 'Expected u16 requirement offsets.')
  const guards = [0x4e, 0x4f, 0x50, 0x51, 0x52].map(id => fields.get(id))
  if (guards.some(Boolean)) {
    check(guards.every(Boolean), 'Incomplete AI guard lists.')
    const [offset, length, ...data] = guards
    const size = data[0].bytes.length / data[0].stride
    check(data.every(c => c.bytes.length === size * c.stride), 'Inconsistent AI guard arrays.')
    for (let i = 0; i < entries; i++) {
      check(get(offset, i) + get(length, i) <= size, 'AI guard list exceeds field bounds.')
    }
  }
  return { fields, entries, minor }
}

// One u16 table begins with zero, followed by owner ID, opcodes and FFFF
// per active entry, and a final FFFF. Positions count words, never bytes.
function requirements({ fields, entries }) {
  const req = fields.get(0x40)?.bytes
  if (!req) return null
  const offsets = fields.get(43)
  const refs = new Map()
  const at = i => req.readUInt16LE(i * 2)
  const words = req.length / 2
  check(req.length >= 4 && !(req.length & 1) && at(0) === 0 && at(words - 1) === 65535,
    'Invalid creation requirement buffer.')
  for (let id = 0; id < entries; id++) {
    const pos = get(offsets, id)
    if (!pos) continue
    check(pos >= 2 && pos < words - 1 && at(pos - 1) === id, 'Invalid creation requirement offset for ' + id)
    refs.set(id, pos)
  }
  const programs = new Map()
  let pos = 1
  while (pos < words - 1) {
    const owner = at(pos++)
    check(refs.get(owner) === pos, 'Inconsistent creation requirement owner.')
    const start = pos
    let levels = false
    for (;;) {
      check(pos < words - 1, 'Unterminated creation requirement.')
      const op = at(pos++)
      if (op === 0xffff && !(levels && [0xff20, 0xff21].includes(at(pos)))) break
      if (op === 0xff1f) levels = true
      if (op === 0xff21) levels = false
      const args = op === 0xff40 ? 2 : [0xff02, 0xff03, 0xff04, 0xff25, 0xff41].includes(op) ? 1 : 0
      for (let i = 0; i < args; i++) {
        check(pos < words - 1 && at(pos++) !== 65535, 'Truncated creation requirement.')
      }
    }
    programs.set(owner, req.subarray(2 * start, 2 * pos))
  }
  check(programs.size === refs.size, 'Unreferenced requirement offsets.')
  return programs
}

function serialize({ fields, entries, minor }) {
  const ordered = [...fields].sort(([a], [b]) => a - b)
  const header = Buffer.alloc(16 + ordered.length * 12)
  header.write('Dat+')
  header.writeUInt16LE(1, 4)
  header.writeUInt16LE(minor, 6)
  header.writeUInt32LE(entries, 8)
  header.writeUInt32LE(ordered.length, 12)
  let offset = header.length
  for (const [i, [id, col]] of ordered.entries()) {
    const at = 16 + 12 * i
    header.writeUInt16LE(id, at)
    header.writeUInt16LE(col.flags, at + 2)
    header.writeUInt32LE(offset, at + 4)
    header.writeUInt32LE(col.bytes.length, at + 8)
    offset += col.bytes.length
  }
  check(offset <= MAX, 'Output exceeds the table size limit.')
  return Buffer.concat([header, ...ordered.map(([, col]) => col.bytes)], offset)
}

export function expandUnits(base, recipe, classic) {
  const table = readDat(base)
  const programs = requirements(table)
  const { entries, fields } = table
  check(object(recipe) && Object.keys(recipe).length === 1 && Array.isArray(recipe.units) &&
    valid(recipe.units.length, 1, 65535 - entries), 'Expected a nonempty units array that fits the ID space.')
  const source = value => {
    check(valid(value, 0, entries - 1) && (value < STOCK || value >= FIRST), 'Use a non-reserved existing template.')
    return value
  }
  const rows = entries + recipe.units.length
  for (const [field, col] of fields) {
    if (variable(field)) continue
    const bytes = Buffer.alloc(rows * col.stride)
    col.bytes.copy(bytes)
    col.bytes = bytes
  }
  if (classic !== undefined) {
    check(base.length !== CLASSIC, 'Use --classic only with a Dat+ base.')
    classicColumns(classic, fields)
  }
  const buffer = fields.get(0x40)
  const parts = buffer ? [buffer.bytes.subarray(0, -2)] : []
  let words = buffer ? buffer.bytes.length / 2 - 1 : 0
  for (const [index, row] of recipe.units.entries()) {
    check(object(row) && row.id === entries + index, 'Next unit ID must be ' + (entries + index) + '.')
    const id = row.id, from = source(row.from)
    const copy = (col, template) => {
      const n = col.stride
      col.bytes.copy(col.bytes, id * n, template * n, (template + 1) * n)
    }
    // List fields keep their offset/length pairs and preserve the data buffers.
    for (const [field, col] of fields) if (!variable(field)) copy(col, from)
    for (const [key, value] of Object.entries(row)) {
      if (['from', 'id', 'requirementsFrom'].includes(key)) continue
      if (Object.hasOwn(references, key)) {
        for (const field of references[key]) {
          check(fields.has(field), key + ' needs a matching Dat+ source field.')
          copy(fields.get(field), source(value))
        }
        continue
      }
      check(Object.hasOwn(edits, key), 'Unknown unit option ' + key)
      const [field, min, max] = edits[key]
      check(valid(value, min, max), 'Invalid ' + key)
      set(fields.get(field), id, value)
    }
    const donor = Object.hasOwn(row, 'requirementsFrom') ? source(row.requirementsFrom) : from
    const program = programs?.get(donor)
    if (Object.hasOwn(row, 'requirementsFrom')) check(program, 'Use a Dat+ donor with enabled requirements.')
    set(fields.get(43), id, 0)
    if (program) {
      check(words + 1 <= 65535, 'Creation requirement offset exceeds u16.')
      const owner = Buffer.alloc(2)
      owner.writeUInt16LE(id)
      parts.push(owner, program)
      set(fields.get(43), id, words + 1)
      words += 1 + program.length / 2
    }
  }
  if (buffer) buffer.bytes = Buffer.concat([...parts, Buffer.from([255, 255])])
  const bytes = serialize({ ...table, entries: rows })
  // Refuse to emit an unreadable table or dangling requirement reference.
  const checkTable = readDat(bytes)
  requirements(checkTable)
  check(checkTable.entries === rows, 'Entry count changed during serialization.')
  return bytes
}

export function describeUnits(bytes, ids) {
  const table = readDat(bytes)
  const { fields, entries, minor } = table
  const programs = requirements(table)
  return {
    format: 'Dat+ 1.' + minor, entries, fields: fields.size, sha256: sha(bytes),
    units: ids.map(id => {
      check(valid(id, 0, entries - 1), 'Missing entry.')
      const read = field => fields.has(field) ? get(fields.get(field), id) : null
      return {
        id, hitPoints256: read(8), armor: read(27), groundWeapon: read(17), airWeapon: read(19),
        wireframeMode: read(0x41), wireframe: read(0x42), icon: read(0x43), buttonSet: read(0x44),
        requirementWords: programs ? (programs.get(id)?.length ?? 0) / 2 : null,
      }
    }),
  }
}

function input(path, limit) {
  const stat = lstatSync(path)
  check(stat.isFile() && stat.size <= limit, 'Expected a bounded regular input file.')
  return readFileSync(path)
}

// The native scenario supports a bounded subset of the offline Dat+ writer.
// Preserve the original recipe syntax while accepting whole HP and named donors.
export function rosterRecipe(recipe) {
  const templates = { marine: 0, ghost: 1, firebat: 32, zealot: 65 }
  check(object(recipe) && Object.keys(recipe).length === 1 && Array.isArray(recipe.units) &&
    valid(recipe.units.length, 1, 8), 'Roster needs 1 to 8 units.')
  const training = recipe.units.some(row => object(row) && Object.hasOwn(row, 'production'))
  if (training) check(recipe.units.length <= 2, 'The Barracks trial supports one or two production rows.')
  const units = recipe.units.map((row, index) => {
    const id = FIRST + index
    check(object(row) && (!Object.hasOwn(row, 'id') || row.id === id), 'Expected unit ' + id + '.')
    const from = typeof row.from === 'string' && Object.hasOwn(templates, row.from)
      ? templates[row.from] : row.from
    check(Object.values(templates).includes(from), 'Choose marine, ghost, firebat or zealot for unit ' + id + '.')
    const result = { id, from }
    if (training) {
      const p = row.production
      check(from === 0 && object(p) && Object.keys(p).length === 5 && p.producer === 'barracks',
        'Each trainable unit needs a Marine template and a Barracks production definition.')
      check(valid(p.minerals, 1, 2000) && valid(p.gas, 0, 2000) &&
        valid(p.supply, 1, 8) && valid(p.buildTime, 48, 1200),
        'Invalid production costs, supply or buildTime for unit ' + id + '.')
      result.minerals = p.minerals
      result.gas = p.gas
      result.supplyRequiredHalf = p.supply * 2
      result.buildTime = p.buildTime
    }
    for (const [key, value] of Object.entries(row)) {
      if (key === 'from' || key === 'id' || key === 'production') continue
      if (key === 'hitPoints' || key === 'hitPoints256') {
        check(!Object.hasOwn(result, 'hitPoints256') && Number.isInteger(value),
          'Supply one integer HP value for unit ' + id + '.')
        const hp = key === 'hitPoints' ? value : value / 256
        check(valid(hp, 1, 9999), 'Use 1 to 9999 whole HP for unit ' + id + '.')
        result.hitPoints256 = hp * 256
        continue
      }
      check(key === 'armor' || key === 'sightTiles', 'Unsupported Roster option ' + key)
      const [, min, max] = edits[key]
      check(valid(value, min, max), 'Invalid ' + key + ' for unit ' + id + '.')
      result[key] = value
    }
    return result
  })
  return { units }
}

export function writeUnits(basePath, recipePath, outputPath, classicPath, roster = false) {
  const base = input(basePath, MAX)
  const json = JSON.parse(input(recipePath, 1024 * 1024).toString('utf8').replace(/^\uFEFF/, ''))
  if (roster) check(base.length === CLASSIC && classicPath === undefined, 'Roster requires classic units.dat.')
  const recipe = roster ? rosterRecipe(json) : json
  const classic = classicPath === undefined ? undefined : input(classicPath, CLASSIC)
  const output = expandUnits(base, recipe, classic)
  const summary = describeUnits(output, recipe.units.map(row => row.id))
  if (roster) {
    const sight = readDat(output).fields.get(24)
    summary.roster = summary.units.map((row, i) => ({
      id: row.id, from: recipe.units[i].from, hp: row.hitPoints256 / 256,
      armor: row.armor, sight: get(sight, row.id),
      ...(json.units[i].production && { production: json.units[i].production }),
    }))
  }
  writeFileSync(outputPath, output, { flag: 'wx' })
  return { ...summary, baseSha256: sha(base), ...(classic && { classicSha256: sha(classic) }) }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2)
    const roster = args.length === 4 && args[3] === '--roster'
    check(args.length === 3 || roster || (args.length === 5 && args[3] === '--classic'),
      'Usage: node units.mjs BASE.dat RECIPE.json OUTPUT.dat [--classic CLASSIC.dat | --roster]')
    console.log(JSON.stringify(writeUnits(args[0], args[1], args[2], args[4], roster), null, 2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
