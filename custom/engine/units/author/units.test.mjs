import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describeUnits, expandUnits, rosterRecipe, writeUnits } from './units.mjs'

const recipe = JSON.parse(readFileSync(new URL('./example.json', import.meta.url)))
const stock = () => Buffer.from(Array.from({ length: 19876 }, (_, i) => (i * 73 + 7) & 255))

test('native infantry definitions use separate IDs and preserve the original example', () => {
  assert.deepEqual(rosterRecipe(recipe), recipe)
  const infantry = JSON.parse(readFileSync(new URL('./infantry.json', import.meta.url)))
  const source = stock()
  const table = inspect(expandUnits(source, rosterRecipe(infantry)))
  assert.equal(table.count, 265)
  for (const [i, from] of [0, 1, 32, 65].entries()) {
    const row = infantry.units[i]
    const id = 261 + i
    assert.equal(table.value(8, id), row.hitPoints * 256)
    assert.equal(table.value(24, id), row.sightTiles)
    assert.equal(table.value(27, id), row.armor)
    for (const field of [0, 17, 19, 22, 0x42, 0x43]) {
      assert.equal(table.value(field, id), table.value(field, from))
    }
  }
  const eight = rosterRecipe({ units: Array(8).fill({ from: 'ghost' }) })
  assert.equal(eight.units.at(-1).id, 268)
})

test('Barracks recipes price each new type without editing the stock Marine', () => {
  const demo = JSON.parse(readFileSync(new URL('./barracks.json', import.meta.url)))
  const classic = stock()
  const out = inspect(expandUnits(classic, rosterRecipe(demo)))
  for (const [field, first, second] of [[40, 75, 120], [41, 25, 40], [42, 144, 192], [46, 4, 6]]) {
    assert.equal(out.value(field, 261), first)
    assert.equal(out.value(field, 262), second)
    assert.equal(out.value(field, 0), classic.readUIntLE(offsets[field], field === 46 ? 1 : 2))
  }
  const one = demo.units[0]
  const dir = mkdtempSync(join(tmpdir(), 'barracks-'))
  try {
    const src = join(dir, 'stock.dat'), input = join(dir, 'one.json'), dest = join(dir, 'output.dat')
    writeFileSync(src, classic)
    writeFileSync(input, JSON.stringify({ units: [one] }))
    const summary = writeUnits(src, input, dest, undefined, true)
    assert.equal(summary.entries, 262)
    assert.deepEqual(summary.roster[0].production, one.production)
    assert.equal(inspect(readFileSync(dest)).value(46, 261), 4)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Barracks trial requires all rows to use supported producers and integer costs', () => {
  const [row] = JSON.parse(readFileSync(new URL('./barracks.json', import.meta.url))).units
  for (const bad of [{ producer: 'factory' }, { supply: 0 }, { supply: 1.5 }, { supply: 9 },
    { minerals: 2001 }, { minerals: 0 }, { gas: -1 }, { gas: '0' }, { buildTime: 47 },
    { buildTime: 1201 }, { slot: 1 }, { hotkey: 'm' }]) {
    assert.throws(() => rosterRecipe({ units: [{ ...row, production: { ...row.production, ...bad } }] }))
  }
  for (const units of [[row, row, row], [{ ...row, from: 'ghost' }], [row, { from: 0 }],
    [{ ...row, production: null }], [{ ...row, production: {} }], [{ ...row, id: 228 }]]) {
    assert.throws(() => rosterRecipe({ units }))
  }
})

test('native recipe rejects arbitrary references, missing IDs, partial HP and invalid counts', () => {
  const base = { from: 'marine' }
  for (const row of [
    { id: 262 }, { from: 106 }, { from: 261 }, { from: 'constructor' },
    { armor: 256 }, { sightTiles: 12 }, { groundWeapon: 1 }, { requirementsFrom: 0 },
    { hitPoints: 0 }, { hitPoints: 10000 }, { hitPoints256: 257 }, { hitPoints: 3, hitPoints256: 768 },
  ]) assert.throws(() => rosterRecipe({ units: [{ ...base, ...row }] }))
  for (const units of [[], Array(9).fill(base), [null], [{}]]) assert.throws(() => rosterRecipe({ units }))
})

// Independently decode the Tatti3 field directory. Keep literal classic
// offsets here so a wrong stride or partial-range mapping fails the comparison.
const offsets = [
  0, 228, 684, 1140, 1332, 2244, 2472, 2700, 3156, 4068, 4296, 4524, 4752,
  4980, 5208, 5436, 5664, 5892, 6120, 6348, 6576, 6804, 7032, 7944, 8172,
  8400, 8628, 8856, 9084, 9312, 9524, 9980, 10436, 10648, 10860, 11072,
  11284, 12196, 12580, 14404, 14860, 15316, 15772, 16228, 16684, 16912,
  17140, 17368, 17596, 17824, 18280, 18736, 19192, 19420, 19876,
]
function inspect(bytes) {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const u16 = at => d.getUint16(at, true), u32 = at => d.getUint32(at, true)
  assert.equal(u32(0), 0x2b746144)
  assert.equal(u16(4), 1)
  const count = u32(8), fields = new Map()
  let next = 16 + u32(12) * 12, last = -1
  for (let i = 0; i < u32(12); i++) {
    const header = 16 + i * 12
    const field = u16(header), size = 2 ** u16(header + 2)
    const start = u32(header + 4), length = u32(header + 8)
    assert.equal(start, next)
    assert.ok(field > last)
    const stride = [36, 37, 38].includes(field) ? (field === 38 ? 8 : 4) : size
    if (![64, 80, 81, 82].includes(field)) assert.equal(length, stride * count)
    fields.set(field, {
      header, start, stride, size, data: bytes.subarray(start, start + length),
      scalar: i => size === 1 ? d.getUint8(start + i) : size === 2 ? u16(start + i * 2) : u32(start + i * 4),
    })
    next += length
    last = field
  }
  assert.equal(next, bytes.length)
  return { count, fields, minor: u16(6), value: (field, id) => fields.get(field).scalar(id) }
}

function words(...values) {
  const data = Buffer.alloc(values.length * 2)
  values.forEach((v, i) => data.writeUInt16LE(v, 2 * i))
  return data
}

// Synthetic 1.10 file with separate unit creation programs, buttons and AI
// guard lists. It is assembled without the implementation under test.
function extended() {
  const fields = []
  for (let id = 0; id <= 85; id++) {
    if (id >= 54 && id < 64) continue
    const width = id === 64 || id === 65 || id === 79 ? 1 : [4, 8, 22, 78, 81].includes(id) ? 4 : 2
    const stride = [36, 37].includes(id) ? 4 : id === 38 ? 8 : width
    let data = Buffer.alloc(stride * 261)
    if (id === 43) words(2, 6).copy(data)
    if (id === 64) data = words(0, 0, 0xff02, 111, 0xffff, 1, 0xff40, 3, 4, 0xffff, 0xffff)
    if (id === 65) data[1] = 1
    if (id === 66) words(0, 211).copy(data)
    if (id === 67) words(8, 413).copy(data)
    if (id === 68) words(10, 18).copy(data)
    if (id === 69) words(0xffff, 5).copy(data)
    if (id === 79) data[0] = 1
    if (id === 80) data = words(31)
    if (id === 81) data = Buffer.from([0, 1, 0, 0])
    if (id === 82) data = words(7)
    fields.push([id, width, data])
  }
  const header = Buffer.alloc(16 + 12 * fields.length)
  header.write('Dat+')
  words(1, 10, 261, 0, fields.length, 0).copy(header, 4)
  let offset = header.length
  for (const [i, [id, width, data]] of fields.entries()) {
    const at = 16 + 12 * i
    words(id, Math.log2(width)).copy(header, at)
    header.writeUInt32LE(offset, at + 4)
    header.writeUInt32LE(data.length, at + 8)
    offset += data.length
  }
  return Buffer.concat([header, ...fields.map(f => f[2])])
}

test('all 54 classic columns survive conversion, including every rectangle and sparse edge', () => {
  const source = stock()
  const out = expandUnits(source, recipe)
  const { value, fields, minor, count } = inspect(out)
  assert.deepEqual(source, stock())
  assert.deepEqual(out, expandUnits(source, recipe))
  assert.equal(minor, 4)
  assert.equal(count, 263)
  assert.equal(fields.size, 57)
  for (let f = 0; f < 54; f++) {
    const [first, rows] = f === 3 || f === 37 ? [106, 96] : [29, 32, 33, 34, 35].includes(f) ? [0, 106] : [0, 228]
    const width = (offsets[f + 1] - offsets[f]) / rows
    const col = fields.get(f)
    for (let n = 0; n < rows; n++) {
      const at = offsets[f] + n * width
      if (width === col.stride) {
        const start = (n + first) * width
        assert.deepEqual(col.data.subarray(start, start + width), source.subarray(at, at + width))
      } else {
        assert.equal(value(f, n + first), source.readUIntLE(at, width))
      }
    }
  }
  for (let i = 228; i <= 260; i++) {
    for (const f of [1, 2, 3]) assert.equal(value(f, i), 228)
    for (const f of [12, 13, 14, 15, 16]) assert.equal(value(f, i), 23)
    for (const f of [17, 19]) assert.equal(value(f, i), 130)
    assert.equal(value(24, i), 1)
  }
  for (const row of recipe.units) {
    assert.equal(value(8, row.id), row.hitPoints256)
    assert.equal(value(27, row.id), row.armor)
    assert.equal(value(43, row.id), 0)
    assert.equal(value(0x42, row.id), 0)
    assert.equal(value(0x43, row.id), 0)
  }
  assert.equal(value(3, 0), 228)
  assert.equal(value(3, 202), 228)
  assert.equal(value(0x41, 35), 1)
  assert.equal(value(0x41, 58), 0)
  assert.equal(fields.has(0x40), false)
  assert.equal(fields.has(0x44), false)
})

test('Tatti3 creation programs receive independent owners and word offsets, artwork stays referenced', () => {
  const input = extended()
  const overrides = { ...recipe.units[1], requirementsFrom: 1, wireframeFrom: 1, buttonsFrom: 1, iconFrom: 1 }
  const out = expandUnits(input, { units: [recipe.units[0], overrides] })
  assert.deepEqual(input, extended())
  const { fields, value, count, minor } = inspect(out)
  assert.deepEqual([count, minor], [263, 10])
  for (const [f, prev] of inspect(input).fields) {
    const length = prev.data.length - (f === 64 ? 2 : 0)
    assert.deepEqual(fields.get(f).data.subarray(0, length), prev.data.subarray(0, length))
  }
  assert.deepEqual([value(43, 261), value(43, 262)], [11, 15])
  assert.deepEqual(fields.get(64).data.subarray(20),
    words(261, 0xff02, 111, 0xffff, 262, 0xff40, 3, 4, 0xffff, 0xffff))
  assert.deepEqual([65, 66, 67, 68, 69].map(f => value(f, 262)), [1, 211, 413, 18, 5])
  assert.deepEqual([78, 79].map(f => value(f, 261)), [0, 1])
  assert.equal(value(80, 0), 31)
  const next = expandUnits(out, { units: [{ id: 263, from: 262, minerals: 72 }] })
  assert.equal(inspect(next).value(40, 263), 72)
  assert.equal(inspect(next).value(40, 262), 0)
  assert.equal(describeUnits(next, [263]).units[0].requirementWords, 4)
})

test('classic overlay imports stats but retains Dat+ program offsets, buttons and reserved slots', () => {
  const classic = stock()
  const expanded = expandUnits(extended(), recipe, classic)
  const { value } = inspect(expanded)
  assert.equal(value(8, 0), classic.readUInt32LE(3156))
  assert.equal(value(43, 0), 2)
  assert.equal(value(68, 261), 10)
  assert.equal(value(40, 228), 0)
  assert.equal(value(19, 262), classic[6348])
})

test('invalid versions, lengths, overlaps, list bounds, opcodes, IDs and unavailable references fail closed', () => {
  const base = extended()
  const { fields } = inspect(base)
  for (const corrupt of [
    b => b.writeUInt16LE(11, 6),
    b => b.writeUInt32LE(10, 8),
    b => b.writeUInt32LE(0, fields.get(0).header + 8),
    b => b.writeUInt32LE(fields.get(1).start, fields.get(0).header + 4),
    b => b.writeUInt16LE(3, fields.get(2).header + 2),
    b => b.writeUInt16LE(5, fields.get(43).start),
    b => b.writeUInt16LE(0xff40, fields.get(64).start + 4),
    b => b.writeUInt16LE(0, fields.get(64).start + 20),
    b => b.writeUInt32LE(2, fields.get(78).start),
  ]) {
    const bad = Buffer.from(base)
    corrupt(bad)
    assert.throws(() => expandUnits(bad, recipe))
  }
  for (const bad of [{ id: 228 }, { id: 262 }, { from: 260 }, { from: 261 }, { from: -1 },
    { armor: 256 }, { hitPoints256: 0 }, { id2: 3 }, { requirementsFrom: 1 }, { buttonsFrom: 0 }]) {
    assert.throws(() => expandUnits(stock(), { units: [{ id: 261, from: 0, ...bad }] }))
  }
})

test('author file command never overwrites the source or an existing export', () => {
  const dir = mkdtempSync(join(tmpdir(), 'unit-author-'))
  try {
    const src = join(dir, 'input.dat'), path = join(dir, 'example.json'), dest = join(dir, 'new.dat')
    writeFileSync(src, stock())
    writeFileSync(path, JSON.stringify(recipe))
    assert.throws(() => writeUnits(src, path, src), /EEXIST/)
    const result = writeUnits(src, path, dest)
    assert.equal(result.entries, 263)
    assert.deepEqual(readFileSync(dest), expandUnits(stock(), recipe))
    assert.throws(() => writeUnits(src, path, dest), /EEXIST/)
    assert.deepEqual(readFileSync(src), stock())
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
