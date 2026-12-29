// Serialize games so there are never more than two StarCraft processes per sweep.
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { maps } from './results.mjs'
import { checkRun } from './checks.mjs'

const root = resolve(import.meta.dirname, '..')
const [suite, arch = 'x86_64', ...options] = process.argv.slice(2)
const main = [
  'BZ03:BZ04g', 'BZ03:BZ04h', 'BZ09:bonus', 'BZ09:finale', 'T02:loss', 'T02:win',
  'T03:survive', 'T03:lose-first', 'T03:lose-second', 'BT04:labs', 'BT04:silos',
  'BZ03:under-fire', 'BZ09:late-switch',
]
const groups = {
  core: main,
  splits: [...maps.keys()].filter(k => /^BZ04[a-u]$/.test(k)).map(k => 'BZ03:' + k),
  openings: [...maps.keys()],
  journeys: ['T02:rescue-first', 'T02:rescue-second', 'T03:warnings', 'T01:rally-first',
    'T01:rally-second', 'T04:security-first', 'T04:security-second'],
  stories: ['BT04:story-labs', 'BT04:story-silos', 'BZ09:story-bonus', 'BZ09:story-finale',
    'BZ09:story-timeout', 'P05:story-rescue-first', 'P05:story-rescue-second', 'Z01:story-development',
    'Z02:story-expired', 'Z02:story-recover'],
  operations: ['BP05:story-sectors', 'BP05:story-reverse', 'BT07:story-reactor', 'BT07:story-meltdown'],
  pickup: ['BP06:story-drone-first', 'BP06:story-probe-first'],
  emitter: ['BZ02:story-together', 'BZ02:story-carrier', 'BZ02:story-after',
    'BZ02:story-delayed', 'BZ02:story-overrun'],
  defense: ['T03:full-clock'],
  idle: ['T07:idle', 'T03:idle'],
  intro: ['P10:supply', 'P10:overlap', 'P10:shared-start', 'P10:shared-late'],
  shortcut: ['T03:no-shortcut'],
  economy: ['P10:supply', 'T07:delivery', 'T07:exposed', 'T07:covered', 'BP03:relief'],
  victories: [...maps.values()].filter(m => m.next !== 'branch')
    .map(m => m.id + (m.id === 'T03' ? ':survive' : ':win')),
  defeats: [...maps.keys()].map(id => id + (id === 'T03' ? ':lose-first' : ':loss')),
  quick: ['T02:loss', 'BZ03:BZ04h', 'BZ09:bonus', 'BT04:silos'],
}
const group = Object.hasOwn(groups, suite) && groups[suite]
if (!group || !['x86', 'x86_64'].includes(arch)) {
  throw Error('Use one of ' + Object.keys(groups).join(', ') + ' and x86_64 or x86')
}
const selected = options.filter(o => o.startsWith('--case=')).map(o => o.slice(7))
if (options.some(o => !o.startsWith('--case=') && !['--resume', '--verify-only'].includes(o)) ||
    selected.some(item => !group.includes(item))) throw Error('Unexpected option or case outside this suite')
const cases = selected.length ? group.filter(item => selected.includes(item)) : group
const dir = join(root, 'local', 'audit-' + arch)
mkdirSync(dir, { recursive: true })
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex')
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
const lines = [columns.join('\t')]
const failures = []

// Recheck cached observations against today's acceptance criteria and
// today's exact scenario input. A changed exercise must run again.
function previous(stored, id, test, goal) {
  const map = maps.get(id)
  if (!(options.includes('--resume') || options.includes('--verify-only')) || stored?.build !== build ||
      stored.source !== map.map_sha256 || stored.traces?.length !== 2) return
  const scenario = test && test !== 'idle' ? execFileSync('python', [join(root, 'windows', 'fixture.py'),
    '--digest', id, test], { encoding: 'utf8', windowsHide: true }).trim() : map.scenario_sha256
  if (scenario !== stored.scenario) return
  try {
    return checkRun(id, test, goal, stored.traces.map(t => ({ ...t, checkpoints: new Map(t.checkpoints) })))
  } catch (error) {
    console.log('Rechecking in game after changed criteria', error.message)
  }
}
for (const [index, item] of cases.entries()) {
  const [id, test] = item.split(':')
  // At least one side relies on scripted units or transfers on these maps.
  // Stay for two minutes of game time on the original, untouched scenario.
  const delayed = ['T08', 'P10', 'BP03', 'BP04', 'BT02', 'BT03', 'BT06', 'BT07', 'BZ02', 'BZ05', 'BZbonus']
  const goal = !test && id === 'BZ02' ? 2880 : !test && delayed.includes(id) ? 1920 : 240
  const file = join(dir, item.replace(':', '-') + '.json')
  const prefix = (index + 1) + '/' + cases.length + ' ' + item
  const stored = existsSync(file) && JSON.parse(readFileSync(file))
  let evidence = previous(stored, id, test, goal)
  if (evidence) {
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
    evidence = JSON.parse(pass)
    console.log(prefix, 'PASS', evidence.decision || '', 'frame', evidence.frame)
    writeFileSync(file + '.tmp', JSON.stringify({ build, source: maps.get(id).map_sha256,
      observed: new Date().toISOString(), evidence, ...JSON.parse(captured) }) + '\n')
    renameSync(file + '.tmp', file)
    rmSync(file + '.failed.log', { force: true })
  }
  if (evidence.id !== id || evidence.test !== (test ?? 'opening')) throw Error('Unexpected run in ' + file)
  lines.push(columns.map(k => evidence[k] ?? '').join('\t'))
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
