import assert from 'node:assert/strict'
import test from 'node:test'
import { tuneTable } from './arsenal.mjs'

test('unit and building rules only change the selected columns, including final slots', () => {
  const original = Buffer.alloc(19876, 0xaa)
  const expected = Buffer.from(original)
  expected.writeUInt32LE(123 * 256, 3156 + 227 * 4)
  expected[17140 + 227] = 3
  expected[16912 + 106] = 20
  expected[5892] = 129
  expected[6348] = 130
  expected.writeUInt16LE(0, 14860 + 106 * 2)
  const actual = tuneTable('units', original, [
    { id: 227, hitPoints256: 123 * 256, supplyRequiredHalf: 3 },
    { id: 106, supplyProvidedHalf: 20, minerals: 0 },
    { id: 0, groundWeapon: 129, airWeapon: 130 },
  ])
  assert.deepEqual(actual, expected)
  assert.deepEqual(original, Buffer.alloc(19876, 0xaa))
})

test('voice and appearance edits always read the initial slots and keep identity and orders', () => {
  const original = Buffer.alloc(19876)
  original[0] = 15
  original[1] = 72
  original.writeUInt16LE(42, 14404)
  original.writeUInt16LE(550, 11072)
  original.writeUInt16LE(300, 9524)
  original[5436] = 22
  const dst = tuneTable('units', original, [
    { id: 0, appearanceFrom: 1 }, { id: 1, appearanceFrom: 0, voiceFrom: 0 },
  ])
  assert.deepEqual([...dst.subarray(0, 2)], [72, 15])
  assert.equal(dst.readUInt16LE(14406), 42)
  assert.equal(dst.readUInt16LE(11074), 550)
  assert.equal(dst.readUInt16LE(9526), 300)
  assert.equal(dst[5437], 0)
  assert.throws(() => tuneTable('units', original, [{ id: 106, voiceFrom: 0 }]), /voice sets/)
  original[7032 + 106 * 4] = 1
  assert.throws(() => tuneTable('units', original, [{ id: 0, appearanceFrom: 106 }]), /buildings/)
})

test('weapon and movement endpoints and neighboring values', () => {
  const w = Buffer.alloc(5460)
  const expected = Buffer.from(w)
  expected.writeUInt32LE(256, 1690 + 4 * 129)
  expected.writeUInt16LE(88, 3640 + 2 * 129)
  expected[4160 + 129] = 12
  assert.deepEqual(tuneTable('weapons', w, [{ id: 129, maxRange: 256, damage: 88, cooldown: 12 }]), expected)
  const f = Buffer.alloc(3135)
  const updated = tuneTable('movement', f, [{ id: 208, speed256: 1600, turnRadius: 90 }])
  f.writeUInt32LE(1600, 418 + 4 * 208)
  f[2508 + 208] = 90
  assert.deepEqual(updated, f)
})

test('reject extended formats, ambiguous data, bad ranges and raw offsets', () => {
  for (const edit of [[{id: 0}], [{id: -1, damage: 5}], [{id: 130, damage: 5}],
    [{id: 1, minRange: 40}], [{id: 1, innerSplash: 20}], [{id: 1, damage: 1.1}],
    [{id: 1, cooldown: 0}], [{id: 1, bonus: 0}, {id: 1, bonus: 5}],
    [{id: 1, offset: 123}], [{id: 1, bonus: 65536}]]) {
    assert.throws(() => tuneTable('weapons', Buffer.alloc(5460), edit))
  }
  assert.throws(() => tuneTable('units', Buffer.alloc(19877), [{id: 1, armor: 1}]), /classic/)
  assert.throws(() => tuneTable('units', Buffer.alloc(19876), [{id: 1, groundWeapon: 131}]), /groundWeapon/)
})
