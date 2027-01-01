import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { CampaignStore } from '../runtime/checkpoint.mjs'
import { NativeStore } from '../runtime/native.mjs'
import { MatchHistory } from '../runtime/game.mjs'
import { Session } from '../runtime/session.mjs'
import { proposalsAgree, validateValues, valuesHash } from '../runtime/values.mjs'

const catalog = new Map(['C01', 'C02'].map((id, i) => [id, {
  id, title: id, first_slot: 1, second_slot: 2, next: i ? 'end' : 'C02', targets: new Map(),
  regular: { slots: [1, 2], races: ['T', 'P'] }, easy: null, map_sha256: String(i).repeat(64),
}]))
const desktop = process.env.COOP_TEST_DESKTOP
const stock = JSON.stringify({ Flag: false, depot: '川 🌕', stock: 25 })
const final = JSON.stringify({ Flag: true, depot: '川 🌕', stock: 0 })
const win = (values, raw = '{}') => ({
  trace: 'win', digest: 'b'.repeat(64), events: 2, frame: 312, samples: 2,
  proposal: { from: valuesHash(raw), values },
})
const same = report => [report, structuredClone(report)]
const bad = ['[]', 'null', '  {}', '{"k":1.0}', '{"k":-0}', '{"k":1,"k":2}', '{"Z":1,"A":2}', '{"A":{}}',
  '{"x":9007199254740992}', '{"x":"\\u0000"}', '{"v":"\\ud800"}', '{"__proto__":1}', '{"x":"\\u0041"}',
  JSON.stringify({ x: 'a'.repeat(513) }), JSON.stringify({ '1': 42 }), JSON.stringify({ ['a'.repeat(33)]: true }),
  JSON.stringify(Object.fromEntries(Array.from({ length: 513 }, (_, i) => ['k' + (i + 100), i]))),
  JSON.stringify(Object.fromEntries(Array.from({ length: 256 }, (_, i) => ['k' + (i + 100), '\\'.repeat(256)])))]

test('canonical values and exact UTF-8 size, key and integer limits', () => {
  for (const raw of bad) {
    assert.throws(() => validateValues(raw))
    assert.ok(!proposalsAgree('{}', same(win(raw))))
  }
  for (const raw of ['{}', stock, final, '{"X_1":-9007199254740991,"a":"a\\\\b","b":false}',
    JSON.stringify({ ['a'.repeat(32)]: 'ä'.repeat(256) })]) {
    assert.equal(validateValues(raw), raw)
    assert.ok(proposalsAgree('{}', same(win(raw))))
    assert.ok(!proposalsAgree(undefined, same(win(raw))))
  }
})

test('different, absent or stale proposals hold a mission and never reach a planner', async () => {
  const session = new Session({ store: { catalog, values: true }, multiplayer: '1'.repeat(64),
    planner() { assert.fail('Cannot advance') } })
  session.send = (name, data) => {
    assert.equal(name, 'confirm')
    assert.equal(data.kind, 'HOLD')
    assert.equal(data.valuesHash, valuesHash('{}'))
  }
  session.values = '{}'
  session.valuesHash = valuesHash('{}')
  const missing = { ...win(stock) }
  delete missing.proposal
  for (const reports of [[win(stock), missing], same(missing), [win(stock), win(final)], same(win(stock, final))]) {
    session.reports = reports
    session.reconcile()
    assert.equal(session.decision.kind, 'HOLD')
  }
  session.phase = 'briefing'
  session.round = 'round'
  await assert.rejects(session.receive({ type: 'ready', round: 'round', valuesHash: valuesHash(stock) }), /values differ/)
  await assert.rejects(session.prepare({ values: stock }), /changed between missions/)
  session.phase = 'match'
  session.game = 'test'
  await assert.rejects(session.receive({ type: 'confirm', round: 'round', game: 'test', kind: 'HOLD',
    valuesHash: valuesHash(stock) }), /different campaign values/)
})

function database(t) {
  const dir = mkdtempSync(join(tmpdir(), 'coop-values-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
function stores(dir, native) {
  return native ? new NativeStore(desktop, dir, catalog, true) : new CampaignStore(dir, catalog, true)
}

for (const native of [false, true]) {
  const name = native ? 'Rust' : 'JavaScript'
  test(name + ' staying through result comparison commits once after peer confirmation',
    { skip: native && !desktop }, async t => {
      const db = stores(database(t), native)
      try {
        const saved = db.start(db.create('C01'), 'guest', 'regular')
        const events = [], sent = []
        const session = new Session({ store: db, multiplayer: '1'.repeat(64),
          planner: () => ({ kind: 'NEXT', next: 'C02' }),
          launch: async () => win(stock), emit: (type, data) => {
            if (type === 'starting') assert.match(data.reportKey, /^[a-f0-9]{16}$/)
            events.push(type)
          } })
        Object.assign(session, { active: true, saved, id: 'C01', role: 0, round: 'round',
          loaded: { digest: '3'.repeat(64) },
          attempt: saved.attempt, values: '{}', valuesHash: valuesHash('{}'), reports: [null, null] })
        session.send = (type, data) => sent.push({ type, round: session.round, ...data })
        session.run(saved.active, 1, {})
        await session.job
        await session.pending
        assert.deepEqual(events, ['starting', 'verifying'])
        await session.receive({ ...sent[0], report: win(stock) })
        assert.equal(db.current(saved.id).mission, 'C01')
        assert.equal(sent[1].type, 'confirm')
        await session.receive(sent[1])
        await assert.rejects(session.receive(sent[1]), /wrong session state/)
        await session.close()
        assert.deepEqual(events, ['starting', 'verifying', 'complete'])
        assert.deepEqual(sent.map(m => m.type), ['report', 'confirm', 'saved'])
        assert.equal(db.current(saved.id).mission, 'C02')
        assert.equal(db.current(saved.id).values, stock)
      } finally { db.close() }
    })
  test(name + ' disconnect before peer confirmation leaves the last committed choices intact',
    { skip: native && !desktop }, async t => {
      const dir = database(t)
      const db = stores(dir, native)
      try {
        const first = db.start(db.create('C01'), 'guest', 'regular')
        const second = db.settle(first, { kind: 'NEXT', next: 'C02' }, win(stock), same(win(stock)))
        const session = new Session({ store: db, multiplayer: '1'.repeat(64), planner: () => ({ kind: 'END' }) })
        session.saved = db.start(second, 'guest', 'regular')
        Object.assign(session, { active: true, id: 'C02', role: 0, attempt: session.saved.attempt,
          game: session.saved.active, values: stock, valuesHash: valuesHash(stock), reports: same(win(final, stock)) })
        let confirmation
        session.send = (type, data) => {
          assert.equal(type, 'confirm')
          confirmation = data
        }
        session.reconcile()
        assert.equal(confirmation.kind, 'END')
        assert.equal(confirmation.valuesHash, valuesHash(final))
        await session.close()
        const recovery = db.current(second.id)
        assert.equal(recovery.mission, 'C02')
        assert.equal(recovery.active, null)
        assert.equal(recovery.values, stock)
        const sql = new DatabaseSync(join(dir, 'campaigns.sqlite3'))
        try {
          assert.equal(sql.prepare('SELECT decision FROM history WHERE game=?').get(session.game).decision, 'HOLD')
          assert.equal(sql.prepare('SELECT snapshot FROM campaign_values').get().snapshot, stock)
        } finally { sql.close() }
      } finally { db.close() }
    })
  test(name + ' recovers old checkpoints, ignores defeats and commits only matching proposals',
    { skip: native && !desktop }, t => {
      const dir = database(t)
      // Recreate a pre-feature installation with an interrupted game.
      const old = new CampaignStore(dir, catalog)
      const previous = old.start(old.create('C01'), 'guest')
      old.db.exec('DROP TABLE campaign_values')
      old.close()
      const db = stores(dir, native)
      const sql = new DatabaseSync(join(dir, 'campaigns.sqlite3'))
      try {
        const start = () => db.start(db.current(previous.id), 'guest', 'regular')
        let active = start()
        assert.equal(active.values, '{}')
        const loss = { ...win(stock), trace: 'loss' }
        const retry = db.settle(active, { kind: 'RETRY' }, loss, same(loss))
        assert.equal(retry.values, '{}')
        assert.equal(retry.mission, 'C01')
        active = start()
        const next = { kind: 'NEXT', next: 'C02' }
        for (const reports of [[win(stock), win(final)], same(win(stock, final)), same(win('{"x":[]}'))]) {
          assert.throws(() => db.settle(active, next, reports[0], reports))
          assert.equal(db.current(active.id).active, active.active)
        }
        assert.equal(sql.prepare('SELECT count(*) AS n FROM campaign_values').get().n, 0)
        db.settle(active, { kind: 'HOLD' })
        active = start()
        const first = win(stock)
        const second = db.settle(active, next, first, same(first))
        assert.equal(second.values, stock)
        assert.equal(second.mission, 'C02')
        assert.ok(!Object.hasOwn(db.list()[0], 'values'))
        assert.throws(() => db.settle(active, next, first, same(first)))
        assert.throws(() => db.start({ ...second, values: '{}' }, 'guest', 'regular'))
        const resumed = stores(dir, desktop ? !native : native)
        try {
          const reopened = resumed.current(second.id)
          assert.equal(reopened.values, stock)
          active = resumed.start(reopened, 'guest', 'regular')
          const last = win(final, stock)
          assert.equal(resumed.settle(active, { kind: 'END' }, last, same(last)), null)
        } finally { resumed.close() }
        assert.equal(sql.prepare('SELECT snapshot FROM campaign_values').get().snapshot, final)
        assert.deepEqual(sql.prepare('SELECT decision FROM history ORDER BY attempt').all().map(r => r.decision),
          ['HOLD', 'RETRY', 'HOLD', 'NEXT', 'END'])
        assert.equal(db.create('C01').values, '{}')
      } finally { sql.close(); db.close() }
    })
  test(name + ' rolls back both writes when the history record is missing', { skip: native && !desktop }, t => {
    const dir = database(t)
    const db = stores(dir, native)
    const sql = new DatabaseSync(join(dir, 'campaigns.sqlite3'))
    try {
      const active = db.start(db.create('C01'), 'guest', 'regular')
      sql.exec('DELETE FROM history')
      const first = win(stock)
      assert.throws(() => db.settle(active, { kind: 'NEXT', next: 'C02' }, first, same(first)), /Missing active match/)
      assert.equal(db.current(active.id).values, '{}')
      assert.equal(db.current(active.id).mission, 'C01')
      assert.equal(sql.prepare('SELECT count(*) AS n FROM campaign_values').get().n, 0)
    } finally { sql.close(); db.close() }
  })
}

// Includes quotes, multi-byte text and enough data to span room frames.
const large = JSON.stringify(Object.fromEntries(Array.from({ length: 500 },
  (_, i) => ['k' + (i + 100), '川' + '"'.repeat(120)])))
test('128 KiB is measured after JSON escaping, not in characters', () => {
  const values = Object.fromEntries(Array.from({ length: 256 }, (_, i) => ['k' + (i + 100), 'a'.repeat(500)]))
  values.last = ''
  values.last = 'b'.repeat(131072 - Buffer.byteLength(JSON.stringify(values)))
  assert.equal(Buffer.byteLength(validateValues(JSON.stringify(values))), 131072)
  values.last += 'c'
  assert.throws(() => validateValues(JSON.stringify(values)))
})

for (const native of [false, true]) {
  const engine = native ? 'Rust' : 'JavaScript'
  test(engine + ' stores only matched, synchronized snapshots and protects the opening on restart',
    { skip: native && !desktop }, async t => {
      t.after(() => db.close())
      const db = stores(database(t), native)
      const saved = db.start(db.create('C01'), 'guest', 'regular')
      const seen = []
      const host = new Session({ store: db, multiplayer: 'a'.repeat(64), emit: type => seen.push(type) })
      Object.assign(host, { active: true, role: 0, saved, samples: [[], []], candidates: [[], []], lastCandidate: [-720, -720] })
      const stamp = '0/123456789abcdef0'
      host.candidate(0, 0, valuesHash(stock), stock)
      host.candidate(1, 0, valuesHash(stock))
      host.compare(0, { frame: 0, stamp })
      assert.equal(db.recovery(saved), null)
      host.compare(1, { frame: 0, stamp })
      const expected = { frame: 0, values: stock }
      assert.deepEqual(db.recovery(saved), expected)
      for (const frame of [240, 480, 720]) for (const role of [0, 1]) host.compare(role, { frame, stamp })
      host.candidate(1, 720, valuesHash(stock))
      host.candidate(0, 720, valuesHash(final), final)
      assert.equal(seen.at(-1), 'checkpointSkipped')
      assert.throws(() => db.checkpoint(saved, expected, valuesHash(stock)))
      assert.throws(() => db.checkpoint(saved, { frame: 720, values: stock }, valuesHash(final)))
      assert.deepEqual(db.recovery(saved), expected)
      assert.throws(() => db.start(saved, 'guest', 'regular', { ...expected, frame: 2 }))
      assert.throws(() => db.start(saved, 'someone-else', 'regular', expected))
      const resumed = db.start(saved, 'guest', 'regular', expected)
      assert.throws(() => db.checkpoint(saved, { frame: 1440, values: final }, valuesHash(final)))
      assert.equal(resumed.values, '{}')
      assert.deepEqual(db.recovery(resumed), expected)
      db.checkpoint(resumed, { frame: 0, values: large }, valuesHash(large))
      const loss = { ...win(final), trace: 'loss' }
      const retry = db.settle(resumed, { kind: 'RETRY', next: 'C01' }, loss, same(loss))
      assert.equal(db.recovery(retry).values, large)
      const restart = db.start(retry, 'guest', 'regular')
      assert.equal(restart.values, '{}')
      assert.equal(db.recovery(restart), null)
      db.settle(restart, { kind: 'HOLD' })
    })
}

// Exercise the same room state machine and wire serialization on two
// isolated launchers. No game process or user profile is involved.
test('drop, reopen, transfer a large snapshot, ready again and settle the win', async t => {
  t.after(() => db.close())
  const dir = database(t)
  const db = stores(dir, !!desktop)
  const events = [], messages = [], launches = []
  const version = 'a'.repeat(64)
  const game = db.start(db.create('C01'), 'guest', 'regular')
  const first = win(large)
  let saved = db.settle(game, { kind: 'NEXT', next: 'C02' }, first, same(first))
  const check = '00000000-0000-0000-0000-000000000001'
  const pair = () => [0, 1].map(role => {
    const s = new Session({ store: role ? { values: true, catalog } : db, work: dir, multiplayer: version,
      planner: () => ({ kind: 'END' }),
      emit: (type, data) => events.push({ role, type, data }),
      load: async () => ({ digest: version, briefHash: version, difficulty: 'regular', views: false }),
      launch(args) {
        const job = Promise.withResolvers()
        launches[role] = { ...args, finish: job.resolve }
        args.signal.addEventListener('abort', () => job.reject(Error('drop')))
        return job.promise
      } })
    const channel = {
      close() {},
      post(op, fields) {
        if (op !== 'send') return
        const raw = JSON.stringify(fields.message)
        assert.ok(Buffer.byteLength(raw) < 16384)
        messages.push([1 - role, JSON.parse(raw)])
      },
    }
    return Object.assign(s, { channel, guest: 'guest', saved: role ? undefined : saved, role,
      views: false, selection: {}, phase: 'files', test: { ok: true, check } })
  })
  let sessions = pair()
  const pump = async () => {
    while (messages.length) {
      const [to, m] = messages.shift()
      await sessions[to].receive(m)
    }
  }
  const open = async resume => {
    const [host, guest] = sessions
    await host.receive({ type: 'filesVerified', check })
    await pump()
    if (resume) {
      assert.ok(events.some(e => e.type === 'recovery' && e.role === 0))
      assert.ok(events.some(e => e.type === 'recovery' && e.role === 1))
      await host.recover(check, true)
      await pump()
    }
    for (const s of sessions) {
      assert.equal(s.phase, 'briefing')
      assert.equal(s.values, large)
      assert.equal(s.resume?.values, resume)
      await s.ready(s.round)
    }
    await pump()
    assert.equal(host.phase, 'network')
    guest.phase = 'network'
    guest.test.start = true
    host.start(check)
    await pump()
  }
  await open()
  for (const { notify } of launches) {
    notify('sample', { frame: 0, stamp: '2/0123456789abcdef' })
    notify('checkpoint', { frame: 0, values: stock })
  }
  await pump()
  assert.ok(events.some(e => e.type === 'checkpointSaved'))
  await Promise.all(sessions.map(s => s.close()))
  saved = db.current(saved.id)
  assert.equal(saved.values, large)
  sessions = pair()
  await open(stock)
  for (const { finish, resume } of launches) {
    assert.equal(resume.values, stock)
    finish(win(large, large))
  }
  await new Promise(resolve => setImmediate(resolve))
  await pump()
  for (const s of sessions) assert.equal(s.phase, 'complete')
  const sql = new DatabaseSync(join(dir, 'campaigns.sqlite3'))
  try {
    assert.equal(sql.prepare('SELECT count(*) AS n FROM mission_autosaves').get().n, 0)
    assert.equal(sql.prepare('SELECT snapshot FROM campaign_values').get().snapshot, large)
  } finally { sql.close() }
  await Promise.all(sessions.map(s => s.close()))
})

test('snapshot transfer rejects gaps and interleaved messages', async () => {
  const s = new Session({ store: { values: true, catalog }, multiplayer: 'a'.repeat(64) })
  Object.assign(s, { role: 1, phase: 'files' })
  const part = { type: 'snapshotPart', kind: 'offer', size: 16000, offset: 0, data: Buffer.alloc(9000).toString('base64') }
  await assert.rejects(s.receive({ ...part, size: 999999999 }))
  await assert.rejects(s.receive({ ...part, offset: 9000 }))
  await s.receive(part)
  await assert.rejects(s.receive(part))
  await assert.rejects(s.receive({ type: 'offer' }), /Incomplete/)
})

test('native history compaction preserves early evidence and final verification', { skip: !desktop }, () => {
  const custom = { catalog, records: new Map([['abcdef01', { record: 6, roles: '12' }]]) }
  function mission(early) {
    const h = new MatchHistory('C01', custom, desktop)
    h.push('TRIG', '0 0 ' + early + ' abcdef01 0 0 1 64')
    for (let i = 0; i < 54000; i++) h.push('TRIG', '0 1 2 abcdef01 0 0 1 64')
    assert.ok(h.prefix)
    assert.ok(h.rows.length < 4000)
    const end = { frame: 1, state: { force: [0, 0], drop: [0, 0], result: [3, 3], centers: [0, 0], next: 0, objectives: [0, 0] } }
    h.push('STATE', JSON.stringify(end), end)
    h.push('DIALOG', 'victory')
    return h.finish([3, 3], [[0, '10', '0123456789abcdef']])
  }
  const result = mission(1)
  assert.equal(result.events, 54001)
  assert.equal(result.trace, 'win')
  assert.notEqual(result.digest, mission(2).digest)
})

function hubMaps(solo = false) {
  const maps = new Map(['C01', 'C02', 'C03', 'C04'].map((id, i) => [id, {
    id, title: id, next: i === 0 ? 'branch' : i === 3 ? 'end' : 'C01', targets: new Map(),
    regular: { slots: solo ? [3] : [1, 2], races: solo ? ['T'] : ['T', 'P'] },
    easy: i === 0 ? {} : null, map_sha256: String(i).repeat(64),
  }]))
  maps.get('C01').hub = { requires: ['C02', 'C03'], then: 'C04' }
  maps.get('C01').targets = new Map([[2, 'C02'], [3, 'C03']])
  return maps
}

for (const solo of [false, true]) {
  test((solo ? 'solo' : 'co-op') + ' hub returns, retries, reopens after update and exits once', { skip: !desktop }, t => {
    const dir = database(t)
    const maps = hubMaps(solo)
    const source = 'b'.repeat(64)
    const family = 'd'.repeat(64)
    const old = new NativeStore(desktop, join(dir, source), maps, true)
    old.bind({ family, from: [] })
    assert.throws(() => old.create('C02'))
    let store = old
    let saved = store.create('C01')
    const guest = solo ? 'solo' : 'guest'
    function run(kind, record, level = 'regular') {
      const active = store.start(saved, guest, level)
      const proposal = { values: stock, from: valuesHash(saved.values) }
      if (solo) {
        const evidence = { result: kind === 'RETRY' ? 2 : 3, records: record ? [record] : [], proposal }
        if (kind === 'HOLD') evidence.records = [2, 3]
        const result = store.soloResult(active, evidence)
        assert.equal(result.decision.kind, kind)
        saved = result.next
      } else {
        assert.throws(() => store.soloResult(active, { result: 3, records: [], proposal }))
        const report = { ...win(stock, saved.values), trace: kind === 'RETRY' ? 'loss' : 'win' }
        if (record) Object.assign(report, { trace: 'win,record:' + record, record, destination: 'C0' + record })
        const reports = same(report)
        if (kind === 'HOLD') reports[1].digest = 'a'.repeat(64)
        const decision = store.agree(active.mission, active.attempt, reports, active.won)
        assert.equal(decision.kind, kind)
        if (kind === 'NEXT' && active.mission === 'C02' && !active.won.includes('C03')) {
          assert.throws(() => store.settle({ ...active, won: ['C03'] }, { kind: 'NEXT', next: 'C04' }, report, reports))
        }
        saved = store.settle(active, decision, report, reports)
      }
    }
    run('HOLD', 2)
    assert.deepEqual(saved.won, [])
    assert.equal(saved.values, '{}')
    run('RETRY')
    run('NEXT', 2, 'easy')
    assert.equal(saved.difficulty, 'regular')
    assert.equal(saved.mission, 'C02')
    run('NEXT')
    assert.equal(saved.mission, 'C01')
    assert.equal(saved.values, stock)
    run('NEXT', 2)
    run('NEXT')
    assert.deepEqual(saved.won, ['C01', 'C02'])
    const updated = structuredClone(maps)
    updated.get('C01').map_sha256 = 'a'.repeat(64)
    updated.get('C01').easy = null
    const incompatible = new NativeStore(desktop, join(dir, 'e'.repeat(64)), updated, true)
    incompatible.bind({ family: 'c'.repeat(64), from: [source] })
    assert.match(incompatible.previews()[0].error, /schema/)
    assert.deepEqual(incompatible.list(), [])
    const target = join(dir, 'f'.repeat(64))
    const upgrade = new NativeStore(desktop, target, updated, true)
    upgrade.bind({ family, from: [source] })
    const [before] = upgrade.previews()
    const interrupted = old.start(saved, guest, 'easy')
    assert.match(upgrade.previews()[0].error, /interrupted/)
    assert.throws(() => upgrade.importSave(source, before.id, before.revision))
    const original = old.settle(interrupted, { kind: 'HOLD' })
    assert.equal(original.difficulty, 'easy')
    const [preview] = upgrade.previews()
    assert.equal(preview.mission, 'C01')
    assert.equal(preview.difficulty, 'regular')
    assert.notEqual(preview.revision, before.revision)
    assert.throws(() => upgrade.importSave(source, before.id, before.revision))
    assert.deepEqual(upgrade.list(), [])
    const copy = upgrade.importSave(source, preview.id, preview.revision)
    assert.throws(() => upgrade.importSave(source, preview.id, preview.revision))
    assert.equal(upgrade.list().length, 1)
    store = new NativeStore(desktop, target, updated, true)
    saved = store.current(copy.id)
    assert.notEqual(copy.id, original.id)
    assert.equal(saved.difficulty, 'regular')
    assert.equal(saved.values, stock)
    assert.equal(saved.guest, guest)
    assert.equal(saved.digest, 'a'.repeat(64))
    assert.deepEqual(saved.won, original.won)
    run('NEXT', 3)
    assert.equal(saved.mission, 'C03')
    run('NEXT')
    assert.equal(saved.mission, 'C04')
    run('END')
    assert.equal(saved, null)
    assert.deepEqual(store.list(), [])
    assert.deepEqual(old.current(original.id), original)
  })
}
