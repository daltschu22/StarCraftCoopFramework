// Read the local viewport in each client. Trigger histories are synchronized,
// but a camera belongs to one viewer and is never included in a sync hash.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { checkRun } from './checks.mjs'
import { run } from './pair.mjs'
import { verifyBuild } from './probe.mjs'
import { maps, observed, table } from './results.mjs'

const runs = new Map([
  ['BP04', [480]], ['Z04', [960]], ['P10', [240, 'shared-start']],
  ['P01', [240, 'story-antioch']], ['BP01', [240, 'story-allies']],
])
const root = resolve(import.meta.dirname, '..')
const local = join(root, 'local', 'views')
const python = (name, ...args) => execFileSync('python', [join(import.meta.dirname, name + '.py'), ...args],
  { encoding: 'utf8', windowsHide: true }).trim()
const catalog = table('views')
const regions = JSON.parse(python('cameras', '--targets'))
const owners = table('records')
const keys = new Set(catalog.map(r => r.map))
assert.deepEqual(new Set(runs.keys()), keys)
assert.deepEqual(new Set(Object.keys(regions)), keys)

function measure(id, peer, role, end) {
  const { slots, size, regions: centers, movers } = regions[id]
  const { triggers } = observed(id, peer.observations)
  const rows = []
  const samples = new Map(peer.frames.map(([frame, ...data]) => [frame, data]))
  assert.ok(samples.size, 'No local camera samples')
  for (const r of catalog.filter(r => r.map === id)) {
    const owner = owners.find(t => t.map === id && t.signature === r.source)
    if (!owner.roles.includes(String(role + 1))) continue
    const history = triggers.filter(t => t.role === role && t.signature === r.signature && t.frame <= end)
    assert.ok(history.some(t => t.action === 64), 'Camera record did not finish ' + r.record)
    for (const cue of r.targets.split(',')) {
      const [action, loc] = cue.split('/').map(Number)
      const hit = history.find(t => t.action >= action && (t.flags & 1) && !(t.prior & 8))
      assert.ok(hit, 'Missing camera action ' + cue)
      if (movers[loc]) assert.ok(!triggers.some(t => Number(t.row?.record) === movers[loc] &&
        t.frame <= hit.frame + 2), 'The target has already moved')
      const center = centers[loc]
      const previous = samples.get(hit.frame - 1)
      let match
      // A viewport can be applied on the next redraw. Limit that allowance
      // to two frames and allow just one eight-pixel scroll step per axis.
      const readings = []
      for (let frame = hit.frame; frame <= Math.min(end, hit.frame + 2); ++frame) {
        const view = samples.get(frame)
        if (!view) continue
        readings.push([frame, ...view])
        if (!center.every((pt, axis) => {
          const start = view[axis], length = view[axis + 2]
          const expected = Math.max(0, Math.min(size[axis] - length, pt - Math.floor(length / 2)))
          return length > 0 && length <= size[axis] && start <= pt && pt < start + length &&
            Math.abs(start - expected) <= 8
        })) continue
        match = { map: id, commander: role + 1, slot: slots[role] + 1, record: r.record,
          solo_record: r.solo_record, action, location: loc, trigger_frame: hit.frame, view_frame: frame,
          target: center, previous: previous?.slice(0, 2) ?? '', origin: view.slice(0, 2),
          size: view.slice(2), movement: previous ? (view.slice(0, 2).some((v, i) => v !== previous[i])
            ? 'changed' : 'already there') : 'initial' }
        break
      }
      assert.ok(match, 'Missed ' + id + ' player ' + (role + 1) + ' record ' + r.record + ' cue ' + cue +
        ' at ' + hit.frame + ' target ' + center + ' readings ' + JSON.stringify(readings))
      rows.push(match)
    }
  }
  return rows
}

const flags = process.argv.slice(2)
const live = flags.includes('--run')
const selected = flags.filter(a => a !== '--run')
if (selected.some(id => !runs.has(id))) throw Error('Expected --run or mission IDs ' + [...keys])
const arch = 'x86_64'
const build = createHash('sha256').update(readFileSync(verifyBuild(arch, true).dllPath)).digest('hex')
const rows = [], failures = []
mkdirSync(local, { recursive: true })
for (const [id, [goal, test]] of runs) {
  if (selected.length && !selected.includes(id)) continue
  try {
    const file = join(local, id + '.json')
    const source = maps.get(id).map_sha256
    const scenario = test ? python('fixture', '--digest', id, test, '--story-views')
      : catalog.find(r => r.map === id).scenario_sha256
    const saved = existsSync(file) && JSON.parse(readFileSync(file, 'utf8'))
    let peers
    if (saved && saved.build === build && saved.source === source && saved.test === test &&
        saved.scenario === scenario && saved.goal === goal) {
      peers = saved.peers
    } else if (live) {
      console.log('Measuring', id, test ?? 'opening')
      await run(id, arch, goal, test, traces => {
        peers = traces
        writeFileSync(file, JSON.stringify({ build, source, test, scenario, goal, peers }))
      })
    }
    assert.ok(peers?.length === 2 && peers.every(p => p.scenario === scenario), 'Missing current capture')
    const evidence = checkRun(id, test, goal, peers.map(p => ({ ...p, checkpoints: new Map(p.checkpoints) })))
    const shots = peers.flatMap((p, i) => measure(id, p, i, evidence.frame))
    assert.ok(shots.length && shots.filter(r => r.commander === 1).length * 2 === shots.length)
    rows.push(...shots.map(r => ({ ...r, scenario_sha256: scenario, dll_sha256: build })))
    console.log('Verified', id, shots.length, 'local camera targets through frame', evidence.frame)
  } catch (e) {
    console.error('FAILED', id, e.message)
    failures.push(id)
  }
}
if (failures.length) throw Error('Incomplete checks for ' + failures)
if (!selected.length) {
  for (const side of [1, 2]) assert.equal(rows.filter(r => r.commander === side).length, 9)
  const columns = Object.keys(rows[0])
  const lines = [columns.join('\t'), ...rows.map(r => columns.map(c => r[c]).join('\t'))]
  writeFileSync(join(root, 'evidence', 'camera-targets-13515-x86_64.tsv'), lines.join('\n') + '\n')
  console.log('PASS', rows.length, 'local camera targets in', keys.size, 'missions')
}
