// Serialize games so there are never more than two StarCraft processes per sweep.
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { maps } from './results.mjs'
import { checkRun } from './checks.mjs'
import { groups, openingFrames } from './cases.mjs'

const root = resolve(import.meta.dirname, '..')
const [suite, arch = 'x86_64', ...options] = process.argv.slice(2)
const group = Object.hasOwn(groups, suite) && groups[suite]
if (!group || !['x86', 'x86_64'].includes(arch)) {
  throw Error('Use one of ' + Object.keys(groups).join(', ') + ' and x86_64 or x86')
}
const selected = options.filter(o => o.startsWith('--case=')).map(o => o.slice(7))
const inputHash = options.find(o => /^--inputs-sha256=[a-f0-9]{64}$/.test(o))
if (options.some(o => !o.startsWith('--case=') && !['--resume', '--verify-only', inputHash].includes(o)) ||
    selected.some(item => !group.includes(item))) throw Error('Unexpected option or case outside this suite')
const cases = selected.length ? group.filter(item => selected.includes(item)) : group
const dir = join(root, 'local', 'audit-' + arch)
mkdirSync(dir, { recursive: true })
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex')
// audit.ps1 has already recomputed all scenarios from the original maps. Bind
// this sweep to those bytes, even if someone edits the inventory between suites.
// Direct invocations still recompute each candidate from the original archive.
const inputs = new Map()
if (inputHash) {
  const bytes = readFileSync(join(root, 'evidence', 'inputs.tsv'))
  if (createHash('sha256').update(bytes).digest('hex') !== inputHash.split('=')[1]) {
    throw Error('The scenario inventory changed during the audit. Restart the audit.')
  }
  const [head, ...rows] = bytes.toString().trimEnd().split(/\r?\n/).map(line => line.split('\t'))
  if (head[0] !== 'map' || head[1] !== 'case' || head.at(-1) !== 'scenario_sha256') throw Error('Invalid inventory')
  for (const row of rows) {
    const key = row[1] === 'opening' ? row[0] : row[0] + ':' + row[1]
    if (row.length !== head.length || !/^[a-f0-9]{64}$/.test(row.at(-1)) || inputs.has(key)) {
      throw Error('Invalid or repeated input for ' + key)
    }
    inputs.set(key, row.at(-1))
  }
  if (cases.some(key => !inputs.has(key))) throw Error('Missing scenario in the audit inventory')
}
const dll = resolve(root, '..', 'ShieldBattery-coop-dev', 'game', 'dist',
  arch === 'x86' ? 'shieldbattery.dll' : 'shieldbattery_64.dll')
const pause = join(root, 'local', 'pause-sweeps')
async function betweenGames() {
  if (options.includes('--verify-only')) return
  let announced = false
  while (existsSync(pause)) {
    let name
    try { name = readFileSync(pause, 'utf8').trim() }
    catch (e) { if (e.code === 'ENOENT') return; throw e }
    if (name && name !== suite) return
    if (!announced) console.log('Paused between pairs until local/pause-sweeps is removed')
    announced = true
    await wait(2000)
  }
}
await betweenGames()
const build = hash(dll)
const columns = ['id', 'test', 'frame', 'samples', 'changes', 'roles', 'records', 'force', 'allied',
  'vision', 'objectives', 'centers', 'dialog', 'result', 'branch', 'decision', 'reason', 'steps',
  'workers', 'bases', 'mobile', 'defenses', 'minerals', 'gas', 'limits', 'intro', 'finalCue',
  'opening_objectives', 'first_records', 'second_records', 'first_finished', 'second_finished',
  'first_units_at', 'second_units_at', 'joint_frame', 'joint_workers', 'joint_bases', 'joint_mobile']
if (group.some(test => test.startsWith('BZ03:') && test !== 'BZ03:loss')) {
  columns.push('bank_before', 'bank_at_goal', 'centers_before', 'centers_at_goal')
}
if (group.some(test => test.startsWith('BZ09:story-'))) columns.push('paused_at')
if (group.some(test => test.startsWith('BP05:story-'))) columns.push('reinforcements')
if (suite === 'defense' || suite === 'vigil') columns.push('clock_start', 'clock_samples', 'clock_cues')
if (group.some(item => maps.get(item.split(':')[0]).next === 'branch')) columns.push('choices', 'markers')
columns.push('scenario_sha256', 'dll_sha256')
const lines = [columns.join('\t')]
const failures = []

// Recheck cached observations against today's acceptance criteria and
// today's exact scenario input. A changed exercise must run again.
function previous(stored, id, test, goal) {
  const map = maps.get(id)
  if (!(options.includes('--resume') || options.includes('--verify-only')) || stored?.build !== build ||
      stored.source !== map.map_sha256 || stored.traces?.length !== 2) return
  const scenario = test && test !== 'idle' ? inputs.get(id + ':' + test) ??
    execFileSync('python', [join(root, 'windows', 'fixture.py'), '--digest', id, test],
      { encoding: 'utf8', windowsHide: true }).trim() : map.scenario_sha256
  if (scenario !== stored.scenario) return
  try {
    return checkRun(id, test, goal, stored.traces.map(t => ({ ...t, checkpoints: new Map(t.checkpoints) })))
  } catch (error) {
    console.log('Rechecking in game after changed criteria', error.message)
  }
}
for (const [index, item] of cases.entries()) {
  const [id, test] = item.split(':')
  const goal = test ? 240 : openingFrames(id)
  const file = join(dir, item.replace(':', '-') + '.json')
  const prefix = (index + 1) + '/' + cases.length + ' ' + item
  const stored = existsSync(file) && JSON.parse(readFileSync(file))
  let evidence = previous(stored, id, test, goal)
  if (evidence) {
    evidence.scenario_sha256 = stored.scenario
    console.log(prefix, 'previous pass')
  } else {
    if (options.includes('--verify-only')) throw Error('Missing current passing observations for ' + item)
    await betweenGames()
    if (hash(dll) !== build) throw Error('Game build changed during the suite. Restart with --resume.')
    if (existsSync(file)) renameSync(file, file + '.previous')
    console.log(prefix, 'starting')
    const result = spawnSync(process.execPath, [join(root, 'windows', 'pair.mjs'), id, arch, String(goal),
      ...(test ? [test] : [])], { encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024,
      // The pair runner bounds its polling loop and closes both games in
      // finally. A parent wall-clock timeout can orphan them during standby.
      env: { ...process.env, COOP_VERBOSE: '1', COOP_CAPTURE: '1' } })
    const pass = result.stdout?.match(/^PASS (\{.+\})\r?$/m)?.[1]
    const captured = result.stdout?.match(/^CAPTURE (\{.+\})\r?$/m)?.[1]
    if (result.error || result.status !== 0 || !pass || !captured) {
      const error = result.stderr?.trim().slice(-450) || result.error?.message || 'Interrupted'
      console.error(prefix, 'FAIL', error)
      writeFileSync(file + '.failed.log', (result.stdout ?? '') + '\n' + error)
      if (result.signal || result.status == null || /Cancel|Close StarCraft/.test(error)) process.exit(1)
      failures.push(item)
      continue
    }
    const capture = JSON.parse(captured)
    if (inputHash && capture.scenario !== inputs.get(item)) throw Error('Changed scenario for ' + item)
    evidence = { ...JSON.parse(pass), scenario_sha256: capture.scenario }
    console.log(prefix, 'PASS', evidence.decision || '', 'frame', evidence.frame)
    writeFileSync(file + '.tmp', JSON.stringify({ build, source: maps.get(id).map_sha256,
      observed: new Date().toISOString(), evidence, ...capture }) + '\n')
    renameSync(file + '.tmp', file)
    rmSync(file + '.failed.log', { force: true })
  }
  if (evidence.id !== id || evidence.test !== (test ?? 'opening')) throw Error('Unexpected run in ' + file)
  lines.push(columns.map(k => k === 'dll_sha256' ? build : evidence[k] ?? '').join('\t'))
}
if (failures.length) {
  console.error('Failed', failures.join(', '))
  process.exitCode = 1
} else if (selected.length) {
  console.log(cases.length, 'selected cases passed. Run the full suite with --resume to publish.')
} else {
  const out = suite + '-13515-' + arch + '.tsv'
  writeFileSync(join(dir, out), lines.join('\n') + '\n')
  renameSync(join(dir, out), join(root, 'evidence', out))
  console.log(cases.length, 'passed, wrote', out)
}
