import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { applyRules, missionRules, readRules } from './rules.mjs'
import { sections } from './scenario.mjs'

function roster(name) {
  return JSON.parse(readFileSync(new URL('./doctrines/' + name + '-first.json', import.meta.url), 'utf8'))
}

function chunk(name, bytes) {
  const header = Buffer.alloc(8)
  header.write(name)
  header.writeUInt32LE(bytes.length, 4)
  return Buffer.concat([header, bytes])
}

function scenario() {
  return Buffer.concat([
    chunk('VER ', Buffer.from([205, 0])),
    chunk('PUNI', Buffer.alloc(5700, 1)),
    chunk('PTEx', Buffer.alloc(38 * 44, 1)),
    chunk('PUPx', Buffer.alloc(38 * 61, 1)),
    chunk('UNIT', Buffer.alloc(36, 2)),
    chunk('TRIG', Buffer.alloc(2400, 3)),
  ])
}

for (const [name, infantry] of [['infantry', 1], ['armor', 2]]) {
  test(name + ' first assigns distinct Terran production and research to the intended slots', () => {
    const input = scenario()
    const output = applyRules(input, readRules(roster(name)))
    assert.deepEqual(input, scenario())
    const tables = {}
    sections(output, (tag, bytes) => { tables[tag] = bytes })
    assert.deepEqual(tables.UNIT, Buffer.alloc(36, 2))
    assert.deepEqual(tables.TRIG, Buffer.alloc(2400, 3))

    // Read the staged CHK independently. Every changed cell must opt out of map defaults.
    for (const slot of [1, 2]) {
      const cell = (bytes, count, id, columns) => {
        const index = (slot - 1) * count + id
        assert.equal(bytes[13 * columns * count + index], 0)
        return Array.from({ length: columns }, (_, i) => bytes[i * 12 * count + index])
      }
      const bio = slot === infantry
      const production = [3, 5, 32, 34, 120].flatMap(id => cell(tables.PUNI, 228, id, 1))
      assert.deepEqual(production, bio ? [0, 0, 1, 1, 0] : [1, 1, 0, 0, 1])
      assert.deepEqual(cell(tables.PTEx, 44, 0, 2), bio ? [1, 1] : [0, 0]) // Stim
      assert.deepEqual(cell(tables.PTEx, 44, 3, 2), bio ? [0, 0] : [1, 1]) // Mines
      assert.deepEqual(cell(tables.PTEx, 44, 5, 2), bio ? [0, 0] : [1, 0]) // Siege research
      assert.deepEqual(cell(tables.PUPx, 61, 0, 2), bio ? [3, 1] : [1, 0])
      assert.deepEqual(cell(tables.PUPx, 61, 1, 2), bio ? [1, 0] : [3, 1])
      for (const id of [0, 2, 7, 106, 109, 110, 111, 112, 113, 123]) {
        assert.equal(tables.PUNI[(13 + slot - 1) * 228 + id], 1)
      }
    }
    for (const rows of Object.values(roster(name))) {
      assert.ok(rows.every(row => row.slot === 1 || row.slot === 2))
    }
  })
}

test('a mission can swap both doctrines without changing unrelated campaign permissions', () => {
  const cpu = { slot: 6, id: 3, enabled: false }
  const shared = roster('infantry')
  shared.availability.push(cpu)
  const overrides = roster('armor')
  const combined = missionRules(readRules(shared), overrides)
  overrides.availability.push(cpu)
  assert.deepEqual(combined, readRules(overrides))
})
