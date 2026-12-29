// Read only local replayable two-player observations. Show each slot's
// starting resources alongside the first joint control and later handoff.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { checkRun } from './checks.mjs'
import { openingFrames } from './cases.mjs'
import { maps, observed } from './results.mjs'

const root = resolve(import.meta.dirname, '..')
const evidence = join(root, 'evidence')
const folder = join(root, 'local', 'audit-x86_64')
const build = createHash('sha256').update(readFileSync(resolve(root, '..', 'ShieldBattery-coop-dev',
  'game', 'dist', 'shieldbattery_64.dll'))).digest('hex')
const publish = process.argv.includes('--publish')
const manual = new Map(readFileSync(join(evidence, 'inputs.tsv'), 'utf8').trimEnd().split(/\r?\n/)
  .slice(1).map(line => line.split('\t')).map(row => [row[0] + ':' + row[1], row.at(-1)]))
const count = (state, key) => state.players.map(p => p[key])
const metrics = ['workers', 'bases', 'mobile', 'defenses', 'minerals', 'gas']
const pair = (s, k) => k === 'minerals' || k === 'gas' ? s[k] : count(s, k)
const values = s => metrics.map(k => pair(s, k))
const unequal = s => metrics.filter(k => new Set(pair(s, k)).size > 1)
const header = ['id', 'slots', 'races', 'opening_frames', 'first_control', 'second_control',
  'joint_case', 'joint_frame', 'handoff_frame', ...metrics.map(k => 'start_' + k),
  ...metrics.map(k => 'handoff_' + k), 'opening_differences', 'handoff_differences',
  'limits', 'allied', 'vision', 'dll_sha256']
const rows = [header.join('\t')]
const pending = [], gaps = new Map()
function load(id, test) {
  const filename = join(folder, id + (test ? '-' + test : '') + '.json')
  if (!existsSync(filename)) return
  const capture = JSON.parse(readFileSync(filename))
  const scenario = test ? manual.get(id + ':' + test) : maps.get(id).scenario_sha256
  if (capture.build !== build || capture.scenario !== scenario || capture.source !== maps.get(id).map_sha256 ||
      capture.traces?.length !== 2) return
  const peers = capture.traces.map(t => ({ ...t, checkpoints: new Map(t.checkpoints) }))
  const goal = test ? 240 : openingFrames(id)
  const result = checkRun(id, test, goal, peers)
  const samples = observed(id, peers[0].observations).states.filter(s =>
    s.frame >= 240 && s.frame <= result.frame && s.frame % 240 === 0)
  assert.ok(samples.length)
  for (const [i, s] of samples.entries()) {
    assert.equal(s.frame, (i + 1) * 240)
    assert.ok(s.players?.length === 2 && s.state.allies.every(Boolean), id + ' missing army or alliance')
    for (const amounts of values(s)) assert.ok(amounts.length === 2 && amounts.every(n => Number.isInteger(n) && n >= 0))
  }
  return { samples, result }
}

for (const [id, map] of maps) {
  const original = load(id)
  // Both drones in BZ02 require an order from the carrier. Never label
  // this input as an automatic grant in the untouched opening.
  const actual = id === 'BZ02' ? load(id, 'story-together') : original
  if (!original || !actual) { pending.push(id); continue }
  const start = original.samples[0]
  const { result, samples } = actual
  const joint = samples.find(s => s.frame === result.joint_frame)
  assert.ok(joint?.players.every(p => p.workers + p.mobile > 0), id + ' missing joint control')
  const handoff = id === 'BZ02' ? joint : samples.at(-1)
  assert.ok(handoff.players.every(p => p.workers + p.mobile > 0), id + ' no remaining playable army')
  if (id === 'BZ02') {
    assert.ok(!original.result.joint_frame && original.result.frame >= 2880)
    assert.deepEqual(handoff.minerals, [850, 850])
    assert.deepEqual(handoff.gas, [200, 200])
    assert.deepEqual(count(handoff, 'workers'), [1, 2])
  }
  if (id === 'T08') assert.deepEqual(count(handoff, 'workers'), [3, 3])
  for (const field of unequal(handoff)) {
    if (!gaps.has(field)) gaps.set(field, [])
    gaps.get(field).push(id)
  }
  rows.push([id, [map.first_slot, map.second_slot], [map.first_race, map.second_race],
    original.result.frame, result.first_units_at, result.second_units_at, result.test, result.joint_frame,
    handoff.frame, ...values(start), ...values(handoff), unequal(start), unequal(handoff),
    handoff.differentLimits, handoff.state.allies, handoff.state.vision, build].join('\t'))
}
console.log('Original openings with joint control evidence', rows.length - 1, 'pending', pending.length)
for (const field of metrics) {
  const ids = gaps.get(field) || []
  const groups = new Set(ids.map(id => id.replace(/^BZ04[a-u]$/, 'BZ04')))
  console.log(field, ids.length, 'unequal rows', groups.size, 'mission groups', [...groups].join(','))
}
if (publish) {
  assert.deepEqual(pending, [], 'Missing paired opening data')
  writeFileSync(join(evidence, 'opening-balance-13515-x86_64.tsv'), rows.join('\n') + '\n')
}
