// Run with Node 24 and SCMOD_SCRIPT set to the matching scmod-script.exe.
// Uses the real Lua runtime and a synthetic battlefield. No game processes.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test as nodeTest } from 'node:test'

const examples = import.meta.dirname
const fixture = () => JSON.parse(readFileSync(join(examples, 'rts-field.json'), 'utf8'))
const checker = resolve(process.env.SCMOD_SCRIPT || join(examples, '../target/debug/scmod-script.exe'))

const test = process.env.SCMOD_SCRIPT || existsSync(checker) ? nodeTest : nodeTest.skip

function run(field, frames, humans = '1,2', difficulty = 'regular', source, name = 'rts', config) {
  const dir = mkdtempSync(join(tmpdir(), 'crosswind-'))
  try {
    const input = join(dir, 'field.json')
    writeFileSync(input, JSON.stringify(field))
    const lua = source ? join(dir, 'test.lua') : join(examples, name + '.lua')
    if (source) writeFileSync(lua, source)
    const manifest = config ? join(dir, 'combined.json') : join(examples, name + '.json')
    if (config) {
      writeFileSync(manifest, JSON.stringify(config))
      for (const file of Object.values(config.sources)) copyFileSync(join(examples, file), join(dir, file))
    }
    return JSON.parse(execFileSync(checker, ['check', lua, String(frames),
      '--config', manifest, '--units', input, '--humans', humans,
      '--difficulty', difficulty, '--width', '2048', '--height', '2048'],
    { windowsHide: true, encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024 }))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('both commanders can heal on the same frame and receive alternating raids', () => {
  const r = run(fixture(), 1500)
  assert.deepEqual([r.actionsAccepted, r.actionsIgnored], [2, 2])
  assert.deepEqual([r.counters['Gas(1)'], r.counters['Gas(2)']], [25, 25])
  assert.deepEqual([r.units[5].hp, r.units[7].hp], [28, 40])
  assert.deepEqual(r.switches, [250, 251])
  assert.deepEqual(r.notes.slice(-3), [
    { frame: 720, text: 'Raid on P1 with 5' },
    { frame: 1440, text: 'Raid on P2 with 5' },
    { frame: 1488, text: 'Objective switch 251' },
  ])
  assert.deepEqual(r.unitEvents.filter(e => e.frame === 720 && e.value.order === 'Hold').map(e => e.id), [8, 9])
  assert.ok(r.unitEvents.some(e => e.frame === 144 && e.operation === 'create' && e.value.slot === 6))
  assert.ok(r.instructions.peak < r.instructions.limit)
})

test('Easy lowers pressure via the lobby or the solo map switch', () => {
  const field = fixture()
  const easy = run(field, 1000, '1,2', 'easy')
  field.switches.push(249)
  const solo = run(field, 1000, '1')
  for (const r of [easy, solo]) {
    assert.equal(r.unitEvents.find(e => e.operation === 'create').frame, 240)
    assert.deepEqual(r.notes.filter(n => n.text.startsWith('Raid')), [{ frame: 960, text: 'Raid on P1 with 3' }])
  }
  assert.equal(solo.counters['Gas(2)'], 50)
})

test('no gas is charged for a missing support unit or an invincible target', () => {
  const field = fixture()
  field.changes = [{ frame: 15, id: 4, hp: 0 }]
  field.units[6].invincible = true
  const r = run(field, 19)
  assert.equal(r.actionsAccepted, 2)
  assert.deepEqual([r.counters['Gas(1)'], r.counters['Gas(2)']], [50, 50])
  assert.deepEqual([r.units[5].hp, r.units[7].hp], [12, 32])
})

test('a surviving partner keeps the mission running and a mutual wipe sets defeat alone', () => {
  const field = fixture()
  field.changes = [{ frame: 20, id: 1, hp: 0 }]
  const held = run(field, 720)
  assert.deepEqual(held.switches, [250])
  assert.deepEqual(held.notes.at(-1), { frame: 720, text: 'Raid on P2 with 5' })
  field.changes.push({ frame: 26, id: 2, hp: 0 }, { frame: 26, id: 3, hp: 0 })
  const defeat = run(field, 120)
  assert.deepEqual(defeat.switches, [250, 252])
  assert.equal(defeat.notes.at(-1).frame, 48)
  assert.equal(run(field, 24, '1').switches.includes(252), true)
})

test('arming requires the map signal and a hostile computer, with actual human slots', () => {
  const field = fixture()
  field.switches = []
  assert.equal(run(field, 160).overlayFrames, 0)
  field.switches = [250]
  field.allies = [[6, 1]]
  assert.equal(run(field, 160).unitEventCount, 0)
  field.allies = []
  for (const row of [...field.units, ...field.resources, ...field.actions]) {
    row.slot = ({ 1: 3, 2: 8 })[row.slot] ?? row.slot
    if (row.id) row.id = row.id === 401 ? 403 : 408
  }
  const r = run(field, 24, '3,8')
  assert.deepEqual([r.counters['Gas(3)'], r.counters['Gas(8)']], [25, 25])
})

test('income carries fractions, skips withdrawals, never compounds and saturates', () => {
  const script = `
    local rts = import("rts")
    local p = {slot=1}
    local bank = {100, 102, 104, 100, 103, 104, 4294967294}
    return function(frame, g, ui)
        if bank[frame+1] then g.set_minerals(1, bank[frame+1]) end
        rts.income(g, p, 25)
    end`
  for (const [frame, expected] of [[0, 100], [1, 102], [2, 105], [3, 100], [5, 105], [12, 4294967295]]) {
    assert.equal(run({ resources: [{ slot: 1 }] }, frame, '1', 'easy', script).counters['Minerals(1)'], expected)
  }
})

const training = () => JSON.parse(readFileSync(join(examples, 'rts-production-field.json'), 'utf8'))
const train = (field, frames) => run(field, frames, '1,2', 'regular', undefined, 'rts-production')

test('separate queues, a full refund, one paid order and a rally after observed arrival', () => {
  const r = train(training(), 340)
  assert.deepEqual([r.actionsAccepted, r.actionsIgnored], [3, 2])
  assert.deepEqual(r.counters, { 'Minerals(1)': 100, 'Gas(1)': 50, 'Minerals(2)': 100, 'Gas(2)': 50 })
  assert.deepEqual(r.unitEvents, [
    { operation: 'create', id: 8, frame: 248, value: { slot: 1, kind: 2, x: 320, y: 448 } },
    { operation: 'order', id: 8, frame: 249, value: { order: 'Move', x: 800, y: 700 } },
  ])
  assert.equal(r.units[7].order, 0)
})

test('a lost producer, lost prerequisite or blocked exits return the reservation', () => {
  for (const id of [1, 2, 3, 0]) {
    const field = training()
    field.actions = [field.actions[1]]
    if (id) field.changes = [{ id, frame: 236, hp: 0 }]
    else field.blocked = [192, 256, 320, 384, 448].map(x => [x, 448])
    const r = train(field, 370)
    assert.equal(r.unitEventCount, 0)
    assert.match(r.notes.at(-1).text, /refunded/)
    assert.deepEqual([r.counters['Minerals(1)'], r.counters['Gas(1)']], [175, 75])
  }
})

test('wrong ownership, cost, capacity and unwalkable rally points block orders', () => {
  for (const change of [
    f => { f.selected[1] = [4] },
    f => { f.resources[0].minerals = 74 },
    f => { f.resources[0].gas = 24 },
    f => { f.units[0].air = true },
    f => { f.units[1].disabled = true },
    f => { f.units[6].slot = 1 },
    f => { f.blocked = [[800, 700]] },
  ]) {
    const field = training()
    field.actions = [field.actions[1]]
    change(field)
    const r = train(field, 12)
    assert.equal(r.counters['Minerals(1)'], field.resources[0].minerals)
    assert.equal(r.counters['Gas(1)'], field.resources[0].gas)
    assert.ok(!r.notes.some(n => n.text.includes('started')))
  }
})

test('Easy rewards income on the cancellation frame without crediting the Scout refund', () => {
  const field = training()
  field.switches = [250]
  field.units.push(...fixture().units.slice(0, 3)) // Both Command Centers and P6 Barracks
  const guide = readFileSync(join(examples, '../RTS.md'), 'utf8').split('### Combine both scripts')[1]
  const config = JSON.parse(guide.split('```json')[1].split('```')[0])
  const wrapper = guide.split('```lua')[1].split('```')[0]
  // Deposit eight minerals just before P2 cancels. Only those eight earn the 25% bonus.
  const source = wrapper.replace('    battle(', `
    if frame == 24 then game.set_minerals(2, game.minerals(2) + 8) end
    battle(`)
  const result = run(field, 260, '1,2', 'easy', source, 'combined', config)
  assert.ok(result.notes.some(n => n.frame === 24 && n.text === 'P2 Cancelled / refunded'))
  assert.ok(result.notes.some(n => n.frame === 249 && n.text === 'P1 Rally ordered'))
  assert.deepEqual(result.counters, { 'Minerals(1)': 100, 'Gas(1)': 50, 'Minerals(2)': 110, 'Gas(2)': 50 })
})
