import assert from 'node:assert/strict'
import test from 'node:test'
import { compareReports, readReport } from './compare-reports.mjs'
import { observed, parseTrigger } from './results.mjs'

function report(key = '0123456789abcdef', slots = [2, 7], amount = 150) {
  const head = 'mission frame event slot record cursor seconds timer objective workers bases mobile defenses minerals gas difficulty attempt first_slot second_slot'
  const row = (frame, event, ...data) =>
    ['C01', frame, event, ...data, ...Array(12 - data.length).fill(''), 'regular', key, ...slots].join('\t')
  return [head.replaceAll(' ', '\t'), row(0, 'synced'), row(2, 'trigger', slots[1], 17, 64),
    ...slots.map(slot => row(240, 'sample', slot, '', '', 10, 0, 1, 4, 1, 3, 0, amount, 50)),
    row(240, 'synced'), row(250, 'victory'), row(250, 'END')].join('\r\n')
}

test('custom reports require one stable attempt, slot order and matching observations', () => {
  assert.deepEqual(compareReports(report(), report()), { mission: 'C01', attempt: '0123456789abcdef',
    difficulty: 'regular', through: 250, sync: 240, result: 'victory', decision: 'END', sample: 2, trigger: 1 })
  assert.throws(() => compareReports(report(), report('fedcba9876543210')), /Different attempts/)
  assert.throws(() => compareReports(report(), report(undefined, [7, 2])), /Different player slots/)
  assert.throws(() => compareReports(report(), report(undefined, undefined, 124)), /Different sample at frame 240/)
  assert.throws(() => readReport(report(undefined, [7, 7])), /Invalid player slots/)
  assert.throws(() => readReport(report().replace('trigger\t7', 'trigger\t1')), /Invalid report row/)
  assert.throws(() => readReport(report().replace('0123456789abcdef', '1234567890abcdef')), /Different attempt/)
})

test('legacy reference reports remain comparable and untagged custom attempts are ambiguous', () => {
  const old = report(undefined, [2, 3]).split('\r\n').filter(line => !line.includes('trigger'))
    .map(line => line.split('\t').slice(0, 15).join('\t')).join('\n')
  assert.throws(() => readReport(old), /Unknown mission/)
  const reference = old.replaceAll('C01', 'T03')
  assert.equal(compareReports(reference, reference).through, 250)
})

test('live and history trigger parsing agree on waits, crossed markers and stale cursors', () => {
  const custom = { records: new Map([['a1b2c3d4', { roles: '1', destination: 'C02', position: 4 }]]) }
  for (const [fields, crossed] of [['0 0 1 3', false], ['0 3 1 4', true], ['8 4 1 64', false], ['0 4 0 64', false]]) {
    const value = '240 0 17 a1b2c3d4 ' + fields
    const change = parseTrigger('C01', value, custom)
    assert.equal(change.crossed, crossed)
    assert.deepEqual(observed('C01', [['TRIG', value]], custom).triggers, [change])
  }
  assert.throws(() => parseTrigger('C01', '240 1 17 a1b2c3d4 0 3 1 4', custom), /wrong role/)
})
