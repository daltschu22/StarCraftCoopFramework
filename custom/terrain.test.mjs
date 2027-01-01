import assert from 'node:assert/strict'
import test from 'node:test'
import { analyzeTerrain } from './terrain.mjs'

function chunk(name, data) {
  const head = Buffer.alloc(8)
  head.write(name)
  head.writeUInt32LE(data.length, 4)
  return Buffer.concat([head, data])
}

function map(width = 8, height = 4, { era = 0, tiles = Buffer.alloc(2 * width * height) } = {}) {
  const dim = Buffer.alloc(4)
  dim.writeUInt16LE(width)
  dim.writeUInt16LE(height, 2)
  return { summary: { width, height, usesEud: false }, data: Buffer.concat([
    chunk('DIM ', dim), chunk('ERA ', Buffer.from([era, 0])), chunk('MTXM', tiles),
  ]) }
}

const route = { from: [32, 64], to: [224, 64] }
const plan = { planning: 'open', routes: [route], footprints: [16, 32, 48] }
const walls = [[120, 0, 16, 48], [120, 80, 16, 48]]

test('a 32 pixel choke cuts off the wider footprint and locates the restriction', () => {
  const result = analyzeTerrain(map(), { ...plan, blocked: walls })
  assert.equal(result.mode, 'planning')
  assert.equal(result.openCells, 32 * 16 - 2 * 12)
  assert.equal(result.allConnected, false)
  const [{ largestConnected, checks }] = result.routes
  assert.equal(largestConnected, 32)
  assert.deepEqual(checks.map(c => c.status), ['connected', 'connected', 'disconnected'])
  assert.deepEqual(checks.map(c => c.distance), [192, 192, undefined])
  assert.deepEqual(checks[2].closest, [96, 64])
  assert.deepEqual(checks[2].tightSpot, [104, 64])
  const detour = analyzeTerrain(map(), { ...plan, blocked: [[120, 0, 16, 80]] })
  assert.equal(detour.allConnected, true)
  assert.equal(detour.routes[0].checks[2].distance, 272)
})

test('planning corridors prevent diagonal cuts, row wrap and out-of-map footprints', () => {
  const result = analyzeTerrain(map(), {
    planning: 'blocked', open: [[0, 8, 8, 8], [8, 16, 8, 8], [248, 0, 8, 8]],
    footprints: [8, 16], routes: [[8, 16], [248, 0], [0, 8]].map(to => ({ from: [0, 8], to })),
  })
  assert.deepEqual(result.routes.map(r => r.checks[0].status), ['disconnected', 'disconnected', 'connected'])
  assert.deepEqual(result.routes[0].checks[0].from, [4, 12])
  assert.deepEqual(result.routes[1].checks[1].blocked, ['from', 'to'])
  assert.equal(result.routes[2].checks[0].distance, 0)
  assert.equal(result.routes[0].largestConnected, null)
  const closed = analyzeTerrain(map(), { ...plan, blocked: [[0, 0, 64, 128]] })
  assert.deepEqual(closed.routes[0].checks[0].blocked, ['from'])
})

test('the map selects CV5 group and variation, then VF4 minitiles in row-major order', () => {
  const tiles = Buffer.alloc(8)
  tiles.writeUInt16LE(0x801f, 6)
  const source = map(2, 2, { era: 0xfe, tiles })
  const cv5 = Buffer.alloc(104), vf4 = Buffer.alloc(64)
  cv5.writeUInt16LE(1, 52 + 20 + 15 * 2)
  vf4.writeUInt16LE(0x12, 32)
  vf4.writeUInt16LE(0x11, 32 + 2)
  vf4.writeUInt16LE(0x01, 32 + 4)
  const load = name => { assert.equal(name, 'ice'); return { cv5, vf4 } }
  const recipe = { routes: [{ from: [44, 36], to: [52, 36] }], footprints: [8] }
  const r = analyzeTerrain(source, recipe, load)
  assert.equal(r.mode, 'tileset')
  assert.equal(r.openCells, 2)
  assert.equal(r.allConnected, true)
  assert.equal(r.routes[0].checks[0].distance, 8)
  assert.match(r.cv5Sha256, /^[a-f0-9]{64}$/)
  const edited = analyzeTerrain(source, { ...recipe, blocked: [[48, 32, 8, 8]] }, load)
  assert.deepEqual(edited.routes[0].checks[0].blocked, ['to'])
  assert.deepEqual(analyzeTerrain(source, recipe, load), r)
})

test('reject incomplete grids, invalid tileset references, duplicated sections and mixed modes', () => {
  const cv5 = Buffer.alloc(52), vf4 = Buffer.alloc(32)
  const recipe = { routes: [route], footprints: [16] }
  const load = () => ({ cv5, vf4 })
  assert.throws(() => analyzeTerrain(map(), recipe), /planning/)
  assert.throws(() => analyzeTerrain(map(), plan, load), /mix/)
  assert.throws(() => analyzeTerrain(map(), { ...recipe, open: [] }, load), /mix/)
  assert.throws(() => analyzeTerrain(map(), recipe, () => ({ cv5: cv5.subarray(1), vf4 })), /CV5/)
  assert.throws(() => analyzeTerrain(map(), recipe, () => ({ cv5, vf4: vf4.subarray(1) })), /VF4/)
  cv5.writeUInt16LE(1, 20)
  assert.throws(() => analyzeTerrain(map(), recipe, load), /VF4 record/)
  assert.throws(() => analyzeTerrain(map(8, 4, { tiles: Buffer.alloc(64, 42) }), recipe, load), /CV5 group/)
  assert.throws(() => analyzeTerrain(map(8, 4, { tiles: Buffer.alloc(63) }), plan), /MTXM/)
  for (const key of ['MTXM', 'ERA ', 'DIM ']) {
    const source = map()
    source.data = Buffer.concat([source.data, chunk(key, Buffer.alloc(0))])
    assert.throws(() => analyzeTerrain(source, plan), /Duplicate/)
  }
  const source = map()
  source.summary.usesEud = true
  assert.throws(() => analyzeTerrain(source, plan), /EUD/)
})

test('reject unknown options, ambiguous dimensions, malformed geometry and oversized work', () => {
  for (const override of [
    { planning: 'maybe' }, { unknown: 1 }, { routes: [] }, { routes: [{ ...route, to: [256, 0] }] },
    { routes: [{ ...route, from: [0.5, 8] }] }, { routes: [{ ...route, name: 'wrong' }] },
    { footprints: [0] }, { footprints: [9] }, { footprints: [16, 8] }, { footprints: [8, 8] },
    { open: [[8, 0, 256, 8]] }, { blocked: [[8, 0, 8, 0]] }, { blocked: [[8, 8, 9, 8]] },
  ]) assert.throws(() => analyzeTerrain(map(), { ...plan, ...override }))
  assert.throws(() => analyzeTerrain(map(513, 4), plan), /dimensions/)
  assert.throws(() => analyzeTerrain(map(512, 512), { ...plan, routes: Array(6).fill(route) }), /batches/)
})

test('a 512 by 512 field can traverse all 4,194,304 walk cells without recursion', () => {
  const result = analyzeTerrain(map(512, 512), {
    ...plan, footprints: [8], routes: [{ from: [4, 4], to: [16380, 16380] }],
  })
  assert.equal(result.openCells, 4194304)
  assert.equal(result.routes[0].checks[0].distance, 32752)
})
