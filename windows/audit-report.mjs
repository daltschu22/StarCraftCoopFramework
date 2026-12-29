// Exercise the extracted Windows application using the matched, 30-minute
// defense captures. No report or private room data is left in the package.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { compareReports, readReport } from './compare-reports.mjs'

const [host, guest, pack, install] = process.argv.slice(2)
assert.ok(host && guest && dirname(host) !== dirname(guest) && pack && install)

async function replay(app, role) {
  const dir = dirname(app)
  const load = path => import(pathToFileURL(join(dir, path)))
  const { triggerChange } = await load('runtime/game.mjs')
  const { roles } = await load('runtime/mission.mjs')
  const { maps, outcome } = await load('windows/results.mjs')
  const local = resolve(import.meta.dirname, '..', 'local', 'audit-x86_64')
  const { source, traces, evidence } = JSON.parse(readFileSync(join(local, 'T03-full-clock.json')))
  const id = 'T03'
  assert.equal(source, maps.get(id).map_sha256)
  assert.equal(evidence.frame, 29033)
  const slots = roles(id)
  const { observations, result, checkpoints } = traces[role]
  assert.deepEqual(checkpoints, traces[1 - role].checkpoints)
  const report = outcome(id, observations, result)
  assert.equal(report.trace, 'win')
  const messages = []
  const emit = (type, fields) => messages.push(JSON.stringify({ type, ...fields }))
  emit('starting', { id: 'T02', role, slots: roles('T02'), difficulty: 'easy' })
  emit('synced', { frame: 0 })
  emit('briefing', { id, role, slots, title: maps.get(id).title,
    brief: { objectives: 'Private content', cues: [] } })
  emit('starting', { id, role, slots, difficulty: 'regular' })
  emit('playing')
  for (const [kind, raw] of observations) {
    if (kind === 'TRIG') {
      const event = triggerChange(id, raw)
      if (event && event.frame <= report.frame) emit('trigger', event)
    } else if (kind === 'STATE') {
      const state = JSON.parse(raw)
      if (state.frame % 240 === 0 && state.frame <= report.frame) emit('state', state)
    }
  }
  for (const [frame] of checkpoints) if (frame <= report.frame) emit('synced', { frame })
  emit('result', report)
  emit('complete', { id, kind: 'NEXT', next: 'T04', nextTitle: maps.get('T04').title, report })
  const text = execFileSync(app, [pack, install, '--report'], { encoding: 'utf8', windowsHide: true,
    input: messages.join('\n') + '\n' })
  const parsed = readReport(text)
  assert.equal(parsed.sync, Math.floor(report.frame / 240) * 240)
  assert.deepEqual(parsed.decision, { frame: report.frame, kind: 'NEXT' })
  const [header, ...rows] = text.replaceAll('\r', '').replace(/\n+$/, '').split('\n').map(s => s.split('\t'))
  assert.equal(header.join(' '),
    'mission frame event slot record cursor seconds timer objective workers bases mobile defenses minerals gas difficulty')
  for (const row of rows) {
    assert.equal(row.length, header.length)
    assert.equal(row[0], id)
    assert.ok(['sample', 'trigger', 'synced', 'victory', 'NEXT'].includes(row[2]))
    assert.equal(row.at(-1), 'regular')
    assert.ok(row.slice(0, -1).every((v, i) => i === 0 || i === 2 || /^\d*$/.test(v)))
  }
  const filter = kind => rows.filter(r => r[2] === kind)
  assert.equal(filter('trigger').length, evidence.changes)
  assert.deepEqual(slots.map(s => filter('trigger').filter(r => Number(r[3]) === s).length), evidence.roles)
  assert.equal(filter('synced').length, evidence.samples)
  assert.equal(filter('sample').length, 240)
  assert.deepEqual(filter('sample').slice(0, 2), slots.map((slot, i) =>
    [id, 240, 'sample', slot, '', '', 15, 1785, 8, 5, 1, 14, [9, 12][i], 250, 0, 'regular'].map(String)))
  assert.deepEqual(rows.slice(-2).map(row => row.slice(0, 3)),
    [['T03', '29033', 'victory'], ['T03', '29033', 'NEXT']])
  console.log('PASS side', role + 1, 'native UI, file verification, recovery and replay of',
    evidence.samples, 'syncs,', evidence.changes, 'changes and 240 commander samples')
  return text
}

const left = await replay(host, 0), right = await replay(guest, 1)
const compared = compareReports(left, right)
assert.deepEqual(compared, { mission: 'T03', difficulty: 'regular', through: 29033, sync: 28800, result: 'victory',
  decision: 'NEXT', sample: 240, trigger: 40 })
assert.deepEqual(compareReports(left.replace(/\t(difficulty|regular)(?=\r?$)/gm, ''), right), compared)
assert.throws(() => compareReports(left, right.replaceAll('\tregular', '\teasy')), /Different mission difficulties/)
console.log('PASS both exports match through the T03 victory at frame', compared.through)
