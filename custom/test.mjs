// Exercise a fresh extraction of the agent kit, the native reader and two
// independent launcher packages. Real private room, synthetic game results.
// No installed campaign or running StarCraft process is needed or touched.
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, copyFileSync, mkdirSync, mkdtempSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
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
const fixtureOptions = { env: { ...process.env, COOP_QA_RELEASE: release ? '1' : '0' }, windowsHide: true }
execFileSync('python', [join(import.meta.dirname, 'test_maps.py'), fixture], fixtureOptions)
const file = n => join(fixture, n)
const run = (expected, ...args) => {
  const result = spawnSync(kit, args, { encoding: 'utf8', windowsHide: true, cwd: work, timeout: 90000 })
  assert.equal(result.status, expected ? 0 : 1, args.join(' ') + '\n' + (result.error ?? '') + result.stderr + result.stdout)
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
execFileSync('python', [join(import.meta.dirname, 'test_maps.py'), work, '--check-asset'], fixtureOptions)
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
assert.deepEqual(run(true, 'verify', forkZip).routeWarnings, [])
const islands = file('separate.json')
writeFileSync(islands, JSON.stringify({ format: 1, title: 'Separate', missions: [
  { file: 'Signal.scx', next: 'end' }, { file: 'left.scx' }, { file: 'right.scx' }] }))
const independent = run(true, 'check', islands)
assert.deepEqual(independent.routeWarnings.map(w => w.slice(0, 3)), ['C02', 'C03'])
assert.ok(independent.missions[0].variants[0].widthTiles > 0)

const hub = file('hub.json')
writeFileSync(hub, JSON.stringify({ format: 1, title: 'Return to Relay', missions: [
  { file: 'Fork.scx', next: 'branch', hub: { requires: ['left.scx', 'right.scx'], then: 'end' } },
  { file: 'left.scx', next: 'Fork.scx' }, { file: 'right.scx', next: 'Fork.scx' }] }))
const hubZip = join(work, 'hub.zip')
assert.deepEqual(run(true, 'pack', hub, hubZip).missions[0].hub, { requires: ['C02', 'C03'], then: 'end' })

const pilot = file('Pilot.scx')
const inspection = run(true, 'inspect', pilot, '--solo').maps[0]
assert.deepEqual(inspection.humans.map(p => p.slot), [3])
assert.deepEqual(inspection.computers, [6])
for (const name of ['Signal.scx', 'Solo missing.scx', 'Solo random.scx']) run(false, 'inspect', file(name), '--solo')
const solo = join(work, 'Pilot')
const starter = run(true, 'init', pilot, solo)
assert.equal(starter.mod.mode, 'solo')
assert.equal(starter.campaignSha256, run(true, 'check', pilot).campaignSha256)
run(false, 'init', pilot, solo)
const manifest = join(solo, 'mod.json')
const rules = {
  units: [{ id: 0, hitPoints: 75, shields: 0, armor: 2, buildTime: 240, minerals: 60, gas: 5 }],
  weapons: [{ id: 0, damage: 8, bonus: 2 }], resourceBonus: { minerals: 80, gas: 20 },
}
for (const patch of [{ gameBuild: 0 }, { mode: 'coop', players: 2 }, { entry: '../Pilot.scx' },
  { rules: { dll: 'unsafe' } }, { assets: true }, { script: 'command' }]) {
  writeFileSync(manifest, JSON.stringify({ ...starter.mod, ...patch }))
  run(false, 'check', solo)
}
writeFileSync(manifest, JSON.stringify({ ...starter.mod, rules }))
const soloZip = join(work, 'pilot.zip')
const prepared = run(true, 'pack', manifest, soloZip)
assert.notEqual(starter.campaignSha256, prepared.campaignSha256)
assert.notEqual(prepared.missions[0].variants[0].stagedSha256, prepared.missions[0].variants[0].sha256)
assert.deepEqual(run(true, 'verify', soloZip).missions, prepared.missions)
assert.deepEqual(readFileSync(pilot), readFileSync(join(solo, 'Pilot.scx')))

const story = join(work, 'Solo campaign')
mkdirSync(story)
for (const name of ['Pilot.scx', 'Pilot easy.scx', 'Solo return.scx']) copyFileSync(file(name), join(story, name))
writeFileSync(join(story, 'mod.json'), JSON.stringify({ ...starter.mod, entry: 'campaign.json' }))
writeFileSync(join(story, 'campaign.json'), JSON.stringify({ format: 1, missions: [
  { file: 'Pilot.scx', easy: 'Pilot easy.scx' }, { file: 'Solo return.scx' }] }))
const storyPack = run(true, 'pack', story, join(work, 'story.zip'))
assert.deepEqual(storyPack.missions.map(m => m.variants.map(v => v.players)), [[[3], [3]], [[1]]])
for (const name of readdirSync(fixture).filter(f => f.endsWith('.zip'))) run(false, 'verify', file(name))

const mod = join(work, 'Project')
const co = run(true, 'init', out, mod)
assert.equal(co.mod.entry, 'campaign.json')
assert.equal(co.mod.mode, 'coop')
const balance = join(work, 'Balance')
mkdirSync(balance)
for (const name of ['Signal.scx', 'Training.scx']) copyFileSync(file(name), join(balance, name))
writeFileSync(join(balance, 'campaign.json'), JSON.stringify({ format: 1, title: 'Balance',
  missions: [{ file: 'Signal.scx', easy: 'Training.scx' }] }))
writeFileSync(join(balance, 'mod.json'), JSON.stringify({ ...co.mod, rules: { units: [{ id: 0, hitPoints: 70 }] } }))
const changes = run(true, 'check', balance).missions[0].variants
assert.equal(changes.length, 2)
assert.notEqual(changes[0].stagedSha256, changes[1].stagedSha256)
for (const v of changes) assert.notEqual(v.sha256, v.stagedSha256)
const scenario = { ...co.mod, rules: { resourceBonus: { gas: 50 } } }
const description = join(mod, 'mod.json')
const modZip = join(work, 'scenario.zip')
writeFileSync(description, JSON.stringify(scenario))
const modded = run(true, 'pack', mod, modZip)
assert.notEqual(modded.campaignSha256, co.campaignSha256)
assert.equal(run(true, 'verify', modZip).campaignSha256, modded.campaignSha256)
const stagedMaps = modded.missions[0].variants
assert.equal(new Set(stagedMaps.map(v => v.stagedSha256)).size, 2)
for (const variant of stagedMaps) {
  const staged = run(true, 'triggers', modZip, '--difficulty', variant.difficulty)
  assert.equal(staged.stagedSha256, variant.stagedSha256)
  assert.equal(staged.sourceSha256, variant.sha256)
  assert.deepEqual(staged.triggers.at(-1).conditionNames, ['Always'])
  assert.deepEqual(staged.triggers.at(-1).actionNames, ['Set Resources'])
}
const assets = join(mod, 'assets', 'rez')
const data = join(assets, 'badnames.json')
mkdirSync(assets, { recursive: true })
writeFileSync(data, '[]\n')
run(false, 'check', mod)
writeFileSync(description, JSON.stringify({ ...scenario, assets: true }))
const assetZip = join(work, 'graphics.zip')
const bundled = run(true, 'pack', mod, assetZip)
assert.equal(run(true, 'check', description).campaignSha256, bundled.campaignSha256)
assert.equal(run(true, 'verify', assetZip).assets.sha256, bundled.assets.sha256)
assert.notEqual(bundled.campaignSha256, modded.campaignSha256)
assert.equal(bundled.assets.count, 1)
const log = join(work, 'coop.0.log')
const header = '[src\\mod_assets.rs:120][INFO] SC1_MOD_'
const marker = header + 'ASSETS 1 files ' + bundled.assets.sha256
const read = header + 'READ rez/badnames.json 3'
writeFileSync(log, [marker, read, read, 'private machine details', 'other SC1_MOD_READ unrelated.png 5'].join('\n'))
const report = run(true, 'assets', assetZip, log)
assert.equal(report.opened, 1)
assert.deepEqual(report.requested, ['rez/badnames.json'])
assert.deepEqual(report.unobserved, [])
assert.doesNotMatch(JSON.stringify(report), /private|unrelated/)
const scoped = join(work, 'Scoped assets')
run(true, 'init', assetZip, scoped)
const scopedStory = join(scoped, 'campaign.json')
const missions = JSON.parse(readFileSync(scopedStory))
missions.missions[1].assets = { 'rez/badnames.json': 'variants/home.json' }
writeFileSync(scopedStory, JSON.stringify(missions))
mkdirSync(join(scoped, 'assets', 'variants'))
writeFileSync(join(scoped, 'assets', 'variants', 'home.json'), '[]\n')
writeFileSync(join(scoped, 'assets', 'rez', 'badnames.json'), '{}\n')
assert.equal(run(true, 'assets', scoped, log, '--mission', 'C02').assetSha256, bundled.assets.sha256)
run(false, 'assets', scoped, log, '--mission', 'C01')
run(false, 'assets', scoped, log, '--mission', 'C99')
for (const contents of [read, marker + '\n' + read + '0', marker.replace(bundled.assets.sha256, '0'.repeat(64))]) {
  writeFileSync(log, contents)
  run(false, 'assets', assetZip, log)
}
// A player may choose the parent in a former standalone client. Only the
// declared data is imported. Neither of these unrelated files can travel.
const tree = join(work, 'Shared folder')
const treeZip = join(work, 'shared.zip')
const clean = join(work, 'Data only')
mkdirSync(join(tree, 'campaign'), { recursive: true })
mkdirSync(join(tree, 'assets', 'hd2'), { recursive: true })
const treeAsset = join(tree, 'assets', 'hd2', 'picture.dds')
writeFileSync(treeAsset, 'texture')
writeFileSync(join(tree, 'old-launcher.exe'), 'unrelated')
writeFileSync(join(tree, 'campaign', 'notes.txt'), 'private')
for (const name of ['campaign.json', 'Signal.scx', 'Training.scx', 'Home.scm']) {
  copyFileSync(file(name), join(tree, 'campaign', name))
}
const plain = run(true, 'check', tree)
assert.equal(plain.mod.hd, true)
assert.equal(plain.assets.count, 1)
const assetIndex = join(tree, 'assets.json')
for (const index of [null, {}, { 'assets/hd2/picture.dds': '0'.repeat(64) }]) {
  writeFileSync(assetIndex, JSON.stringify(index))
  run(false, 'check', tree)
}
writeFileSync(assetIndex, JSON.stringify({ 'assets/hd2/picture.dds': createHash('sha256').update('texture').digest('hex') }))
assert.equal(run(true, 'pack', tree, treeZip).campaignSha256, plain.campaignSha256)
assert.equal(run(true, 'verify', treeZip).campaignSha256, plain.campaignSha256)
{
  const args = ['triggers', treeZip, '--mission', 'C01']
  const listing = run(true, ...args)
  const one = run(true, ...args, '--record', '1')
  assert.equal(listing.triggerCount, listing.triggers.length)
  assert.equal(one.sourceSha256, plain.missions[0].variants[0].sha256)
  assert.equal(one.triggers.length, 1)
  assert.equal(one.triggers[0].record, 1)
  for (const key of ['conditions', 'actions']) {
    assert.deepEqual(one.triggers[0][key].map(item => item.kind), listing.triggers[0][key])
  }
  run(false, ...args, '--record', '0')
  run(false, 'triggers', treeZip, '--mission', 'C99')
  run(false, 'playtest', treeZip, '--frames', '241')
  run(false, 'playtest', treeZip, '--solo')
  run(false, 'playtest', treeZip, '--seconds', '10')
  run(false, 'playtest', file('Pilot.scx'), '--solo', '--frames', '240')
  run(false, 'playtest', file('Pilot.scx'), '--solo', '--seconds', '601')
  run(false, 'playtest', file('Pilot.scx'), '--solo', '--solo')
  run(false, 'playtest', treeZip)
  const host = join(work, 'host.log'), guest = join(work, 'guest.log')
  const sample = 'private text\n[INFO] SC1_COOP_STATE {"frame":240,"minerals":[50,50]}\n'
  const trig = '[INFO] SC1_COOP_TRIG 240 0 2 1234abcd 0 0 9 64\n'
  writeFileSync(host, sample + trig)
  writeFileSync(guest, sample + trig)
  assert.equal(run(true, 'compare-logs', host, guest).observationsMatch, true)
  writeFileSync(guest, sample.replace('50,50', '50,51'))
  const compared = run(true, 'compare-logs', host, guest)
  assert.equal(compared.observationsMatch, false)
  assert.equal(compared.differences[0].hostFrame, 240)
  assert.equal(compared.differences[1].reason, 'incomplete')
  assert.doesNotMatch(JSON.stringify(compared), /private|minerals|1234abcd/)
  writeFileSync(guest, trig)
  run(false, 'compare-logs', host, guest)
  console.log('PASS trigger details, playtest preflight and offline log comparison')
}
assert.equal(run(true, 'init', tree, clean).campaignSha256, plain.campaignSha256)
assert.ok(!existsSync(join(clean, 'old-launcher.exe')) && !existsSync(join(clean, 'notes.txt')))
writeFileSync(treeAsset, 'changed')
run(false, 'check', tree)
writeFileSync(treeAsset, 'texture')
console.log('PASS sibling campaign and assets import, optional checksum list, filtered folder and ZIP copies')
{
  const sourceArt = join(work, 'Custom art')
  run(true, 'init', clean, sourceArt)
  const donor = join(work, 'Classic source')
  const fixed = join(work, 'ordered-art.zip')
  const added = join(sourceArt, 'assets', 'anim', 'main_012.anim')
  mkdirSync(dirname(added))
  writeFileSync(added, 'same HD')
  run(true, 'init', sourceArt, donor)
  const sd = join(donor, 'assets', 'sd')
  mkdirSync(join(sd, 'unit'), { recursive: true })
  writeFileSync(join(sd, 'unit', 'worker.grp'), Buffer.from([1,0,2,0,1,0, 0,0,2,1,14,0,0,0, 2,0,130]))
  writeFileSync(join(sd, 'other.bin'), 'never import scripts')
  const anim = join(sd, 'mainsd.anim')
  const raw = Buffer.alloc(408)
  raw.write('ANIM')
  raw.writeUInt32LE(0x101, 4)
  raw.writeUInt16LE(2, 8)
  raw.writeUInt16LE(2, 10)
  raw.writeUInt32LE(352, 332)
  raw.writeUInt32LE(340, 336)
  raw.writeUInt16LE(1, 352)
  raw.writeUInt16LE(65535, 354)
  raw.writeUInt32LE(392, 360)
  raw.writeUInt32LE(388, 364)
  raw.writeUInt32LE(4, 368)
  assert.equal(run(true, 'repair', sourceArt).canPackage, false)
  run(false, 'repair', sourceArt, fixed)
  writeFileSync(anim, 'broken')
  run(false, 'repair', sourceArt, fixed, '--sd-from', donor)
  writeFileSync(anim, raw)
  writeFileSync(added, 'changed')
  run(false, 'repair', sourceArt, fixed, '--sd-from', donor)
  writeFileSync(added, 'same HD')
  assert.ok(!existsSync(fixed))
  run(false, 'repair', sourceArt, join(sourceArt, 'inside.zip'), '--sd-from', donor)
  const plan = run(true, 'repair', sourceArt, '--sd-from', donor)
  assert.ok(plan.preview && plan.canPackage)
  assert.equal(plan.art.animation.moved, 2)
  assert.deepEqual(plan.art.masks.empty, ['sd/unit/worker.grp'])
  assert.deepEqual(plan.changes.added, ['sd/mainsd.anim', 'sd/unit/worker.grp'])
  const repaired = run(true, 'repair', sourceArt, fixed, '--sd-from', donor)
  assert.equal(plan.campaignSha256, repaired.campaignSha256)
  assert.equal(run(true, 'verify', fixed).art.animation.moved, 0)
  assert.equal(run(true, 'repair', fixed).campaignSha256, repaired.campaignSha256)
  run(false, 'repair', sourceArt, fixed, '--sd-from', donor)
  assert.deepEqual(readFileSync(anim), raw)
  assert.ok(!existsSync(join(sourceArt, 'assets', 'sd')))
  console.log('PASS Classic repair, source isolation, matching art, GRP warnings and idempotence')
}
console.log('PASS mod projects, solo P3 vs P6, gameplay rules, native maps, assets and malformed ZIP rejection')

const copies = release ? [build.host, build.guest] : [build.app, join(parent, 'verify-Coop-Player-Preview')]
assert.notEqual(copies[0], copies[1])
const sides = await Promise.all(copies.map(async (dir, role) => {
  assert.ok(!existsSync(join(dir, 'bin', 'coop-edit-copy.exe')))
  assert.ok(!existsSync(join(dir, 'custom', 'author.mjs')))
  const load = name => import(pathToFileURL(join(dir, name + '.mjs')))
  const { verifyPlayerBuild, localRuntime, runSolo, clientFile } = await load('runtime/launcher')
  const { multiplayer, preview, version } = await verifyPlayerBuild()
  assert.equal(preview, !release)
  if (release) assert.equal(version, build.version)
  const folder = join(work, 'PC ' + role)
  mkdirSync(folder)
  const runtime = localRuntime()
  const { Session } = await load('runtime/session')
  const { summarize } = await load('runtime/game')
  const { gameSetup } = await load('runtime/mission')
  const { setup } = await load('runtime/native')
  const { openCampaign, customOptions, approveClient, checkClient, campaignCode } = await load('custom/player')
  return { Session, summarize, gameSetup, setup, runSolo, runtime, multiplayer, folder,
    openCampaign, customOptions, approveClient, checkClient, campaignCode, clientFile }
}))

{
  const side = sides[0]
  const file = side.runtime.dllPath
  const client = run(true, 'client', file).client
  const repaired = join(work, 'repaired-client.zip')
  assert.deepEqual(run(true, 'repair', assetZip, repaired, '--client', file).mod.client, client)
  assert.deepEqual(run(true, 'verify', repaired).mod.client, client)
  run(false, 'repair', repaired, '--data-only')
  assert.equal(client.api, 'snapshot-v1')
  assert.equal(client.sha256, createHash('sha256').update(readFileSync(file)).digest('hex'))
  run(false, 'client', join(dirname(file), 'sb_init_64.dll'))
  const project = join(work, 'Client project')
  run(true, 'init', assetZip, project)
  const manifest = join(project, 'mod.json')
  const declared = { ...JSON.parse(readFileSync(manifest)), client }
  writeFileSync(manifest, JSON.stringify(declared))
  const zip = join(work, 'client.zip')
  const result = run(true, 'pack', project, zip)
  assert.notEqual(result.campaignSha256, bundled.campaignSha256)
  assert.deepEqual(run(true, 'verify', zip).mod.client, client)
  if (release && existsSync(join(dirname(kit), 'custom', 'lua.json'))) {
    const luaZip = join(work, 'lua.zip')
    const scripted = run(true, 'script', out, luaZip, '--lua', join(dirname(kit), 'examples', 'dispatch.lua'))
    const included = 'bin/lua/shieldbattery_64.dll'
    for (const pc of sides) {
      assert.ok(pc.runtime.manifest[included])
      assert.equal(scripted.mod.client.sha256, pc.runtime.manifest[included])
    }
    const loaded = side.openCampaign(luaZip, side.runtime, join(work, 'lua-profile'))
    try {
      assert.throws(() => side.checkClient(loaded.pack), /approve/)
      assert.equal(loaded.pack.digest, scripted.campaignSha256)
    } finally { loaded.close() }
    console.log('PASS default Map Kit Lua client matches both launchers and requires a local client grant')
  }
  if (!release || existsSync(join(dirname(kit), 'custom', 'lua.json'))) {
    // Declaration only. The fixture verifies the UI contract without
    // approving or loading the stand-in game client.
    writeFileSync(manifest, JSON.stringify({ ...declared, campaignValues: 1 }))
    const withValues = run(true, 'pack', project, join(work, 'choices.zip'))
    assert.notEqual(withValues.campaignSha256, result.campaignSha256)
    assert.equal(withValues.mod.campaignValues, 1)
    writeFileSync(manifest, JSON.stringify(declared))
  }
  const profiles = sides.map((_, i) => join(work, 'client-profile-' + i))
  const pair = sides.map((pc, i) => pc.openCampaign(i ? zip : project, pc.runtime, profiles[i]))
  try {
    const [a, b] = pair.map(c => c.pack)
    assert.equal(a.digest, b.digest)
    assert.equal(side.campaignCode(side.multiplayer, a), side.campaignCode(side.multiplayer, b))
    assert.throws(() => side.checkClient(a), /approve/)
    assert.throws(() => side.approveClient(a, 'stale', file), /Reopen/)
    const { clientPermission } = await import(pathToFileURL(join(dirname(kit), 'custom/playtest.mjs')))
    const pin = createHash('sha256').update(readFileSync(file)).digest('hex')
    const grant = clientPermission(a, { '--client': file, '--trust-sha256': pin })
    const select = input => side.clientFile({ pack: a.digest, ...input }, a, side.runtime.manifest)
    assert.throws(() => select({ file }), /Developer options/)
    assert.equal(select(grant), file)
    const approval = side.approveClient(a, a.digest, select(grant))
    side.checkClient(a, approval)
    approval.bytes[0] ^= 1
    assert.throws(() => side.checkClient(a, approval), /approve/)
    declared.client.sha256 = 'f'.repeat(64)
    writeFileSync(manifest, JSON.stringify(declared))
    const changed = side.openCampaign(project, side.runtime, profiles[0])
    try {
      assert.notEqual(side.campaignCode(side.multiplayer, a), side.campaignCode(side.multiplayer, changed.pack))
      assert.throws(() => side.approveClient(changed.pack, changed.pack.digest, file), /mismatch/)
    } finally { changed.close() }
  } finally { pair.forEach(c => c.close()) }
  console.log('PASS client declarations, separate approval, changed bytes, pack and co-op identity')
}

{
  const side = sides[0]
  const { runtime, folder } = side
  assert.throws(() => side.openCampaign(assetZip, { ...runtime, assetsSupported: false }, folder), /mod-capable/)
  const campaign = side.openCampaign(soloZip, runtime, folder)
  assert.equal(campaign.store, null)
  const options = side.customOptions(runtime, { work: folder, emit() {} }, campaign.pack)
  for (const [name, reason] of [['Solo missing.scx', /Start Location/], ['Solo random.scx', /fixed race/],
    ['Signal.scx', /human player/]]) {
    const path = file(name)
    const digest = createHash('sha256').update(readFileSync(path)).digest('hex')
    assert.throws(() => side.setup(runtime.desktop, 'C01', { file: path, digest }, randomUUID(), 123,
      campaign.pack.maps.get('C01'), true), reason)
  }
  const launch = ({ loaded, game, seed }) => {
    const setup = () => side.setup(runtime.desktop, 'C01', loaded, game, seed, campaign.pack.maps.get('C01'), true)
    const value = setup()
    assert.equal(value.host.playerId, 2)
    assert.equal(value.users.length, 1)
    assert.deepEqual(value.slots.map(s => s.playerId), [2, 5])
    writeFileSync(loaded.file, 'modified')
    assert.throws(setup, /changed before launch/)
    return 'tested'
  }
  try {
    assert.equal(await side.runSolo({ ...options, launch }, new AbortController().signal), 'tested')
    await assert.rejects(side.runSolo({ ...options, launch }, AbortSignal.abort()), { name: 'AbortError' })
    await assert.rejects(side.runSolo({ ...options, launch() { throw Error('test failure') } },
      new AbortController().signal), /test failure/)
    assert.deepEqual(readdirSync(folder), [])
  } finally { campaign.close() }
}
console.log('PASS one-user Rust setup, changed staged bytes, cancelled and failed solo runs with no saves or leftovers')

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
        const setup = side.setup(runtime.desktop, id, loaded, game, seed, row)
        assert.deepEqual(setup, side.gameSetup(id, loaded.file, runtime.reader, loaded.digest, game, seed, pack.maps))
        assert.deepEqual(setup.slots.filter(s => s.type === 'human').map(s => s.playerId + 1), variant.slots)
        const spec = rounds[index]
        const won = spec.kind !== 'RETRY'
        const result = spec.draw ? [5, 5] : won ? [3, 3] : [2, 2]
        const state = { frame: 240, state: { force: [1, 1], drop: [0, 0], result,
          centers: [0, 0], next: 0, objectives: [0, 0] } }
        const rows = [['STATE', JSON.stringify(state)], ['DIALOG', won ? 'victory' : 'defeat']]
        for (const n of spec.markers ?? []) {
          const key = variant.choices[n].key
          for (const player of [0, 1]) rows.push(['TRIG', '120 ' + player + ' 1 ' + key + ' 0 0 1 64'])
        }
        const samples = [0, 240].map(frame => [frame, '0', '0123456789abcdef'])
        for (const [frame] of samples) notify('sample', { frame, stamp: '0/0123456789abcdef' })
        return side.summarize(id, rows, result, samples, { catalog: pack.maps, records: variant.records }, runtime.desktop)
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
    const db = new DatabaseSync(join(campaigns[0].store.dir, 'campaigns.sqlite3'), { readOnly: true })
    const history = db.prepare('SELECT mission,decision,difficulty FROM history ORDER BY attempt').all()
    db.close()
    assert.deepEqual(history.map(h => h.mission + '/' + h.decision + '/' + h.difficulty),
      rounds.map(r => [r.id, r.kind, r.level ?? 'regular'].join('/')))
    assert.equal(campaigns[1].store.list().length, 0)
  } finally {
    await Promise.all(peers.map(p => p.close()))
    for (const campaign of campaigns) campaign.close()
  }
}
await pair([out, loose], [], true)
if (sides.every(side => side.runtime.assetsSupported)) {
  const side = sides[0]
  const campaign = side.openCampaign(mod, side.runtime, side.folder)
  const scratch = mkdtempSync(join(work, 'snapshot-'))
  try {
    writeFileSync(data, '[ ]\n')
    assert.notEqual(run(true, 'check', mod).campaignSha256, bundled.campaignSha256)
    const options = side.customOptions(side.runtime, {}, campaign.pack)
    assert.throws(() => options.load('C01', scratch, false, 'regular'), /assets changed/)
    await pair([mod, assetZip], [], true)
  } finally {
    campaign.close()
    rmSync(scratch, { recursive: true, force: true })
    writeFileSync(data, '[]\n')
  }
  await pair([mod, assetZip], [{ id: 'C01', kind: 'NEXT' }, { id: 'C02', kind: 'END' }])
  await pair([tree, clean], [{ id: 'C01', kind: 'NEXT' }, { id: 'C02', kind: 'END' }])
  console.log('PASS asset mismatch before briefing, snapshot recheck and modded campaign progression')
} else {
  assert.ok(!release, 'Release package must support assets')
  assert.throws(() => sides[0].openCampaign(assetZip, sides[0].runtime, sides[0].folder), /mod-capable/)
  console.log('PASS older preview player rejects asset overrides')
}
await pair([modZip, modZip], [{ id: 'C01', kind: 'NEXT' }, { id: 'C02', kind: 'END' }])
await pair([adapted, converted], [{ id: 'C01', kind: 'END' }])
await pair([source, out], [{ id: 'C01', kind: 'RETRY', initial: 'easy', switchTo: 'regular' },
  { id: 'C01', kind: 'NEXT', initial: 'regular', switchTo: 'easy', level: 'easy' }, { id: 'C02', kind: 'END' }])
await pair([hub, hubZip], [{ id: 'C01', markers: [0], kind: 'NEXT' },
  { id: 'C02', kind: 'RETRY' }, { id: 'C02', kind: 'NEXT' },
  { id: 'C01', markers: [1], kind: 'NEXT' }, { id: 'C03', kind: 'END' }])
console.log('PASS playable hub, return after retry, both required missions and shared completion')
await pair([fork, forkZip], [{ id: 'C01', markers: [1], draw: true, kind: 'HOLD' },
  { id: 'C01', kind: 'HOLD' }, { id: 'C01', markers: [0, 1], kind: 'HOLD' },
  { id: 'C01', markers: [1], kind: 'NEXT' }, { id: 'C03', kind: 'END' }])
console.log('PASS two loopback clients, mismatched packs, readiness, difficulty fallback, branching and saves using synthetic game outcomes')
console.log('TEST_ZIP=' + out)
