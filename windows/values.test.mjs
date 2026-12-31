import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { CampaignStore } from '../runtime/checkpoint.mjs'
import { NativeStore } from '../runtime/native.mjs'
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
  JSON.stringify(Object.fromEntries(Array.from({ length: 65 }, (_, i) => ['k' + (i + 100), i]))),
  JSON.stringify(Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['k' + i, '\\'.repeat(256)])))]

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
          launch: async () => win(stock), emit: type => events.push(type) })
        Object.assign(session, { active: true, saved, id: 'C01', role: 0, round: 'round',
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
