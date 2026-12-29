// One pair by default. A second isolated pair is opt-in on machines with room.
import { execFile, execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { freemem } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { promisify } from 'node:util'
import { maps } from './results.mjs'
import { checkRun } from './checks.mjs'
import { checkProgression, groups, openingFrames } from './cases.mjs'

const root = resolve(import.meta.dirname, '..')
const [names = '', arch = 'x86_64', ...options] = process.argv.slice(2)
const suites = [...new Set(names.split(','))]
if (suites.some(name => !Object.hasOwn(groups, name)) || !['x86', 'x86_64'].includes(arch) ||
    (suites.length > 1 && suites.includes('quick'))) {
  throw Error('Use one of ' + Object.keys(groups).join(', ') + ' and x86_64 or x86')
}
// A long defense in one suite can run alongside shorter tests from the next
// one. Shared cases run only once. x86 quick checks have a separate queue.
const group = [...new Set(suites.flatMap(name => groups[name]))]
const selected = options.filter(o => o.startsWith('--case=')).map(o => o.slice(7))
const parallel = options.includes('--jobs=2')
const inputHash = options.find(o => /^--inputs-sha256=[a-f0-9]{64}$/.test(o))
if ((parallel && options.includes('--verify-only')) ||
    options.some(o => !o.startsWith('--case=') && !['--resume', '--verify-only', '--jobs=2', inputHash].includes(o)) ||
    selected.some(item => !group.includes(item))) throw Error('Unexpected option or case outside this suite')
const cases = selected.length ? [...new Set(selected)] : group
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
    if (name && !suites.includes(name)) return
    if (!announced) console.log('Paused between pairs until local/pause-sweeps is removed')
    announced = true
    await wait(2000)
  }
}
await betweenGames()
const build = hash(dll)
const rows = new Map()

// Publish as soon as a suite has passed, in catalog order regardless of
// completion order. A later failure cannot replace an incomplete table.
function publish(suite) {
  const group = groups[suite]
  if (suite === 'progression') checkProgression(rows)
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
  for (const key of group) {
    const evidence = rows.get(key)
    lines.push(columns.map(k => k === 'dll_sha256' ? build : evidence[k] ?? '').join('\t'))
  }
  const out = suite + '-13515-' + arch + '.tsv'
  writeFileSync(join(dir, out), lines.join('\n') + '\n')
  renameSync(join(dir, out), join(root, 'evidence', out))
  console.log(group.length, 'passed, wrote', out)
}

const failures = []
const running = new Set()
const freeMiB = () => Math.floor(freemem() / 1048576)
const reserveMiB = 1280
const measure = promisify(execFile)
let pairMiB = 0, fatal

async function roomForLoad(peer) {
  if (freeMiB() >= 2 * pairMiB + reserveMiB) return true
  // Available RAM already excludes the first worker's resident pages.
  // Subtract only the measured portion from its outstanding load budget.
  try {
    const { stdout } = await measure('powershell.exe', ['-NoProfile', '-NonInteractive', '-File',
      join(root, 'windows', 'wait-room.ps1'), '-MeasureWorker', String(peer.pid)],
    { encoding: 'utf8', windowsHide: true, timeout: 5000 })
    const resident = Number(stdout.trim())
    return Number.isSafeInteger(resident) && resident > 0 &&
      freeMiB() >= reserveMiB + pairMiB + Math.max(0, pairMiB - resident)
  } catch {
    return false
  }
}

async function play(slot, args, prefix) {
  const started = Date.now()
  const before = freeMiB()
  const sibling = [...running].find(s => s !== slot)
  const child = spawn(process.execPath, [join(root, 'windows', 'pair.mjs'), ...args], {
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: { ...process.env, COOP_VERBOSE: '1', COOP_CAPTURE: '1', COOP_SIBLING_PID: String(sibling?.pid ?? 0) },
  })
  slot.pid = child.pid
  const seconds = () => ((Date.now() - started) / 1000).toFixed(1) + 's'
  child.on('message', value => {
    if (value === 'launched') slot.launched.resolve()
    if (value !== 'loaded' || slot.loaded) return
    const free = freeMiB()
    if (!sibling) pairMiB = Math.max(1152, before - free + 96)
    console.log(prefix, 'loaded in', seconds(), free, 'MiB free')
    slot.loaded = true
    slot.launched.resolve()
    slot.ready.resolve()
  })
  const output = { stdout: '', stderr: '' }
  for (const key of ['stdout', 'stderr']) {
    child[key].setEncoding('utf8').on('data', chunk => {
      if (output[key].length + chunk.length > 32 * 1024 * 1024) {
        output.error = Error('Diagnostic output exceeded the per-pair limit')
      } else output[key] += chunk
    })
  }
  // Do not kill a worker on a parent timeout. The worker owns the game
  // processes and must be able to wait for both exits even after standby.
  const [status, signal] = await once(child, 'close')
  return { ...output, status, signal, elapsed: seconds() }
}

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
async function exercise(index, item, slot) {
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
    if (options.includes('--verify-only')) {
      console.error('Missing current passing observations for ' + item)
      failures.push(item)
      return
    }
    await betweenGames()
    if (hash(dll) !== build) throw Error('Game build changed during the suite. Restart with --resume.')
    if (existsSync(file)) renameSync(file, file + '.previous')
    if (fatal) return
    console.log(prefix, 'starting')
    const result = await play(slot, [id, arch, String(goal), ...(test ? [test] : [])], prefix)
    const pass = result.stdout?.match(/^PASS (\{.+\})\r?$/m)?.[1]
    const captured = result.stdout?.match(/^CAPTURE (\{.+\})\r?$/m)?.[1]
    if (result.error || result.status !== 0 || !pass || !captured) {
      const error = result.stderr?.trim().slice(-450) || result.error?.message || 'Interrupted'
      console.error(prefix, 'FAIL', error)
      writeFileSync(file + '.failed.log', (result.stdout ?? '') + '\n' + error)
      if (result.signal || result.status == null || /Cancel|Close StarCraft/.test(error)) throw Error(error)
      failures.push(item)
      return
    }
    const capture = JSON.parse(captured)
    if (inputHash && capture.scenario !== inputs.get(item)) throw Error('Changed scenario for ' + item)
    evidence = { ...JSON.parse(pass), scenario_sha256: capture.scenario }
    console.log(prefix, 'PASS', evidence.decision || '', 'frame', evidence.frame, 'in', result.elapsed)
    writeFileSync(file + '.tmp', JSON.stringify({ build, source: maps.get(id).map_sha256,
      observed: new Date().toISOString(), evidence, ...capture }) + '\n')
    renameSync(file + '.tmp', file)
    rmSync(file + '.failed.log', { force: true })
  }
  if (evidence.id !== id || evidence.test !== (test ?? 'opening')) throw Error('Unexpected run in ' + file)
  if (selected.length) return
  rows.set(item, evidence)
  for (const name of suites) {
    if (groups[name].includes(item) && groups[name].every(key => rows.has(key))) publish(name)
  }
}

for (const [index, item] of cases.entries()) {
  while (running.size && !fatal) {
    const [peer] = running
    if (parallel && running.size === 1) {
      // Measure the first pair after both games have loaded. Keep at least
      // 1.25 GiB in reserve in addition to the measured cost of another pair.
      // On short openings a slot can free up while its neighbor is loading.
      // Only overlap those loads if there is still room for two full pairs.
      if (pairMiB && !peer.loaded) {
        await Promise.race([peer.launched.promise, peer.done])
        if (!running.has(peer) || fatal) continue
        if (!peer.loaded) {
          const room = await roomForLoad(peer)
          if (!running.has(peer) || fatal) continue
          if (!peer.loaded && room) break
          // A short opening may have just released its client memory.
          // Give Windows one more chance to return it during the load.
          if (!peer.loaded && !peer.rechecked) {
            peer.rechecked = true
            await Promise.race([peer.ready.promise, peer.done, wait(4000, undefined, { ref: false })])
            continue
          }
        }
      }
      if (!peer.loaded) {
        await Promise.race([peer.ready.promise, peer.done])
        continue
      }
      if (freeMiB() >= pairMiB + reserveMiB) break
      console.log('Keeping one pair active due to available memory')
      // A previous pair can exit before Windows returns all its memory.
      // Recheck the budget so a brief dip doesn't serialize a long mission.
      while (running.has(peer) && !fatal && freeMiB() < pairMiB + reserveMiB) {
        await Promise.race([peer.done, wait(3000, undefined, { ref: false })])
      }
      continue
    }
    await Promise.race([...running].map(s => s.done))
  }
  if (fatal) break
  const slot = { launched: Promise.withResolvers(), ready: Promise.withResolvers() }
  running.add(slot)
  slot.done = exercise(index, item, slot).catch(error => { fatal ??= error }).finally(() => running.delete(slot))
}
await Promise.all([...running].map(s => s.done))
if (fatal) throw fatal
if (failures.length) {
  console.error('Failed', failures.join(', '))
  console.error('Incomplete suites', suites.filter(name => groups[name].some(k => failures.includes(k))).join(','))
  process.exitCode = 1
} else if (selected.length) {
  console.log(cases.length, 'selected cases passed. Run the full suite with --resume to publish.')
}
