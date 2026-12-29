// Compare losses without human orders, with and without protected buildings.
// Report the first sampled change. It is not the exact time of an attack.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { checkRun } from './checks.mjs'
import { compareThrough, maps } from './results.mjs'

const root = resolve(import.meta.dirname, '..')
const dir = join(root, 'local', 'audit-x86_64')
const out = join(root, 'evidence', 'defense-pressure-13515-x86_64.tsv')
const lines = ['map\tcase\tseconds\tframe\tremaining\tmobile\tworkers\tbases\tdefenses\tminerals\tgas']
const build = createHash('sha256').update(readFileSync(resolve(root, '..', 'ShieldBattery-coop-dev',
  'game', 'dist', 'shieldbattery_64.dll'))).digest('hex')
const publish = process.argv.includes('--publish')
for (const test of ['full-clock', 'idle']) {
  const file = join(dir, 'T03-' + test + '.json')
  if (!existsSync(file) && !publish) { console.log(test, 'pending'); continue }
  const { traces, source, scenario, build: dll } = JSON.parse(readFileSync(file))
  assert.equal(dll, build, 'Rerun the paired test on the current DLL')
  assert.equal(source, maps.get('T03').map_sha256)
  const original = test === 'idle'
  const expected = original ? maps.get('T03').scenario_sha256 :
    execFileSync('python', [join(root, 'windows', 'fixture.py'), '--digest', 'T03', test],
      { encoding: 'utf8', windowsHide: true }).trim()
  assert.equal(scenario, expected)
  const checked = checkRun('T03', test, 240, traces.map(t => ({ ...t, checkpoints: new Map(t.checkpoints) })))
  const { states } = compareThrough('T03', traces[0].observations, traces[1].observations, checked.frame)
  // Unit counts can reset on the frame that the engine assigns results.
  const samples = states.filter(s => s.frame > 0 && s.frame % 240 === 0 && s.elapsed <= 1800 &&
    !s.state.result.some(Boolean))
  const fields = ['mobile', 'workers', 'bases', 'defenses']
  const counts = (s, name) => s.players.map(p => p[name])
  assert.ok(samples.length > 1)
  assert.deepEqual(counts(samples[0], 'mobile'), [14, 14])
  assert.deepEqual(counts(samples[0], 'workers'), [5, 5])
  assert.deepEqual(counts(samples[0], 'defenses'), [9, 12])
  for (const [i, s] of samples.entries()) {
    assert.equal(s.frame, (i + 1) * 240)
    assert.equal(s.elapsed, s.frame / 16)
    assert.equal(s.timer, 1800 - s.elapsed, 'Unexpected timer at frame ' + s.frame)
    lines.push(['T03', test, s.elapsed, s.frame, s.timer, ...fields.map(k => counts(s, k)),
      s.minerals, s.gas].join('\t'))
  }
  console.log(test, checked.decision, checked.frame, 'last sample', samples.at(-1).elapsed)
  for (const name of fields) {
    const first = [0, 1].map(r => samples.find(s => s.players[r][name] < samples[0].players[r][name])?.elapsed)
    const empty = [0, 1].map(r => samples.find(s => s.players[r][name] === 0)?.elapsed)
    console.log(name, 'first decline', first, 'first zero', empty)
  }
}
if (publish) writeFileSync(out, lines.join('\n') + '\n')
