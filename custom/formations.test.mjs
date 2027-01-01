import assert from 'node:assert/strict'
import test from 'node:test'
import { placeFormations } from './formations.mjs'
import { sections } from './scenario.mjs'

function chunk(name, bytes) {
  const header = Buffer.alloc(8)
  header.write(name)
  header.writeUInt32LE(bytes.length, 4)
  return Buffer.concat([header, bytes])
}

function fixture(width = 128, height = 128) {
  const dim = Buffer.alloc(4)
  dim.writeUInt16LE(width)
  dim.writeUInt16LE(height, 2)
  const owners = Buffer.from([6, 6, 0, 0, 0, 5, 0, 5, 0, 0, 0, 0])
  const units = Buffer.alloc(36 * 3)
  for (const [i, id] of [0xffffffff, 2, 0].entries()) {
    units.writeUInt32LE(id, i * 36)
    units.writeUInt16LE(32 + 64 * i, i * 36 + 4)
    units.writeUInt16LE(64, i * 36 + 6)
  }
  units.writeUInt32LE(3, 32)
  return {
    summary: { usesEud: false, width, height, players: [...owners].map(controller => ({ controller })) },
    data: Buffer.concat([chunk('DIM ', dim), chunk('OWNR', owners), chunk('UNIT', units),
      chunk('TRIG', Buffer.alloc(4800, 42)), chunk('STR ', Buffer.from('fixture'))]),
  }
}

const grid = { slot: 1, type: 0, x: 80, y: 112, columns: 20, rows: 10, spacingX: 32, spacingY: 40 }
const plan = (...formations) => ({ formations })

test('two 200-unit armies preserve each existing record and use unique serials and physical slots', () => {
  const source = fixture()
  const recipe = plan(grid, { ...grid, slot: 2, type: 37, x: 1328 })
  const { revised, report } = placeFormations(source, recipe)
  assert.deepEqual(source.data, fixture().data)
  assert.deepEqual(placeFormations(source, recipe).revised, revised)
  assert.deepEqual([report.before, report.added, report.after, report.limit], [3, 400, 403, 1700])
  const original = sections(source.data).parts.get('UNIT')
  const units = sections(revised).parts.get('UNIT')
  const offset = original.byteOffset - source.data.byteOffset
  assert.deepEqual(revised.subarray(0, offset - 4), source.data.subarray(0, offset - 4))
  assert.deepEqual(revised.subarray(offset + units.length), source.data.subarray(offset + original.length))
  assert.deepEqual(units.subarray(0, original.length), original)
  const used = new Set([0xffffffff, 2, 3, 0])
  for (let index = 0; index < 400; index++) {
    const at = original.length + 36 * index
    const serial = units.readUInt32LE(at)
    assert.ok(!used.has(serial))
    used.add(serial)
    const expected = Buffer.alloc(36)
    expected.writeUInt32LE(index === 0 ? 1 : index + 3)
    expected.writeUInt16LE((index < 200 ? 80 : 1328) + index % 20 * 32, 4)
    expected.writeUInt16LE(112 + Math.floor((index % 200) / 20) * 40, 6)
    expected[8] = index < 200 ? 0 : 37
    expected[14] = 1
    expected[16] = index < 200 ? 0 : 1
    assert.deepEqual(units.subarray(at, at + 36), expected)
  }
})

test('large army budgets count existing records and require explicit extended limits', () => {
  const source = fixture()
  const last = { ...grid, rows: 1, columns: 47, y: 3000 }
  const standard = plan({ ...grid, rows: 33, columns: 50 }, last)
  assert.equal(placeFormations(source, standard).report.after, 1700)
  const large = plan({ ...grid, rows: 67, columns: 50 }, last)
  assert.throws(() => placeFormations(source, large), /1700/)
  const extended = { ...large, extended: true }
  assert.equal(placeFormations(source, extended).report.after, 3400)
  assert.throws(() => placeFormations(source, { ...extended,
    formations: [...large.formations, { ...last, columns: 1, y: 3100 }] }), /3400/)
  assert.throws(() => placeFormations(source, { ...large, extended: 1 }), /extended/)
  source.summary.usesEud = true
  assert.throws(() => placeFormations(source, extended), /EUD/)
})

test('non-square and extended dimensions check both grid edges in pixels', () => {
  const source = fixture(512, 64)
  const corner = { ...grid, slot: 8, type: 104, x: 16336, y: 1992, columns: 2, rows: 2 }
  const units = sections(placeFormations(source, plan(corner)).revised).parts.get('UNIT')
  assert.equal(units.readUInt16LE(units.length - 32), 16368)
  assert.equal(units.readUInt16LE(units.length - 30), 2032)
  for (const key of ['x', 'y']) {
    assert.throws(() => placeFormations(source, plan({ ...corner, [key]: corner[key] + 1 })), /centers/)
  }
  assert.throws(() => placeFormations(fixture(513), plan(grid)), /dimensions/)
  source.summary.height = 65
  assert.throws(() => placeFormations(source, plan(grid)), /dimensions/)
})

test('reject unsafe types, slots, grid sizes and duplicate centers within and between formations', () => {
  const source = fixture()
  for (const fields of [
    { slot: 0 }, { slot: 3 }, { slot: 12 }, { type: 4 }, { type: 214 }, { type: 176 }, { type: 106 },
    { type: -1 }, { x: 15 }, { y: 0 }, { x: 16.5 }, { columns: 0 }, { spacingX: 31 }, { spacingY: '32' },
    { rows: 1e20 }, { serial: 10 }, { command: 'attack' },
  ]) assert.throws(() => placeFormations(source, plan({ ...grid, ...fields })))
  assert.throws(() => placeFormations(source, plan({ ...grid, x: 32, y: 64 })), /already uses center/)
  assert.throws(() => placeFormations(source, plan(grid, { ...grid, x: 112, slot: 2 })), /already uses center/)
  assert.throws(() => placeFormations(source, plan()), /1 to 128/)
  assert.throws(() => placeFormations(source, plan(...Array(129).fill(grid))), /1 to 128/)
  assert.throws(() => placeFormations(source, { ...plan(grid), replace: true }), /Expected/)
  source.summary.players[0].controller = 5
  assert.throws(() => placeFormations(source, plan(grid)), /active/)
})

test('reject native melee and incomplete or duplicate scenario sections', () => {
  const source = fixture()
  const append = extra => placeFormations({ ...source, data: Buffer.concat([source.data, extra]) }, plan(grid))
  assert.throws(() => append(chunk('SCMF', Buffer.from('coop-melee-v1'))), /melee/)
  assert.throws(() => append(chunk('UNIT', Buffer.alloc(0))), /Duplicate/)
  assert.throws(() => append(Buffer.alloc(7)), /Incomplete/)
  const offset = sections(source.data).parts.get('UNIT').byteOffset - source.data.byteOffset
  source.data = Buffer.concat([source.data.subarray(0, offset - 8), chunk('UNIT', Buffer.alloc(35))])
  assert.throws(() => placeFormations(source, plan(grid)), /complete/)
})
