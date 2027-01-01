// Offline comparison of the two TSV exports from one mission attempt.
// Sync notices need not arrive between the same two trigger notifications.
// Compare each stream in recorded order up to the common sample or verdict.
import { readFileSync } from 'node:fs'
import { maps, table } from './results.mjs'

const header = 'mission frame event slot record cursor seconds timer objective workers bases mobile defenses minerals gas'
const records = new Map(table('records').map(r => [r.map + '/' + r.record, r.roles]))
const outcomes = ['victory', 'defeat', 'unconfirmed']
const decisions = ['NEXT', 'RETRY', 'HOLD', 'END']
function check(ok, message) {
  if (!ok) throw Error(message)
}

export function readReport(text) {
  const [head, ...lines] = text.replace(/^\uFEFF/, '').replace(/\r?\n$/, '').split(/\r?\n/)
  const base = header.replaceAll(' ', '\t')
  const legacy = head === base
  const tagged = head === base + '\tdifficulty\tattempt\tfirst_slot\tsecond_slot'
  check((legacy || tagged || head === base + '\tdifficulty') && lines.length, 'Expected a Windows match report')
  const first = lines[0].split('\t')
  const id = first[0]
  const attempt = tagged ? first[16] : undefined
  if (tagged) check(/^[a-f0-9]{16}$/.test(attempt), 'Invalid attempt code')
  // Before the selector shipped every attempt used the regular campaign.
  const difficulty = legacy ? 'regular' : first[15]
  check(['regular', 'easy'].includes(difficulty), 'Unknown mission difficulty')
  const map = maps.get(id)
  const custom = tagged && /^C(?:0[1-9]|[1-9][0-9])$/.test(id)
  check(map || custom, 'Unknown mission')
  const slots = custom ? first.slice(17) : [map.first_slot, map.second_slot]
  check(slots.length === 2 && slots[0] !== slots[1] && slots.every(s => /^[1-8]$/.test(s)), 'Invalid player slots')
  const sample = [], trigger = []
  let sync = -240, result, decision
  for (const [i, raw] of lines.entries()) {
    const cells = raw.split('\t')
    if (tagged) check(cells.length === 19 && cells.splice(16).join('/') === [attempt, ...slots].join('/'),
      'Different attempt or players in the same report')
    if (!legacy) check(cells.pop() === difficulty, 'Difficulty changed during the mission')
    const line = cells.join('\t')
    const [mission, at, kind, slot, record, cursor] = cells
    const frame = Number(at)
    const bad = 'Invalid report row ' + (i + 2)
    check(mission === id && cells.length === 15 && /^-?\d+$/.test(at) &&
      Number.isSafeInteger(frame) && frame >= -1 && !decision, bad)
    const filled = cells.slice(3).map((v, n) => {
      if (v === '') return ''
      check(/^\d+$/.test(v) && Number.isSafeInteger(Number(v)), bad)
      return String(n + 3)
    }).filter(Boolean).join(',')
    if (kind === 'trigger') {
      check(filled === '3,4,5' && Number(cursor) <= 64 && frame >= (trigger.at(-1)?.frame ?? 0) &&
        (custom ? slots.includes(slot) && Number(record) > 0 :
          records.get(id + '/' + record)?.includes(String(slots.indexOf(slot) + 1))), bad)
      trigger.push({ frame, line })
    } else if (kind === 'sample') {
      const expected = 240 * (1 + Math.floor(sample.length / 2))
      check(filled === '3,6,7,8,9,10,11,12,13,14' && frame === expected &&
        slot === slots[sample.length % 2], bad)
      sample.push({ frame, line })
    } else {
      check(!filled, bad)
      if (kind === 'synced') {
        check(frame === sync + 240, bad)
        sync = frame
      } else if (outcomes.includes(kind)) {
        check(!result, bad)
        result = { frame, kind }
      } else {
        check(decisions.includes(kind), bad)
        decision = { frame, kind }
      }
    }
  }
  check(sample.length % 2 === 0, 'Incomplete army sample')
  return { id, difficulty, sync, sample, trigger, result, decision, attempt, slots }
}

export function compareReports(first, second) {
  const [a, b] = [first, second].map(readReport)
  check(a.id === b.id, 'Different missions')
  check(a.attempt === b.attempt, 'Different attempts. Export both reports from the same game.')
  check(String(a.slots) === String(b.slots), 'Different player slots')
  check(a.difficulty === b.difficulty, 'Different mission difficulties')
  for (const key of ['result', 'decision']) {
    if (a[key] && b[key]) check(a[key].kind === b[key].kind && a[key].frame === b[key].frame,
      'Different ' + key + ' at frames ' + a[key].frame + ' and ' + b[key].frame)
  }
  const sync = Math.min(a.sync, b.sync)
  const verdict = a.result && b.result && a.result.kind !== 'unconfirmed' ? a.result : undefined
  const decision = a.decision && b.decision ? a.decision : undefined
  const through = verdict?.frame ?? Math.min(sync, a.sample.at(-1)?.frame ?? 0, b.sample.at(-1)?.frame ?? 0)
  check(through >= 240 && sync >= Math.floor(through / 240) * 240, 'Missing shared sync evidence')
  const summary = { mission: a.id, difficulty: a.difficulty, through, sync, result: verdict?.kind,
    decision: decision?.kind }
  if (a.attempt) summary.attempt = a.attempt
  for (const key of ['sample', 'trigger']) {
    const [x, y] = [a, b].map(r => r[key].filter(row => row.frame <= through))
    for (let i = 0; i < Math.max(x.length, y.length); ++i) {
      check(x[i]?.line === y[i]?.line, 'Different ' + key + ' at frame ' +
        Math.min(x[i]?.frame ?? Infinity, y[i]?.frame ?? Infinity))
    }
    summary[key] = x.length
  }
  check(summary.sample === 2 * Math.floor(through / 240), 'Missing army samples')
  if (decision && decision.kind !== 'HOLD') {
    check(decision.frame === verdict?.frame &&
      (decision.kind === 'RETRY' ? verdict.kind === 'defeat' : verdict.kind === 'victory'),
    'Decision without matching verdict')
  }
  return summary
}

if (import.meta.main) {
  try {
    const files = process.argv.slice(2)
    check(files.length === 2, 'Provide the two TSV files from the same attempt')
    const summary = compareReports(...files.map(path => readFileSync(path, 'utf8')))
    console.log('Matching exported events through frame', summary.through, summary)
    if (!summary.decision) console.log('Partial comparison. No shared checkpoint decision.')
    if (summary.decision === 'HOLD') console.log('The checkpoint did not advance.')
  } catch (error) {
    console.error(error.code ? 'Could not read both files' : error.message)
    process.exitCode = 1
  }
}
