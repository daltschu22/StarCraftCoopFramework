// Start the actual worker from two isolated extractions. The desktop uses
// this exact stdin/stdout protocol. Never print room invitations or paths.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { install, waitForPlayer } from './probe.mjs'
import { invitation } from '../runtime/room.mjs'
import { fileDigest } from '../custom/pack.mjs'

const [mode, test = 'files'] = process.argv.slice(2)
const preview = mode === 'preview'
const valuesTest = test === 'values' || test === 'values-resume'
const customTest = valuesTest || ['custom', 'custom-resume', 'hub', 'mod', 'solo', 'solo-story', 'project', 'encounter', 'download'].includes(test)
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
const hdAudit = test === 'project' && process.env.COOP_TEST_HD === '1'
const config = { install, archive, muted: true, width: hdAudit ? 1196 : 736, height: hdAudit ? 764 : 608 }
const active = new Set()
function launch(index, profileName, dir = index === 0 ? pkg.host : pkg.guest, version = pkg.version) {
  const base = join(work, profileName)
  const env = { ...process.env, SB_GAME_BACKGROUND: '1' }
  delete env.COOP_TEST_PROFILE
  if (hdAudit) env.COOP_TEST_PROFILE = base
  else env.LOCALAPPDATA = base
  delete env.NODE_OPTIONS
  delete env.NODE_PATH
  const profile = join(base, preview ? 'StarCraft Co-op Preview' : 'StarCraft Co-op')
  mkdirSync(base, { recursive: true })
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
          if (customTest && ['trigger', 'state', 'synced', 'objectives', 'assets', 'clientData', 'network', 'ready',
            'hosting', 'relay', 'briefing', 'slots', 'gameNetwork', 'playing', 'packProgress'].includes(msg.type)) side.events.push(msg)
          if (msg.type === type && check(msg)) return msg
          if (msg.type === 'failure') throw Error('Worker rejected ' + type + ' on side ' + index +
            (customTest ? ' ' + msg.message : ' ' + (msg.code || 'unknown')))
        }
      } finally { clearTimeout(limit) }
    },
    async home() {
      const m = await side.wait('home')
      assert.ok(existsSync(join(profile, 'Sessions')), 'The launcher must support the isolated audit profile')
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
  assert.equal(first.extendedZoom, false)
  assert.ok(first.missions.every(m => m.easyAvailable === true))
  const extendedZoom = index === 0
  const display = { size: 1280, fps: 60, sounds: false, motion: false, countdown: true }
  const options = index ? { display } : {}
  side.send('preferences', { muted: true, views: false, extendedZoom, ...options })
  side.send('leave')
  const updated = await side.home()
  assert.ok(updated.muted && !updated.views)
  assert.equal(updated.extendedZoom, extendedZoom)
  await side.close()
  side = launch(index, name)
  const restored = await side.home()
  assert.ok(restored.muted && !restored.views && !restored.archive && !restored.install)
  assert.equal(restored.extendedZoom, extendedZoom)
  assert.deepEqual(restored.display, options.display)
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
  assert.deepEqual(stored, { install, archive, muted: true, views, extendedZoom, ...options })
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
  // Exercise a room with different local camera preferences.
  host.send('preferences', { muted: true, views: true, extendedZoom: true })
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

function project(folder, solo, client, scripted = false) {
  // This file normally gets an empty built-in array. A distinct, harmless
  // representation gives the game a known file to read from the snapshot.
  mkdirSync(join(folder, 'assets', 'rez'), { recursive: true })
  writeFileSync(join(folder, 'assets', 'rez', 'badnames.json'), '[ ]\n')
  if (scripted) {
    const example = valuesTest ? 'reserves' : 'dispatch'
    const source = readFileSync(resolve(local, '..', 'custom/scripting/examples', example + '.lua'), 'utf8')
    mkdirSync(join(folder, 'assets/scmod'))
    writeFileSync(join(folder, 'assets/scmod/script.json'), JSON.stringify({ api: 1, source,
      requires: valuesTest ? ['info', 'save'] : undefined }))
  } else if (client) {
    cpSync(resolve(local, '..', 'custom/extensions/example/supply.json'), join(folder, 'assets/supply.json'))
  }
  const rules = {
    resourceBonus: { minerals: 250, gas: 75 },
    units: [{ id: 0, hitPoints: 65, shields: 0, armor: 1, buildTime: 360, minerals: 60, gas: 0 }],
    weapons: [{ id: 0, damage: 9, bonus: 2 }],
  }
  writeFileSync(join(folder, 'mod.json'), JSON.stringify({ format: 1, id: 'live-signal', title: 'Live signal',
    version: '1.0.0', gameBuild: 13515, mode: solo ? 'solo' : 'coop', players: solo ? 1 : 2,
    entry: solo ? 'solo.scx' : 'campaign.json', assets: true, rules, client, campaignValues: valuesTest ? 1 : undefined }))
}

function checkAssets(side, enabled, zip, supply = false, scripted = false) {
  const root = join(side.profile, 'GameLogs')
  const attempt = readdirSync(root).sort().at(-1)
  const path = join(root, attempt, 'logs', 'coop.0.log')
  const native = readFileSync(path, 'utf8')
  assert.equal(side.events.some(e => e.type === 'assets'), enabled, 'asset confirmation')
  assert.equal(native.includes('SC1_MOD_ASSETS ' + (supply ? 2 : 1) + ' files'), enabled, 'asset snapshot')
  assert.equal(native.includes('SC1_MOD_READ rez/badnames.json 4'), enabled, 'actual asset read')
  if (enabled) {
    const report = JSON.parse(execFileSync(join(pkg.kit, 'coop-pack.exe'), ['assets', zip, path], { windowsHide: true }))
    const data = scripted ? 'scmod/script.json' : 'supply.json'
    assert.deepEqual(report.requested, supply ? ['rez/badnames.json', data] : ['rez/badnames.json'])
    if (scripted) {
      assert.equal(native.split('SCMOD_SCRIPT ready api=1').length, 2)
      assert.match(native, /SCMOD_SCRIPT painted [34] commands/)
      assert.doesNotMatch(native, /SCMOD_SCRIPT stopped/)
      if (valuesTest) {
        assert.ok(report.script?.proposalReady)
        assert.ok(!/scenarioSaved|SCRIPT_SAVED|\\?"depot\\?"/.test(native), 'Campaign values leaked into a game log')
      }
    } else if (supply) assert.equal(native.split('Supply drop at frame 96 for P1 (+25)').length, 2)
    assert.deepEqual(report.unobserved, [])
  }
  assert.ok(!existsSync(join(root, attempt, 'settings.json')))
  assert.ok(!existsSync(join(root, attempt, 'assets.pack')))
}

function trustedClient(args) {
  if (!args.length) return
  if (args[0] === '--bundled-lua') {
    assert.equal(args.length, 2)
    const sha256 = args[1]
    assert.match(sha256, /^[a-f0-9]{64}$/)
    const name = 'bin/lua/shieldbattery_64.dll'
    for (const dir of [pkg.host, pkg.guest]) {
      assert.equal(JSON.parse(readFileSync(join(dir, 'build.json')))[name], sha256)
      assert.equal(createHash('sha256').update(readFileSync(join(dir, name))).digest('hex'), sha256)
    }
    return { bundled: true, sha256 }
  }
  const [option, file, sha256] = args
  assert.equal(args.length, 3)
  assert.equal(option, '--trusted-client')
  assert.match(sha256, /^[a-f0-9]{64}$/)
  assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), sha256)
  return { file: resolve(file), sha256 }
}

function permission(pack, trusted) {
  assert.equal(pack.clientApproved, false)
  assert.equal(pack.clientHash, trusted.sha256)
  if (!trusted.bundled) return { pack: pack.clientPack, file: trusted.file, trustSha256: trusted.sha256 }
  assert.equal(pack.bundledLua, true)
  return { pack: pack.clientPack, bundledLua: true }
}

async function approveDownloaded(guest, selected, offer, trusted) {
  assert.equal((await guest.wait('packClient')).client, trusted.sha256)
  assert.equal(selected.clientPack, offer.digest)
  assert.ok(!guest.events.some(m => m.type === 'briefing'))
  guest.send('downloadClient', permission(selected, trusted))
}

async function approve(side, pack, trusted, inputs) {
  if (!pack.clientHash && !trusted) return
  assert.ok(trusted && pack.clientHash === trusted.sha256, 'Supply the separately trusted client and full hash')
  side.send('check', inputs)
  assert.match((await side.wait('failure')).message, /approve/)
  side.send('client', permission(pack, trusted))
  const approved = await side.wait('home')
  assert.ok(approved.clientApproved && approved.clientPack === pack.clientPack)
}

// Smoke-test a trusted, user-provided project in isolated profiles. Do not
// print its title, filenames, logs or invitation. Never take code from a guest.
async function checkProject(example) {
  waitForPlayer()
  assert.ok(process.argv[4], 'Supply a local mod folder or kit ZIP')
  const source = example?.zip ?? resolve(process.argv[4])
  const sharePack = !!example || process.argv[5] === '--download'
  const through = Number(process.env.COOP_TEST_FRAMES ?? (example?.clicks ? 960 : 240))
  assert.ok(Number.isInteger(through) && through >= 240 && through <= 1920 && through % 240 === 0)
  const trusted = example?.trusted ?? trustedClient(process.argv.slice(6))
  const profile = name => example ? join('run-' + example.pause, name) : name
  const sides = [launch(0, profile('Host')), launch(1, profile('Guest'))]
  const [host, guest] = sides
  const inputs = { ...config, archive: '' }
  const packs = await Promise.all(sides.map(async (s, i) => {
    await s.home()
    if (sharePack && i === 1) return
    s.send('select', { file: i && process.argv[5] ? resolve(process.argv[5]) : source })
    const pack = await s.wait('home')
    assert.ok(pack.custom && !pack.solo && pack.modId, 'Select a two-player mod')
    await approve(s, pack, trusted, inputs)
    return pack
  }))
  host.send('host', { ...inputs, ip: '127.0.0.1', mission: 'C01', sharePack })
  guest.send('join', { ...inputs, invite: (await host.wait('hosting')).invite })
  if (sharePack) {
    const offer = await guest.wait('packOffer')
    assert.equal(offer.digest.slice(0, 10), packs[0].packCode)
    assert.equal(offer.client, trusted?.sha256 ?? null)
    const start = Date.now()
    guest.send('download', { pack: offer.digest })
    const received = packs[1] = await guest.wait('downloaded')
    assert.ok(received.packFile.startsWith(join(guest.profile, 'Downloads')))
    const progress = guest.events.filter(e => e.type === 'packProgress')
    assert.equal(progress.at(-1).position, offer.size)
    assert.equal(progress.at(-1).percent, 100)
    assert.equal(await fileDigest(received.packFile), offer.archive)
    if (trusted) await approveDownloaded(guest, received, offer, trusted)
    console.log('Verified guest download', offer.size, 'bytes in', Date.now() - start, 'ms')
  }
  assert.equal(packs[0].multiplayer, packs[1].multiplayer)
  assert.equal(packs[0].packCode, packs[1].packCode)
  console.log('Same pack on both sides', packs[0].packCode, 'assets', packs[0].assetCount)
  const briefs = await Promise.all(sides.map(s => s.wait('briefing')))
  assert.deepEqual(briefs[0].slots, briefs[1].slots)
  assert.deepEqual(briefs[0].brief, briefs[1].brief)
  assert.equal(briefs[0].round, briefs[1].round)
  for (const s of sides) s.send('ready', { round: briefs[0].round })
  console.log('Starting C01 regular, slots', briefs[0].slots.join(','))
  if (example?.clicks) console.log('Click Send 25 gas once in each game before frame', through)
  const samples = await Promise.all(sides.map(s => s.wait('synced', m => m.frame >= through)))
  assert.ok(samples.every(s => s.frame === through))
  for (const s of sides) {
    assert.ok(s.events.some(m => m.type === 'playing'))
    if (packs[0].assetCount) assert.equal(s.events.some(m => m.type === 'assets'), packs[0].clientApi !== 'directory-v1')
  }
  guest.send('leave')
  await host.wait('failure')
  await Promise.all(sides.map(s => s.close()))
  if (packs[0].clientApi === 'directory-v1') {
    console.log('Directory client messages per side', sides.map(s => s.events.filter(m => m.type === 'clientData').length))
  } else if (packs[0].assetCount) {
    const observations = []
    for (const s of sides) {
      const logs = join(s.profile, 'GameLogs')
      const path = join(logs, readdirSync(logs).sort().at(-1), 'logs', 'coop.0.log')
      const audit = JSON.parse(execFileSync(join(pkg.kit, 'coop-pack.exe'), ['assets', source, path],
        { windowsHide: true, maxBuffer: 4 * 1024 * 1024 }))
      assert.ok(audit.ok && audit.opened > 0, 'No asset requests observed in this game')
      if (example) {
        assert.ok(audit.script.ready && audit.script.painted && !audit.script.stopped && audit.script.animated === 1)
        const log = readFileSync(path, 'utf8')
        const notes = [...log.matchAll(/\[INFO\] SCMOD_NOTE frame=(\d+) (Relay interrupted|Guard recovered|Relay acknowledged)\r?$/gm)]
        const frames = Object.fromEntries(notes.map(([, frame, name]) => [name, Number(frame)]))
        assert.equal(frames['Guard recovered'] - frames['Relay interrupted'], example.pause, JSON.stringify(frames))
        assert.ok(frames['Relay acknowledged'] >= frames['Relay interrupted'], 'Map did not observe the script switch')
        const state = s.events.find(e => e.type === 'state' && e.frame === through)
        assert.ok(state)
        if (example.clicks) {
          assert.deepEqual(state.gas, [25, 25])
          assert.deepEqual(audit.script.recentActions.map(a => a.slot).sort(), [1, 2])
        }
        observations.push({ frames, actions: audit.script.recentActions, gas: state.gas })
      }
      console.log(s === host ? 'Host' : 'Guest', 'opened', audit.opened, 'of', audit.total, 'assets by frame', through)
    }
    if (example) {
      assert.deepEqual(observations[0], observations[1])
      console.log('Both players observed', observations[0])
    }
  }
  console.log('PASS both clients synchronized through frame', through)
  console.log('Check later objectives and custom mechanics manually.')
}

// Generate fresh, private C01 test maps. Only the checked-in example and
// the launcher's explicitly selected bundled client are used for this test.
async function relayExample() {
  assert.equal(mode, 'release')
  const clicks = process.argv[6] === '--clicks'
  const trusted = trustedClient(process.argv.slice(4, clicks ? -1 : undefined))
  assert.ok(trusted?.bundled, 'Pass --bundled-lua and the reviewed SHA-256')
  const base = join(work, 'campaign')
  const source = join(work, 'source')
  const lua = join(work, 'relay.lua')
  const kit = pkg.kit ?? JSON.parse(readFileSync(join(local, 'release-kit.json'))).kit
  pkg.kit = kit
  const example = name => join(kit, 'examples', name)
  const run = (...args) => {
    const r = JSON.parse(execFileSync(join(kit, 'coop-pack.exe'), args, { windowsHide: true }))
    assert.ok(r.ok, r.error)
    return r
  }
  execFileSync('python', [join(local, '../custom/test_maps.py'), base, '--live-relay'], { windowsHide: true })
  const project = run('init', base, source)
  mkdirSync(join(source, 'assets/scmod/ui'), { recursive: true })
  cpSync(example('ui/operator.png'), join(source, 'assets/scmod/ui/operator.png'))
  writeFileSync(join(source, 'mod.json'), JSON.stringify({ ...project.mod, assets: true }))
  assert.equal(run('triggers', source).locations[0].name, 'Relay')
  const script = readFileSync(example('relay.lua'), 'utf8')
  const args = ['--lua', lua, '--config', example('relay.json'), '--units', example('relay-field.json'), '--frames', '48']
  for (const pause of [13, 17]) {
    writeFileSync(lua, script.replace('pause = 13', 'pause = ' + pause))
    const plan = run('script', source, ...args, '--dev', join(work, 'dev'))
    assert.equal(plan.mod.client.sha256, trusted.sha256)
    assert.equal(plan.script.notes.find(n => n.text === 'Guard recovered').frame, 8 + pause)
    if (pause === 17) assert.equal(plan.development.copiedBytes, 0)
    const zip = join(work, 'Relay-' + pause + '.zip')
    const built = run('script', source, zip, ...args)
    assert.equal(run('verify', zip, '--sha256', built.archiveSha256).campaignSha256, plan.campaignSha256)
    await checkProject({ zip, pause, trusted, clicks })
  }
}

// Two shipped desktop workers, no game. Only the host starts with the pack.
async function download() {
  const folder = join(work, 'campaign')
  const supply = trustedClient(process.argv.slice(4))
  const opts = { windowsHide: true }
  execFileSync('python', [resolve(local, '..', 'custom', 'test_maps.py'), folder, '--live'], opts)
  project(folder, false, supply && { api: 'snapshot-v1', sha256: supply.sha256 }, !!supply)
  writeFileSync(join(folder, 'assets', 'texture.bin'), Buffer.concat([Buffer.alloc(4), randomBytes(6000000)]))
  writeFileSync(join(folder, 'private.txt'), 'outside the manifest')
  const inputs = { ...config, archive: '' }
  const start = async (name, sharePack = true) => {
    const host = launch(0, 'sending'), guest = launch(1, name)
    await host.wait('home')
    const current = await guest.wait('home')
    host.send('select', { file: folder })
    const pack = await host.wait('home')
    await approve(host, pack, supply, inputs)
    if (current.custom) await approve(guest, current, supply, inputs)
    host.send('host', { ...inputs, ip: '127.0.0.1', mission: 'C01', sharePack })
    guest.send('join', { ...inputs, invite: (await host.wait('hosting')).invite })
    return { host, guest, pack, current, stop: () => Promise.all([host.close(), guest.close()]) }
  }
  const blocked = await start('blocked', false)
  assert.equal((await blocked.host.wait('failure')).code, 'VERSION')
  await blocked.stop()
  const aborted = await start('abort')
  const declined = await aborted.guest.wait('packOffer')
  assert.equal(declined.digest.slice(0, 10), aborted.pack.packCode)
  assert.ok(!existsSync(join(aborted.guest.profile, 'Downloads')))
  aborted.guest.send('leave')
  assert.ok(!(await aborted.guest.home()).custom)
  await aborted.stop()
  const partial = await start('recipient')
  const offered = await partial.guest.wait('packOffer')
  partial.guest.send('download', { pack: offered.digest })
  await partial.guest.wait('packProgress', m => m.percent >= 20 && m.percent < 100)
  partial.guest.send('leave')
  assert.ok(!(await partial.guest.home()).custom)
  assert.ok(!existsSync(join(partial.guest.profile, 'Downloads')))
  assert.ok(!readdirSync(join(partial.guest.profile, 'Sessions'), { recursive: true }).some(p => p.endsWith('campaign.zip')))
  await partial.stop()
  const { host, guest, pack, stop } = await start('recipient')
  const offer = await guest.wait('packOffer')
  assert.equal(offer.script, !!supply)
  assert.equal(offer.client, supply?.sha256 ?? null)
  assert.ok(offer.size > 6000000)
  guest.send('download', { pack: offer.digest })
  await guest.wait('packProgress', m => m.percent > 0 && m.percent < 100)
  const selected = await guest.wait('downloaded')
  assert.equal(selected.multiplayer, pack.multiplayer)
  assert.equal(selected.packCode, pack.packCode)
  assert.ok(selected.packFile.startsWith(join(guest.profile, 'Downloads')))
  const check = JSON.parse(execFileSync(join(pkg.kit, 'coop-pack.exe'), ['verify', selected.packFile, '--sha256', offer.archive], opts))
  assert.ok(check.ok && check.campaignSha256 === offer.digest)
  const entries = execFileSync('tar.exe', ['-tf', selected.packFile], { ...opts, encoding: 'utf8' })
  assert.ok(!/private\.txt|\.(?:dll|exe|sqlite3)$/im.test(entries))
  assert.ok(entries.includes('texture.bin'))
  if (supply) await approveDownloaded(guest, selected, offer, supply)
  const briefs = await Promise.all([host.wait('briefing'), guest.wait('briefing')])
  assert.equal(briefs[0].round, briefs[1].round)
  assert.deepEqual(briefs[0].brief, briefs[1].brief)
  await stop()
  const again = await start('recipient', false)
  assert.equal(again.current.packFile, selected.packFile)
  await Promise.all([again.host.wait('briefing'), again.guest.wait('briefing')])
  await again.stop()
  console.log('PASS opt-out, decline, cancel, clean retry, declared assets only, verified briefing and cached rejoin')

  // A changed pack must prompt again. Neither decline nor upgrade can
  // overwrite a known-good ZIP, even when the author reuses the same path.
  const manifest = join(folder, 'mod.json')
  const mod = JSON.parse(readFileSync(manifest))
  writeFileSync(manifest, JSON.stringify({ ...mod, version: '1.1.0' }))
  const changed = await start('recipient')
  const next = await changed.guest.wait('packOffer')
  assert.notEqual(next.digest, offer.digest)
  assert.equal(next.digest.slice(0, 10), changed.pack.packCode)
  changed.guest.send('leave')
  assert.equal((await changed.guest.wait('home')).packFile, selected.packFile)
  await changed.stop()
  const update = await start('recipient')
  assert.equal(update.current.packFile, selected.packFile)
  const replacement = await update.guest.wait('packOffer')
  assert.equal(replacement.digest, next.digest)
  update.guest.send('download', { pack: replacement.digest })
  const received = await update.guest.wait('downloaded')
  assert.equal(received.packCode, update.pack.packCode)
  assert.notEqual(received.packFile, selected.packFile)
  assert.equal(await fileDigest(received.packFile), replacement.archive)
  assert.equal(await fileDigest(selected.packFile), offer.archive)
  if (supply) await approveDownloaded(update.guest, received, replacement, supply)
  const pair = await Promise.all([update.host.wait('briefing'), update.guest.wait('briefing')])
  assert.deepEqual(pair[0].brief, pair[1].brief)
  await update.stop()
  const latest = await start('recipient', false)
  assert.equal(latest.current.packFile, received.packFile)
  await Promise.all([latest.host.wait('briefing'), latest.guest.wait('briefing')])
  await latest.stop()
  console.log('PASS pack change, fresh consent, both ZIPs preserved and new selection restored')
}

async function soloStory() {
  waitForPlayer()
  const source = join(work, 'campaign')
  const opts = { windowsHide: true, encoding: 'utf8' }
  const trusted = trustedClient(process.argv.slice(4))
  assert.ok(trusted?.bundled, 'Use the reviewed bundled client and the matching Map Kit.')
  execFileSync('python', [resolve(local, '..', 'custom', 'test_maps.py'), source, '--solo-story'], opts)
  const script = join(work, 'story.lua')
  const capabilities = join(work, 'story.json')
  writeFileSync(script, `return function(f, g)
    if f == 24 then g.save("visits", (g.saved("visits") or 0) + 1) end
  end`)
  writeFileSync(capabilities, JSON.stringify({ requires: ['save'] }))
  function build(name) {
    const zip = join(work, name + '.zip')
    const info = JSON.parse(execFileSync(join(pkg.kit, 'coop-pack.exe'), ['script', source, zip,
      '--lua', script, '--config', capabilities, '--frames', '96'], opts))
    assert.equal(info.mod.client.sha256, trusted.sha256)
    return { zip, hash: info.campaignSha256 }
  }
  const pack = build('first')
  let side = launch(0, 'Story')
  const inputs = { ...config, archive: '' }
  await side.home()
  side.send('select', { file: pack.zip })
  let home = await side.wait('home')
  assert.ok(home.soloCampaign && !home.campaigns.length && home.hubs)
  await approve(side, home, trusted, inputs)
  let campaign
  async function play(difficulty, slot, destination, retry = false) {
    waitForPlayer()
    side.send('solo', { ...inputs, campaign, difficulty })
    assert.deepEqual((await side.wait('playing')).slots, [slot])
    const result = await side.wait('soloResult')
    assert.equal(result.result, retry ? 2 : 3)
    assert.equal(result.kind, retry ? 'RETRY' : destination ? 'NEXT' : 'END')
    assert.equal(result.next, retry ? undefined : destination)
    side.send('return')
    home = await side.wait('home')
    assert.equal(home.campaigns.length, destination ? 1 : 0)
    if (destination) {
      assert.equal(home.campaigns[0].mission, destination)
      assert.equal(home.campaigns[0].difficulty, retry ? difficulty : 'regular')
      if (destination === 'C01') assert.match(home.campaigns[0].objectives, /^Still required: West\b/i)
      campaign = home.campaigns[0].id
    }
    console.log('PASS solo', difficulty, 'P' + slot, result.kind, destination ?? '')
  }
  await play('easy', 3, 'C03')
  await play('regular', 2, 'C01')
  await side.close()
  const manifest = join(source, 'campaign.json')
  const story = JSON.parse(readFileSync(manifest))
  story.save.from = [pack.hash]
  writeFileSync(manifest, JSON.stringify(story))
  const update = build('updated')
  side = launch(0, 'Story')
  assert.equal((await side.wait('home')).campaigns[0].id, campaign)
  side.send('select', { file: update.zip })
  home = await side.wait('home')
  const [preview] = home.migrations
  assert.equal(preview.id, campaign)
  assert.equal(home.campaigns.length, 0)
  await approve(side, home, trusted, inputs)
  side.send('migrate', { pack: update.hash, source: pack.hash, id: campaign, revision: preview.revision })
  home = await side.wait('home')
  assert.ok(home.selected && home.selected !== campaign)
  campaign = home.selected
  await play('regular', 3, 'C02')
  await play('easy', 1, 'C02', true)
  await play('regular', 1)
  assert.ok(!existsSync(join(side.profile, 'Custom')))
  for (const [file, count] of [[pack, 2], [update, 4]]) {
    const db = new DatabaseSync(join(side.profile, 'Solo', file.hash, 'campaigns.sqlite3'), { readOnly: true })
    try {
      assert.equal(JSON.parse(db.prepare('SELECT snapshot FROM campaign_values').get().snapshot).visits, count)
    } finally { db.close() }
  }
  await side.close()
  console.log('PASS solo branch markers, update, preserved original, completion and Lua choices')
}

async function solo() {
  waitForPlayer()
  const folder = join(work, 'campaign')
  const options = { windowsHide: true, encoding: 'utf8' }
  execFileSync('python', [resolve(local, '..', 'custom', 'test_maps.py'), folder, '--live'], options)
  project(folder, true)
  const zip = join(work, 'pilot.zip')
  const info = JSON.parse(execFileSync(join(pkg.kit, 'coop-pack.exe'), ['pack', folder, zip], options))
  assert.deepEqual(info.missions[0].variants[0].players, [3])
  const side = launch(0, 'Pilot')
  await side.home()
  // Seed an interrupted Easy attempt in this disposable reference profile.
  // Switching to solo must not complete, retry, replace or erase it.
  const { NativeStore } = await import(pathToFileURL(join(pkg.host, 'runtime', 'native.mjs')))
  const store = new NativeStore(join(pkg.host, 'bin', 'coop-desktop.exe'), side.profile)
  const pending = store.start(store.create('T02'), randomUUID(), 'easy')
  store.settle(pending, { kind: 'HOLD' })
  const saved = store.current(pending.id)
  side.send('leave')
  const initial = await side.home()
  assert.equal(initial.campaigns[0].mission, 'T02')
  assert.equal(initial.campaigns[0].difficulty, 'easy')
  const inputs = { ...config, archive: '' }
  for (const [i, file] of [zip, join(folder, 'solo.scx')].entries()) {
    side.events = []
    side.send('select', { file })
    const state = await side.wait('home')
    assert.ok(state.solo && !state.interfaces.length && !state.campaigns.length)
    assert.deepEqual(state.missions[0].slots, [3])
    side.send('solo', inputs)
    const playing = await side.wait('playing')
    assert.deepEqual(playing.slots, [3])
    if (!i) {
      const end = await side.wait('soloResult')
      assert.equal(end.result, 3)
      side.send('return')
    } else side.send('leave')
    assert.ok((await side.wait('home')).solo)
    assert.ok(!side.events.some(m => ['relay', 'hosting', 'ready', 'network', 'briefing', 'slots', 'synced'].includes(m.type)))
    assert.deepEqual(readdirSync(join(side.profile, 'Sessions')), [])
    checkAssets(side, !i, zip)
    console.log('PASS solo P3 vs P6', i ? 'plain map, asset isolation and cancellation' : 'mod, in-game asset read and victory')
  }
  assert.ok(!existsSync(join(side.profile, 'Custom')))
  side.send('select', { file: '' })
  const home = await side.home()
  assert.deepEqual(home.campaigns, initial.campaigns)
  assert.deepEqual(store.current(pending.id), saved)
  store.close()
  assert.equal(home.muted, initial.muted)
  await side.close()
  assert.equal(readdirSync(join(side.profile, 'GameLogs')).length, 2)
  console.log('PASS solo returns to T02 Easy with the same player, attempt and settings')
}

// Run real game processes via both desktop workers. A folder and its
// independently packed ZIP must share the same campaign and save identity.
async function custom() {
  waitForPlayer()
  const hub = test === 'hub'
  const resume = test === 'custom-resume' || test === 'values-resume'
  const branch = resume ? 2 : 3
  const last = resume ? 'C02' : 'C03'
  const rounds = [['C01', 'easy', 'NEXT'], [last, 'regular', 'END']]
  if (hub) rounds.splice(1, 0, ['C02', 'regular', 'NEXT'], ['C01', 'regular', 'NEXT'])
  else if (!resume || valuesTest) rounds.unshift(['C01', 'regular', 'RETRY'])
  const folder = join(work, 'campaign')
  const zip = join(work, 'Live signal.zip')
  assert.ok(pkg.kit, 'Prepare the map kit with the player downloads first')
  const options = { windowsHide: true, encoding: 'utf8' }
  execFileSync('python', [resolve(local, '..', 'custom', 'test_maps.py'), folder, hub ? '--live-hub' : resume ? '--live-left' : '--live'], options)
  const mod = test === 'mod' || valuesTest
  const scripted = valuesTest || mod && process.argv[4] === '--lua'
  const supply = mod && trustedClient(process.argv.slice(scripted && !valuesTest ? 5 : 4))
  assert.ok(!scripted || supply, 'The Lua fixture requires an explicitly trusted script client')
  if (mod) project(folder, false, supply && { api: 'snapshot-v1', sha256: supply.sha256 }, scripted)
  const result = JSON.parse(execFileSync(join(pkg.kit, 'coop-pack.exe'), ['pack', folder, zip], options))
  assert.ok(result.ok && /^[a-f0-9]{64}$/.test(result.campaignSha256))
  assert.deepEqual(result.missions[0].branches, { 2: 'C02', 3: 'C03' })
  let sides, host, guest, code, downloaded
  const wait = type => Promise.all(sides.map(side => side.wait(type)))
  const inputs = { ...config, archive: '' }
  async function enter(reopen) {
    host = launch(0, 'Host')
    guest = launch(1, 'Guest')
    sides = [host, guest]
    const packs = await Promise.all(sides.map(async (side, i) => {
      const initial = await side.wait('home')
      assert.equal(initial.custom, reopen)
      if (valuesTest && i === 1 && !reopen) return
      // On restart, verify automatic recovery and then swap the ZIP and
      // folder. Save identity must follow pack contents across both forms.
      const sources = [folder, zip]
      const paths = [join(folder, mod ? 'mod.json' : 'campaign.json'), zip]
      if (reopen) assert.equal(initial.packFile, i === 1 && downloaded ? downloaded : paths[i])
      const source = reopen ? 1 - i : i
      side.send('select', { file: sources[source] })
      const pack = await side.wait('home')
      assert.equal(pack.packFile, paths[source])
      assert.ok(pack.custom && pack.missions.length === 3 && pack.packCode === result.campaignSha256.slice(0, 10))
      if (valuesTest) assert.equal(pack.campaignValues, true)
      assert.deepEqual(pack.missions.map(m => m.easyAvailable), [true, false, false])
      assert.deepEqual(pack.campaigns, initial.campaigns)
      assert.equal(pack.campaigns.length, reopen && !i ? 1 : 0)
      await approve(side, pack, supply, inputs)
      side.send('check', inputs)
      assert.equal((await side.wait('checked')).maps, 3)
      return pack
    }))
    code ??= packs[0].multiplayer
    const saved = packs[0].campaigns[0]
    if (reopen) assert.ok(saved.mission === (hub ? 'C01' : last) &&
      saved.attempt === (hub ? 2 : rounds.length - 1) && saved.difficulty === 'regular')
    const selection = reopen ? { campaign: saved.id } : { mission: 'C01', difficulty: rounds[0][1] }
    host.send('host', { ...inputs, ip: '127.0.0.1', ...selection, sharePack: valuesTest && !reopen })
    guest.send('join', { ...inputs, invite: (await host.wait('hosting')).invite })
    if (valuesTest && !reopen) {
      const offer = await guest.wait('packOffer')
      assert.ok(offer.script && offer.client === supply.sha256 && offer.digest === result.campaignSha256)
      guest.send('download', { pack: offer.digest })
      packs[1] = await guest.wait('downloaded')
      downloaded = packs[1].packFile
      assert.ok(downloaded.startsWith(join(guest.profile, 'Downloads')))
      await approveDownloaded(guest, packs[1], offer, supply)
    }
    assert.ok(packs.every(p => p.multiplayer === code))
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
    if (hub && id === 'C01') assert.match(briefs[0].brief.objectives, i ? /^Still required: Right\b/i : /^Still required: Left, Right\b/i)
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
    const marker = hub && i === 0 ? 2 : branch
    assert.equal(reports[0].trace, kind === 'RETRY' ? 'loss' : id === 'C01' ? 'win,record:' + marker : 'win')
    for (const side of sides) {
      const state = side.events.find(m => m.type === 'state' && m.frame === 240)
      assert.ok(state?.state.allies.every(Boolean) && state.players.every(p => p.mobile > 0))
      if (hub) assert.deepEqual(state.minerals, id === 'C02' ? [91, 91] : [0, 0])
      if (mod) {
        const reserve = id === 'C01' ? 250 : 275
        assert.deepEqual(state.minerals, valuesTest ? [reserve, reserve] : [supply && slots[0] === 1 ? 275 : 250, 250])
        assert.deepEqual(state.gas, [75, 75])
      }
      assert.ok(side.events.some(m => m.type === 'objectives' && m.text === 'Reach the relay.'))
      // The losing Regular variant always visits the right-hand marker.
      // Only the Easy victory uses the selected destination in this test.
      const expectedRecord = kind === 'RETRY' ? 3 : id === 'C01' ? marker : 1
      const triggers = side.events.filter(m => m.type === 'trigger' && m.record === expectedRecord)
      assert.deepEqual([...new Set(triggers.map(t => t.role))].sort(), [0, 1])
    }
    sides.forEach(s => s.send('return'))
    const pair = await wait('complete')
    for (const [n, m] of pair.entries()) {
      assert.equal(m.kind, kind)
      if (valuesTest) {
        assert.ok(!('proposal' in m.report))
        const db = new DatabaseSync(join(sides[n].profile, 'Custom', result.campaignSha256, 'campaigns.sqlite3'),
          { readOnly: true })
        try {
          const snapshots = db.prepare('SELECT snapshot FROM campaign_values').all().map(r => JSON.parse(r.snapshot))
          assert.deepEqual(snapshots, n || kind === 'RETRY' ? [] : [
            { depot: 'North', open: kind === 'NEXT', stock: kind === 'NEXT' ? 25 : 0 },
          ])
        } finally { db.close() }
      }
      assert.equal(m.next, rounds[i + 1]?.[0])
      assert.ok(sides[n].events.some(t => t.type === 'synced' && t.frame === 240))
      checkAssets(sides[n], mod, zip, !!supply, scripted)
    }
    const { frame, samples, events, record } = reports[0]
    console.log('Custom', id, level, kind, 'frame', frame, 'events', events)
    rows.push([id, slots, level, frame, samples, events, record ?? '', kind, pkg.version].join('\t'))
    if ((resume && kind === 'NEXT') || (hub && i === 1)) {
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
        if (hub) assert.deepEqual(history.map(h => h.branch), [2, null, 3, null])
        const chosen = history.find(h => h.destination === last && h.decision === 'NEXT')
        assert.ok(chosen.branch === branch && chosen.destination === last)
      }
    } finally { db.close() }
  }
  if (hub) return console.log('PASS co-op hub, both routes, mission bonus, restart, slot change and completion')
  if (mode === 'release' && !mod) writeFileSync(resolve(local, '..', 'evidence', 'package-' + test + '-13515-x86_64.tsv'),
    rows.join('\n') + '\n')
  console.log('PASS live custom folder and ZIP, branch', branch, resume ? 'restarted and swapped sources' :
    'retry and slot switch', 'completed host save')
  if (valuesTest) console.log('PASS guest download, discarded defeat, two-player reserves and atomic host-only campaign values')
}

try {
  if (test === 'files') for (const index of [0, 1]) await files(index)
  else if (test === 'compatibility') await compatibility()
  else if (test === 'connection') await connection()
  else if (test === 'upgrade') await upgrade()
  else if (test === 'solo') await solo()
  else if (test === 'solo-story') await soloStory()
  else if (test === 'download') await download()
  else if (test === 'project') await checkProject()
  else if (test === 'encounter') await relayExample()
  else if (customTest) await custom()
  else await reconnect()
} finally {
  await Promise.allSettled([...active].map(side => side.close()))
  if (process.env.COOP_KEEP_AUDIT !== '1') rmSync(work, { recursive: true, force: true, maxRetries: 5 })
}
