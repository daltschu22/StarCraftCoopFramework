import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileFactions, appendNames } from './factions.mjs'
import { sections, readText } from './scenario.mjs'

function chunk(name, payload) {
  const header = Buffer.alloc(8)
  header.write(name)
  header.writeUInt32LE(payload.length, 4)
  return Buffer.concat([header, payload])
}
function scenario(wide = false) {
  const width = wide ? 4 : 2
  const text = Buffer.alloc(width * 3 + 6)
  text.writeUIntLE(2, 0, width)
  text.writeUIntLE(width * 3, width, width)
  text.writeUIntLE(width * 3, width * 2, width)
  text.write('Basin', width * 3)
  const owners = Buffer.alloc(12)
  owners[0] = owners[1] = 6
  const data = Buffer.concat([
    chunk('VER ', Buffer.from([205, 0])), chunk('DIM ', Buffer.from([64, 0, 64, 0])),
    chunk('OWNR', owners), chunk('SIDE', Buffer.alloc(12, 1)), chunk('PUNI', Buffer.alloc(5700, 1)),
    chunk('UNIT', Buffer.alloc(0)), chunk(wide ? 'STRx' : 'STR ', text),
    chunk('UNIx', Buffer.alloc(4168, 1)), chunk('TRIG', Buffer.alloc(2400, 0x33)),
  ])
  return { data, summary: { width: 64, height: 64, usesEud: false, players: [{ controller: 6 }, { controller: 6 }] } }
}
const recipe = () => JSON.parse(readFileSync(new URL('./doctrines/crosswind-factions.json', import.meta.url)))

for (const wide of [false, true]) test('faction IDs resolve before export with ' + (wide ? 'STRx' : 'STR'), () => {
  const source = scenario(wide)
  const untouched = Buffer.from(source.data)
  const { revised, report } = compileFactions(source, recipe())
  assert.deepEqual(untouched, source.data)
  assert.deepEqual(report.bindings.map(u => [u.id, u.native]), [[256, 32], [257, 2]])
  let settings, permissions
  const { parts, triggers } = sections(revised, (key, data) => {
    if (key === 'UNIx') settings = data
    if (key === 'PUNI') permissions = data
  })
  const name = readText(parts)
  assert.equal(name(1), 'Basin')
  assert.equal(name(2), 'Basin')
  assert.equal(name(settings.readUInt16LE(3192 + 64)), 'Survey Pyro')
  assert.equal(name(settings.readUInt16LE(3192 + 4)), 'Dune Runner')
  assert.equal(settings.readUInt32LE(228 + 4 * 32), 80 * 256)
  assert.equal(settings.readUInt16LE(2280 + 4), 85)
  assert.deepEqual([permissions[32], permissions[2], permissions[228 + 32], permissions[228 + 2]], [1, 0, 0, 1])
  assert.equal(permissions[3], 0)
  assert.equal(permissions[228 + 34], 0)
  assert.equal(parts.get('UNIT').length, 36 * 6)
  assert.equal(parts.get('UNIT').readUInt16LE(8), 32)
  assert.equal(parts.get('UNIT').readUInt16LE(3 * 36 + 8), 2)
  assert.deepEqual(triggers, sections(untouched).triggers)
})

test('reject mixed slots, invalid IDs, unsupported assignments and invalid stats', () => {
  for (const edit of [
    r => { r.units[0].id = 227 }, r => { r.units[1].native = 32 },
    r => { r.races[0].base = 'zerg' }, r => { r.races[1].players = [1] },
    r => { r.formations[0].type = 257 }, r => { r.units[0].stats.gas = -1 },
    r => { r.units[0].name = 'Bad\0Name' }, r => { r.races[0].units = [999] },
    r => { r.races[1].disable = [2] }, r => { r.units[1].stats.offset = 9 },
  ]) {
    const r = recipe()
    edit(r)
    assert.throws(() => compileFactions(scenario(), r))
  }
})
test('do not reinterpret existing units silently', () => {
  const { revised } = compileFactions(scenario(), recipe())
  const current = { ...scenario(), data: revised }
  const r = recipe()
  delete r.formations
  assert.throws(() => compileFactions(current, r), /replacePlaced/)
  for (const u of r.units) u.replacePlaced = true
  assert.equal(compileFactions(current, r).report.rosterWarnings.length, 2)
})
test('bad string references and STR overflow fail before export', () => {
  assert.throws(() => appendNames(Buffer.from([1, 0, 3, 0]), 2, ['x']), /string table/)
  assert.throws(() => appendNames(Buffer.alloc(65534), 2, ['x']), /STRx/)
  assert.throws(() => appendNames(Buffer.from([255, 255, 255, 255]), 4, ['x']), /directory/)
})
