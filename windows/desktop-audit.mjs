// Start the actual worker from two isolated extractions. The desktop uses
// this exact stdin/stdout protocol. Never print room invitations or paths.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { install } from './probe.mjs'

const [mode, test = 'files'] = process.argv.slice(2)
assert.ok(['release', 'lab'].includes(mode) && ['files', 'reconnect'].includes(test))
const local = resolve(import.meta.dirname, '..', 'local')
const pkg = JSON.parse(readFileSync(join(local, mode + '-package.json')))
assert.notEqual(pkg.host, pkg.guest)
const work = mkdtempSync(join(local, 'desktop-'))
const archive = join(homedir(), 'Downloads', 'CoopCampaign_v1.2.3.35.zip')
const config = { install, archive, muted: true, width: 736, height: 608 }
const active = new Set()
function launch(index, profileName) {
  const dir = index === 0 ? pkg.host : pkg.guest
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
      assert.equal(m.version, pkg.version.slice(0, 10))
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
      if (step === 'start') {
        sides.forEach((side, i) => side.send('ready', { round: briefs[i].round }))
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
      assert.deepEqual(db.prepare('SELECT decision FROM history').all().map(h => h.decision), ['HOLD'])
    } finally { db.close() }
    console.log('PASS', step, 'T02 remains available after one interrupted attempt')
  }
}

try {
  if (test === 'files') for (const index of [0, 1]) await files(index)
  else await reconnect()
} finally {
  await Promise.allSettled([...active].map(side => side.close()))
  rmSync(work, { recursive: true, force: true, maxRetries: 5 })
}
