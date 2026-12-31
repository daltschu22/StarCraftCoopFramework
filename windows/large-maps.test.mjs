import assert from 'node:assert/strict'
import test from 'node:test'
import { largeMapRequest } from '../runtime/game.mjs'

const hash = 'a1'.repeat(32)
const map = (width, height, isEud = false) => ({ hash, mapData: { width, height, isEud } })
const solo = { solo: true }

test('classic maps and separately approved clients keep their current layout', () => {
  assert.equal(largeMapRequest(map(256, 256), { hd: true, solo: false }), undefined)
  assert.equal(largeMapRequest(map(64, 128, true), { arch: 'x86' }), undefined)
  assert.equal(largeMapRequest(map(512, 512), { separateClient: true }), undefined)
})

test('choose a large layout on either axis and bind it to the staged map', () => {
  for (const [width, height] of [[257, 64], [128, 320], [512, 128], [512, 512]]) {
    assert.deepEqual(JSON.parse(largeMapRequest(map(width, height), solo)), { width, height, hash })
  }
})

test('reject bad dimensions and missing identity before starting the game', () => {
  for (const n of [0, -1, 513, 1024, 256.5, undefined, '512']) {
    assert.throws(() => largeMapRequest(map(n, 128), solo), /dimensions/)
    assert.throws(() => largeMapRequest(map(256, n), solo), /dimensions/)
  }
  assert.throws(() => largeMapRequest({ ...map(512, 512), hash: 'wrong' }, solo), /hash/)
})

test('solo and lockstep co-op derive the same request in classic and HD graphics', () => {
  const square = map(512, 512)
  assert.equal(largeMapRequest(square, { solo: false, rollback: false }), largeMapRequest(square, solo))
  assert.equal(largeMapRequest(square, { ...solo, hd: true }), largeMapRequest(square, solo))
  assert.equal(largeMapRequest(square, { solo: false, rollback: false, hd: true }), largeMapRequest(square, solo))
})

test('keep experimental layouts out of rollback, EUD and x86 launches', () => {
  for (const options of [{ solo: false }, { solo: false, rollback: true }, { ...solo, arch: 'x86' }]) {
    assert.throws(() => largeMapRequest(map(320, 128), options), /Experimental/)
  }
  assert.throws(() => largeMapRequest(map(512, 512, true), solo), /Experimental/)
})
