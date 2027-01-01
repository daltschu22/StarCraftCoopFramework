import assert from 'node:assert/strict'
import test from 'node:test'
import { openingState } from './playtest.mjs'

const player = { bases: 1, defenses: 2, workers: 4, mobile: 903 }
const state = { frame: 2, players: [player, player], differentLimits: [10, 3, 2] }
const line = row => '[time][src/campaign.rs:11][INFO] SC1_COOP_STATE ' + JSON.stringify(row) + '\r\n'

test('playtest preserves only early numeric evidence from the first state', () => {
  const first = { ...state, path: 'private', players: [player, { ...player, identity: 'private' }] }
  assert.deepEqual(openingState('chat line\n' + line(first) + line({ ...state, frame: 240 })), state)
  assert.deepEqual(openingState(line({ ...first, differentLimits: ['other'] })), { frame: 2, players: [player, player] })
})

test('unavailable or malformed counts do not produce a placement result', () => {
  for (const log of ['', 'SC1_COOP_STATE {}', '[INFO] SC1_COOP_STATE {bad}', line({ ...state, frame: -1 }),
    line({ ...state, players: [player] }), line({ ...state, players: [player, { ...player, mobile: '903' }] })]) {
    assert.equal(openingState(log), undefined)
  }
})
