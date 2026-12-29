// Exercise a fresh extraction of the agent kit, the native reader and two
// independent launcher packages. Real private room, synthetic game results.
// No installed campaign or running StarCraft process is needed or touched.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, copyFileSync, mkdirSync, mkdtempSync, existsSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'

const local = resolve(import.meta.dirname, '../local')
const release = process.argv[2] === '--release'
const build = JSON.parse(readFileSync(join(local, release ? 'release-package.json' : 'custom.json')))
const parent = dirname(build.kit)
const kit = join(release ? build.kit : join(parent, 'verify-Coop-Map-Kit'), 'coop-pack.exe')
const work = mkdtempSync(join(local, 'exercise-'))
const fixture = work + '-maps'
execFileSync('python', [join(import.meta.dirname, 'test_maps.py'), fixture], {
  env: { ...process.env, COOP_QA_RELEASE: release ? '1' : '0' }, windowsHide: true,
})
const file = n => join(fixture, n)
const run = (expected, ...args) => {
  const result = spawnSync(kit, args, { encoding: 'utf8', windowsHide: true, cwd: work, timeout: 90000 })
  assert.equal(result.status, expected ? 0 : 1, (result.error ?? '') + result.stderr + result.stdout)
  const output = JSON.parse(result.stdout)
  assert.equal(output.ok, expected)
  return output
}
const bad = run(false, 'inspect', fixture).maps
for (const filename of ['Different.scx', 'Random.scx', 'Solo.scx']) {
  assert.equal(bad.find(v => v.file === filename)?.status, 'needs-edits')
}
assert.equal(bad.find(v => v.file === 'Partial.scx')?.status, 'needs-endings')
assert.equal(bad.find(v => v.file === 'Signal.scx')?.status, 'ready-for-playtest')
assert.ok(bad.find(v => v.file === 'Signal.scx').warnings.some(w => w.includes('draw')))
assert.equal(bad.find(v => v.file === 'Allied victory.scx')?.status, 'ready-for-playtest')
assert.equal(bad.find(v => v.file === 'Allied victory.scx')?.alliedVictory, true)
assert.deepEqual(bad.find(v => v.file === 'Partial.scx').humans.map(p => [p.victory, p.defeat]), [[true, false], [true, false]])
assert.equal(bad.find(v => v.file === 'Terrain.scm')?.status, 'needs-endings')
const layout = bad.find(v => v.file === 'Layout.scm')
assert.equal(layout.status, 'needs-edits')
for (const issue of ['Enable Allies', 'fixed race for P1', 'Start Location for P2', 'No triggers']) {
  assert.ok(layout.edits.some(e => e.includes(issue)), issue)
}
const vision = bad.find(v => v.file === 'Separate vision.scx')
assert.equal(vision.status, 'ready-for-playtest')
assert.ok(!vision.sharedVision && vision.reviewInGame.some(s => s.includes('Shared Vision')))
const editFile = join(work, 'edits.json')
const adapted = join(work, 'Co-op.scm')
const split = file('Split.scm')
const savedSource = readFileSync(split)
const info = run(false, 'inspect', split, '--details').maps[0].details
assert.equal(info.units[2].slot, 1)
assert.deepEqual(info.endings.map(t => t.record), [2, 3])
const guest = { slot: 2, race: 'T', takeUnits: [3] }
const edits = { sourceSha256: info.sourceSha256, guest, shareEndings: [2, 3] }
const recipe = obj => writeFileSync(editFile, JSON.stringify(obj))
for (const override of [{ guest: { ...guest, slot: 1 } }, { guest: { ...guest, takeUnits: [1] } },
  { guest: { ...guest, takeUnits: [2, 3] } }, { sourceSha256: '0'.repeat(64) }, { shareEndings: [2] }]) {
  recipe({ ...edits, ...override })
  run(false, 'adapt', split, editFile, adapted)
  assert.ok(!existsSync(adapted))
}
const relative = file('Relative.scm')
const related = run(false, 'inspect', relative, '--details').maps[0].details
assert.equal(related.endings[0].simple, false)
recipe({ ...edits, sourceSha256: related.sourceSha256 })
assert.match(run(false, 'adapt', relative, editFile, adapted).error, /Trigger 2 needs author review/)
assert.ok(!existsSync(adapted))
recipe(edits)
const preview = run(true, 'adapt', split, editFile)
assert.ok(preview.preview && !existsSync(adapted))
const change = run(true, 'adapt', split, editFile, adapted)
execFileSync('python', [join(import.meta.dirname, 'test_maps.py'), work, '--check-asset'], { windowsHide: true })
assert.ok(!change.preview && readFileSync(split).equals(savedSource))
assert.deepEqual(preview.changes, change.changes)
assert.deepEqual(change.changes.changedUnits, [3, 4])
assert.deepEqual(change.changes.changedTriggers, [2, 3])
assert.deepEqual(change.changes.changedSections.sort(), ['IOWN', 'OWNR', 'SIDE', 'TRIG', 'UNIT'])
const review = run(true, 'inspect', adapted, '--before', split, '--details').maps[0]
assert.equal(review.details.sourceSha256, change.mapSha256)
assert.equal(review.changes.sourceSha256, info.sourceSha256)
assert.deepEqual(review.details.units.map(u => u.slot), [1, 1, 2, 2])
assert.deepEqual(review.changes.changedTriggers, [2, 3])
assert.deepEqual(review.humans.map(h => [h.victory, h.defeat]), [[true, true], [true, true]])
run(false, 'adapt', split, editFile, adapted)
run(false, 'adapt', split, editFile, split)
assert.ok(readFileSync(split).equals(savedSource))
const together = file('Different.scx')
recipe({ sourceSha256: run(false, 'inspect', together, '--details').maps[0].details.sourceSha256 })
assert.deepEqual(run(true, 'adapt', together, editFile, join(work, 'allies.scx')).changes.changedSections, ['FORC'])
const converted = join(work, 'converted.zip')
run(true, 'pack', adapted, converted)
assert.equal(run(true, 'verify', converted).missions[0].variants[0].sha256, change.mapSha256)
console.log('PASS before/after comparison, optional ally and guest edits, original preservation, ambiguous trigger rejection')
const incomplete = join(work, 'incomplete.zip')
run(false, 'pack', file('Partial.scx'), incomplete)
assert.ok(!existsSync(incomplete))
assert.ok(run(true, 'pack', file('Partial.scx'), incomplete, '--playtest').needsEndings)
const source = file('campaign.json')
const out = join(work, 'Relay é & co.zip')
const built = run(true, 'pack', source, out)
const verified = run(true, 'verify', out, '--sha256', built.archiveSha256)
assert.equal(verified.campaignSha256, built.campaignSha256)
assert.deepEqual(verified.missions.map(m => m.next), ['C02', 'end'])
assert.equal(verified.missions[0].variants.length, 2)
assert.deepEqual(verified.missions[1].variants[0].players, [3, 8])
run(false, 'pack', file('Home.scm'), out)
run(false, 'verify', out, '--sha256', '0'.repeat(64))
const original = readFileSync(file('Signal.scx'))
const loose = join(work, 'one.zip')
const single = run(true, 'pack', file('Signal.scx'), loose)
assert.equal(single.campaignSha256, run(true, 'check', file('Signal.scx')).campaignSha256)
assert.ok(readFileSync(file('Signal.scx')).equals(original))
const collection = join(work, '3 maps')
mkdirSync(collection)
for (const [from, to] of [['Home.scm', '10 Home.scm'], ['Signal.scx', '2 First.scx'], ['Training.scx', '2 First.easy.scx']]) {
  copyFileSync(file(from), join(collection, to))
}
writeFileSync(join(collection, 'private.txt'), 'not for players')
const grouped = run(true, 'pack', collection, join(work, 'ordered.zip'), '--title', 'The outpost')
assert.equal(grouped.title, 'The outpost')
assert.equal(grouped.missions[0].variants[0].file, '2 First.scx')
assert.equal(grouped.missions[0].variants.length, 2)
const badManifest = file('bad.json')
for (const missions of [[{ file: '../Signal.scx' }], [{ file: 'Solo.scx' }],
  [{ file: 'Signal.scx', next: 'Signal.scx' }], [{ file: 'Signal.scx', easy: 'Home.scm' }],
  [{ file: 'Fork.scx', next: 'branch' }, { file: 'left.scx' }]]) {
  writeFileSync(badManifest, JSON.stringify({ format: 1, title: 'Invalid', missions }))
  run(false, 'check', badManifest)
}
console.log('PASS packaged CLI, standalone, ordered collection, Easy, ZIP round-trip, changed or invalid inputs')
const fork = file('branch.json')
writeFileSync(fork, JSON.stringify({ format: 1, title: 'Fork', missions: [
  { file: 'Fork.scx', next: 'branch' }, { file: 'left.scx', next: 'end' }, { file: 'right.scx' }] }))
const forkZip = join(work, 'fork.zip')
assert.deepEqual(run(true, 'pack', fork, forkZip).missions[0].branches, { 2: 'C02', 3: 'C03' })

const copies = release ? [build.host, build.guest] : [build.app, join(parent, 'verify-Coop-Player-Preview')]
assert.notEqual(copies[0], copies[1])
const sides = await Promise.all(copies.map(async (dir, role) => {
  assert.ok(!existsSync(join(dir, 'bin', 'coop-edit-copy.exe')))
  assert.ok(!existsSync(join(dir, 'custom', 'author.mjs')))
  const load = name => import(pathToFileURL(join(dir, name + '.mjs')))
  const { verifyPlayerBuild, localRuntime } = await load('runtime/launcher')
  const { multiplayer, preview, version } = await verifyPlayerBuild()
  assert.equal(preview, !release)
  if (release) assert.equal(version, build.version)
  const folder = join(work, 'PC ' + role)
  mkdirSync(folder)
  const runtime = localRuntime()
  const { Session } = await load('runtime/session')
  const { summarize } = await load('runtime/game')
  const { gameSetup } = await load('runtime/mission')
  const { openCampaign, customOptions } = await load('custom/player')
  return { Session, summarize, gameSetup, runtime, multiplayer, folder, openCampaign, customOptions }
}))

async function pair(sources, rounds, mismatch = false) {
  const captures = [], campaigns = [], peers = [], failures = []
  let index = 0
  const until = async (fn, label) => {
    for (let i = 0; i < 3000; i++) {
      if (fn()) return
      if (failures.length && !mismatch) throw Error(String(failures))
      await wait(10)
    }
    throw Error(label + ' timed out ' + failures.join(' '))
  }
  let invite
  try {
    for (const [role, side] of sides.entries()) {
      const { runtime, multiplayer, folder, Session } = side
      const campaign = side.openCampaign(sources[role], runtime, folder)
      campaigns.push(campaign)
      const { pack, store } = campaign
      const opt = side.customOptions(runtime, { multiplayer, store, work: folder, emit(type, data) {
        if (type === 'hosting') invite = data.invite
        if (type === 'failure') failures.push(data.message)
        if (type === 'complete') captures.push(data.kind)
      } }, pack)
      opt.launch = async ({ id, game, seed, loaded, notify }) => {
        const row = pack.maps.get(id)
        const variant = row[loaded.difficulty]
        const setup = side.gameSetup(id, loaded.file, runtime.reader, loaded.digest, game, seed, pack.maps)
        assert.deepEqual(setup.slots.filter(s => s.type === 'human').map(s => s.playerId + 1), variant.slots)
        const spec = rounds[index]
        const won = spec.kind !== 'RETRY'
        const result = spec.draw ? [5, 5] : won ? [3, 3] : [2, 2]
        const state = { frame: 240, state: { force: [1, 1], drop: [false, false], result } }
        const rows = [['STATE', JSON.stringify(state)], ['DIALOG', won ? 'victory' : 'defeat']]
        for (const n of spec.markers ?? []) {
          const key = variant.choices[n].key
          for (const player of [0, 1]) rows.push(['TRIG', '120 ' + player + ' 1 ' + key + ' 0 0 1 64'])
        }
        const samples = [0, 240].map(frame => [frame, 0, '0123456789abcdef'])
        for (const [frame] of samples) notify('sample', { frame, stamp: '0/0123456789abcdef' })
        return side.summarize(id, rows, result, samples, { catalog: pack.maps, records: variant.records })
      }
      peers.push(new Session(opt))
    }
    if (!campaigns[0].pack.maps.get('C01').easy) {
      await assert.rejects(peers[0].host('127.0.0.1', { mission: 'C01', difficulty: 'easy' }), /difficulty/)
      assert.equal(peers[0].phase, 'new')
    }
    await peers[0].host('127.0.0.1', { mission: 'C01', difficulty: rounds[0]?.initial })
    await peers[1].join(invite)
    if (mismatch) {
      await until(() => failures.length, 'rejection')
      assert.ok(failures.some(f => f.includes('Different co-op versions')))
      assert.equal(campaigns[0].store.list().length, 0)
      return
    }
    for (const spec of rounds) {
      await until(() => peers.every(p => p.phase === 'briefing' && p.id === spec.id), 'briefing ' + spec.id)
      const [host, guest] = peers
      assert.equal(host.loaded.digest, guest.loaded.digest)
      if (spec.initial) assert.ok(peers.every(p => p.difficulty === spec.initial))
      if (spec.switchTo) {
        await guest.ready(guest.round)
        await until(() => host.otherReady, 'guest vote')
        await host.changeDifficulty(host.round, spec.switchTo)
        await until(() => guest.difficulty === spec.switchTo && guest.phase === 'briefing', spec.switchTo)
        assert.ok(peers.every(p => !p.isReady && !p.otherReady))
      }
      if (spec.id === 'C02') {
        await host.changeDifficulty(host.round, 'easy')
        assert.ok(peers.every(p => p.difficulty === 'regular'))
      }
      await Promise.all(peers.map(p => p.ready(p.round)))
      await until(() => peers.every(p => p.phase === 'complete'), 'decision')
      assert.deepEqual(captures.splice(0), [spec.kind, spec.kind])
      if (spec.draw) assert.ok(peers.every(p => p.decision.reason.includes('draw')))
      index++
      if (index < rounds.length) await host.advance(host.round)
    }
    const history = campaigns[0].store.db.prepare('SELECT mission,decision,difficulty FROM history ORDER BY attempt').all()
    assert.deepEqual(history.map(h => h.mission + '/' + h.decision + '/' + h.difficulty),
      rounds.map(r => [r.id, r.kind, r.level ?? 'regular'].join('/')))
    assert.equal(campaigns[1].store.list().length, 0)
  } finally {
    await Promise.all(peers.map(p => p.close()))
    for (const campaign of campaigns) campaign.close()
  }
}
await pair([out, loose], [], true)
await pair([adapted, converted], [{ id: 'C01', kind: 'END' }])
await pair([source, out], [{ id: 'C01', kind: 'RETRY', initial: 'easy', switchTo: 'regular' },
  { id: 'C01', kind: 'NEXT', initial: 'regular', switchTo: 'easy', level: 'easy' }, { id: 'C02', kind: 'END' }])
await pair([fork, forkZip], [{ id: 'C01', markers: [1], draw: true, kind: 'HOLD' },
  { id: 'C01', kind: 'HOLD' }, { id: 'C01', markers: [0, 1], kind: 'HOLD' },
  { id: 'C01', markers: [1], kind: 'NEXT' }, { id: 'C03', kind: 'END' }])
console.log('PASS two loopback clients, mismatched packs, readiness, difficulty fallback, branching and saves using synthetic game outcomes')
console.log('TEST_ZIP=' + out)
