import assert from 'node:assert/strict'
import test from 'node:test'
import { applyRules, missionRules, readRules } from './rules.mjs'
import { readMod } from './mod.mjs'

function chunk(name, bytes) {
  const header = Buffer.alloc(8)
  header.write(name)
  header.writeUInt32LE(bytes.length, 4)
  return Buffer.concat([header, bytes])
}

function map(version, ...chunks) {
  return Buffer.concat([chunk('VER ', Buffer.from([version, 0])), ...chunks])
}

const unit = { slot: 8, id: 227, enabled: false }
const tech = { slot: 2, id: 23, available: true, researched: false }
const level = { slot: 8, id: 45, start: 2, max: 3 }
const cost = { id: 23, minerals: 100, gas: 75, time: 1100, energy: 0 }
const upgrade = { id: 45, minerals: 120, mineralFactor: 55, gas: 70, gasFactor: 25, time: 840, timeFactor: 12 }

test('tech rules normalize by physical slot then id without changing previous pack identities', () => {
  const second = { ...unit, slot: 2 }
  const first = { ...second, id: 1 }
  const a = readRules({ availability: [unit, first, second], deposits: { gas: 8000, minerals: 2000 } })
  const b = readRules({ deposits: { minerals: 2000, gas: 8000 }, availability: [second, unit, first] })
  assert.equal(JSON.stringify(a), JSON.stringify(b))
  assert.deepEqual(a.availability, [first, second, unit])
  assert.equal(JSON.stringify(readRules({ resourceBonus: { gas: 50 }, techCosts: [] })),
    '{"units":[],"weapons":[],"resourceBonus":{"minerals":0,"gas":50}}')
  assert.equal(JSON.stringify(readRules({ weapons: [{ damage: 10, id: 2 }] })),
    '{"units":[],"weapons":[{"id":2,"damage":10}]}')
})

test('existing campaigns retain the serialized mission rules used for their pack and save identity', () => {
  const mod = readMod({
    format: 1, id: 'legacy', version: '1.0.0', gameBuild: 13515, mode: 'coop', players: 2,
    title: 'Legacy', entry: 'campaign.json',
    rules: {
      units: [{ id: 8, gas: 20 }, { id: 0, gas: 123 }, { id: 5, minerals: 60 }],
      weapons: [{ id: 12, damage: 5 }, { id: 2, bonus: 3 }], resourceBonus: { gas: 25 },
    },
  })
  const spec = { missions: [{ file: 'Mission.scx', rules: {
    units: [{ id: 5, minerals: 55, hitPoints: 40 }, { id: 3, armor: 2 }, { id: 0, armor: 1 }],
    weapons: [{ id: 9, bonus: 4 }, { id: 2, damage: 15 }],
  } }] }
  // pack.mjs hashes JSON.stringify of these merged rows. Deep equality
  // alone misses a field that moved ahead of another property.
  const expected = JSON.stringify({
    units: [{ id: 0, gas: 123, armor: 1 }, { id: 3, armor: 2 }, { id: 5, minerals: 55, hitPoints: 40 }, { id: 8, gas: 20 }],
    weapons: [{ id: 2, bonus: 3, damage: 15 }, { id: 9, bonus: 4 }, { id: 12, damage: 5 }],
    resourceBonus: { minerals: 0, gas: 25 },
  })
  assert.equal(JSON.stringify(missionRules(mod.rules, spec.missions[0].rules)), expected)
  // An archive stores the normalized mod and the original mission declarations separately.
  const archived = readMod(JSON.parse(JSON.stringify(mod)))
  const campaign = JSON.parse(JSON.stringify(spec))
  assert.equal(JSON.stringify(missionRules(archived.rules, campaign.missions[0].rules)), expected)
})

test('reject ambiguous, out-of-range and incomplete RTS settings', () => {
  for (const invalid of [
    { availability: [unit, unit] }, { availability: [{ ...unit, slot: 9 }] }, { availability: [{ ...unit, id: 228 }] },
    { availability: [{ ...unit, enabled: 1 }] }, { availability: [{ ...unit, slot: 0 }] },
    { research: [{ ...tech, id: 44 }] }, { research: [{ ...tech, researched: 0 }] },
    { research: [{ id: 1, slot: 1, available: true }] }, { research: [{ ...tech, extra: false }] },
    { upgradeLevels: [{ ...level, start: 4 }] }, { upgradeLevels: [{ ...level, max: 256 }] },
    { upgradeLevels: [{ ...level, start: -1 }] }, { upgradeLevels: [{ ...level, id: 61 }] },
    { techCosts: [{ ...cost, gas: 65536 }] }, { techCosts: [cost, cost] }, { techCosts: [{ id: 3 }] },
    { upgradeCosts: [{ ...upgrade, gasFactor: 0.5 }] }, { upgradeCosts: null },
    { deposits: { minerals: 0 } }, { deposits: { gas: 65536 } }, { deposits: {} }, { deposits: { oil: 1 } },
  ]) assert.throws(() => readRules(invalid))
})

test('mission overrides inherit prices and per-slot permissions independently', () => {
  const shared = readRules({
    units: [{ id: 5, armor: 1 }], weapons: [{ id: 1, damage: 11 }], resourceBonus: { gas: 30 },
    availability: [unit, { ...unit, slot: 1 }], research: [tech], upgradeLevels: [level],
    techCosts: [cost], upgradeCosts: [upgrade], deposits: { gas: 3500, minerals: 1000 },
  })
  const before = structuredClone(shared)
  const local = {
    units: [{ id: 5, minerals: 30 }], weapons: [{ id: 1, bonus: 1 }], resourceBonus: { minerals: 400 },
    availability: [{ ...unit, enabled: true }], research: [{ ...tech, slot: 1, researched: true }],
    upgradeLevels: [{ ...level, slot: 5 }], techCosts: [{ id: 23, gas: 0 }],
    upgradeCosts: [{ id: 45, timeFactor: 20 }], deposits: { minerals: 2200 },
  }
  assert.deepEqual(missionRules(shared, local), readRules({
    units: [{ id: 5, armor: 1, minerals: 30 }], weapons: [{ id: 1, damage: 11, bonus: 1 }],
    resourceBonus: { minerals: 400, gas: 0 },
    availability: [{ ...unit, slot: 1 }, { ...unit, enabled: true }],
    research: [tech, ...local.research], upgradeLevels: [level, ...local.upgradeLevels],
    techCosts: [{ ...cost, gas: 0 }], upgradeCosts: [{ ...upgrade, timeFactor: 20 }],
    deposits: { minerals: 2200, gas: 3500 },
  }))
  assert.equal(missionRules(shared, undefined), shared)
  assert.deepEqual(missionRules(undefined, local), readRules(local))
  assert.deepEqual(missionRules(shared, { research: [tech] }), shared)
  assert.throws(() => missionRules(shared, { research: [tech, tech] }), /Duplicate/)
  assert.deepEqual(shared, before)
})

test('slot overrides mirror both layouts and preserve other cells, defaults, owners and triggers', () => {
  const tables = {
    PUNI: Buffer.alloc(5700, 1), PTEC: Buffer.alloc(912, 1), PTEx: Buffer.alloc(1672, 1),
    UPGR: Buffer.alloc(1748, 1), PUPx: Buffer.alloc(2318, 1),
  }
  const source = () => map(63, chunk('OWNR', Buffer.alloc(12, 6)), chunk('TRIG', Buffer.alloc(2400, 43)),
    ...Object.entries(tables).map(([name, bytes]) => chunk(name, bytes)))
  const before = source()
  const actual = applyRules(before, readRules({ availability: [unit, { slot: 1, id: 106, enabled: true }],
    research: [tech, { slot: 8, id: 43, available: false, researched: true }],
    upgradeLevels: [level, { slot: 2, id: 60, max: 255, start: 0 }] }))
  assert.deepEqual(before, source())
  tables.PUNI[1823] = 0
  tables.PUNI[2964 + 1823] = 0
  tables.PUNI[2964 + 106] = 0
  // P2 id 23, then P8 id 43 in the expanded layout only.
  tables.PTEC[288 + 47] = 0
  tables.PTEC[624 + 47] = 0
  tables.PTEx[528 + 67] = 0
  tables.PTEx[1144 + 67] = 0
  tables.PTEx[351] = 0
  tables.PTEx[1144 + 351] = 0
  tables.UPGR[367] = 3
  tables.UPGR[552 + 367] = 2
  tables.UPGR[1196 + 367] = 0
  tables.PUPx[472] = 3
  tables.PUPx[732 + 472] = 2
  tables.PUPx[1586 + 472] = 0
  tables.PUPx[121] = 255
  tables.PUPx[732 + 121] = 0
  tables.PUPx[1586 + 121] = 0
  assert.deepEqual(actual, source())
})

test('costs patch only the requested columns in classic and Brood War, preserving UPGx padding', () => {
  for (const [name, length, base, count, key, row, values] of [
    ['TECS', 216, 24, 24, 'techCosts', cost, [100, 75, 1100, 0]],
    ['TECx', 396, 44, 44, 'techCosts', cost, [100, 75, 1100, 0]],
    ['UPGS', 598, 46, 46, 'upgradeCosts', upgrade, [120, 55, 70, 25, 840, 12]],
    ['UPGx', 794, 62, 61, 'upgradeCosts', upgrade, [120, 55, 70, 25, 840, 12]],
  ]) {
    const id = count - 1
    const version = name.endsWith('x') ? 206 : 59
    const bytes = Buffer.alloc(length, 0xa5)
    bytes[id] = 1
    const pack = () => map(version, chunk(name, bytes))
    const patch = readRules({ [key]: [{ id, time: 0 }] })
    assert.throws(() => applyRules(pack(), patch), /defaults/)
    const changed = applyRules(pack(), readRules({ [key]: [{ ...row, id }] }))
    bytes[id] = 0
    for (const [i, value] of values.entries()) bytes.writeUInt16LE(value, base + 2 * (i * count + id))
    assert.deepEqual(changed, pack())
    for (const gas of [12, 34]) {
      bytes.writeUInt16LE(1234, base + 2 * ((name.startsWith('U') ? 4 : 2) * count + id))
      bytes.writeUInt16LE(gas, base + 2 * ((name.startsWith('U') ? 2 : 1) * count + id))
      const variant = applyRules(pack(), patch)
      bytes.writeUInt16LE(0, base + 2 * ((name.startsWith('U') ? 4 : 2) * count + id))
      assert.deepEqual(variant, pack())
    }
  }
})

test('missing, duplicate, malformed and incompatible tech sections fail before export', () => {
  const patch = readRules({ research: [tech] })
  const classic = chunk('PTEC', Buffer.alloc(912))
  const bw = chunk('PTEx', Buffer.alloc(1672))
  assert.throws(() => applyRules(map(63, bw, bw), patch), /Duplicate/)
  assert.throws(() => applyRules(map(59, bw), patch), /classic/)
  assert.throws(() => applyRules(map(205, classic), patch), /Brood War/)
  assert.throws(() => applyRules(map(63, classic), readRules({ research: [{ ...tech, id: 24 }] })), /Brood War/)
  assert.throws(() => applyRules(map(205), patch), /Export/)
  assert.throws(() => applyRules(map(205, chunk('PTEx', Buffer.alloc(1671))), patch), /size/)
  assert.throws(() => applyRules(map(205, chunk('PTEx', Buffer.alloc(1672, 2))), patch), /selector/)
  assert.throws(() => applyRules(map(59, chunk('UPGS', Buffer.alloc(599))), readRules({ upgradeCosts: [upgrade] })), /size/)
  assert.throws(() => applyRules(map(205, chunk('UPGx', Buffer.alloc(794, 2))), readRules({ upgradeCosts: [upgrade] })), /selector/)
  assert.throws(() => applyRules(map(0, bw), patch), /version/)
})

test('placed deposits set the resource validity bit and amount, leaving buildings and other units intact', () => {
  const ids = [176, 177, 178, 188, 110, 149, 157, 0, 214]
  const units = Buffer.alloc(36 * ids.length, 0xa4)
  for (const [i, id] of ids.entries()) units.writeUInt16LE(id, 36 * i + 8)
  const pack = () => map(205, chunk('UNIT', units))
  const before = pack()
  const minerals = readRules({ deposits: { minerals: 65535 } })
  const gas = readRules({ deposits: { gas: 1 } })
  const both = readRules({ deposits: { minerals: 65535, gas: 1 } })
  for (let i = 0; i < 3; i++) {
    units[36 * i + 14] |= 16
    units.writeUInt32LE(65535, 36 * i + 20)
  }
  assert.deepEqual(applyRules(before, minerals), pack())
  units[108 + 14] |= 16
  units.writeUInt32LE(1, 108 + 20)
  assert.deepEqual(applyRules(before, both), pack())
  assert.deepEqual(applyRules(applyRules(before, minerals), gas), pack())
  assert.throws(() => applyRules(map(205, chunk('UNIT', units.subarray(0, 36))), both), /gas/)
  assert.throws(() => applyRules(map(205, chunk('UNIT', units.subarray(1))), gas), /UNIT/)
  assert.throws(() => applyRules(map(205), gas), /UNIT/)
})
