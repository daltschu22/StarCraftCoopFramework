import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { evidence, compareEvidence } from './navigation/pair-evidence.mjs'

const secret = 'SensitiveInvite_DO_NOT_SHARE'
const player = { workers: 4, bases: 1, mobile: 10, defenses: 2 }
const launcher = role => '2026-12-31T12:30:02.319Z 1234567890 ' + role + ' C01 regular\r\n'
const state = (frame, changes = {}) => '[src/rollback/snapshot/campaign.rs:211][INFO] SC1_COOP_STATE ' +
  JSON.stringify({ frame, players: [player, player], state: { objectives: [0, 0], drop: [0, 0] },
    minerals: [120, 150], gas: [60, 80], elapsed: frame / 24, timer: 0, ...changes })
const probe = frame => '[DEBUG] Sync probe: frame ' + frame +
  ' rng [a, b] minerals [120, 150] gas [60, 80] trigger_timer 0 hash 1234567890abcdef'
const trig = '[INFO] SC1_COOP_TRIG 2 0 1 aabbccdd 0 0 0 64'
const base = [probe(0), state(2), trig, probe(240), state(240)].join('\n')
const side = (role, log = base, tsv = '') => evidence(role, log, launcher(role), tsv)
const script = [
  '[INFO] SC1_MOD_ASSETS 1 files ' + 'a'.repeat(64), '[INFO] SCMOD_SCRIPT ready api=1 units=1',
  '[INFO] SCMOD_SCRIPT action slot=1 id=841 issued=11 frame=18 x=512 y=416',
].join('\n')
function report(tag = 'abcddcba98765432', end = 'END') {
  const header = 'mission frame event slot record cursor seconds timer objective workers bases mobile defenses minerals gas difficulty attempt first_slot second_slot'
  const row = (frame, event, slot = '', data = Array(9).fill('')) =>
    ['C01', frame, event, slot, '', '', ...data, 'regular', tag, 1, 2].join('\t')
  return [header.replaceAll(' ', '\t'), row(0, 'synced'), row(240, 'synced'),
    row(240, 'sample', 1, [10, 0, 0, 4, 1, 10, 2, 120, 60]),
    row(240, 'sample', 2, [10, 0, 0, 4, 1, 10, 2, 150, 80]),
    row(312, 'victory'), row(312, end)].join('\r\n')
}

test('tagged evidence compares exact observations without player names, raw errors, settings, tokens or coordinates', () => {
  const log = [secret, 'C:\\Users\\' + secret, base, script, '[INFO] SC1_COOP_DIALOG victory'].join('\n')
  const host = side('host', log + '\n[INFO] SCMOD_SCRIPT painted 27 commands', report())
  const guest = side('guest', log, report())
  const result = compareEvidence(host, guest)
  assert.equal(result.status, 'observations-agree')
  assert.equal(result.matchingPeriodicStateThrough, 240)
  assert.equal(result.matchingProbes, 2)
  assert.equal(host.report.attempt, 'abcddcba98765432')
  assert.deepEqual(host.report.slots, [1, 2])
  assert.equal(host.script.actions, 1)
  assert.equal(guest.script.painted, false)
  assert.doesNotMatch(JSON.stringify({ host, guest, result }), /SensitiveInvite|Users|x=512|rng |SC1_|1234567890abcdef/)
  assert.ok(JSON.stringify(host).length < 2048)
})

test('same state with different triggers, sync stamps, script actions, asset receipts or attempts is flagged', () => {
  const a = base + '\n' + script
  for (const [from, to, issue] of [
    ['aabbccdd', 'cccccccc', 'triggers stream'], ['"mobile":10', '"mobile":99', 'state stream'],
    ['1234567890abcdef', '2222222211111111', 'debug probes at frame 0'],
    ['id=841', 'id=842', 'script actions'], ['a'.repeat(64), 'b'.repeat(64), 'asset receipt'],
  ]) {
    const result = compareEvidence(side('host', a), side('guest', a.replace(from, to)))
    assert.equal(result.status, 'different')
    assert.ok(result.differences.includes(issue), issue)
  }
  const host = side('host', base, report())
  const result = compareEvidence(host, side('guest', base, report('1234567887654321')))
  assert.deepEqual(result.differences, ['attempt'])
  assert.equal(compareEvidence(host, side('guest', base, report(undefined, 'HOLD'))).status, 'different')
  assert.throws(() => side('guest', base, report().replace('120\t60', '121\t60')), /samples/)
  assert.throws(() => side('guest', base, report().replaceAll('regular', 'easy')), /mission or difficulty/)
})

test('a common opening, absent role metadata, gaps, crashes and incomplete runs never imply a successful pair', () => {
  const short = state(2)
  const interrupted = [
    short, base + '\n[CRASH] ' + secret, base + '\n[ERROR] SCMOD_SCRIPT stopped at frame 241.',
    [state(2), state(480)].join('\n'), [state(2), state(240), probe(0)].join('\n'),
    [state(2), state(240, { state: { drop: [0, 1] } })].join('\n'),
  ]
  for (const log of interrupted) {
    const result = compareEvidence(side('host', log), side('guest', log))
    assert.equal(result.status, 'insufficient')
    assert.ok(result.missing.length)
  }
  assert.equal(compareEvidence(side('host'), side('guest', short)).status, 'insufficient')
  assert.equal(compareEvidence(side('host'), evidence('guest', base)).status, 'insufficient')
  assert.equal(compareEvidence(side('host'), side('guest', base, report())).status, 'insufficient')
  const untagged = compareEvidence(side('host'), side('guest'))
  assert.ok(untagged.notes.some(note => note.includes('unverified')))
  const failure = evidence('guest', base, launcher('guest') + 'Game error: ' + secret)
  assert.equal(compareEvidence(side('host'), failure).status, 'insufficient')
  assert.ok(!JSON.stringify(failure).includes(secret))
})

test('reject mixed attempts, invalid role assignments, wrong formats, raw additions, or malformed records', () => {
  const a = side('host')
  assert.throws(() => compareEvidence(a, a), /host evidence/)
  assert.throws(() => evidence('host', base, launcher('guest')), /role/)
  assert.throws(() => side('guest', base + '\n' + base), /unordered|repeated/)
  assert.throws(() => side('guest', 'private'))
  assert.throws(() => side('guest', state(2, { players: [] })), /commander/)
  const b = side('guest')
  for (const change of [{ format: 2 }, { rawLog: secret }, { context: { ...b.context, mission: secret } },
    { samples: [[240, secret]] }, { state: { ...b.state, digest: 'short' } }, { report: { attempt: secret } }]) {
    assert.throws(() => compareEvidence(a, { ...b, ...change }))
  }
})

test('portable CLI exports from each original attempt, never overwrites and never echoes paths or private JSON', () => {
  const dir = mkdtempSync(join(tmpdir(), secret))
  const cli = (...args) => spawnSync(process.execPath, [join(import.meta.dirname, 'navigation/pair-evidence.mjs'), ...args],
    { encoding: 'utf8', windowsHide: true, timeout: 30000 })
  try {
    const host = join(dir, 'host.json'), guest = join(dir, 'guest.json')
    for (const role of ['host', 'guest']) {
      const where = join(dir, role)
      mkdirSync(join(where, 'logs'), { recursive: true })
      writeFileSync(join(where, 'launcher.log'), launcher(role))
      const input = join(where, 'logs', 'coop.0.log'), tsv = join(where, 'match.tsv')
      writeFileSync(input, secret + '\n' + base)
      writeFileSync(tsv, report())
      const out = join(dir, role + '.json')
      const r = cli('export', role, input, out, '--report', tsv)
      assert.equal(r.status, 0, r.stderr)
      const original = readFileSync(out, 'utf8')
      assert.equal(JSON.parse(r.stdout).roleConfirmed, true)
      assert.ok(!original.includes(secret))
      const duplicate = cli('export', role, input, out)
      assert.equal(duplicate.status, 2)
      assert.ok(!duplicate.stderr.includes(secret))
      assert.equal(readFileSync(out, 'utf8'), original)
    }
    const result = cli('compare', host, guest)
    assert.equal(result.status, 0)
    assert.equal(JSON.parse(result.stdout).status, 'observations-agree')
    const incomplete = join(dir, 'short.json')
    writeFileSync(incomplete, JSON.stringify(side('guest', state(2))))
    assert.equal(cli('compare', host, incomplete).status, 1)
    const bad = join(dir, 'untrusted.json')
    writeFileSync(bad, '{' + secret)
    for (const input of [bad, join(dir, 'wrong.json')]) {
      const run = cli('compare', host, input)
      assert.equal(run.status, 2)
      assert.ok(!(run.stdout + run.stderr).includes(secret))
    }
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
