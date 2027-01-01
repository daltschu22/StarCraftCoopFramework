import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { maps, table } from '../windows/results.mjs'
import { compareReports, readReport } from '../windows/compare-reports.mjs'
const { read, compare, columns, catalog } = createRequire(import.meta.url)('./review/review.js')

function report({ size = 19, mission = 'T02', slots = [1, 2], attempt = 'ab12'.repeat(4), difficulty = 'regular',
  gas = 5, record = 1, verdict = 'victory', complete = true, reorder = false } = {}) {
  const lines = [columns.slice(0, size).join('\t')]
  function event(frame, kind, slot, values = []) {
    const fields = [mission, frame, kind, slot, ...values]
    fields.length = 15
    lines.push([...fields, difficulty, attempt, ...slots].slice(0, size).join('\t'))
  }
  event(0, 'synced')
  if (reorder) event(240, 'synced')
  event(75, 'trigger', slots[0], [record, 12])
  for (const slot of slots) event(240, 'sample', slot, ['', '', 10, 0, 7, 3, 1, 6, 0, 200, gas])
  if (!reorder) event(240, 'synced')
  if (complete) {
    event(256, 'trigger', slots[1], [2, 64])
    event(312, verdict)
    event(312, verdict === 'victory' ? 'NEXT' : 'RETRY')
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}

test('match review reference slot pairs and trigger owner masks follow route tables', () => {
  const records = table('records')
  assert.equal(Object.keys(catalog).length, maps.size)
  for (const [id, map] of maps) {
    const owners = []
    for (const r of records.filter(r => r.map === id)) owners[r.record - 1] = r.roles === '12' ? '3' : r.roles
    assert.equal(catalog[id], map.first_slot + map.second_slot + Array.from(owners, r => r ?? '0').join(''))
  }
})

test('match review supports the three Windows headers and compares independent ordered streams', () => {
  for (const options of [{ size: 15 }, { size: 16, difficulty: 'easy' }, {}, { mission: 'C01', slots: [4, 8] }]) {
    const a = report(options), b = report({ ...options, reorder: true })
    const reference = readReport(a)
    const view = read(a)
    for (const key of ['slots', 'difficulty', 'id', 'attempt', 'sync', 'trigger', 'sample', 'decision', 'result']) {
      if (key === 'trigger' || key === 'sample') {
        assert.deepEqual(view[key].map(({ frame, line }) => ({ frame, line })), reference[key])
      } else assert.deepEqual(view[key], reference[key])
    }
    assert.equal(view.sample[0].minerals, 200)
    assert.deepEqual(compare(view, read(b)), { through: compareReports(a, b).through, enough: true, partial: false, first: undefined })
  }
})

test('match review reports the earliest difference and distinguishes incomplete exports', () => {
  const a = read(report())
  assert.equal(compare(a, read(report({ record: 2, gas: 10, verdict: 'defeat' }))).first.frame, 75)
  const diff = compare(a, read(report({ gas: 10, verdict: 'defeat' })))
  assert.equal(diff.first.frame, 240)
  assert.match(diff.first.detail, /P1 gas.*5.*10/)
  assert.equal(compare(a, read(report({ verdict: 'defeat' }))).first.frame, 312)
  const short = read(report({ complete: false }))
  assert.deepEqual(compare(a, short), { through: 240, enough: true, partial: true, first: undefined })
  const single = read(report().split('\r\n').slice(0, 2).join('\n'))
  assert.equal(compare(a, single).enough, false)
})

test('match review rejects invalid input and never pairs unrelated attempts', () => {
  for (const text of ['bad', report({ slots: [1, 3] }), report({ attempt: 'a' }), report({ record: 99 }),
    report({ mission: 'C02', size: 16 }), report({ gas: -1 }), report().replace('sample', 'other'),
    report().replace('trigger', '<b>'), report().replace('240', '241')]) assert.throws(() => read(text))
  for (const options of [{ size: 15 }, { difficulty: 'easy' }, { mission: 'T01' }, { attempt: 'c'.repeat(16) }]) {
    assert.throws(() => compare(read(report()), read(report(options))), /Different/)
  }
})
