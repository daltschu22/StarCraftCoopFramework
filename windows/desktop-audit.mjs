// Start the actual worker from two isolated extractions. The desktop uses
// this exact stdin/stdout protocol. Never print room invitations or paths.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { install, waitForPlayer } from './probe.mjs'
import { invitation } from '../runtime/room.mjs'

const [mode, test = 'files'] = process.argv.slice(2)
const preview = mode === 'preview'
const customTest = test === 'custom' || test === 'custom-resume'
assert.ok(preview ? test === 'files' || customTest : ['release', 'lab'].includes(mode) &&
  (['files', 'reconnect', 'connection', 'compatibility'].includes(test) || customTest || mode === 'release' && test === 'upgrade'))
const local = resolve(import.meta.dirname, '..', 'local')
const kit = preview && JSON.parse(readFileSync(join(local, 'custom.json')))
const pkg = preview ? { host: kit.app, kit: kit.kit, guest: join(dirname(kit.app), 'verify-Coop-Player-Preview'),
  version: createHash('sha256').update(readFileSync(join(kit.app, 'build.json'))).digest('hex') } :
  JSON.parse(readFileSync(join(local, mode + '-package.json')))
assert.notEqual(pkg.host, pkg.guest)
const work = mkdtempSync(join(local, 'desktop-'))
const archive = join(local, 'CoopCampaign_v1.2.3.35.zip')
const config = { install, archive, muted: true, width: 736, height: 608 }
const active = new Set()
function launch(index, profileName, dir = index === 0 ? pkg.host : pkg.guest, version = pkg.version) {
  const env = { ...process.env, LOCALAPPDATA: join(work, profileName), SB_GAME_BACKGROUND: '1' }
  delete env.NODE_OPTIONS
  delete env.NODE_PATH
  const profile = join(env.LOCALAPPDATA, preview ? 'StarCraft Co-op Preview' : 'StarCraft Co-op')
  mkdirSync(env.LOCALAPPDATA, { recursive: true })
  const worker = spawn(join(dir, 'bin', 'node.exe'), ['--no-warnings', 'runtime/launcher.mjs'],
    { cwd: dir, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env })
  const lines = createInterface({ input: worker.stdout })[Symbol.asyncIterator]()
  const exited = once(worker, 'close')
  const side = {
    profile, events: [],
    send(action, fields) { worker.stdin.write(JSON.stringify({ ...fields, action }) + '\n') },
    async wait(type, check = () => true) {
      const limit = setTimeout(() => worker.stdin.end(), 150000)
      try {
        for (;;) {
          const { value, done } = await lines.next()
          if (done) throw Error('Worker stopped waiting for ' + type)
          const msg = JSON.parse(value)
          if (customTest && ['trigger', 'state', 'synced', 'objectives'].includes(msg.type)) side.events.push(msg)
          if (msg.type === type && check(msg)) return msg
          if (msg.type === 'failure') throw Error('Worker rejected ' + type + ' on side ' + index +
            (customTest ? ' ' + msg.message : ' ' + (msg.code || 'unknown')))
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
  const first = await side.home()
  assert.equal(first.views, true)
  assert.ok(first.missions.every(m => m.easyAvailable === true))
  side.send('preferences', { muted: true, views: false })
  side.send('leave')
  const updated = await side.home()
  assert.ok(updated.muted && !updated.views)
  await side.close()
  side = launch(index, name)
  const restored = await side.home()
  assert.ok(restored.muted && !restored.views && !restored.archive && !restored.install)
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
      const rejection = await guest.wait('failure')
      assert.equal(rejection.code, 'VERSION')
      assert.equal(rejection.peer, true)
    }
    await Promise.all([host.close(), guest.close()])
    rows.push([label, a.version, b.version, a.multiplayer, b.multiplayer,
      label === 'guide' ? 'T02 briefing' : 'incompatible'].join('\t'))
    writeFileSync(join(variant, file), readFileSync(join(pkg.guest, file)))
    console.log('PASS', label, 'different APP codes,', label === 'guide' ? 'shared briefing' : 'blocked before loading')
  }
  if (mode === 'release') writeFileSync(join(local, '..', 'evidence', 'package-compatibility.tsv'), rows.join('\n') + '\n')
}

// Exercise both releases in the same two disposable profiles. The old
// release writes the retry and interrupted game. Never open a player's save.
async function upgrade() {
  const prior = JSON.parse(readFileSync(process.argv[4]))
  assert.equal(prior.mode, 'release')
  assert.notEqual(prior.version, pkg.version)
  const profiles = ['Returning host', 'Returning guest']
  const old = profiles.map((name, i) => launch(i, name, i ? prior.guest : prior.host, prior.version))
  await Promise.all(old.map(async (side, i) => {
    await side.home()
    side.send('check', { ...config, views: i === 1 })
    assert.equal((await side.wait('checked')).maps, 78)
    await side.close()
  }))
  const { CampaignStore } = await import(pathToFileURL(join(prior.host, 'runtime', 'checkpoint.mjs')))
  const [host, guest] = old.map(side => new CampaignStore(side.profile))
  const ids = [host.identity, guest.identity]
  const pending = []
  try {
    for (const mission of ['T02', 'T03']) {
      const attempt = host.start(host.create(mission), guest.identity, 'easy')
      pending.push(mission === 'T02' ? host.settle(attempt, { kind: 'RETRY' }, { frame: 312 }) : attempt)
    }
  } finally { host.close(); guest.close() }
  for (const [index, save] of pending.entries()) {
    const sides = profiles.map((name, i) => launch(i, name))
    const homes = await Promise.all(sides.map(side => side.home()))
    assert.ok(homes.every((h, i) => h.muted && h.views === (i === 1) && h.install === install && h.archive === archive))
    assert.equal(homes[1].campaigns.length, 0)
    assert.equal(homes[0].campaigns.length, 2)
    const before = homes[0].campaigns.find(c => c.id === save.id)
    assert.ok(before && before.attempt === 1 && before.difficulty === 'easy' && before.mission === save.mission)
    const difficulty = index ? 'regular' : undefined
    sides[0].send('host', { ...config, views: false, ip: '127.0.0.1', campaign: save.id, difficulty })
    const { invite } = await sides[0].wait('hosting')
    sides[1].send('join', { ...config, invite })
    const briefs = await Promise.all(sides.map(side => side.wait('briefing')))
    assert.ok(briefs.every((b, i) => b.role === i && b.id === save.mission && b.attempt === 2 &&
      b.difficulty === (difficulty ?? 'easy') && b.round === briefs[0].round))
    assert.deepEqual(briefs[0].slots, index ? [2, 3] : [1, 2])
    assert.deepEqual(briefs[0].brief, briefs[1].brief)
    await Promise.all(sides.map(side => side.close()))
    // Backing out of an offer, including a new difficulty, must not
    // consume an attempt or change the interrupted attempt's history.
    for (const [i, side] of sides.entries()) {
      const db = new DatabaseSync(join(side.profile, 'campaigns.sqlite3'), { readOnly: true })
      try {
        assert.equal(db.prepare('SELECT id FROM installation').get().id, ids[i])
        if (i === 0) {
          assert.deepEqual(db.prepare('SELECT * FROM campaigns WHERE id=?').get(save.id), save)
          const history = db.prepare('SELECT difficulty,decision FROM history WHERE campaign=?').all(save.id)
          assert.deepEqual(history.map(h => [h.difficulty, h.decision]), [['easy', index ? null : 'RETRY']])
        } else assert.equal(db.prepare('SELECT COUNT(*) AS n FROM history').get().n, 0)
      } finally { db.close() }
    }
    console.log('PASS upgrade', prior.version.slice(0, 10), 'to', pkg.version.slice(0, 10), save.mission,
      briefs[0].difficulty, 'briefing, original identities, preferences and Easy save intact')
  }
}

async function connection() {
  waitForPlayer()
  const adapter = process.argv[4]
  const sides = [launch(0, 'Host'), launch(1, 'Guest', pkg.installed ?? pkg.guest)]
  const [host, guest] = sides
  const [a] = await Promise.all(sides.map(side => side.home()))
  const options = a.interfaces.filter(n => n.name === adapter)
  if (adapter) assert.equal(options.length, 1, 'Choose an adapter with one private IPv4 address')
  const ip = adapter ? options[0].ip : '127.0.0.1'
  guest.send('join', { ...config, invite: 'SC1C1~invalid~secret' })
  assert.equal((await guest.wait('failure')).code, 'INVITE')
  guest.send('leave')
  await guest.home()
  host.send('host', { ...config, ip, mission: 'BP01' })
  const { invite } = await host.wait('hosting')
  guest.send('join', { ...config, invite })
  const briefs = await Promise.all(sides.map(side => side.wait('briefing')))
  assert.equal(briefs[0].round, briefs[1].round)
  assert.deepEqual(briefs[1].slots, [3, 7])
  sides.forEach((side, i) => side.send('ready', { round: briefs[i].round }))
  await Promise.all(sides.map(side => side.wait('synced', m => m.frame >= 240)))
  console.log('BP01 reached frame 240 on both players over', adapter ? 'the selected private adapter' : 'loopback')
  guest.send('leave')
  assert.equal((await host.wait('failure')).code, 'ROOM_CLOSED')
  await Promise.all(sides.map(side => side.close()))
  for (const side of sides) {
    const log = readFileSync(join(side.profile, 'connection.log'), 'utf8')
    for (const marker of ['connected', 'loading BP01', 'gameNetwork', 'game relay connected', 'playing',
      side === host ? 'failure ROOM_CLOSED' : 'failure INVITE']) {
      assert.ok(log.includes(marker), 'Missing connection event ' + marker)
    }
    assert.ok(!log.includes(ip) && !log.includes(invitation(invite).ticket) && !/SC1C1|SC2-|secret/.test(log))
  }
  console.log('PASS BP01 P3/P7, retained connection logs on both sides after cleanup, invitation excluded')
}

async function reconnect() {
  waitForPlayer()
  let campaign
  const adapter = process.argv[4]
  if (adapter !== undefined) assert.ok(adapter.trim(), 'Supply a private network adapter name')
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
    // Use the same list the launcher offers. An explicit adapter must
    // resolve unambiguously. Never silently fall back to loopback.
    const options = state.interfaces.filter(n => n.name === adapter)
    if (adapter) assert.equal(options.length, 1, 'Expected a single private address on the selected adapter')
    const ip = adapter ? options[0].ip : '127.0.0.1'
    host.send('host', { ...config, ip, mission: 'T02', campaign })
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
        const samples = await Promise.all(sides.map(side => side.wait('synced', m => m.frame >= 240)))
        assert.ok(samples.every(s => s.frame === 240))
        console.log('PASS paired T02 at frame 240 over', adapter ? 'selected private adapter' : 'loopback')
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

// Run real game processes via both desktop workers. A folder and its
// independently packed ZIP must share the same campaign and save identity.
async function custom() {
  waitForPlayer()
  const resume = test === 'custom-resume'
  const branch = resume ? 2 : 3
  const last = resume ? 'C02' : 'C03'
  const rounds = [['C01', 'easy', 'NEXT'], [last, 'regular', 'END']]
  if (!resume) rounds.unshift(['C01', 'regular', 'RETRY'])
  const folder = join(work, 'campaign')
  const zip = join(work, 'Live signal.zip')
  assert.ok(pkg.kit, 'Prepare the map kit with the player downloads first')
  const options = { windowsHide: true, encoding: 'utf8',
    env: { ...process.env, COOP_QA_RELEASE: mode === 'release' ? '1' : '0' } }
  execFileSync('python', [resolve(local, '..', 'custom', 'test_maps.py'), folder, resume ? '--live-left' : '--live'], options)
  const result = JSON.parse(execFileSync(join(pkg.kit, 'coop-pack.exe'), ['pack', folder, zip], options))
  assert.ok(result.ok && /^[a-f0-9]{64}$/.test(result.campaignSha256))
  assert.deepEqual(result.missions[0].branches, { 2: 'C02', 3: 'C03' })
  let sides, host, guest, code
  const wait = type => Promise.all(sides.map(side => side.wait(type)))
  const inputs = { ...config, archive: '' }
  async function enter(reopen) {
    host = launch(0, 'Host')
    guest = launch(1, 'Guest')
    sides = [host, guest]
    const packs = await Promise.all(sides.map(async (side, i) => {
      const initial = await side.wait('home')
      assert.equal(initial.custom, reopen)
      // On restart, verify automatic recovery and then swap the ZIP and
      // folder. Save identity must follow pack contents across both forms.
      const sources = [folder, zip]
      const paths = [join(folder, 'campaign.json'), zip]
      if (reopen) assert.equal(initial.packFile, paths[i])
      const source = reopen ? 1 - i : i
      side.send('select', { file: sources[source] })
      const pack = await side.wait('home')
      assert.equal(pack.packFile, paths[source])
      assert.ok(pack.custom && pack.missions.length === 3 && pack.packCode === result.campaignSha256.slice(0, 10))
      assert.deepEqual(pack.missions.map(m => m.easyAvailable), [true, false, false])
      assert.deepEqual(pack.campaigns, initial.campaigns)
      assert.equal(pack.campaigns.length, reopen && !i ? 1 : 0)
      side.send('check', inputs)
      assert.equal((await side.wait('checked')).maps, 3)
      return pack
    }))
    code ??= packs[0].multiplayer
    assert.ok(packs.every(p => p.multiplayer === code))
    const saved = packs[0].campaigns[0]
    if (reopen) assert.ok(saved.mission === last && saved.attempt === 1 && saved.difficulty === 'regular')
    const selection = reopen ? { campaign: saved.id } : { mission: 'C01', difficulty: rounds[0][1] }
    host.send('host', { ...inputs, ip: '127.0.0.1', ...selection })
    guest.send('join', { ...inputs, invite: (await host.wait('hosting')).invite })
  }
  await enter(false)
  const rows = ['mission\tslots\tdifficulty\tframe\tsamples\tchanges\tbranch\tdecision\tmanifest_sha256']
  for (const [i, [id, level, kind]] of rounds.entries()) {
    const briefs = await wait('briefing')
    const slots = id === 'C03' ? [3, 8] : [1, 2]
    assert.deepEqual(briefs[0].brief, briefs[1].brief)
    assert.deepEqual(briefs.map(b => b.role), [0, 1])
    for (const b of briefs) {
      assert.equal(b.id, id)
      assert.equal(b.attempt, i + 1)
      assert.equal(b.difficulty, i === 0 ? level : 'regular')
      assert.equal(b.easyAvailable, id === 'C01')
      assert.deepEqual(b.slots, slots)
    }
    let round = briefs[0].round
    assert.equal(round, briefs[1].round)
    if (level !== briefs[0].difficulty) {
      guest.send('ready', { round })
      await host.wait('ready', m => m.peer && !m.local)
      host.send('difficulty', { round, difficulty: level })
      const next = await wait('difficulty')
      assert.ok(next.every(m => m.difficulty === level && m.round !== round && m.round === next[0].round))
      round = next[0].round
    }
    console.log('Starting custom', id, level, 'slots', slots.join(','))
    for (const s of sides) { s.events = []; s.send('ready', { round }) }
    const reports = await wait('result')
    assert.deepEqual(reports[0], reports[1])
    if (reports[0].trace === 'unknown') {
      console.log('Unconfirmed result', reports[0].reason, reports[0].frame)
      console.log('Observed records', host.events.filter(e => e.type === 'trigger').map(e =>
        [e.frame, e.role, e.record, e.cursor]))
    }
    assert.equal(reports[0].trace, kind === 'RETRY' ? 'loss' : kind === 'NEXT' ? 'win,record:' + branch : 'win')
    for (const side of sides) {
      const state = side.events.find(m => m.type === 'state' && m.frame === 240)
      assert.ok(state?.state.allies.every(Boolean) && state.players.every(p => p.mobile > 0))
      assert.ok(side.events.some(m => m.type === 'objectives' && m.text === 'Reach the relay.'))
      const triggers = side.events.filter(m => m.type === 'trigger' && m.record === (id === 'C01' ? branch : 1))
      assert.deepEqual([...new Set(triggers.map(t => t.role))].sort(), [0, 1])
    }
    sides.forEach(s => s.send('return'))
    const pair = await wait('complete')
    for (const [n, m] of pair.entries()) {
      assert.equal(m.kind, kind)
      assert.equal(m.next, rounds[i + 1]?.[0])
      assert.ok(sides[n].events.some(t => t.type === 'synced' && t.frame === 240))
    }
    const { frame, samples, events, record } = reports[0]
    console.log('Custom', id, level, kind, 'frame', frame, 'events', events)
    rows.push([id, slots, level, frame, samples, events, record ?? '', kind, pkg.version].join('\t'))
    if (resume && kind === 'NEXT') {
      await Promise.all(sides.map(s => s.close()))
      await enter(true)
    } else if (kind !== 'END') host.send('advance', { round })
  }
  await Promise.all(sides.map(s => s.close()))
  for (const side of sides) {
    const db = new DatabaseSync(join(side.profile, 'Custom', result.campaignSha256, 'campaigns.sqlite3'), { readOnly: true })
    try {
      const history = db.prepare('SELECT mission,difficulty,decision,branch,destination FROM history ORDER BY attempt').all()
      assert.deepEqual(history.map(r => [r.mission, r.difficulty, r.decision]), side === host ? rounds : [])
      if (side === host) {
        const save = db.prepare('SELECT * FROM campaigns').get()
        assert.ok(save.completed && save.mission === last && save.attempt === rounds.length && !save.active)
        const chosen = history.find(h => h.decision === 'NEXT')
        assert.ok(chosen.branch === branch && chosen.destination === last)
      }
    } finally { db.close() }
  }
  if (mode === 'release') writeFileSync(resolve(local, '..', 'evidence', 'package-' + test + '-13515-x86_64.tsv'),
    rows.join('\n') + '\n')
  console.log('PASS live custom folder and ZIP, branch', branch, resume ? 'restarted and swapped sources' :
    'retry and slot switch', 'completed host save')
}

try {
  if (test === 'files') for (const index of [0, 1]) await files(index)
  else if (test === 'compatibility') await compatibility()
  else if (test === 'connection') await connection()
  else if (test === 'upgrade') await upgrade()
  else if (customTest) await custom()
  else await reconnect()
} finally {
  await Promise.allSettled([...active].map(side => side.close()))
  rmSync(work, { recursive: true, force: true, maxRetries: 5 })
}
