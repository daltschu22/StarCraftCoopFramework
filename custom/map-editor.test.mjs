import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { editScenario, mapEditor, mapProject } from './map-editor/index.mjs'
import model from './map-editor/model.js'
import { sections } from './scenario.mjs'

const pin = 'f'.repeat(64)
const summary = { width: 4, height: 2, usesEud: false }
function chunk(tag, bytes) {
  const header = Buffer.alloc(8)
  header.write(tag)
  header.writeUInt32LE(bytes.length, 4)
  return Buffer.concat([header, bytes])
}
function fixture() {
  const trigger = Buffer.alloc(2400)
  trigger[2372 + 18] = 1
  trigger[15] = 22
  trigger[346] = 26
  trigger[347] = 8
  trigger[348] = 4
  trigger.writeUInt32LE(13, 336)
  trigger.writeUInt32LE(150, 340)
  trigger[2399] = 7
  const special = Buffer.alloc(2400)
  special[2372] = 1
  special[15] = 22
  special[346] = 41
  special[324] = 1
  const regions = Buffer.alloc(64 * 20)
  regions[18] = 11
  regions[63 * 20 + 8] = 128
  regions[63 * 20 + 12] = 64
  const terrain = Buffer.from([1, 0, 1, 0, 1, 0, 2, 0, 2, 0, 1, 0, 4, 128, 3, 0])
  const editor = Buffer.from(terrain)
  editor[2] = 8
  return Buffer.concat([
    chunk('ERA ', Buffer.from([3, 0])), chunk('DIM ', Buffer.from([4, 0, 2, 0])),
    chunk('MTXM', terrain), chunk('TILE', editor), chunk('ISOM', Buffer.alloc(24, 11)),
    chunk('UNIT', Buffer.alloc(36)), chunk('MRGN', regions), chunk('TRIG', trigger),
    chunk('STR ', Buffer.from([1, 0, 4, 0, 65, 66, 67, 0])), chunk('TRIG', special),
    chunk('MBRF', Buffer.alloc(2400, 13)), chunk('FORC', Buffer.alloc(20, 22)),
  ])
}

const project = data => mapProject({ data, summary }, pin, 'Terrain.scx')
const request = diff => ({ format: 'map-edits-1', sourceSha256: pin, tiles: [], locations: [], triggers: [], ...diff })
const region = { id: 1, left: 32, top: 0, right: 96, bottom: 64 }
const reward = { record: 3, owners: [1, 2], disabled: false, conditions: [{ kind: 12, compare: 0, seconds: 24 }],
  actions: [{ kind: 26, player: 13, modify: 8, amount: 200, resource: 0 }] }

test('map project keeps source placement IDs, trigger order and only bounded author fields', () => {
  const p = project(fixture())
  assert.deepEqual(p.tiles, [1, 1, 1, 2, 2, 1, 32772, 3])
  assert.equal(p.tileset, 'Ashworld')
  assert.equal(p.locations[63].name, 'Anywhere')
  assert.equal(p.units[0].slot, 1)
  assert.deepEqual(p.strings, [[1, 'ABC']])
  assert.deepEqual(p.triggers[0], { record: 1, disabled: false, owners: [19],
    conditions: [{ kind: 22 }], actions: [{ kind: 26, player: 13, modify: 8, amount: 150, resource: 0 }] })
  assert.match(p.triggers[1].locked, /action 41/)
  assert.deepEqual(model.validateProject(JSON.parse(JSON.stringify(p))), p)
  assert.throws(() => mapProject({ data: fixture(), summary: { ...summary, usesEud: true } }, pin, 'A.scx'), /standard/)
  assert.throws(() => project(Buffer.concat([fixture(), chunk('MTXM', Buffer.alloc(16))])), /Duplicate/)
  assert.throws(() => project(Buffer.concat([fixture(), chunk('MRGN', Buffer.alloc(16))])), /Duplicate/)
})

test('paint changes only selected MTXM and TILE cells, preserves flags and unmodified records', () => {
  const source = fixture(), p = project(source)
  const trigger = structuredClone(p.triggers[0])
  trigger.actions[0].amount = 500
  trigger.disabled = true
  const edits = request({ tiles: [[0, 32772], [4, 3]], locations: [region], triggers: [trigger] })
  const before = fixture()
  const result = editScenario(source, p, edits)
  assert.deepEqual(source, before)
  const parsed = sections(before, (name, bytes) => {
    if (['MTXM', 'TILE'].includes(name)) {
      bytes.writeUInt16LE(32772, 0)
      bytes.writeUInt16LE(3, 8)
    }
    if (name === 'MRGN') {
      bytes.writeUInt32LE(32, 0)
      bytes.writeUInt32LE(96, 8)
      bytes.writeUInt32LE(64, 12)
    }
  })
  parsed.triggers[0].writeUInt32LE(500, 340)
  parsed.triggers[0][2368] = 8
  assert.deepEqual(result, before)
  assert.deepEqual(project(result).triggers[0], trigger)
})

test('append ordered triggers without renumbering originals and encode one-based switches and location IDs', () => {
  const source = fixture(), p = project(source)
  const t = { ...reward,
    conditions: [{ kind: 11, switch: 256, state: 2 }, { kind: 3, player: 13, unit: 0, amount: 2, compare: 0, location: 1 }],
    actions: [
      { kind: 44, quantity: 3, player: 13, create: 2, location: 1 }, { kind: 13, switch: 256, change: 5 },
      { kind: 46, order: 1, player: 0, unit: 2, location: 1, destination: 64 }, { kind: 9, string: 1 }, { kind: 3 },
    ] }
  const result = editScenario(source, p, request({ locations: [region], triggers: [t, { ...reward, record: 4 }] }))
  const records = sections(result).triggers
  assert.equal(records.length, 4)
  assert.deepEqual(records.slice(0, 2), sections(source).triggers)
  const bytes = records[2]
  assert.deepEqual(Array.from(bytes.subarray(14, 17)), [2, 11, 255])
  assert.equal(bytes.readUInt32LE(20), 1)
  assert.equal(bytes.readUInt32LE(320), 1)
  assert.equal(bytes.readUInt32LE(336), 13)
  assert.equal(bytes.readUInt16LE(344), 2)
  assert.deepEqual(Array.from(bytes.subarray(346, 348)), [44, 3])
  assert.equal(bytes.readUInt32LE(372), 255)
  assert.equal(bytes.readUInt32LE(404), 64)
  assert.deepEqual([...bytes.subarray(2372, 2375)], [1, 1, 0])
  assert.deepEqual(project(result).triggers.slice(2), [t, { ...reward, record: 4 }])
  const empty = Buffer.concat([chunk('ERA ', Buffer.alloc(2)), chunk('DIM ', Buffer.from([4, 0, 2, 0])),
    chunk('MTXM', Buffer.alloc(16))])
  const first = editScenario(empty, project(empty), request({ triggers: [{ ...reward, record: 1 }] }))
  assert.equal(project(first).triggers.length, 1)
})

test('reject mismatched map, unbounded writes, unsupported triggers, invalid owners and location references', () => {
  const p = project(fixture())
  const invalidTrigger = [
    { record: 2 }, { record: 4 }, { owners: [] }, { owners: [1, 1] }, { owners: [15] },
    { disabled: 0 }, { actions: [] }, { conditions: Array(17).fill({ kind: 22 }) },
    { actions: Array(65).fill({ kind: 1 }) }, { conditions: [{ kind: 15 }] },
    { actions: [{ kind: 45 }] }, { actions: [{ kind: 9, string: 99 }] },
    { actions: [{ kind: 44, quantity: 1, player: 0, create: 300, location: 64 }] },
    { actions: [{ kind: 28, location: 1 }] }, { actions: [{ ...reward.actions[0], player: -1 }] },
    { actions: [{ ...reward.actions[0], amount: 2 ** 32 }] }, { actions: [{ kind: 3, offset: 42 }] },
  ]
  for (const diff of [
    {}, { sourceSha256: 'e'.repeat(64), tiles: [[1, 2]] }, { tiles: [[1, 9]] }, { tiles: [[-1, 3]] },
    { tiles: [[8, 3]] }, { tiles: [[1, 3], [1, 2]] }, { tiles: [[1, 2]], raw: [] },
    { locations: [{ ...region, id: 64 }] }, { locations: [{ ...region, bottom: 65 }] },
    { locations: [region, region] }, { triggers: [reward, reward] },
    ...invalidTrigger.map(delta => ({ triggers: [{ ...reward, ...delta }] })),
  ]) assert.throws(() => editScenario(fixture(), p, request(diff)))
  assert.throws(() => model.validateEdits(request({ triggers: [reward] }), { ...p, melee: true }), /Melee/)
  assert.throws(() => mapEditor('foreign.scx'), /local/)
  assert.throws(() => mapEditor('C:\\a.scx', 'C:\\edits.json', 'C:\\map.scm'), /new local/)
})

test('flood fill stops at diagonals, map edges and adjacent rows', () => {
  const grid = Uint16Array.from([2, 2, 1, 1, 1, 2, 1, 2, 1])
  model.flood(grid, 3, 2, 40)
  assert.deepEqual([...grid], [2, 2, 40, 1, 1, 2, 1, 2, 1])
  model.flood(grid, 3, 3, 99)
  assert.deepEqual([...grid], [2, 2, 40, 99, 99, 2, 99, 2, 1])
})

test('terrain stamps store independent patterns and clip both edges without wrapping', () => {
  const grid = Uint16Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  const stamp = model.takeStamp(grid, 4, { left: 1, right: 4, top: 0, bottom: 2 })
  model.putStamp(grid, 4, stamp, 0, 1)
  assert.deepEqual([...grid], [0, 1, 2, 3, 1, 2, 3, 7, 5, 6, 7, 11])
  model.putStamp(grid, 4, stamp, 3, 2)
  assert.deepEqual([...grid], [0, 1, 2, 3, 1, 2, 3, 7, 5, 6, 7, 1])
  assert.deepEqual([...stamp.pixels], [1, 2, 3, 5, 6, 7])
})

test('local tileset preview resolves CV5, standard and extended references, horizontal flips and palette', () => {
  const files = { cv5: Buffer.alloc(104), vr4: Buffer.alloc(128), wpe: Buffer.alloc(1024) }
  files.cv5.writeUInt16LE(1, 52 + 20 + 15 * 2)
  files.vr4[64 + 7] = 2
  files.wpe.set([9, 51, 131, 0], 8)
  for (const key of ['vx4', 'vx4ex']) {
    const refs = Buffer.alloc(key === 'vx4' ? 64 : 128)
    refs[refs.length / 2] = 3
    const render = model.makeRenderer({ ...files, [key]: refs })
    const rgba = render(0x801f)
    assert.deepEqual([...rgba.slice(0, 8)], [9, 51, 131, 255, 0, 0, 0, 255])
    assert.throws(() => render(32), /CV5 group/)
    refs[refs.length / 2] = 8
    assert.throws(() => render(31), /minitile/)
  }
  assert.throws(() => model.makeRenderer(files), /VX4/)
  assert.throws(() => model.makeRenderer({ ...files, vx4: Buffer.alloc(32), wpe: Buffer.alloc(4) }), /WPE/)
})

test('editor is local-only and has no server or remote resources', () => {
  const file = path => readFileSync(new URL('./map-editor/' + path, import.meta.url), 'utf8')
  const html = file('index.html')
  assert.match(html, /default-src 'none'/)
  assert.deepEqual([...html.matchAll(/<script defer src="([^"]+)"/g)].map(m => m[1]), ['model.js', 'editor.js'])
  assert.doesNotMatch(file('editor.js') + file('model.js'), /\bfetch\s*\(|XMLHttpRequest|\.innerHTML|WebSocket/)
})
