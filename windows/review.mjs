// Build an offline mission inspector from locally verified captures. Never
// expose arbitrary capture data, setup details, map files or a player's logs.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { checkRun } from './checks.mjs'
import { fullSuites, groups, openingFrames } from './cases.mjs'
import { maps, observed, table } from './results.mjs'

const root = resolve(import.meta.dirname, '..')
const local = join(root, 'local')
const folder = join(local, 'audit-x86_64')
const exe = resolve(root, '..', 'ShieldBattery-coop-dev', 'game', 'dist', 'shieldbattery_64.dll')
const build = createHash('sha256').update(readFileSync(exe)).digest('hex')
const expected = new Set(fullSuites.flatMap(s => groups[s]))
const [keys, ...rows] = readFileSync(join(root, 'evidence', 'inputs.tsv'), 'utf8')
  .trimEnd().split(/\r?\n/).map(s => s.split('\t'))
const records = table('records')
const missions = Object.fromEntries([...maps].map(([id, map]) => [id, {
  id, title: map.title, slots: [Number(map.first_slot), Number(map.second_slot)],
  records: records.filter(r => r.map === id).map(r => [Number(r.record), r.roles]),
  cases: [],
}]))
let verified = 0
const missing = []
for (const row of rows) {
  const input = Object.fromEntries(keys.map((k, i) => [k, row[i]]))
  const id = input.map, test = input.case === 'opening' ? undefined : input.case
  assert.ok(expected.delete(test ? id + ':' + test : id), 'Unexpected input row')
  const sample = { test: input.case, category: input.category, flags: input.mission_switches,
    timer: Number(input.timer_writes), protected: Number(input.protection), correction: input.compatibility }
  missions[id].cases.push(sample)
  const name = test ? id + '-' + test : id
  const path = join(folder, name + '.json')
  const capture = existsSync(path) && JSON.parse(readFileSync(path))
  if (!capture || capture.build !== build || capture.source !== maps.get(id).map_sha256 ||
      capture.scenario !== input.scenario_sha256 || capture.traces?.length !== 2) {
    missing.push(name)
    continue
  }
  const peers = capture.traces.map(p => ({ ...p, checkpoints: new Map(p.checkpoints) }))
  const checked = checkRun(id, test, test ? 240 : openingFrames(id), peers)
  const { states, triggers } = observed(id, peers[0].observations)
  const at = checked.frame
  // Keep the first touch of each original record per commander, completed
  // cursors and branch markers. Repeated waits remain in the private trace.
  const events = new Map()
  for (const t of triggers) {
    if (!t.row || t.frame > at) continue
    const n = Number(t.row.record), key = n + '/' + t.role
    if (!events.has(key)) events.set(key, [n, t.role, t.frame, null, null])
    if (t.action === 64) events.get(key)[3] ??= t.frame
    if (t.crossed) events.get(key)[4] ??= t.frame
  }
  Object.assign(sample, {
    at, verdict: checked.decision || 'Opening', outcomes: checked.dialog || [],
    branch: checked.branch, samples: checked.samples, paused: checked.paused_at,
    steps: checked.steps || [], events: [...events.values()],
    counts: states.filter(s => s.players && s.frame > 0 && s.frame <= at && s.frame % 240 === 0 &&
      !s.state.result.some(Boolean)).map(s => [s.frame, s.timer, ...s.players.map((p, i) =>
      [p.workers, p.bases, p.mobile, p.defenses, s.minerals[i], s.gas[i]])]),
  })
  ++verified
}
assert.equal(expected.size, 0, 'Regenerate the input inventory')
if (process.argv.includes('--complete')) assert.deepEqual(missing, [], 'Some cases need current captures')
// Keep openings, staged wins, forks and defeats separate. Count a repeated
// destination only once, and never count a held checkpoint as a win or retry.
const routes = table('events')
const checks = Object.values(missions)
const shared = (c, outcome) => c.at && c.verdict !== 'HOLD' && String(c.outcomes) === outcome + ',' + outcome
const progress = []
function metric(label, items, passed) {
  const pending = items.filter(item => !passed(item))
  const maps = [...new Set(pending.map(item => item.id ?? item.from))]
  const done = items.length - pending.length
  progress.push({ label, done, total: items.length, maps })
  console.log(done + '/' + items.length, label.toLowerCase(), pending.length ? '· pending on ' + maps.join(' ') : '')
}
metric('Original openings', checks, m => m.cases.some(c => c.test === 'opening' && c.at))
metric('Multi-step wins', checks, m => m.cases.some(c => c.category === 'journey' &&
  c.steps?.length && !c.flags && shared(c, 'victory')))
metric('Branch destinations', routes, r => missions[r.from].cases.some(c =>
  c.verdict === r.to && String(c.branch) === r.trigger_record && shared(c, 'victory')))
metric('Shared defeats', checks, m => m.cases.some(c => c.verdict === 'RETRY' && shared(c, 'defeat')))
if (process.argv.includes('--complete')) for (const m of progress) assert.equal(m.done, m.total, m.label)
const json = JSON.stringify({ missions, progress, build: build.slice(0, 12), verified, planned: rows.length })
  .replaceAll('<', '\\u003c')
const template = readFileSync(join(import.meta.dirname, 'review.html'), 'utf8')
assert.equal(template.split('<!--data-->').length, 2)
const file = join(local, 'mission-audit.html')
writeFileSync(file, template.replace('<!--data-->', () => json))
console.log(verified, 'verified,', missing.length, 'pending,', file)
