// These are live acceptance criteria. No mocks and no saved campaign writes.
import { bridge, compareThrough, decide, maps, outcome } from './results.mjs'

function requireThat(condition, message) {
  if (!condition) throw Error(message)
}

export function checkRun(id, test, goal, peers) {
  const rows = peers.map(p => p.observations)
  const reports = test && peers.map(p => outcome(id, p.observations, p.result))
  const end = test ? reports[0].frame : goal
  requireThat(Number.isInteger(end) && end >= goal, 'Mission ended before the required samples')
  for (let frame = 0; frame <= end; frame += 240) {
    const [a, b] = peers.map(p => p.checkpoints.get(frame))
    requireThat(a && a === b, 'Missing or mismatched simulation sample at ' + frame)
  }
  const { states, triggers } = compareThrough(id, ...rows, end)
  const latest = states.at(-1).state
  const entries = triggers.filter(t => t.row)
  const numbers = [...new Set(entries.map(t => Number(t.row.record)))].sort((a, b) => a - b)
  const evidence = { id, test: test || 'opening', frame: end, samples: 1 + Math.floor(end / 240),
    records: numbers, changes: entries.length, roles: [0, 1].map(i => entries.filter(t => t.role === i).length),
    force: latest.force[0], allied: latest.allies.every(a => a > 0), vision: latest.vision.every(Boolean),
    objectives: latest.objectives.every(Boolean), centers: latest.centers }
  requireThat(evidence.allied, 'Missing two-way alliance')
  if (!test) {
    requireThat(entries.length === triggers.length, 'Unknown trigger on original map')
    requireThat(!latest.result.some(Boolean), 'Unexpected end during opening')
    const info = bridge.get(id)
    if (info.p4_centers !== '') {
      requireThat(states.some(s => String(s.state.centers) === [info.p4_centers, info.p8_centers].join(',')),
        'Infested Command Centers differ from the chosen variant')
    }
    return evidence
  }
  const decision = decide(id, 1, reports)
  const outcomeCode = decision.kind === 'NEXT' ? decision.next : decision.kind
  const expected = {
    win: maps.get(id).next === 'end' ? 'END' : maps.get(id).next,
    loss: 'RETRY', survive: 'T04', 'lose-first': 'RETRY', 'lose-second': 'RETRY',
    labs: 'BT05a', silos: 'BT05b', bonus: 'BZbonus', finale: 'BZ10',
    'under-fire': 'HOLD', 'late-switch': 'HOLD',
  }[test] ?? (/^BZ04[a-u]$/.test(test) ? test : null)
  requireThat(expected && expected === outcomeCode,
    'Expected ' + expected + ', got ' + outcomeCode + ' ' + (decision.reason ?? ''))
  const bothAt = (record, action = 0) => {
    const matching = entries.filter(t => Number(t.row.record) === record && t.action >= action)
    requireThat(new Set(matching.map(t => t.role)).size === 2, 'Missing both roles at record ' + record)
  }
  if (id === 'T02') {
    if (test === 'loss') bothAt(7, 4)
    if (test === 'win') bothAt(15, 12)
  }
  if (id === 'BZ03' && test !== 'loss') {
    const threshold = states.find(s => s.minerals[0] + s.minerals[1] === 20000)
    const below = states.find(s => s.minerals[0] + s.minerals[1] === 19999)
    requireThat(below && threshold && below.frame < threshold.frame, 'Mineral threshold was not exercised')
    requireThat(entries.filter(t => t.row.destination).every(t => t.frame >= threshold.frame),
      'Early branch before 20,000 minerals')
    if (test === 'under-fire') {
      requireThat(new Set(entries.filter(t => t.row.destination).map(t => t.row.record)).size > 1,
        'Expected competing ownership branches')
    }
  }
  if (id === 'BZ09' && test !== 'loss') {
    bothAt(2, 64)
    bothAt(test === 'finale' ? 23 : 22, 64)
    requireThat(states[1]?.state.next === 2 && latest.next === (test === 'finale' ? 2 : 1),
      'Unexpected in-game next scenario')
    requireThat(numbers.includes(21) === (test === 'finale'), 'Timer switch differs from the expected branch')
  }
  if (id === 'BT04' && test !== 'loss') {
    bothAt(test === 'labs' ? 29 : 30, 5)
    for (const n of test === 'labs' ? [21, 23, 25, 27] : [9, 11, 13, 15, 17, 19]) {
      requireThat(numbers.includes(n), 'Missing destruction rule ' + n)
    }
  }
  return { ...evidence, dialog: peers.map(p => p.dialog), result: latest.result, decision: outcomeCode,
    branch: reports[0].record, reason: decision.reason }
}
