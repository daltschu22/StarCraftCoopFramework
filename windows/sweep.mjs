// Serialize games so there are never more than two StarCraft processes per sweep.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { maps } from './results.mjs'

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
  victories: [...maps.values()].filter(m => m.next !== 'branch')
    .map(m => m.id + (m.id === 'T03' ? ':survive' : ':win')),
  defeats: [...maps.keys()].map(id => id + (id === 'T03' ? ':lose-first' : ':loss')),
  quick: ['T02:loss', 'BZ03:BZ04h', 'BZ09:bonus', 'BT04:silos'],
}
const cases = groups[suite]
if (!cases || !['x86', 'x86_64'].includes(arch)) {
  throw Error('Use one of ' + Object.keys(groups).join(', ') + ' and x86_64 or x86')
}
const dir = join(root, 'local', 'audit-' + arch)
mkdirSync(dir, { recursive: true })
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex')
const build = hash(resolve(root, '..', 'ShieldBattery-coop-dev', 'game', 'dist',
  arch === 'x86' ? 'shieldbattery.dll' : 'shieldbattery_64.dll'))
const columns = ['id', 'test', 'frame', 'samples', 'changes', 'roles', 'records', 'force', 'allied',
  'vision', 'objectives', 'centers', 'dialog', 'result', 'branch', 'decision', 'reason']
const lines = [columns.join('\t')]
const failures = []
for (const [index, item] of cases.entries()) {
  const [id, test] = item.split(':')
  const file = join(dir, item.replace(':', '-') + '.json')
  const prefix = (index + 1) + '/' + cases.length + ' ' + item
  const stored = existsSync(file) && JSON.parse(readFileSync(file))
  let evidence
  if (options.includes('--resume') && stored?.build === build && stored?.source === maps.get(id).map_sha256) {
    evidence = stored.evidence
    console.log(prefix, 'previous pass')
  } else {
    console.log(prefix, 'starting')
    const result = spawnSync(process.execPath, [join(root, 'windows', 'pair.mjs'), id, arch, '240',
      ...(test ? [test] : [])], { encoding: 'utf8', windowsHide: true, env: { ...process.env, COOP_VERBOSE: '1' } })
    const pass = result.stdout?.match(/^PASS (\{.+\})\r?$/m)?.[1]
    if (result.error || result.status !== 0 || !pass) {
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
      observed: new Date().toISOString(), evidence }) + '\n')
    renameSync(file + '.tmp', file)
  }
  if (evidence.id !== id || evidence.test !== (test ?? 'opening')) throw Error('Unexpected run in ' + file)
  lines.push(columns.map(k => evidence[k] ?? '').join('\t'))
}
if (failures.length) {
  console.error('Failed', failures.join(', '))
  process.exitCode = 1
} else {
  const out = suite + '-13515-' + arch + '.tsv'
  writeFileSync(join(dir, out), lines.join('\n') + '\n')
  renameSync(join(dir, out), join(root, 'evidence', out))
  console.log(cases.length, 'passed, wrote', out)
}
