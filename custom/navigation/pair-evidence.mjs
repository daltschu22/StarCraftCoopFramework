// Only fixed metadata, counters and one-way digests leave the local machine.
// Reading or comparing these files never starts a client or advances a save.
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const local = new URL('../playtest.mjs', import.meta.url)
const { observations, compareObservations, scriptReport } = await import(
  existsSync(local) ? local.href : new URL('../custom/playtest.mjs', import.meta.url).href)
const review = createRequire(import.meta.url)('../review/review.js')
const sha = text => createHash('sha256').update(text).digest('hex')
const nat = n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff
const hex = (v, size = 64) => typeof v === 'string' && v.length === size && /^[0-9a-f]+$/.test(v)
const roleOK = role => role === 'host' || role === 'guest'
const sameKeys = (o, keys) => o && typeof o === 'object' && !Array.isArray(o) &&
  Object.keys(o).length === keys.length && keys.every(k => Object.hasOwn(o, k))
const missionOK = o => typeof o.mission === 'string' && /^(?:[A-Z]{1,2}\d{2,4}[a-z]?|BZbonus|game)$/.test(o.mission)
  && ['regular', 'easy'].includes(o.difficulty)

class Invalid extends Error {}
function check(ok, reason = 'Invalid evidence. Use a fresh export for each role.') {
  if (!ok) throw new Invalid(reason)
}

function digestRows(rows) {
  const hash = createHash('sha256')
  let last = 0
  for (const { frame, digest } of rows) {
    check(nat(frame) && frame >= last, 'Mixed or unordered game records.')
    hash.update(digest)
    last = frame
  }
  return { count: rows.length, first: rows[0]?.frame ?? 0, last, digest: hash.digest('hex') }
}

function launcherInfo(text, role) {
  if (!text) return null
  const line = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0]
  const match = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z ([a-f0-9]{10}) (host|guest) ([A-Za-z0-9]{2,12}) (regular|easy)$/.exec(line)
  check(match && match[2] === role, 'The launcher log does not confirm this co-op role.')
  return { app: match[1], mission: match[3], difficulty: match[4] }
}

function reportInfo(text, context, states) {
  if (!text) return null
  const parsed = review.read(text)
  const { id, difficulty, slots, attempt, sync, sample, result, decision } = parsed
  check(hex(attempt, 16), 'Save a match report with an attempt tag from the current launcher.')
  check(!context || (context.mission === 'game' || context.mission === id) && context.difficulty === difficulty,
    'Wrong mission or difficulty in the report.')
  for (let i = 0; i < sample.length; i++) {
    const s = states.get(sample[i].frame), p = i % 2
    const row = s?.players?.[p]
    const values = [s?.elapsed, s?.timer, s?.state?.objectives?.[p], row?.workers, row?.bases,
      row?.mobile, row?.defenses, s?.minerals?.[p], s?.gas?.[p]]
    check(review.metrics.every((key, j) => sample[i][key] === values[j]), 'Report samples do not belong to this log.')
  }
  return { mission: id, difficulty, attempt, slots: slots.map(Number), sync,
    sampled: sample.at(-1)?.frame ?? 0, result: result ?? null, decision: decision ?? null }
}

export function evidence(role, log, launcher = '', tsv = '') {
  check(roleOK(role), 'Choose host or guest.')
  const context = launcherInfo(launcher, role)
  const { STATE, TRIG } = observations(log)
  const script = scriptReport(log)
  const states = new Map(), samples = [], probes = []
  let index = 0, assets = null, dialog = null, dropped = false
  for (const [, line] of log.matchAll(/\[INFO\] SC1_COOP_STATE ([^\r\n]*)/g)) {
    const row = JSON.parse(line)
    const { frame, digest } = STATE[index++]
    check(Array.isArray(row.players) && row.players.length === 2 &&
      row.players.every(p => p && [p.workers, p.bases, p.mobile, p.defenses].every(nat)) &&
      Array.isArray(row.state?.drop) && row.state.drop.length === 2 && row.state.drop.every(nat),
    'Missing commander or drop observations. Select a current co-op log.')
    if (row.state.drop.some(Boolean)) dropped = true
    if (frame > 0 && frame % 240 === 0) {
      samples.push([frame, digest])
      states.set(frame, row)
    }
  }
  for (const [, at, timer, h] of log.matchAll(/\[DEBUG\] Sync probe: frame (\d{1,10}) [^\r\n]{1,400}?trigger_timer (\d{1,5}) hash ([a-f0-9]{16})\b/g)) {
    probes.push([Number(at), sha(timer + '/' + h)])
  }
  for (const [, h] of log.matchAll(/\[INFO\] SC1_MOD_ASSETS \d+ files ([a-f0-9]{64})(?=\r?\n|$)/g)) {
    check(!assets, 'Select one game log per attempt.')
    assets = h
  }
  for (const [, outcome] of log.matchAll(/\[INFO\] SC1_COOP_DIALOG (victory|defeat)(?=\r?\n|$)/g)) {
    check(!dialog || dialog === outcome, 'Conflicting end dialogs in the same log.')
    dialog = outcome
  }
  const actions = createHash('sha256')
  for (const [line] of log.matchAll(/\[INFO\] SCMOD_SCRIPT action [^\r\n]{1,160}(?=\r?\n|$)/g)) actions.update(line + '\n')
  const data = {
    format: 1, role, context, report: reportInfo(tsv, context, states), assets, dialog,
    failed: dropped || /\[CRASH\]|Panic at |\[ERROR\] SCMOD_SCRIPT /.test(log)
      || /(?:Game error|Local failure|Peer failure):/.test(launcher),
    script: { ready: script.ready, painted: script.painted, stopped: script.stopped,
      actions: script.actionCount, digest: actions.digest('hex') },
    state: digestRows(STATE), triggers: digestRows(TRIG), samples, probes,
  }
  validate(data)
  return data
}

function validate(d) {
  check(sameKeys(d, ['format', 'role', 'context', 'report', 'assets', 'dialog', 'failed', 'script',
    'state', 'triggers', 'samples', 'probes']) && d.format === 1 && roleOK(d.role))
  const { context: c, report: r, script: s } = d
  check(c === null || sameKeys(c, ['app', 'mission', 'difficulty']) && hex(c.app, 10) && missionOK(c))
  check(d.assets === null || hex(d.assets))
  check([null, 'victory', 'defeat'].includes(d.dialog))
  check(sameKeys(s, ['ready', 'painted', 'stopped', 'actions', 'digest']) && nat(s.actions) && hex(s.digest)
    && [s.ready, s.painted, s.stopped, d.failed].every(v => typeof v === 'boolean'))
  for (const stream of [d.state, d.triggers]) {
    check(sameKeys(stream, ['count', 'first', 'last', 'digest']) && nat(stream.count) && stream.count <= 200000 &&
      nat(stream.first) && nat(stream.last) && stream.first <= stream.last && hex(stream.digest))
  }
  check(d.state.count > 0)
  for (const points of [d.samples, d.probes]) {
    check(Array.isArray(points) && points.length <= 8192)
    let previous = -1
    for (const row of points) {
      check(Array.isArray(row) && row.length === 2 && nat(row[0]) && row[0] > previous &&
        row[0] % 240 === 0 && hex(row[1]), 'Invalid or repeated checkpoints. Use one attempt.')
      previous = row[0]
    }
  }
  check(d.samples.length <= d.state.count && (!d.samples.length || d.samples[0][0] > 0 &&
    d.samples.at(-1)[0] <= d.state.last))
  if (r === null) return
  check(sameKeys(r, ['attempt', 'slots', 'sync', 'sampled', 'result', 'decision', 'mission', 'difficulty']) &&
    missionOK(r) && hex(r.attempt, 16) && Array.isArray(r.slots) && r.slots.length === 2 &&
    r.slots[0] !== r.slots[1] && r.slots.every(n => nat(n) && n >= 1 && n <= 8) &&
    nat(r.sampled) && r.sampled % 240 === 0 && (r.sync === -240 || nat(r.sync) && r.sync % 240 === 0) &&
    (!c || (c.mission === 'game' || c.mission === r.mission) && c.difficulty === r.difficulty))
  for (const [row, kinds] of [[r.result, ['victory', 'defeat', 'unconfirmed']], [r.decision, ['NEXT', 'RETRY', 'END', 'HOLD']]]) {
    check(row === null || sameKeys(row, ['frame', 'kind']) && (nat(row.frame) || row.frame === -1) && kinds.includes(row.kind))
  }
}

function periodic(rows) {
  return { STATE: rows.map(([frame, digest]) => ({ frame, digest })), TRIG: [] }
}

export function compareEvidence(host, guest) {
  validate(host)
  validate(guest)
  check(host.role === 'host' && guest.role === 'guest', 'Use host evidence first and guest evidence second.')
  const differences = [], missing = [], notes = []
  function compare(label, a, b) {
    if (a == null && b == null) return
    if (a == null || b == null) missing.push(label)
    else if (!isDeepStrictEqual(a, b)) differences.push(label)
  }
  function common(key, label, offset) {
    const matched = compareObservations(periodic(host[key]), periodic(guest[key]))
    for (const issue of matched.differences) {
      if (issue.reason === 'incomplete' || issue.hostFrame !== issue.guestFrame) missing.push(label)
      else differences.push(label + ' at frame ' + issue.hostFrame)
    }
    let n = matched.counts.STATE.matched
    for (const side of [host, guest]) {
      const gap = side[key].findIndex(([f], i) => f !== (i + offset) * 240)
      if (gap >= 0) {
        missing.push('gaps in ' + label)
        n = Math.min(gap, n)
      }
    }
    return n
  }
  const through = common('samples', 'periodic states', 1) * 240 || null
  const matchingProbes = common('probes', 'debug probes', 0)
  if (!through) missing.push('common state at frame 240 or later')
  if (host.state.first >= 240 || guest.state.first >= 240) missing.push('opening observation')
  if (matchingProbes && through && (matchingProbes - 1) * 240 < through) missing.push('debug probes through last sample')
  for (const name of ['state', 'triggers']) {
    const a = host[name], b = guest[name]
    if (a.count !== b.count) missing.push(name + ' stream length')
    else compare(name + ' stream', a, b)
  }
  if (host.failed || guest.failed || host.script.stopped || guest.script.stopped) missing.push('uninterrupted run')
  if (!host.context || !guest.context) missing.push('launcher role confirmation')
  if (host.context && guest.context) {
    compare('mission', host.context.mission, guest.context.mission)
    compare('difficulty', host.context.difficulty, guest.context.difficulty)
    if (host.context.app !== guest.context.app) notes.push('Different APP codes. Check multiplayer compatibility separately.')
  }
  compare('asset receipt', host.assets, guest.assets)
  if (host.script.ready && !host.assets && !guest.assets) missing.push('script asset receipt')
  compare('end dialog', host.dialog, guest.dialog)
  if (host.script.ready !== guest.script.ready) missing.push('script initialization')
  if (host.script.actions !== guest.script.actions) missing.push('script action count')
  else compare('script actions', host.script.digest, guest.script.digest)
  if (!host.probes.length && !guest.probes.length) notes.push('No native debug probes.')
  if (!host.report && !guest.report) notes.push('Attempt and room decision unverified. Add tagged match reports.')
  else if (!host.report || !guest.report) missing.push('second match report')
  else {
    const a = host.report, b = guest.report
    for (const key of ['mission', 'difficulty', 'attempt', 'slots', 'result', 'decision']) compare(key, a[key], b[key])
    for (const r of [a, b]) {
      if (!through || r.sync !== through || r.sampled !== through || r.result?.kind === 'unconfirmed' || r.decision?.kind === 'HOLD') {
        missing.push('complete synchronized reports')
        break
      }
    }
    if (!a.result || !a.decision) notes.push('The report has no final decision.')
  }
  return {
    status: differences.length ? 'different' : missing.length ? 'insufficient' : 'observations-agree',
    matchingPeriodicStateThrough: through, matchingProbes,
    differences, missing: [...new Set(missing)], notes,
  }
}

function pathFor(name, suffix) {
  const path = resolve(name)
  check(extname(path).toLowerCase() === suffix && (process.platform !== 'win32' ||
    /^[a-z]:\\/i.test(path) && !path.slice(2).includes(':')), 'Choose a local file of the requested type.')
  return path
}

function read(path, mib) {
  const file = lstatSync(path)
  check(file.isFile() && file.size > 0 && file.size <= mib * 1024 * 1024, 'Invalid or oversized input file.')
  return readFileSync(path, 'utf8')
}

function main([command, a, b, output, flag, report, ...rest]) {
  check(a && b && !rest.length, 'Use export host|guest <log> <new.json> [--report file.tsv] or compare <host.json> <guest.json>.')
  if (command === 'compare' && !output) {
    const result = compareEvidence(JSON.parse(read(pathFor(a, '.json'), 2)), JSON.parse(read(pathFor(b, '.json'), 2)))
    console.log(JSON.stringify(result, null, 2))
    if (result.status !== 'observations-agree') process.exitCode = 1
    return
  }
  check(command === 'export' && roleOK(a) && output && (!flag || flag === '--report' && report),
    'Use export host|guest <log> <new.json> [--report file.tsv].')
  const log = pathFor(b, '.log'), dest = pathFor(output, '.json')
  const launcher = join(dirname(dirname(log)), 'launcher.log')
  const sibling = basename(dirname(log)).toLowerCase() === 'logs' && basename(log).toLowerCase() === 'coop.0.log'
  const data = evidence(a, read(log, 64), sibling && existsSync(launcher) ? read(launcher, 1) : '',
    report ? read(pathFor(report, '.tsv'), 16) : '')
  writeFileSync(dest, JSON.stringify(data) + '\n', { flag: 'wx', mode: 0o600 })
  console.log(JSON.stringify({ exported: a, roleConfirmed: !!data.context, tagged: !!data.report,
    states: data.state.count, triggers: data.triggers.count, lastState: data.state.last }))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)) }
  catch (error) {
    console.error(error instanceof Invalid ? error.message :
      error.code === 'EEXIST' ? 'Choose a new output filename.' :
      'Cannot read or export evidence. Check the local files, report format and co-op state records.')
    process.exitCode = 2
  }
}
