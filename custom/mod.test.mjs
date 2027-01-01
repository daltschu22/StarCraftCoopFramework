import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { readMod, scanAssets, snapshotAssets, stageDirectory, missionAssets, stageMissionAssets } from './mod.mjs'
import { applyRules, readRules, missionRules } from './rules.mjs'
import { validateRoutes } from './pack.mjs'
import { sections } from './scenario.mjs'
import { checkDatMap } from './scripts.mjs'

test('engine-dat checks native map IDs before packaging and preserves trigger groups', () => {
  const data = Buffer.alloc(8 + 36 + 8 + 2400)
  data.write('UNIT')
  data.writeUInt32LE(36, 4)
  data.write('TRIG', 44)
  data.writeUInt32LE(2400, 48)
  const t = data.subarray(52)
  const check = () => checkDatMap(data, 'C01 regular')
  data.writeUInt16LE(262, 16)
  assert.throws(check, /placement 1 uses unit 262/)
  data.writeUInt16LE(0, 16)
  t[15] = 3 // Bring
  t.writeUInt16LE(229, 12) // Any unit
  check()
  t.writeUInt16LE(264, 12)
  assert.throws(check, /trigger 1 uses unit 264/)
  t[17] = 2
  t[320 + 26] = 44 // Create Unit
  t.writeUInt16LE(261, 320 + 24)
  assert.throws(check, /trigger 1 uses unit 261/)
  t[320 + 28] = 2
  check()
  t[320 + 28] = 0
  t[320 + 26] = 9 // Display Text ignores the unit field
  check()
})

test('side missions return to their own hub and can reach the finale', () => {
  const hub = { id: 'C01', next: 'branch', targets: new Map([[2, 'C02'], [3, 'C03']]),
    hub: { requires: ['C02', 'C03'], then: 'C04' } }
  const graph = new Map([hub, ...['C02', 'C03', 'C04'].map(id =>
    ({ id, targets: new Map(), next: id === 'C04' ? 'end' : 'C01' }))].map(m => [m.id, m]))
  validateRoutes(graph)
  for (const patch of [{ then: 'C06' }, { then: 'C02' }, { then: 'end' }, { requires: [] },
    { requires: ['C03', 'C03'] }, { requires: ['C04'] }]) {
    const bad = structuredClone(graph)
    Object.assign(bad.get('C01').hub, patch)
    assert.throws(() => validateRoutes(bad))
  }
  graph.get('C02').next = 'C03'
  assert.throws(() => validateRoutes(graph))
})

test('mission overrides preserve shared fields and isolate staged resources', t => {
  const common = readRules({ units: [unit], weapons: [weapon], resourceBonus: { gas: 10 } })
  const local = missionRules(common, { units: [{ id: 0, armor: 7 }], weapons: [{ id: 0, bonus: 3 }] })
  assert.deepEqual(local.units, [{ ...unit, armor: 7 }])
  assert.deepEqual(local.weapons, [{ ...weapon, bonus: 3 }])
  assert.deepEqual(local.resourceBonus, { minerals: 0, gas: 10 })
  assert.equal(common.units[0].armor, 3)
  const dir = mkdtempSync(join(tmpdir(), 'campaign-assets-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const source = join(dir, 'assets')
  for (const name of ['variants', 'scmod']) mkdirSync(join(source, name), { recursive: true })
  for (const file of ['hero.grp', 'variants/blue.grp', 'scmod/script.json', 'variants/other.json']) {
    writeFileSync(join(source, file), file)
  }
  const assets = scanAssets(source)
  const blue = missionAssets(assets, { 'hero.grp': 'variants/blue.grp' })
  const staged = stageMissionAssets(blue, dir)
  assert.deepEqual(staged.files.map(f => f.key), ['hero.grp', 'scmod/script.json'])
  assert.equal(readFileSync(staged.files[0].path, 'utf8'), 'variants/blue.grp')
  assert.equal(readFileSync(stageMissionAssets(missionAssets(assets), dir).files[0].path, 'utf8'), 'hero.grp')
  for (const patch of [{ 'scmod/script.json': 'variants/other.json' }, { 'hero.grp': '../hero.grp' },
    { 'hero.grp': 'variants/other.json' }, { 'missing.grp': 'variants/blue.grp' }]) {
    assert.throws(() => missionAssets(assets, patch))
  }
  writeFileSync(join(source, 'variants/blue.grp'), 'modified')
  assert.throws(() => stageMissionAssets(blue, dir), /changed/)
})

const mod = { format: 1, id: 'signal', version: '1.0.0', title: 'Signal', entry: 'maps/Signal.scx',
  gameBuild: 13515, mode: 'coop', players: 2 }
const unit = { id: 0, hitPoints: 65, shields: 0, armor: 3, buildTime: 390, minerals: 60, gas: 25 }
const weapon = { id: 0, damage: 15, bonus: 2 }

test('manifest is explicit about build, player count and supported content', () => {
  for (const patch of [{ format: 2 }, { id: 1 }, { id: 'Bad ID' }, { title: '\n ' }, { version: '1.0' },
    { gameBuild: 13514 }, { mode: 'other' }, { mode: 'solo' }, { players: 1 }, { assets: 'D:/mods' },
    { hd: 1 }, { dll: 'local' }]) {
    assert.throws(() => readMod({ ...mod, ...patch }))
  }
  for (const entry of [null, '', '../map.scx', './map.scx', 'assets/file.scx', 'a//b.scx', 'AUX.scx',
    'C:/map.scx', 'remote\\map.scx', '/map.scm', 'a /b.scx', 'map.exe', 'map.scx:other.scx']) {
    assert.throws(() => readMod({ ...mod, entry }))
  }
  assert.equal(readMod({ ...mod, entry: 'campaign.json' }).players, 2)
  assert.equal(readMod({ ...mod, mode: 'solo', players: 1 }).players, 1)
  assert.equal(readMod({ ...mod, mode: 'solo', players: 1, entry: 'campaign.json' }).players, 1)
  assert.equal(readMod(mod).assets, false)
})

test('client requirements are closed, versioned and optional for ordinary mods', () => {
  const spec = { api: 'snapshot-v1', sha256: 'a'.repeat(64) }
  assert.ok(!Object.hasOwn(readMod(mod), 'client'))
  assert.deepEqual(readMod({ ...mod, client: spec }).client, spec)
  for (const client of [null, 'client.dll', {}, { ...spec, file: 'client.dll' }, { ...spec, url: 'https://example.org' },
    { ...spec, trusted: true }, { ...spec, api: 'future' }, { ...spec, sha256: '0'.repeat(63) },
    { ...spec, sha256: ['a'.repeat(64)] }, { ...spec, sha256: 'A'.repeat(64) }]) {
    assert.throws(() => readMod({ ...mod, client }))
  }
  const client = { ...spec, api: 'directory-v1' }
  assert.throws(() => readMod({ ...mod, client }), /co-op mod with assets/)
  assert.throws(() => readMod({ ...mod, client, assets: true, mode: 'solo', players: 1 }), /co-op mod with assets/)
  assert.deepEqual(readMod({ ...mod, client, assets: true }).client, client)
})

test('directory clients see an isolated copy of declared data only', t => {
  const parent = sandbox(t)
  const folder = join(parent, 'input')
  mkdirSync(folder)
  const file = join(folder, 'data.bin')
  writeFileSync(file, 'tested')
  const original = scanAssets(folder)
  writeFileSync(join(folder, 'extra.dll'), 'not part of the approved data')
  const staged = stageDirectory(original, parent)
  assert.deepEqual(readdirSync(staged.directory), ['data.bin'])
  writeFileSync(file, 'different')
  assert.equal(scanAssets(staged.directory).sha256, original.sha256)
  assert.throws(() => stageDirectory(original, parent), /changed/)
})

test('rules normalize order and reject empty edits, unsupported operations and invalid ranges', () => {
  for (const rules of [null, {}, { offset: 1 }, { units: [{}] }, { units: [unit, unit] },
    { units: [{ ...unit, hitPoints: 0 }] }, { units: [{ ...unit, id: 228 }] }, { units: [{ ...unit, gas: 65536 }] },
    { weapons: [{ ...weapon, id: 130 }] }, { weapons: [{ ...weapon, bonus: 2.4 }] }, { weapons: [weapon, weapon] },
    { units: [{id: 1}] }, { weapons: [{id: 1}] }, { units: [{id: 1, gas: null}] },
    { resourceBonus: {} }, { resourceBonus: { minerals: -3 } }, { resourceBonus: { gas: 1000001 } }]) {
    assert.throws(() => readRules(rules))
  }
  const last = { ...unit, id: 227 }
  assert.deepEqual(readRules({ units: [last, unit] }), readRules({ units: [unit, last] }))
  assert.deepEqual(readRules({ resourceBonus: { minerals: 30 } }).resourceBonus, { minerals: 30, gas: 0 })
})

function chunk(tag, data) {
  const header = Buffer.alloc(8)
  header.write(tag)
  header.writeUInt32LE(data.length, 4)
  return Buffer.concat([header, data])
}

test('only specified UNIS and UNIx fields change, including final rows and fractional HP encoding', () => {
  for (const [tag, count] of [['UNIS', 100], ['UNIx', 130]]) {
    const before = chunk(tag, Buffer.alloc(3648 + count * 4, 0xfe))
    const expected = Buffer.from(before)
    const table = expected.subarray(8)
    table[227] = 0
    table.writeUInt32LE(65 * 256, 1136)
    table.writeUInt16LE(0, 1594)
    table[1823] = 3
    table.writeUInt16LE(390, 2278)
    table.writeUInt16LE(60, 2734)
    table.writeUInt16LE(25, 3190)
    table.writeUInt16LE(15, 3648 + 2 * (count - 1))
    table.writeUInt16LE(2, table.length - 2)
    const rules = readRules({ units: [{ ...unit, id: 227 }], weapons: [{ ...weapon, id: count - 1 }] })
    assert.deepEqual(applyRules(before, rules), expected)
    assert.ok(before.subarray(8).every(n => n === 0xfe))
    assert.throws(() => applyRules(Buffer.concat([before, before]), rules), /Duplicate/)
    assert.throws(() => applyRules(chunk(tag, Buffer.alloc(5)), rules), /size/)
    assert.throws(() => applyRules(Buffer.alloc(0), rules), /editor/)
  }
  assert.throws(() => applyRules(chunk('UNIS', Buffer.alloc(4048)),
    readRules({ weapons: [{ ...weapon, id: 100 }] })), /Brood War/)
})

test('sparse changes preserve each difficulty, including zero costs, fractional HP and weapon upgrades', () => {
  for (const [name, count] of [['UNIS', 100], ['UNIx', 130]]) {
    const patch = readRules({ units: [{id: 0, hitPoints: 80}, {id: 1, gas: 0}], weapons: [{id: 1, damage: 12}] })
    const staged = [2, 5].map(armor => {
      const table = Buffer.alloc(3648 + count * 4, armor)
      table[0] = table[1] = 0
      const before = chunk(name, table)
      const expected = Buffer.from(before)
      expected.writeUInt32LE(80 * 256, 8 + 228)
      expected.writeUInt16LE(0, 8 + 2736 + 2)
      expected.writeUInt16LE(12, 8 + 3648 + 2)
      const after = applyRules(before, patch)
      assert.deepEqual(after, expected)
      assert.deepEqual(before, chunk(name, table))
      table[0] = 1
      assert.throws(() => applyRules(chunk(name, table), patch), /defaults/)
      return after
    })
    assert.notDeepEqual(...staged)
  }
})

test('bonus trigger follows existing branch records and targets each human once', () => {
  const owners = Buffer.from([0, 0, 6, 0, 0, 5, 0, 6, 0, 0, 0, 0])
  const original = Buffer.concat([chunk('OWNR', owners), chunk('TRIG', Buffer.alloc(4800, 0x42))])
  const data = applyRules(original, readRules({ resourceBonus: { minerals: 250, gas: 75 } }))
  assert.deepEqual(data.subarray(0, original.length), original)
  const { triggers } = sections(data)
  assert.equal(triggers.length, 3)
  const t = triggers[2]
  assert.equal(t[15], 22)
  assert.deepEqual([...t.subarray(2372, 2380)], [0, 0, 1, 0, 0, 0, 0, 1])
  for (const [i, amount] of [250, 75].entries()) {
    const off = 320 + 32 * i
    assert.equal(t.readUInt32LE(off + 16), 13)
    assert.equal(t.readUInt32LE(off + 20), amount)
    assert.equal(t.readUInt16LE(off + 24), i)
    assert.equal(t[off + 26], 26)
    assert.equal(t[off + 27], 8)
  }
  assert.equal(t[410], 0)
})

function sandbox(t) {
  const dir = mkdtempSync(join(tmpdir(), 'test-mod-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('snapshot is canonical across Windows path case, detects edits and cleans up on failure', t => {
  const dir = sandbox(t)
  for (const name of ['a', 'b']) {
    const folder = join(dir, name)
    mkdirSync(join(folder, 'unit'), { recursive: true })
    writeFileSync(join(folder, 'unit', name === 'a' ? 'Marine.GRP' : 'marine.grp'), 'test')
    writeFileSync(join(folder, 'data.bin'), 'original')
  }
  const a = scanAssets(join(dir, 'a'))
  assert.equal(a.sha256, scanAssets(join(dir, 'b')).sha256)
  const snapshot = snapshotAssets(a, dir)
  const bytes = readFileSync(snapshot.path)
  assert.equal(createHash('sha256').update(bytes).digest('hex'), a.sha256)
  assert.deepEqual(a.files.map(f => f.key), ['data.bin', 'unit/marine.grp'])
  assert.equal(bytes.toString('ascii', 0, 7), 'SCMOD1\n')
  writeFileSync(join(dir, 'a', 'data.bin'), 'modified')
  assert.notEqual(scanAssets(a.root).sha256, a.sha256)
  assert.throws(() => snapshotAssets(a, dir), /changed/)
  assert.deepEqual(bytes, readFileSync(snapshot.path))
  snapshot.dispose()
  assert.ok(!existsSync(snapshot.path))
  assert.deepEqual(readdirSync(dir).sort(), ['a', 'b'])
})

test('engine bundles snapshot large tables and reject conflicting raw game overrides', t => {
  const base = sandbox(t), root = join(base, 'assets'), data = join(root, 'scmod/data')
  mkdirSync(data, { recursive: true })
  writeFileSync(join(data, 'engine.json'), '{"tables":["units"],"availability":true}')
  writeFileSync(join(data, 'availability.bin'), 'test')
  const units = join(data, 'units.dat')
  const large = Buffer.alloc(256 * 1024, 37)
  writeFileSync(units, large)
  const snapshot = snapshotAssets(scanAssets(root), base)
  assert.ok(readFileSync(snapshot.path).includes(large))
  snapshot.dispose()
  for (const folder of ['ARR', 'sD/Arr']) {
    mkdirSync(join(root, folder), { recursive: true })
    const raw = join(root, folder, 'Weapons.DAT')
    writeFileSync(raw, 'classic')
    assert.throws(() => scanAssets(root), /raw table override/)
    rmSync(raw)
  }
  // A normal module may already be using an unrelated engine.json.
  rmSync(units)
  writeFileSync(join(root, 'ARR', 'units.dat'), 'classic')
  assert.equal(scanAssets(root).files.length, 3)
})

test('missing and unlisted assets are named even with equal counts or an empty directory', t => {
  const folder = sandbox(t)
  const index = { 'assets/anim/main_014.anim': '0'.repeat(64) }
  assert.throws(() => scanAssets(folder, undefined, index), /assets\/anim\/main_014.anim/)
  writeFileSync(join(folder, 'different.dds'), 'texture')
  assert.throws(() => scanAssets(folder, undefined, index), /main_014.anim.*assets\/different.dds/)
})

test('unsupported, empty and executable payloads cannot be loaded as assets', t => {
  const folder = sandbox(t)
  assert.throws(() => scanAssets(folder), /at least one/)
  const program = Buffer.alloc(100)
  program.write('MZ')
  program.writeUInt32LE(80, 60)
  program.write('PE', 80)
  for (const [name, bytes] of [['script.js', 'file'], ['code.dll', 'file'], ['empty.wav', ''],
    ['payload.bin', program], ['image.png', program]]) {
    const path = join(folder, name)
    writeFileSync(path, bytes)
    assert.throws(() => scanAssets(folder))
    rmSync(path)
  }
})
