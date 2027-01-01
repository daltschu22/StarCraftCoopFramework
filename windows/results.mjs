// Records are identified by the already verified source map, commander and
// normalized CHK fingerprint. The observer never reads a route from map text.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
export function table(file) {
  const [head, ...lines] = readFileSync(join(root, 'route', file + '.tsv'), 'utf8')
    .trimEnd().split(/\r?\n/).map(line => line.split('\t'))
  return lines.map(fields => Object.fromEntries(head.map((k, i) => [k, fields[i] ?? ''])))
}

export const maps = new Map(table('maps').map(row => [row.id, row]))
export const bridge = new Map(table('bridge').map(row => [row.map, row]))
const events = new Map(table('events').map(row => [row.to, row]))
const records = new Map()
for (const row of table('records')) {
  const key = row.map + '/' + row.signature
  if (records.has(key)) throw Error('Ambiguous trigger signature ' + key)
  if (row.destination) {
    const marker = events.get(row.destination)
    if (marker?.from !== row.map || marker.trigger_record !== row.record || row.roles !== '12') {
      throw Error('Branch and record tables disagree')
    }
    row.position = Number(marker.action_position)
  }
  records.set(key, row)
}
// The BZ02 compatibility copy skips one Wait in the original target rule.
// This signature cannot select a route or stand in for either player's verdict.
const disruptor = records.get('BZ02/88464a53')
if (disruptor?.record !== '49' || disruptor.destination || records.has('BZ02/14851751')) {
  throw Error('Unexpected BZ02 record catalog')
}
records.set('BZ02/14851751', disruptor)

// The landing gate in BT06 watches both commanders instead of Force 4.
const landing = records.get('BT06/fcfde8f9')
if (landing?.record !== '23' || landing.destination || records.has('BT06/f0c9de9a')) {
  throw Error('Unexpected BT06 record catalog')
}
records.set('BT06/f0c9de9a', landing)

// Center View only changes presentation. These records have no branch
// or verdict, and both the ordinary and optional signatures are pinned.
export const storyViews = new Map()
for (const row of table('views')) {
  const source = records.get(row.map + '/' + row.source)
  const key = row.map + '/' + row.signature
  if (!source || source.record !== row.record || source.destination || source.outcome ||
      records.has(key) || !/^[a-f0-9]{64}$/.test(row.map_sha256) ||
      (storyViews.has(row.map) && storyViews.get(row.map) !== row.map_sha256)) {
    throw Error('Unexpected camera record in ' + row.map)
  }
  storyViews.set(row.map, row.map_sha256)
  records.set(key, source)
}

// Live notifications need a single record. Keep marker semantics identical
// to the end-of-game pass without allocating a one-element history per tick.
export function parseTrigger(id, value, custom) {
  const fields = value.split(' ')
  const signature = fields[3]
  if (fields.length !== 8 || !/^[0-9a-f]{8}$/.test(signature)) throw Error('Invalid live trigger')
  const frame = Number(fields[0]), role = Number(fields[1]), index = Number(fields[2])
  const prior = Number(fields[4]), from = Number(fields[5]), flags = Number(fields[6]), action = Number(fields[7])
  const row = custom ? custom.records.get(signature) : records.get(id + '/' + signature)
  if (row && !row.roles.includes(String(1 + role))) throw Error('Trigger ran for the wrong role')
  // A waiting cursor is zero-based. At or beyond the one-based marker
  // position it has crossed that marker. Finished one-shot records end at 64.
  const crossed = Boolean(row?.destination && !(prior & 8) && (flags & 1) && action >= row.position)
  return { frame, role, index, signature, prior, from, flags, action, row, crossed }
}

export function observed(id, observations, custom) {
  const triggers = [], states = [], dialogs = []
  for (const [kind, value] of observations) {
    if (kind === 'DIALOG') dialogs.push(value)
    if (kind === 'STATE') states.push(JSON.parse(value))
    if (kind === 'TRIG') triggers.push(parseTrigger(id, value, custom))
  }
  return { states, triggers, dialogs }
}

function equal(a, b) { return JSON.stringify(a) === JSON.stringify(b) }

export function outcome(id, observations, result, custom, teamRole) {
  const { states, triggers, dialogs } = observed(id, observations, custom)
  // Timer samples can continue between the verdict and the local dialog.
  // Fix the comparison window at the first fully resolved game state.
  const end = states.find(s => s.state.result.every(v => v === 2 || v === 3))
  const hold = reason => ({ trace: 'unknown', reason, frame: end?.frame ?? states.at(-1)?.frame })
  // A two-human UMS map can display Victory yet report a draw for both
  // slots. Never treat the dialog or a route marker as two confirmed wins.
  if (custom && !end && states.at(-1)?.state.result.every(v => v === 5)) return hold('draw')
  if (!end || !result || dialogs.length !== 1) return hold('missing terminal evidence')
  if (states.some(s => s.state.drop.some(Boolean))) return hold('player dropped')
  const win = dialogs[0] === 'victory'
  if (!win && dialogs[0] !== 'defeat') return hold('unexpected dialog')
  const expected = win ? [3, 3] : [2, 2]
  // Top vs Bottom reports the first eliminated player as provisional (1)
  // while their ally is playing (0). Accept only a subsequent joint loss.
  // Require the corresponding in-game defeat, no drops and both final
  // defeats. The other role must independently confirm the same history.
  const watchedLoss = !win && (teamRole === 0 || teamRole === 1) &&
    custom?.catalog.get(id)?.regular?.melee === true &&
    equal(result, teamRole === 0 ? [1, 0] : [0, 1]) &&
    states.some(s => s.frame < end.frame && equal(s.state.result, teamRole === 0 ? [2, 0] : [0, 2]))
  if ((!equal(result, expected) && !watchedLoss) ||
      states.some(s => s.frame >= end.frame && !equal(s.state.result, expected))) {
    return hold('different outcomes or incomplete results')
  }
  const base = { frame: end.frame, trace: win ? 'win' : 'loss' }
  if (!win || (custom?.catalog ?? maps).get(id).next !== 'branch') return base
  const choices = triggers.filter(t => t.frame <= end.frame && t.row?.destination)
  const crossed = choices.filter(t => t.crossed)
  const confirmed = new Set(crossed.map(t => t.row.record))
  if (confirmed.size !== 1) return hold(confirmed.size ? 'conflicting decision markers' : 'missing decision marker')
  if (new Set(crossed.map(t => t.role)).size !== 2) return hold('incomplete decision trigger')
  const { record, destination } = crossed[0].row
  // A Wait in a competing transmission is not its campaign action. Allow
  // an interrupted alternative only when both commanders actually observed
  // the same transitions, and passed one and only one original marker.
  if (choices.some(t => t.row.record !== record)) {
    if (!['BZ03', 'BT04'].includes(id)) return hold('conflicting decision triggers')
    const paths = [0, 1].map(role => choices.filter(t => t.role === role)
      .map(t => [t.frame, t.row.record, t.action, t.crossed]))
    if (!equal(...paths) || choices.some(t => t.row.record !== record && t.frame >= crossed[0].frame)) {
      return hold('different decision sequences')
    }
  }
  if (id === 'BZ09' && end.state.next !== (destination === 'BZbonus' ? 1 : 2)) {
    return hold('next scenario differs from the observed decision')
  }
  if (id === 'BZ03') {
    for (const entry of choices) {
      const variant = bridge.get(entry.row.destination)
      const expected = [Number(variant.p4_centers), Number(variant.p8_centers)]
      const evidence = states.find(s => s.frame === entry.frame)
      if (!evidence || !equal(evidence.state.centers, expected)) return hold('center ownership changed')
    }
  }
  return { ...base, trace: 'win,record:' + record, destination, record: Number(record) }
}

export function decide(id, attempt, reports, planner = join(root, 'route', 'target', 'debug', 'sc1-coop-route.exe')) {
  const map = maps.get(id)
  if (!map || !Number.isSafeInteger(attempt) || attempt < 1 || reports.length !== 2) {
    throw Error('Invalid campaign attempt')
  }
  const args = ['--reports', id, String(attempt), '1001', '1002']
  for (const [role, report] of reports.entries()) {
    if (!/^(win(,record:[1-9]\d{0,4})?|loss|drop|unknown)$/.test(report.trace)) throw Error('Invalid report')
    args.push(String(1001 + role), map.map_sha256, report.trace)
  }
  const answer = execFileSync(planner, args, { windowsHide: true, encoding: 'utf8' }).trimEnd().split('\t')
  const [kind, next, digest] = answer
  if (answer.length !== { HOLD: 2, NEXT: 3, RETRY: 1, END: 1 }[kind] ||
    (kind === 'NEXT' && (!maps.has(next) || maps.get(next).map_sha256 !== digest))) {
    throw Error('Unrecognized planner decision')
  }
  if (kind === 'HOLD') return { kind, reason: reports.find(r => r.reason)?.reason || next }
  if (!equal(reports[0].frame, reports[1].frame)) return { kind: 'HOLD', reason: 'different end frames' }
  return { kind, next: kind === 'NEXT' ? next : kind === 'RETRY' ? id : undefined }
}

// Compare only complete observation windows. Local UI messages can arrive
// at different wall times. Simulation steps must match at the same frame.
export function compareThrough(id, left, right, frame) {
  const select = rows => {
    const { states, triggers } = observed(id, rows)
    return { states: states.filter(r => r.frame <= frame),
      triggers: triggers.filter(r => r.frame <= frame) }
  }
  const a = select(left), b = select(right)
  if (![a, b].every(run => run.states.at(-1)?.frame === frame)) throw Error('Missing simulation sample')
  if (!equal(a, b)) throw Error('Different trigger traces or co-op state through frame ' + frame)
  const { state } = a.states.at(-1)
  if (state.drop.some(Boolean)) throw Error('Player drop observed')
  if (state.force[0] !== state.force[1]) throw Error('Commanders assigned to different forces')
  return a
}
