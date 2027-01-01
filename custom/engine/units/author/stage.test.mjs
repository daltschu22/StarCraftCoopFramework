import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expandUnits } from './units.mjs'
import { stage } from './stage.mjs'

const unitTable = expandUnits(Buffer.alloc(19876), { units: [{ id: 261, from: 0, armor: 3 }] })
const cli = fileURLToPath(new URL('./stage.mjs', import.meta.url))
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'stage-dat-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const arr = join(root, 'arr'), mission = join(root, 'mission'), settings = join(mission, 'staredit')
  const out = join(root, 'project', 'assets', 'scmod', 'data')
  mkdirSync(arr)
  mkdirSync(settings, { recursive: true })
  const run = (...args) => spawnSync(process.execPath, [cli, arr, out, ...args], { encoding: 'utf8' })
  return { root, arr, mission, settings, out, run }
}

test('unit-only stage excludes other data, plugin files and scripts and refuses overwrite', t => {
  const { root, arr, out, run } = setup(t)
  writeFileSync(join(arr, 'units.dat'), unitTable)
  const plugins = join(root, 'samase')
  mkdirSync(plugins)
  writeFileSync(join(plugins, 'plugins64'), 'samase/example.dll')
  for (const name of ['unitsdat_readable.txt', 'notes.dat', 'script.lua', 'client.exe']) {
    writeFileSync(join(arr, name), 'ignored')
  }
  const result = run()
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stderr, /Data-only import/)
  assert.match(result.stderr, /Plugin dependencies detected/)
  assert.deepEqual(readdirSync(out).sort(), ['engine.json', 'units.dat'])
  assert.deepEqual(readFileSync(join(out, 'units.dat')), unitTable)
  const config = readFileSync(join(out, 'engine.json'), 'utf8')
  assert.equal(config, result.stdout)
  assert.deepEqual(JSON.parse(config), { tables: ['units'], briefing: false, availability: false, choices: [] })
  writeFileSync(join(out, 'engine.json'), 'preserve me')
  assert.throws(() => stage(arr, out), /EEXIST/)
  assert.equal(readFileSync(join(out, 'engine.json'), 'utf8'), 'preserve me')
})

test('mission data stays byte-identical and explicit choices are canonical', t => {
  const { root, arr, mission, settings, out, run } = setup(t)
  writeFileSync(join(arr, 'units.dat'), unitTable)
  const briefing = '[control:-700 choice:1]\r\nname = A\r\n[control:-701 choice:3] # label\r\nname = B\r\n'
  const availability = '[players:1]\nunit261 = 1\n'
  writeFileSync(join(settings, 'briefing.ini'), briefing)
  writeFileSync(join(settings, 'availability.ini'), availability)
  writeFileSync(join(settings, 'scenario.chk'), 'ignored')
  const result = run('--mission', mission, '--choice=-700:1', '--choice=-701:3')
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), {
    tables: ['units'], briefing: true, availability: true, choices: [[-701, 3], [-700, 1]],
  })
  assert.deepEqual(readdirSync(out).sort(), ['availability.bin', 'briefing.bin', 'engine.json', 'units.dat'])
  assert.equal(readFileSync(join(out, 'briefing.bin'), 'utf8'), briefing)
  assert.equal(readFileSync(join(out, 'availability.bin'), 'utf8'), availability)
  const second = join(root, 'second')
  stage(arr, second, { mission, choices: [[-701, 3], [-700, 1]] })
  for (const name of readdirSync(out)) assert.deepEqual(readFileSync(join(out, name)), readFileSync(join(second, name)))
})

test('bad selections and disguised binary mission files never create a destination', t => {
  const { arr, mission, settings, out, run } = setup(t)
  writeFileSync(join(arr, 'units.dat'), unitTable)
  writeFileSync(join(settings, 'briefing.ini'), '[control:-700 choice:1]\nname=A\n')
  for (const choices of [[], [[-700, 0]], [[-700, 2]], [[-700, 1], [-700, 1]], [[2147483648, 1]]]) {
    assert.throws(() => stage(arr, out, { mission, choices }), /choice/i)
  }
  assert.notEqual(run('--mission', mission, '--choice=-700:1junk').status, 0)
  writeFileSync(join(settings, 'availability.ini'), 'MZ\0hidden')
  assert.throws(() => stage(arr, out, { mission, choices: [[-700, 1]] }), /Invalid/)
  assert.equal(existsSync(out), false)
})

test('missing, truncated, overlapping, and out-of-range tables fail before writing', t => {
  const { arr, out } = setup(t)
  assert.throws(() => stage(arr, out), /Missing required/)
  const invalid = [
    data => data.writeUInt32LE(0, 0), data => data.writeUInt16LE(11, 6),
    data => data.writeUInt32LE(260, 8), data => data.writeUInt32LE(0xffffffff, 12),
    data => data.writeUInt16LE(4, 18), data => data.writeUInt32LE(0xffffffff, 20),
    data => data.writeUInt16LE(0, 28), data => data.writeUInt32LE(data.readUInt32LE(20), 32),
  ]
  for (const mutate of invalid) {
    const bad = Buffer.from(unitTable)
    mutate(bad)
    writeFileSync(join(arr, 'units.dat'), bad)
    assert.throws(() => stage(arr, out), /Invalid Dat/)
  }
  writeFileSync(join(arr, 'units.dat'), unitTable)
  writeFileSync(join(arr, 'weapons.dat'), unitTable.subarray(0, 80))
  assert.throws(() => stage(arr, out), /weapons.dat/)
  assert.equal(existsSync(out), false)
})

test('rejects linked input directories, named table links and destination ancestors', t => {
  const { arr, root, out } = setup(t)
  writeFileSync(join(arr, 'units.dat'), unitTable)
  const linked = join(root, 'linked')
  symlinkSync(arr, linked, 'junction')
  assert.throws(() => stage(linked, out), /without links/)
  assert.throws(() => stage(arr, join(linked, 'sub', 'data')), /without links/)
  assert.equal(existsSync(join(arr, 'sub')), false)
  symlinkSync(root, join(arr, 'weapons.dat'), 'junction')
  assert.throws(() => stage(arr, out), /without links/)
  assert.equal(existsSync(out), false)
})
