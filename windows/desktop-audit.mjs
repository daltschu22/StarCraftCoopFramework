// Start the actual worker from two isolated extractions. The desktop uses
// this exact stdin/stdout protocol. Never print room invitations or paths.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { install } from './probe.mjs'

const [mode, test = 'files'] = process.argv.slice(2)
assert.ok(['release', 'lab'].includes(mode) && ['files', 'reconnect', 'compatibility'].includes(test))
const local = resolve(import.meta.dirname, '..', 'local')
const pkg = JSON.parse(readFileSync(join(local, mode + '-package.json')))
assert.notEqual(pkg.host, pkg.guest)
const work = mkdtempSync(join(local, 'desktop-'))
const archive = join(local, 'CoopCampaign_v1.2.3.35.zip')
const config = { install, archive, muted: true, width: 736, height: 608 }
const active = new Set()
function launch(index, profileName, dir = index === 0 ? pkg.host : pkg.guest, version = pkg.version) {
  const env = { ...process.env, LOCALAPPDATA: join(work, profileName), SB_GAME_BACKGROUND: '1' }
  delete env.NODE_OPTIONS
  delete env.NODE_PATH
  const profile = join(env.LOCALAPPDATA, 'StarCraft Co-op')
  mkdirSync(env.LOCALAPPDATA, { recursive: true })
  const worker = spawn(join(dir, 'bin', 'node.exe'), ['--no-warnings', 'runtime/launcher.mjs'],
    { cwd: dir, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env })
  const lines = createInterface({ input: worker.stdout })[Symbol.asyncIterator]()
  const exited = once(worker, 'close')
  const side = {
    profile,
    send(action, fields) { worker.stdin.write(JSON.stringify({ ...fields, action }) + '\n') },
    async wait(type, check = () => true) {
      const limit = setTimeout(() => worker.stdin.end(), 150000)
      try {
        for (;;) {
          const { value, done } = await lines.next()
          if (done) throw Error('Worker stopped waiting for ' + type)
          const msg = JSON.parse(value)
          if (msg.type === type && check(msg)) return msg
          if (msg.type === 'failure') throw Error('Worker rejected ' + type + ' on side ' + index)
        }
      } finally { clearTimeout(limit) }
    },
    async home() {
      const m = await side.wait('home')
      assert.equal(m.missions.length, 78)
      assert.equal(m.version, version.slice(0, 10))
      assert.match(m.multiplayer, /^[0-9a-f]{10}$/)
      return m
    },
    async close() {
      worker.stdin.end()
      const [code] = await exited
      active.delete(side)
      assert.equal(code, 0)
      assert.deepEqual(readdirSync(join(profile, 'Sessions')), [])
    },
  }
  active.add(side)
  return side
}

async function files(index) {
  const name = 'Commander ' + (index + 1) + ' é'
  let side = launch(index, name)
  assert.equal((await side.home()).views, true)
  for (const [invalid, pattern] of [[{ install: work }, /StarCraft/], [{ archive: work }, /ZIP/]]) {
    side.send('check', { ...config, ...invalid })
    const failure = await side.wait('failure')
    assert.match(failure.message, pattern)
    side.send('leave')
    await side.home()
  }
  const views = index === 0
  side.send('check', { ...config, views })
  assert.equal((await side.wait('checked')).maps, 78)
  await side.close()
  side = launch(index, name)
  const state = await side.home()
  assert.ok(state.muted && state.install === install && state.archive === archive)
  assert.equal(state.views, views)
  assert.equal(state.campaigns.length, 0)
  await side.close()
  const stored = JSON.parse(readFileSync(join(side.profile, 'settings.json')))
  assert.deepEqual(stored, { install, archive, muted: true, views })
  console.log('PASS side', index + 1, 'rejected incorrect inputs, verified files and restored preferences')
}

async function compatibility() {
  const hash = data => createHash('sha256').update(data).digest('hex')
  const variant = join(work, 'Another release')
  cpSync(pkg.guest, variant, { recursive: true, errorOnExist: true, force: false })
  const catalog = join(variant, 'build.json')
  const original = JSON.parse(readFileSync(catalog))
  const rows = ['change\thost_build\tguest_build\thost_multiplayer\tguest_multiplayer\toutcome']
  for (const [label, file] of [['guide', 'START HERE.txt'], ['catalog', 'route/records.tsv']]) {
    // Produce two self-consistent builds from one release. Change only
    // the selected file, with no alteration to the original extractions.
    const next = Buffer.concat([readFileSync(join(pkg.guest, file)), Buffer.from('\n')])
    writeFileSync(join(variant, file), next)
    const manifest = JSON.stringify({ ...original, [file]: hash(next) }, null, 2) + '\n'
    writeFileSync(catalog, manifest)
    const host = launch(0, label + ' host')
    const guest = launch(1, label + ' guest', variant, hash(manifest))
    const [a, b] = await Promise.all([host.home(), guest.home()])
    assert.notEqual(a.version, b.version)
    assert.equal(a.multiplayer === b.multiplayer, label === 'guide')
    host.send('host', { ...config, ip: '127.0.0.1', mission: 'T02' })
    const { invite } = await host.wait('hosting')
    guest.send('join', { ...config, invite })
    if (label === 'guide') {
      const [x, y] = await Promise.all([host.wait('briefing'), guest.wait('briefing')])
      assert.equal(x.id, 'T02')
      assert.equal(x.round, y.round)
      assert.deepEqual(x.brief, y.brief)
    } else {
      assert.match((await host.wait('failure')).message, /Different co-op versions/)
      await guest.wait('failure')
    }
    await Promise.all([host.close(), guest.close()])
    rows.push([label, a.version, b.version, a.multiplayer, b.multiplayer,
      label === 'guide' ? 'T02 briefing' : 'incompatible'].join('\t'))
    writeFileSync(join(variant, file), readFileSync(join(pkg.guest, file)))
    console.log('PASS', label, 'different APP codes,', label === 'guide' ? 'shared briefing' : 'blocked before loading')
  }
  if (mode === 'release') writeFileSync(join(local, '..', 'evidence', 'package-compatibility.tsv'), rows.join('\n') + '\n')
}

async function reconnect() {
  let campaign
  for (const step of ['start', 'different guest', 'resume']) {
    const host = launch(0, 'Host')
    const guest = launch(1, step === 'different guest' ? 'Stranger' : 'Guest')
    const state = await host.home()
    assert.equal((await guest.home()).campaigns.length, 0)
    if (campaign) {
      assert.equal(state.campaigns.length, 1)
      const saved = state.campaigns[0]
      assert.ok(saved.id === campaign && saved.mission === 'T02' && saved.attempt === 1)
      assert.equal(saved.difficulty, 'easy')
    }
    host.send('host', { ...config, ip: '127.0.0.1', mission: 'T02', campaign })
    const { invite } = await host.wait('hosting')
    guest.send('join', { ...config, invite })
    if (step === 'different guest') {
      assert.match((await host.wait('failure')).message, /another pair/)
      await guest.wait('failure')
    } else {
      const sides = [host, guest]
      const briefs = await Promise.all(sides.map(side => side.wait('briefing')))
      assert.equal(briefs[0].id, 'T02')
      assert.deepEqual(briefs[0].slots, [1, 2])
      assert.deepEqual(briefs.map(b => b.role), [0, 1])
      assert.equal(briefs[0].round, briefs[1].round)
      assert.deepEqual(briefs[0].brief, briefs[1].brief)
      assert.equal(briefs[0].attempt, step === 'start' ? 1 : 2)
      assert.ok(briefs.every(b => b.difficulty === (step === 'start' ? 'regular' : 'easy')))
      if (step === 'start') {
        host.send('difficulty', { round: briefs[0].round, difficulty: 'easy' })
        const next = await Promise.all(sides.map(side => side.wait('difficulty')))
        assert.ok(next.every(n => n.difficulty === 'easy' && n.round !== briefs[0].round))
        assert.equal(next[0].round, next[1].round)
        sides.forEach((side, i) => side.send('ready', { round: next[i].round }))
        await Promise.all(sides.map(side => side.wait('synced', m => m.frame >= 240)))
        guest.send('leave')
        await host.wait('failure')
      }
    }
    await Promise.all([host.close(), guest.close()])
    const db = new DatabaseSync(join(host.profile, 'campaigns.sqlite3'), { readOnly: true })
    try {
      const row = db.prepare('SELECT * FROM campaigns').get()
      campaign ??= row.id
      assert.equal(row.id, campaign)
      assert.ok(row.mission === 'T02' && !row.active && row.attempt === 1 && !row.completed)
      assert.equal(row.difficulty, 'easy')
      assert.deepEqual(db.prepare('SELECT decision,difficulty FROM history').all().map(h => [h.decision, h.difficulty]),
        [['HOLD', 'easy']])
    } finally { db.close() }
    console.log('PASS', step, 'T02 remains available on Easy after one interrupted attempt')
  }
}

try {
  if (test === 'files') for (const index of [0, 1]) await files(index)
  else if (test === 'compatibility') await compatibility()
  else await reconnect()
} finally {
  await Promise.allSettled([...active].map(side => side.close()))
  rmSync(work, { recursive: true, force: true, maxRetries: 5 })
}
