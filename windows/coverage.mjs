// Summarize only passing two-client sweeps. A changed cursor is evidence
// that the record changed. It cannot prove that each action took effect.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { bridge, maps, table } from './results.mjs'
import { checkProgression, fullSuites, groups, openingFrames } from './cases.mjs'

const root = resolve(import.meta.dirname, '..')
const evidence = join(root, 'evidence')
const publish = process.argv.includes('--publish')
const requested = new Set(fullSuites.flatMap(name => groups[name]))
const recordRows = table('records')
const routes = table('events')
const sets = new Map()
const cases = new Map()
const missing = []
const decode = value => value ? value.split(',') : []
function readTable(file) {
  const [head, ...rows] = readFileSync(file, 'utf8').trimEnd().split(/\r?\n/).map(line => line.split('\t'))
  return rows.map(fields => Object.fromEntries(head.map((name, i) => [name, fields[i] ?? ''])))
}
const inventory = readTable(join(evidence, 'inputs.tsv'))
const inputsByCase = new Map(inventory.map(r => [r.map + ':' + r.case, r]))
assert.equal(inventory.length, inputsByCase.size, 'Duplicate case in input inventory')
const builds = new Set()
const categories = { original: 0, journey: 0, condition: 0, seeded: 0, checkpoints: 0 }
function verifyInput(key, row) {
  const input = inputsByCase.get(key)
  assert.ok(input && /^[a-f0-9]{64}$/.test(input.scenario_sha256), key + ' missing scenario digest')
  assert.equal(row.scenario_sha256, input.scenario_sha256, 'Stale test scenario for ' + key)
  assert.match(row.dll_sha256, /^[a-f0-9]{64}$/, key)
  builds.add(row.dll_sha256)
  const steps = decode(row.steps)
  const count = Number(input.checkpoints)
  if (input.category === 'original') {
    assert.equal(row.scenario_sha256, maps.get(row.id).scenario_sha256, key)
    assert.ok(!Number(input.added_drivers) && !input.compatibility && !input.other_sections, key)
  } else if (input.category === 'journey') {
    assert.ok(count > 0 && !input.mission_switches, key)
    // T01 can discard the last trigger on the same frame as the verdict.
    assert.ok(steps.length === count || (row.id === 'T01' && steps.length === count - 1), key)
  } else {
    assert.equal(input.category, 'condition', key)
    assert.ok(Number(input.added_drivers) > 0, key)
  }
  if (input.category !== 'journey') assert.ok(!count && !steps.length, key)
  return input
}
function byMap(id) {
  if (!sets.has(id)) {
    const records = new Map(recordRows.filter(r => r.map === id).map(r => [r.record, r]))
    sets.set(id, { records, hits: [new Set(), new Set()], done: [new Set(), new Set()],
      opening: false, control: null, wins: new Set(), losses: 0, hazards: 0, journeys: 0, count: 0 })
  }
  return sets.get(id)
}
for (const suite of fullSuites) {
  const file = join(evidence, suite + '-13515-x86_64.tsv')
  if (!existsSync(file)) { missing.push(suite); continue }
  const rows = readTable(file)
  if (!rows[0]?.dll_sha256) { missing.push(suite); continue }
  const inputs = rows.map(row => row.test === 'opening' ? row.id : row.id + ':' + row.test)
  assert.equal(new Set(inputs).size, inputs.length, 'Duplicate case in ' + suite)
  if (groups[suite].length !== inputs.length || !groups[suite].every(item => inputs.includes(item))) {
    missing.push(suite)
    continue
  }
  if (suite === 'progression') checkProgression(new Map(rows.map((row, i) => [inputs[i], row])))
  for (const row of rows) {
    const key = row.id + ':' + row.test
    const input = verifyInput(key, row)
    if (suite === 'progression') assert.equal(input.category, 'journey', key)
    if (cases.has(key)) {
      for (const field of ['result', 'branch', 'decision']) assert.equal(row[field], cases.get(key)[field], key)
      continue
    }
    assert.ok(maps.has(row.id) && row.test && row.allied === 'true', key)
    assert.ok(Number(row.frame) >= 240 && Number(row.samples) === 1 + Math.floor(Number(row.frame) / 240), key)
    cases.set(key, row)
    ++categories[input.category]
    if (input.mission_switches) ++categories.seeded
    categories.checkpoints += decode(row.steps).length
    const m = byMap(row.id)
    ++m.count
    if (row.decision === 'HOLD') { ++m.hazards; continue }
    if (row.id === 'BZ02' ? row.test === 'story-together' : row.test === 'opening') {
      assert.ok(Number(row.joint_frame) >= 240 && Number(row.joint_frame) <= Number(row.frame),
        key + ' did not show both commanders with workers or troops')
      for (const side of ['first_units_at', 'second_units_at']) {
        assert.ok(Number(row[side]) >= 240 && Number(row[side]) <= Number(row.joint_frame), key)
      }
      if (row.id === 'BZ02') {
        assert.ok(row.steps.includes('drones@') && row.steps.includes('resources@') &&
          decode(row.records).includes('70'), 'Missing SCV delivery and paired drone transfer')
      }
      m.control = row
    }
    if (row.test === 'opening') {
      assert.equal(Number(row.frame), openingFrames(row.id), key)
      assert.ok(!row.result && !row.decision, key)
      if (row.id === 'BZ02') assert.ok(!row.joint_frame && Number(row.second_units_at) >= 240 &&
        decode(row.records).includes('40'), 'Expected only P4 to have a unit before rescue')
      m.opening = true
      const variant = bridge.get(row.id)
      if (variant.p4_centers) assert.equal(row.centers, [variant.p4_centers, variant.p8_centers].join(','))
    } else if (row.decision === 'RETRY') {
      assert.equal(row.result, '2,2', key)
      assert.equal(row.dialog, 'defeat,defeat', key)
      ++m.losses
    } else {
      assert.equal(row.result, '3,3', key)
      assert.equal(row.dialog, 'victory,victory', key)
      const expected = maps.get(row.id).next
      if (expected === 'branch') {
        const route = routes.find(r => r.from === row.id && r.trigger_record === row.branch)
        assert.equal(row.decision, route?.to, key)
        for (const side of ['first_records', 'second_records']) assert.ok(decode(row[side]).includes(row.branch), key)
        const changes = decode(row.choices).map(t => t.split('/'))
        const marked = decode(row.markers).map(t => t.split('/'))
        assert.deepEqual(new Set(marked.map(t => t[0])), new Set(['1', '2']), key + ' marker owners')
        for (const [role, record, frame] of marked) {
          assert.equal(record, row.branch, key + ' crossed conflicting markers')
          assert.ok(changes.some(([r, n, action, at]) => r === role && n === record &&
            at === frame && Number(action) >= Number(route.action_position)), key + ' missing campaign action')
        }
      } else assert.equal(row.decision, expected === 'end' ? 'END' : expected, key)
      m.wins.add(row.decision)
    }
    if (row.steps) ++m.journeys
    const union = new Set()
    for (const [role, name] of ['first', 'second'].entries()) {
      const hits = decode(row[name + '_records'])
      for (const n of hits) {
        assert.ok(m.records.get(n)?.roles.includes(String(role + 1)), key + ' record ' + n)
        m.hits[role].add(n)
        union.add(n)
      }
      for (const n of decode(row[name + '_finished'])) {
        assert.ok(hits.includes(n), key + ' unexplained completion')
        m.done[role].add(n)
      }
    }
    assert.deepEqual(union, new Set(decode(row.records)), key + ' incomplete role summary')
  }
}

if (!missing.includes('intro')) {
  for (const [original, corrected] of [['overlap', 'shared-start'], ['supply', 'shared-late']]) {
    const pack = cases.get('P10:' + original)
    const fixed = cases.get('P10:' + corrected)
    for (const field of ['steps', 'workers', 'bases', 'mobile', 'frame']) {
      assert.ok(fixed[field] && pack[field] === fixed[field], 'Different P10 inputs or timing at ' + field)
    }
    assert.equal(pack.opening_objectives, '0,34')
    assert.equal(fixed.opening_objectives, '34,34')
    assert.equal(pack.result, original === 'overlap' ? '2,3' : '3,3')
    assert.equal(fixed.decision, 'END')
  }
}

// Align the three BT08 endings at the fourth beacon. The unmodified
// route that clears every flank first supplies the control for timing.
if (!missing.includes('expedition')) {
  function evacuation(path) {
    const key = 'BT08:story-' + path
    const row = cases.get(key)
    assert.equal(row.decision, 'END', key)
    assert.equal(inputsByCase.get(key).compatibility, path === 'cleared' ? '' : 'shared-surrender')
    const frames = new Map(decode(row.steps).map(s => s.split('@')))
    const start = Number(frames.get('captured'))
    if (path === 'flank') assert.ok(Number(frames.get('inherited')) < start, 'Missing BT08 combat transfer')
    const scene = ['signal', 'reinforcements', 'meeting', 'agreement', 'retreat', 'exit']
    const timing = [...scene.map(name => Number(frames.get(name))), Number(row.frame)].map(f => f - start)
    assert.ok(timing.every((f, i) => f > 0 && (!i || f >= timing[i - 1])), key)
    return timing
  }
  const ending = evacuation('cleared')
  for (const path of ['medics', 'flank']) {
    assert.deepEqual(evacuation(path), ending, 'Different BT08 evacuation timing after ' + path)
  }
}

const totals = { cases: cases.size, openings: 0, control: 0, wins: 0, losses: 0, routes: 0, journeys: 0, hazards: 0,
  records: 0, changed: 0, allOwners: 0, finished: 0 }
const lines = ['map\tcases\topening\twon\tlost\tbranches\tjourneys\tholds\trecords\tchanged\tall_owners\tfinished_all\tunseen\tpartial_owners\tjoint_case\tjoint_frame']
for (const [id, map] of maps) {
  const m = byMap(id)
  const branches = map.next === 'branch' ? [...m.wins].sort() : []
  const unseen = [], partial = []
  let finished = 0
  for (const [n, record] of m.records) {
    const owners = [...record.roles].map(r => Number(r) - 1)
    if (owners.every(r => !m.hits[r].has(n))) unseen.push(n)
    else if (owners.some(r => !m.hits[r].has(n))) partial.push(n)
    if (owners.every(r => m.done[r].has(n))) ++finished
  }
  const changed = m.records.size - unseen.length
  const all = changed - partial.length
  totals.openings += Number(m.opening)
  totals.control += Number(Boolean(m.control))
  totals.wins += Number(m.wins.size > 0)
  totals.losses += Number(m.losses > 0)
  totals.routes += branches.length
  totals.journeys += m.journeys
  totals.hazards += m.hazards
  totals.records += m.records.size
  totals.changed += changed
  totals.allOwners += all
  totals.finished += finished
  lines.push([id, m.count, Number(m.opening), Number(m.wins.size > 0), Number(m.losses > 0),
    branches, m.journeys, m.hazards, m.records.size, changed, all, finished, unseen, partial,
    m.control?.test, m.control?.joint_frame].join('\t'))
}
console.log('Paired cases in complete suites:', cases.size, 'of', requested.size)
console.log(totals)
console.log(categories)
if (missing.length) console.log('Unpublished or older format', missing.join(', '))
// Directly setting an endpoint's switch verifies the last condition in
// isolation. Require another game to reach the same outcome through the
// original switch producers. A deliberate split has no winning equivalent.
const alternate = ['map\tcondition\tseeded_switches\tdecision\tjourneys\tcheckpoint_counts']
const unverified = []
for (const [key, input] of inputsByCase) {
  if (!input.mission_switches || key === 'BZ09:late-switch') continue
  const short = cases.get(key)
  const others = [...cases.entries()].filter(([name, row]) => row.id === input.map &&
    row.decision !== 'HOLD' && row.decision === short?.decision &&
    inputsByCase.get(name).category === 'journey' && !inputsByCase.get(name).mission_switches &&
    decode(row.steps).length >= 2)
  if (!others.length) unverified.push(key)
  alternate.push([input.map, input.case, input.mission_switches, short?.decision,
    others.map(([, r]) => r.test), others.map(([, r]) => decode(r.steps).length)].join('\t'))
}
console.log('Outcomes checked without setting mission switches:', alternate.length - 1 - unverified.length,
  'of', alternate.length - 1, 'short exercises')
if (publish) {
  assert.equal(missing.length, 0, 'Complete every required suite before publishing')
  assert.equal(cases.size, requested.size, 'Missing paired cases')
  assert.equal(cases.size, inputsByCase.size, 'Stale input inventory')
  assert.equal(builds.size, 1, 'Different client builds in paired suites')
  for (const id of maps.keys()) {
    assert.ok(byMap(id).journeys > 0, id + ' needs a multi-step run with a confirmed result')
  }
  assert.equal(unverified.length, 0, 'Missing independent objective paths for ' + unverified.join(', '))
  for (const clock of ['300', '299']) assert.equal(cases.get('BZ09:story-' + clock)?.paused_at, clock)
  for (const [key, expected] of [['BZ03:contested', 'BZ04d'], ['BT04:both', 'BT05a'],
    ['BT04:labs-first', 'BT05a'], ['BT04:silos-first', 'BT05a']]) {
    const row = cases.get(key)
    assert.equal(row.decision, expected, key)
    assert.equal(new Set(decode(row.choices).map(t => t.split('/')[1])).size, 2, key + ' missing overlap')
  }
  for (const key of ['openings', 'control', 'wins', 'losses']) assert.equal(totals[key], maps.size, key)
  assert.equal(totals.routes, routes.length, 'Missing a branch')
  assert.equal(totals.records, recordRows.length, 'Missing records')
  for (const key of ['BZ03:under-fire', 'BZ09:late-switch', 'P10:overlap', 'BZ02:story-carrier', 'P07:story-stagger']) {
    assert.equal(cases.get(key)?.decision, 'HOLD', key + ' must preserve the checkpoint')
  }
  const original = cases.get('P07:story-stagger')
  const retreat = cases.get('P07:story-retreat')
  assert.equal(original.result, '2,3')
  assert.equal(retreat.decision, 'P08')
  assert.deepEqual(decode(original.steps).slice(0, 3), decode(retreat.steps).slice(0, 3))
  assert.equal(cases.get('P07:story-early')?.decision, 'P08')
  assert.equal(cases.get('P07:story-fallen')?.decision, 'RETRY')
  for (const split of ['20', '02', '11']) {
    const fixed = cases.get('BP02:story-wave-' + split)
    const at = row => new Map(decode(row.steps).map(s => s.split('@')))
    assert.equal(fixed.decision, 'BP03')
    const wave = at(fixed)
    assert.ok(Number(wave.get('wave-9')) - Number(wave.get('nexus')) <= 62)
    assert.ok(Number(wave.get('orders')) > Number(wave.get('reinforced')))
    if (split !== '11') {
      const old = at(cases.get('BP02:story-gap-' + split))
      assert.equal(old.get('nexus'), wave.get('nexus'))
      assert.ok(Number(old.get('relief')) - Number(old.get('waiting')) >= 30 * 16,
        'Missing original delay for ' + split)
      assert.ok(Number(old.get('wave-10')) > Number(old.get('relief')))
    }
  }
  for (const [before, after] of [['carrier', 'together'], ['after', 'delayed']]) {
    const baseline = cases.get('BZ02:story-' + before)
    const fixed = cases.get('BZ02:story-' + after)
    assert.equal(fixed.decision, 'BZ03')
    for (const field of ['steps', 'joint_frame', 'joint_workers', 'joint_mobile']) {
      assert.ok(fixed[field] && fixed[field] === baseline[field], 'Different BZ02 rescue input at ' + field)
    }
  }
  assert.equal(cases.get('BZ02:story-overrun')?.decision, 'RETRY')
  const stranded = cases.get('BT06:story-stranded')
  const landing = cases.get('BT06:story-loss')
  assert.equal(stranded.decision, 'RETRY')
  assert.equal(landing.decision, 'RETRY')
  assert.deepEqual(decode(stranded.steps).slice(0, 5), decode(landing.steps),
    'BT06 control and correction need the same transfers and base removals')
  assert.ok(Number(stranded.frame) - Number(landing.frame) >= 38 * 16,
    'BT06 original rule did not stay blocked after the final base fell')
  assert.equal(cases.get('BT06:story-ferry')?.decision, 'BT07')
  const enemyOrders = new Set()
  for (const route of routes.filter(r => r.from === 'BZ03')) {
    const row = cases.get('BZ03:' + route.to)
    const opening = cases.get(route.to + ':opening')
    const run = cases.get(route.to + ':story-coalition')
    assert.equal(run.centers, opening.centers, route.to + ' lost a center in the campaign sequence')
    assert.equal(run.decision, 'BZ05', route.to + ' failed to rejoin the campaign')
    const steps = decode(run.steps).map(t => t.split('@')[0])
    assert.equal(steps[2], route.to === 'BZ04h' ? 'five-ultralisks' : 'six-ultralisks')
    const order = steps.filter(t => t.startsWith('clear-p'))
    assert.deepEqual([...order].sort(), ['clear-p2', 'clear-p5', 'clear-p7'])
    enemyOrders.add(order.join(','))
    const five = decode(opening.centers).reduce((sum, value) => sum + Number(value), 0) === 5
    assert.equal(row.decision, route.to)
    assert.equal(row.bank_before, '10000,9999', route.to)
    assert.equal(row.bank_at_goal, five ? '10500,10500' : '10000,10000', route.to)
    assert.equal(row.centers_at_goal, opening.centers, route.to + ' changed center ownership on transition')
    if (five) for (const field of ['first_finished', 'second_finished']) {
      assert.ok(decode(row[field]).includes('16'), route.to + ' missing the map grant')
    }
  }
  assert.equal(enemyOrders.size, 6, 'Missing a coalition elimination order')
  writeFileSync(join(evidence, 'alternate-paths-13515-x86_64.tsv'), alternate.join('\n') + '\n')
  writeFileSync(join(evidence, 'coverage-13515-x86_64.tsv'), lines.join('\n') + '\n')
}
