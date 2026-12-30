// Two independent, disposable installations. Only this development harness
// can substitute a diagnostic mission. The launcher always checks the catalog.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { dependency, install, launcher, verifyBuild, waitForPlayer } from './probe.mjs'
import { bridge, maps } from './results.mjs'
import { guestLink } from './guest-link.mjs'
import { roomProgress } from './room-progress.mjs'
import { pairedLaunches } from './room-launch.mjs'

const root = resolve(import.meta.dirname, '..')
const local = join(root, 'local')
const plans = {
  briefing: [['T02', null, 'BRIEF']],
  hostPack: [['P10', null, 'BRIEF']],
  guestPack: [['P10', null, 'BRIEF']],
  bothViews: [['P10', null, 'BRIEF']],
  difficulty: [['P10', null, 'BRIEF']],
  opening: [['T02', null, 'HOLD']],
  p10: [['P10', null, 'HOLD']],
  p07: [['P07', null, 'HOLD']],
  bp02: [['BP02', null, 'HOLD']],
  landing: [['BT06', 'story-loss', 'RETRY'], ['BT06', 'story-ferry', 'BT07'], ['BT07', null, 'HOLD']],
  medics: [['BT08', 'story-medics', 'END']],
  ambush: [['BP02', 'story-wave-20', 'BP03'], ['BP03', null, 'HOLD']],
  retreat: [['P07', 'story-stagger', 'HOLD'], ['P07', 'story-retreat', 'P08'], ['P08', null, 'HOLD']],
  bz02: [['BZ02', null, 'HOLD']],
  emitter: [['BZ02', 'story-carrier', 'HOLD'], ['BZ02', 'story-together', 'BZ03'], ['BZ03', null, 'HOLD']],
  recovery: [['T02', 'loss', 'RETRY'], ['T02', 'rescue-second', 'T03'], ['T03', null, 'HOLD']],
  staggered: [['T02', 'loss', 'RETRY'], ['T02', 'rescue-first', 'T03'], ['T03', null, 'HOLD']],
  latency: [['T02', 'rescue-second', 'T03'], ['T03', null, 'HOLD']],
  conflict: [['P10', 'overlap', 'HOLD'], ['P10', 'shared-start', 'END']],
  g: [['BZ03', 'BZ04g', 'BZ04g'], ['BZ04g', null, 'HOLD']],
  h: [['BZ03', 'BZ04h', 'BZ04h'], ['BZ04h', null, 'HOLD']],
  five: [['BZ03', 'BZ04u', 'BZ04u'], ['BZ04u', null, 'HOLD']],
  contested: [['BZ03', 'contested', 'BZ04d'], ['BZ04d', null, 'HOLD']],
  simultaneous: [['BT04', 'both', 'BT05a'], ['BT05a', null, 'HOLD']],
  staggeredTargets: [['BT04', 'silos-first', 'BT05a'], ['BT05a', null, 'HOLD']],
  labs: [['BT04', 'labs', 'BT05a'], ['BT05a', null, 'HOLD']],
  silos: [['BT04', 'silos', 'BT05b'], ['BT05b', null, 'HOLD']],
  bonus: [['BZ09', 'bonus', 'BZbonus'], ['BZbonus', 'win', 'BZ10'], ['BZ10', null, 'HOLD']],
  finale: [['BZ09', 'finale', 'BZ10'], ['BZ10', null, 'HOLD']],
  end: [['T10', 'win', 'END']],
}
// Easy always includes the six compatibility changes. Omit just the
// deliberately broken pack controls. Keep retries and real follow-ups.
const easyPlans = Object.fromEntries(['ambush', 'conflict', 'emitter', 'landing', 'medics', 'retreat']
  .map(key => ['easy-' + key, plans[key].filter(([, test, result]) => !test || result !== 'HOLD')]))
const [name = 'briefing', arch = 'x86_64', ...packages] = process.argv.slice(2)
if (name === '--list' || name === '--list-easy') {
  console.log(Object.keys(name === '--list' ? plans : easyPlans).join('\n'))
  process.exit(0)
}
const easyReplay = Object.hasOwn(easyPlans, name)
assert.ok((easyReplay || Object.hasOwn(plans, name)) && ['x86_64', 'x86'].includes(arch))
assert.ok(!packages.length || (packages.length === 2 && resolve(packages[0]) !== resolve(packages[1]) && arch === 'x86_64'))
const plan = easyReplay ? easyPlans[name] : plans[name]

// Check the actual campaign records delivered to each launcher. The
// injected steps have no record in the catalog and cannot satisfy a cue.
function easyCues(id, info) {
  const sequences = info.map(i => i.triggers.filter(t => t.frame <= i.result.frame))
  assert.deepEqual(sequences[0], sequences[1])
  const cues = sequences[0]
  assert.equal(cues.length, info[0].result.events)
  const both = (n, cursor = 64) => [0, 1].map(role => {
    const t = cues.find(t => t.role === role && t.record === n && t.cursor >= cursor)
    assert.ok(t, id + ' missing trigger ' + n + ' on role ' + role)
    return t.frame
  })
  if (id === 'P07' || id === 'P10') {
    const [a, b] = id === 'P07' ? both(5, 15) : both(6, 10)
    assert.equal(a, b, 'Final speeches started apart')
    if (id === 'P10') {
      assert.deepEqual(info[0].sample.state.objectives, [34, 34])
      const [x, y] = both(2, 2)
      assert.equal(x, y, 'Intro started apart')
    } else both(7)
  } else if (id === 'BP02') {
    both(34)
    for (const [role, record] of [[0, 24], [1, 41]]) {
      assert.ok(cues.some(t => t.role === role && t.record === record && t.cursor === 64))
    }
  } else if (id === 'BT06') {
    assert.ok(both(23).every(f => f >= 15 * 16 && f <= 25 * 16), 'Landing failed to arm defeat')
  } else if (id === 'BT08') {
    assert.ok(!cues.some(t => t.record === 29 || t.record === 30), 'Unexpected surrender')
    assert.ok(both(75, 0).every(f => info[0].result.frame >= f + 3 * 16), 'Short evacuation')
  } else if (id === 'BZ02') {
    for (const record of [36, 39, 40, 41, 45, 70, 71, 72, 74, 77, 78, 80]) {
      assert.ok(cues.some(t => t.record === record && t.cursor === 64), 'Missing rescue ' + record)
    }
  } else throw Error('Unexpected Easy correction ' + id)
  return [0, 1].map(role => cues.filter(t => t.role === role).length)
}

async function side(index) {
  const base = packages.length ? resolve(packages[index]) : root
  const load = file => import(pathToFileURL(join(base, 'runtime', file + '.mjs')))
  const { verifyPlayerBuild, localRuntime, sessionOptions, verifyInputs } = await load('launcher')
  const { CampaignStore } = await load('checkpoint')
  const { Session } = await load('session')
  const { gameSetup, roles, sha256, playableDigest } = await load('mission')
  const { play } = await load('game')
  const { probeRelay } = await load('network')
  const archive = join(local, 'CoopCampaign_v1.2.3.35.zip')
  await verifyInputs(install, archive)
  let runtime, version, multiplayer
  if (packages.length) {
    const build = await verifyPlayerBuild()
    version = build.version
    multiplayer = build.multiplayer
    runtime = localRuntime()
  } else {
    const client = await launcher()
    const protocol = await dependency('ws', '8.22.0')
    const reader = await dependency('@shieldbattery/broodmap', '0.3.0')
    const dllPath = verifyBuild(arch).dllPath
    version = sha256(readFileSync(dllPath))
    multiplayer = version
    runtime = { client, reader, protocol, dllPath,
      planner: join(root, 'route', 'target', 'release', 'sc1-coop-route.exe'),
      relay: join(root, 'relay', 'target', 'x86_64-pc-windows-msvc', 'release', 'coop-loopback.exe'),
      helper: join(local, 'runtime', 'bin', 'coop-map.exe') }
  }
  return { runtime, version, multiplayer, Session, CampaignStore, gameSetup, roles, play, sessionOptions, archive, playableDigest, probeRelay }
}

async function audit() {
  const briefingOnly = plan[0][2] === 'BRIEF'
  if (!briefingOnly) waitForPlayer()
  const sides = [await side(0), await side(1)]
  const start = pairedLaunches()
  assert.equal(sides[0].multiplayer, sides[1].multiplayer)
  const dir = mkdtempSync(join(local, 'room-'))
  const rows = []
  const fresh = () => ({ brief: null, playing: false, synced: -1, sample: null, result: null, decision: null,
    triggers: [], checks: [] })
  let current = 0, info = [fresh(), fresh()], fixtures
  const peers = [], stores = [], work = [], links = []
  const levels = ['regular', 'easy', 'regular', 'easy']
  // Change the retry in one room and the next mission in another.
  // Check the inherited setting before switching either briefing.
  const changeAt = easyReplay ? 0 : { recovery: 1, staggered: 2 }[name]
  const plannedLevel = i => changeAt !== undefined && i >= changeAt ? 'easy' : 'regular'
  const revisions = []
  const job = Promise.withResolvers()
  let stopping = false, timer, deferredReady, deferredExit
  function fail(error) { if (!stopping) job.reject(error) }
  function deadline() {
    clearTimeout(timer)
    timer = setTimeout(() => {
      const [id, test] = plan[current]
      fail(Error('Timed out at ' + id + ' ' + (test || 'opening') + '. ' + roomProgress(id, info, peers, fixtures)))
    }, 420000)
  }
  function next() {
    clearTimeout(deferredReady)
    clearTimeout(deferredExit)
    ++current
    fixtures = undefined
    info = [fresh(), fresh()]
    deadline()
  }
  function checkDifficulty(index, type, data) {
    if (type === 'ready' && data.peer && !data.local) {
      const turn = revisions.length
      assert.equal(index, (turn - 1) % 2)
      assert.ok(peers.every(p => p.phase === 'briefing' && p.attempt === 1))
      peers[0].changeDifficulty(revisions.at(-1), levels[turn])
      return
    }
    if (type !== 'briefing' && type !== 'difficulty') return
    info[index].revision = data.round
    if (!info.every(i => i.revision === data.round)) return
    const turn = revisions.length
    assert.ok(!revisions.includes(data.round))
    assert.equal(data.difficulty, levels[turn])
    for (const [i, p] of peers.entries()) {
      assert.equal(p.id, 'P10')
      assert.equal(p.difficulty, levels[turn])
      assert.equal(p.round, data.round)
      assert.equal(p.phase, 'briefing')
      assert.ok(!p.isReady && !p.otherReady)
      assert.equal(p.loaded.digest, sides[i].playableDigest(p.id, true, levels[turn]))
      assert.equal(p.loaded.briefHash, peers[0].loaded.briefHash)
      assert.equal(p.loaded.views, true)
    }
    assert.equal(stores[0].list()[0].attempt, 0)
    console.log('PASS P10', data.difficulty, 'with story cameras, both ready checks clear')
    if (turn === levels.length - 1) return job.resolve()
    if (turn === 0) {
      // Guest requests and unsupported settings cannot change the host's selection.
      peers[1].changeDifficulty(data.round, 'easy')
      peers[0].changeDifficulty(data.round, 'invalid')
    } else {
      peers[0].ready(revisions.at(-1))
      // A delayed guest vote from the earlier copy must be harmless even
      // if the host has since returned to that same difficulty.
      peers[1].send('ready', { round: revisions[0], map: peers[1].variants.get('regular').digest,
        difficulty: 'regular', brief: peers[1].loaded.briefHash, slots: sides[1].roles('P10') })
    }
    revisions.push(data.round)
    peers[1 - (turn % 2)].ready(data.round)
  }
  function observe(index, type, data) {
    if (stopping) return
    try {
      const [id, test, expected] = plan[current]
      const item = info[index]
      const { roles } = sides[index]
      if (type === 'failure') throw Error('Client ' + index + ' ' + data.message)
      if (type === 'hosting') peers[1].join(data.invite).catch(fail)
      if (type === 'verified') {
        assert.equal(data.room, name === 'recovery', 'Unexpected game path')
        item.checks.push(data.start)
      }
      if (type === 'starting') assert.deepEqual(item.checks, [false, true], 'Both relay checks must precede launch')
      if (name === 'difficulty') return checkDifficulty(index, type, data)
      if (type === 'difficulty') {
        assert.equal(current, changeAt)
        assert.equal(data.difficulty, 'easy')
        assert.notEqual(data.round, item.brief.round)
        item.revision = data.round
        if (!info.every(i => i.revision === data.round)) return
      }
      if (type === 'briefing') {
        assert.deepEqual(item.checks, [false], 'Network check must finish before the briefing')
        assert.equal(data.id, id)
        assert.equal(data.difficulty, current ? plannedLevel(current - 1) : 'regular')
        assert.equal(data.views, ['Z04', 'P01', 'P10', 'BP01', 'BP04'].includes(id) &&
          !['hostPack', 'guestPack'].includes(name))
        assert.equal(data.attempt, current + 1)
        assert.deepEqual(data.slots, roles(id))
        assert.ok(data.brief.objectives && data.brief.cues.length)
        item.brief = data
        if (!info.every(i => i.brief)) return
        assert.deepEqual(info[0].brief.brief, info[1].brief.brief)
        assert.notEqual(info[0].brief.folder, info[1].brief.folder)
        console.log(id, 'two verified briefings, slots', roles(id).join(','))
        if (expected === 'BRIEF') {
          assert.equal(peers[0].loaded.briefHash, peers[1].loaded.briefHash)
          for (const [i, p] of peers.entries()) {
            assert.equal(p.loaded.digest, sides[i].playableDigest(id, data.views, data.difficulty))
            assert.equal(p.loaded.views, data.views)
            assert.ok(!p.isReady && !p.otherReady)
          }
          return job.resolve()
        }
        if (plannedLevel(current) !== data.difficulty) {
          peers[0].changeDifficulty(data.round, plannedLevel(current))
          return
        }
      }
      if (type === 'briefing' || type === 'difficulty') {
        for (const [i, p] of peers.entries()) {
          assert.equal(p.difficulty, plannedLevel(current))
          assert.equal(p.loaded.digest, sides[i].playableDigest(id, p.loaded.views, p.difficulty))
        }
        if (test) {
          const folder = mkdtempSync(join(local, 'pair-'))
          work.push(folder)
          fixtures = [0, 1].map(i => JSON.parse(execFileSync('python',
            [join(root, 'windows', 'fixture.py'), id, test, join(folder, 'client' + i),
              ...(plannedLevel(current) === 'easy' ? ['--easy-source', peers[i].loaded.file] : [])],
            { windowsHide: true, encoding: 'utf8' })))
          assert.equal(fixtures[0].sha256, fixtures[1].sha256)
          assert.ok(fixtures.every(f => f.source === maps.get(id).map_sha256 && f.source !== f.sha256))
        }
        if (name === 'staggered') {
          const early = current % 2
          peers[early].ready(data.round)
          deferredReady = setTimeout(() => {
            if (stopping) return
            if (stores[0].list()[0].attempt !== current || info.some(i => i.playing)) {
              return fail(Error('The game started without the other player'))
            }
            peers[1 - early].ready(data.round)
          }, 3500)
        } else peers.forEach(p => p.ready(data.round))
      }
      if (type === 'objectives') {
        assert.ok(data.text?.length)
        item.objective = data
      }
      if (type === 'playing') {
        assert.deepEqual(data.slots, roles(id))
        item.playing = true
        if (info.every(s => s.playing)) console.log(id, 'both games running')
      }
      if (type === 'state' && data.frame === 240) {
        assert.equal(data.players?.length, 2, id + ' client ' + index + ' missing players at frame 240')
        const { allies, vision, force } = data.state
        assert.ok(allies.length === 2 && allies.every(Boolean),
          id + ' client ' + index + ' at frame 240 ' + JSON.stringify({ slots: roles(id), allies, vision, force }))
        const brief = item.brief.brief
        const goal = brief.updates[data.state.objectives[index]]
        const partner = brief.updates[data.state.objectives[1 - index]]
        assert.equal(item.objective?.text, goal || partner || brief.objectives)
        assert.equal(item.objective.partner, goal && partner !== goal ? partner : undefined)
        item.sample = data
      }
      if (type === 'synced') item.synced = data.frame
      if (easyReplay && type === 'trigger') item.triggers.push(data)
      if (!test && expected === 'HOLD' && info.every(i => i.playing && i.synced >= 240 && i.sample)) {
        assert.deepEqual(info[0].sample, info[1].sample)
        const variant = bridge.get(id)
        if (variant.p4_centers !== '') {
          assert.deepEqual(item.sample.state.centers, [Number(variant.p4_centers), Number(variant.p8_centers)])
        }
        if (id === 'P10') {
          assert.deepEqual(item.sample.state.objectives, [34, 34])
          assert.deepEqual(item.sample.players.map(p => p.workers), [4, 4])
        }
        const input = plannedLevel(current) === 'easy' ? 'easy' : item.brief.views ? 'story-views' :
          { P07: 'shared-retreat', P10: 'shared-intro', BP02: 'shared-ambush',
            BT06: 'shared-landing', BT08: 'shared-surrender', BZ02: 'shared-disruptor' }[id] ?? 'original'
        rows.push([id, roles(id), input,
          240, 2, item.sample.state.centers, '', 'HOLD'])
        if (easyReplay) rows.at(-1).push('', peers[0].loaded.digest, '')
        stopping = true
        return job.resolve()
      }
      if (type === 'result') {
        console.log(index, id, data.trace, data.frame ?? '-', data.reason ?? '')
        item.result = data
        if (name === 'staggered') {
          if (index === current % 2) peers[index].returnToRoom()
          else deferredExit = setTimeout(() => { if (!stopping) peers[index].returnToRoom() }, 15000)
        } else if (info.every(i => i.result)) peers.forEach(p => p.returnToRoom())
      }
      if (type === 'complete') {
        item.decision = data
        if (!info.every(i => i.decision)) return
        assert.ok(info.every(i => i.playing && i.sample && i.synced >= 240))
        assert.deepEqual(info[0].result, info[1].result)
        assert.deepEqual(info[0].sample, info[1].sample)
        const actual = data.kind === 'NEXT' ? data.next : data.kind
        assert.equal(actual, expected)
        if (name === 'conflict' || name === 'emitter' || name === 'retreat') {
          assert.equal(item.result.trace, current === 0 ? 'unknown' : 'win')
          if (current === 0) assert.equal(data.next, id)
        }
        assert.equal(stores[0].list()[0].mission, data.next || id)
        assert.equal(stores[1].list().length, 0)
        rows.push([id, roles(id), test, data.report.frame, data.report.samples, item.sample.state.centers,
          data.report.record ?? '', actual])
        if (easyReplay) rows.at(-1).push(easyCues(id, info), peers[0].loaded.digest, fixtures[0].scenario)
        console.log(id, 'committed', actual)
        if (current === plan.length - 1) return job.resolve()
        next()
        peers[0].advance(data.round)
      }
    } catch (e) { fail(e) }
  }
  try {
    for (const [index, app] of sides.entries()) {
      const profile = join(dir, 'side' + index)
      mkdirSync(profile)
      const store = new app.CampaignStore(profile)
      stores.push(store)
      const preferences = { muted: true, background: true, width: 640, height: 480, x: 20 + index * 660, y: 60,
        views: name !== (index === 0 ? 'hostPack' : 'guestPack') }
      const opt = app.sessionOptions(app.runtime, { install, archive: app.archive, preferences,
        multiplayer: app.multiplayer, store, work: profile, emit: (type, data) => observe(index, type, data) })
      const regular = opt.launch
      if (name === 'recovery' && index === 1) {
        // Fail only the first direct probe. The two real clients must then
        // stay on the private room path through retry and mission change.
        let first = true
        opt.probe = (...args) => {
          if (first) { first = false; return false }
          return app.probeRelay(...args)
        }
      }
      const launch = args => {
        assert.ok(!briefingOnly, 'Launched without two current votes')
        if (!plan[current][1] && arch === 'x86_64') return regular(args)
        const { id, game, seed, loaded, ...rest } = args
        const { client, protocol, reader, dllPath } = app.runtime
        const fixture = plan[current][1] ? fixtures[index] : { path: loaded.file, sha256: loaded.digest }
        const setup = app.gameSetup(id, fixture.path, reader, fixture.sha256, game, seed)
        return app.play({ ...rest, setup, install, client, protocol, arch, dllPath, preferences })
      }
      const run = async args => {
        if (name !== 'latency') return launch(args)
        // Use the same four-turn initial buffer as a private LAN game.
        const credentials = { ...args.credentials, initialBufferTurns: 4 }
        if (!index) return launch({ ...args, credentials })
        const link = await guestLink(credentials, fail)
        links.push(link)
        try { return await launch({ ...args, credentials: link.setup }) }
        finally { link.close() }
      }
      opt.launch = args => start(run, args)
      peers.push(new app.Session(opt))
    }
    assert.notEqual(stores[0].identity, stores[1].identity)
    deadline()
    await peers[0].host('127.0.0.1', { mission: plan[0][0] })
    await job.promise
    stopping = true
    await peers[1].close()
    await peers[0].close()
    if (briefingOnly) {
      assert.equal(stores[0].list()[0].attempt, 0)
      console.log('PASS verified two local briefings and left before starting')
      return
    }
    assert.equal(stores[0].db.prepare('SELECT count(*) AS n FROM history WHERE decision IS NULL').get().n, 0)
    const history = stores[0].db.prepare('SELECT mission,decision,difficulty FROM history ORDER BY attempt').all()
    assert.deepEqual(history.map(h => h.difficulty), plan.map((_, i) => plannedLevel(i)))
    assert.deepEqual(history.map(h => [h.mission, h.decision]), plan.map(([id,,target]) =>
      [id, ['END', 'RETRY', 'HOLD'].includes(target) ? target : 'NEXT']))
    const saved = stores[0].list()[0]
    assert.equal(saved.mission, plan.at(-1)[0])
    assert.equal(saved.attempt, plan.length)
    assert.equal(saved.difficulty, plannedLevel(plan.length - 1))
    assert.equal(saved.completed, Number(plan.at(-1)[2] === 'END'))
    assert.equal(stores[1].list().length, 0)
    const distributed = packages.length && packages.every(base =>
      Object.hasOwn(JSON.parse(readFileSync(join(base, 'build.json'))), 'bin/THIRD_PARTY_NOTICES.txt'))
    const label = distributed ? 'package' : packages.length ? 'lab' : 'room'
    const file = label + '-' + name + '-13515-' + arch + '.tsv'
    let header = 'id\tslots\tinput\tframe\tsamples\topening_centers\tbranch\tdecision'
    if (easyReplay) header += '\trole_changes\tplayable_sha256\tscenario_sha256'
    if (changeAt !== undefined) {
      header += '\tdifficulty'
      for (const [i, row] of rows.entries()) row.push(history[i].difficulty)
    }
    if (name === 'latency') {
      assert.equal(links.length, plan.length)
      header += '\tguest_sent\tguest_received_from_relay\tforwarded\tdropped'
      for (const [i, link] of links.entries()) {
        const { up, down, delivered, dropped } = link.counters
        assert.ok(up > 100 && down > 100 && dropped > 0 && delivered > 200, 'Incomplete delayed link exercise')
        assert.equal(dropped, Math.floor(up / 101) + Math.floor(down / 101))
        rows[i].push(up, down, delivered, dropped)
      }
    }
    header += packages.length ? '\tmanifest_sha256' : '\tdll_sha256'
    for (const row of rows) row.push(sides[0].version)
    if (packages.length && sides[1].version !== sides[0].version) {
      header += '\tguest_manifest_sha256'
      for (const row of rows) row.push(sides[1].version)
    }
    writeFileSync(join(root, 'evidence', file), header + '\n' + rows.map(r => r.join('\t')).join('\n') + '\n')
    console.log('PASS', file)
  } finally {
    clearTimeout(timer)
    clearTimeout(deferredReady)
    clearTimeout(deferredExit)
    stopping = true
    await Promise.allSettled(peers.map(p => p.close()))
    for (const link of links) link.close()
    stores.forEach(s => s.close())
    for (const folder of [...work, dir]) rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
  }
}
audit().catch(e => {
  console.error(e.message, e.stack?.split('\n')[1]?.trim() ?? '')
  process.exitCode = 1
  setTimeout(() => process.exit(1), 3000).unref()
})
