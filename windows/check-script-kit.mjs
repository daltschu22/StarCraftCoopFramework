// Exercise an extracted Script Kit without Rust, Python or Node on the
// child processes' search path. The client is inspected only as data.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

const [, , folder, dll] = process.argv
if (!folder || !dll) throw Error('Pass an extracted Script Kit folder and a reviewed Lua client file.')
const kit = resolve(folder)
const client = resolve(dll)
const root = resolve(import.meta.dirname, '..')
const checker = join(kit, 'scmod-script.exe')
// Check Rust diagnostic paths even when testing a build from another PC.
for (const file of [checker, client]) {
  const bytes = readFileSync(file).toString('latin1')
  assert.ok(!/[a-z]:[\\/]users[\\/]/i.test(bytes),
    basename(file) + ' contains a Windows profile path. Rebuild with the scripting build scripts.')
}
const work = mkdtempSync(join(root, 'local', 'desktop-script-kit-'))
const project = join(work, 'campaign')
const examples = join(kit, 'examples')
let exe = join(kit, 'coop-pack.exe')
const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const parse = file => JSON.parse(readFileSync(file, 'utf8'))
const options = { cwd: work, windowsHide: true, encoding: 'utf8', timeout: 120000 }
execFileSync('python', [join(root, 'custom/test_maps.py'), project, '--live'],
  options)
options.env = { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP,
  TMP: process.env.TMP, Path: join(process.env.SystemRoot, 'System32') }
function run(success, ...args) {
  const child = spawnSync(exe, args, options)
  assert.ifError(child.error)
  const r = JSON.parse(child.stdout)
  assert.equal(r.ok, success, r.error ?? args[0])
  assert.equal(child.status, success ? 0 : 1)
  return r
}
function pack(...args) { return run(true, ...args) }
function reject(pattern, ...args) { assert.match(run(false, ...args).error, pattern) }
const flags = ['--client', client, '--lua', join(examples, 'dispatch.lua')]
const help = pack('--help').usage
assert.ok(help.some(line => line.startsWith('coop-pack script ')))
assert.ok(help.some(line => line.startsWith('coop-pack playtest ') && line.includes('--solo')))
if (existsSync(join(kit, 'custom', 'lua.json'))) {
  assert.match(readFileSync(join(kit, 'LUA-API.md'), 'utf8'), /## Keep choices across missions/)
  assert.ok(help.filter(line => line.startsWith('coop-pack playtest ')).every(line => line.includes('--allow-scripts')))
  reject(/Invalid option/, 'playtest', project, '--allow-scripts', '--allow-scripts')
}
reject(/--solo/, 'playtest', join(project, 'solo.scx'))
reject(/1 to 600/, 'playtest', join(project, 'solo.scx'), '--solo', '--seconds', '601')
reject(/two-player mission/, 'playtest', project, '--solo')
const trial = JSON.parse(execFileSync(checker, [
  'check', join(examples, 'impact.lua'), '40', '--units', join(examples, 'impacts.json'),
], options))
assert.equal(trial.firstUnitWrite, 34)
assert.equal(trial.weaponHits, 2)
assert.equal(trial.instructions.limit, 50000)
assert.equal(trial.instructions.interval, 500)
assert.ok(trial.instructions.peakFrame <= 40)
const beacon = JSON.parse(execFileSync(checker, [
  'check', join(examples, 'beacon.lua'), '48', '--config', join(examples, 'beacon.json'),
  '--units', join(examples, 'beacon-field.json'), '--width', '2048', '--height', '2048',
], options))
assert.deepEqual([beacon.actionsAccepted, beacon.actionsIgnored, beacon.counters['Gas(2)']], [1, 1, 1])
assert.deepEqual([beacon.units['1'].target_x, beacon.units['1'].target_y], [520, 360])
const invalid = join(work, 'frame error.lua')
writeFileSync(invalid, 'return function(f, g) if f == 96 then g.set_minerals(3, -1) end end')
const short = pack('script', project, '--client', client, '--lua', invalid, '--frames', '95')
assert.equal(short.script.lastFrame, 95)
assert.equal(short.script.instructions.limit, 50000)
assert.deepEqual(short.script.skippedAnimations, [])
assert.deepEqual(short.script.warnings, [])
const failed = join(work, 'failed.zip')
reject(/Frame 96 failed.*integer counter/i, 'script', project, failed, '--client', client, '--lua', invalid)
reject(/frame error\.lua.*Frame 96 failed.*lua.*:1.*peak \d+ instructions/i, 'script', project, '--client', client, '--lua', invalid)
assert.equal(existsSync(failed), false)
// Exercise the packaged process itself. Cargo test builds can have
// different unwinding behavior from the Windows release executable.
for (const statement of [
  'g.set_minerals(1, -1)', 'last(3, 1)', 'while true do end',
  'g.set_hp(12345, 100)', 'ui.text(12, 40, 0, 0xff00ff44, "bad")',
  'for i=1,129 do ui.rect(5,5,9,9,0xff00ff44) end',
  'local t="A" for i=1,24 do t=t..t end', 'local n=1 // 0',
  'g.hits(12345)', 'ui.button(-1, "Send", 32, 60, 100, 52)',
]) {
  const entry = join(work, 'invalid.json')
  writeFileSync(invalid, `local last
    return function(f,g,ui)
      if f == 95 then last = g.set_gas end
      if f == 96 then g.set_gas(3, 25) ${statement} end
    end`)
  const child = spawnSync(checker, ['build', invalid, entry, '110'], options)
  assert.ifError(child.error)
  assert.equal(child.status, 1, statement)
  assert.match(child.stderr, /Frame 96 failed/, statement)
  assert.equal(existsSync(entry), false)
}
const restart = JSON.parse(execFileSync(checker, ['check', join(examples, 'dispatch.lua'), '14401'], options))
assert.equal(restart.lastFrame, 14401)
assert.equal(restart.firstWrite, 96)
console.log('PASS controlled failures and rehearsal past the old frame limit')

const scale = join(work, 'large-fixture.json')
const scaleScript = join(work, 'large.lua')
const scaleConfig = join(work, 'large-config.json')
writeFileSync(scaleConfig, JSON.stringify({ requires: ['info', 'helpers', 'save'] }))
writeFileSync(scale, JSON.stringify({
  units: Array.from({ length: 3400 }, () => ({ slot: 1, kind: 0, x: 256, y: 448, hp: 40, max_hp: 40 })),
  changes: Array.from({ length: 1600 }, (_, i) => ({ frame: 2, id: i + 2, hp: 39, source: 1, weapon: 0 })),
}))
writeFileSync(scaleScript, `return function(f,g)
  if f==0 then
    local n=0
    for i,id in ipairs(g.units()) do n=n+1 end
    g.save("units",n)
  elseif f==1 then
    local n=0
    for i,id in pairs(g.units()) do n=n+1 end
    g.save("ordered",n)
  elseif f==2 then
    g.save("dropped",g.hits_dropped())
    g.save("seen",#g.hits())
    g.save("resume",g.info().resumed)
    g.checkpoint()
  end
end`)
const large = JSON.parse(execFileSync(checker, ['check', scaleScript, '3', '--config', scaleConfig, '--units', scale,
  '--saved', join(examples, 'reserves-start.json'), '--resumed', 'true'], { ...options, maxBuffer: 16 * 1024 * 1024 }))
assert.equal(large.checkpoint.frame, 2)
assert.deepEqual(large.checkpoint.values, { ...large.saved, units: 3400, ordered: 3400, dropped: 1088, seen: 512, resume: true })
assert.equal(large.hitsDropped, 1088)
console.log('PASS 3400 units, 1600 simultaneous hits, resume and checkpoint')
const solo = pack('script', join(project, 'solo.scx'), ...flags)
assert.equal(solo.mod.mode, 'solo')
assert.equal(solo.script.firstWrite, 96)
const base = pack('check', project)
const reserveFlags = ['--client', client, '--lua', join(examples, 'reserves.lua'), '--config', join(examples, 'reserves.json')]
const reserveZip = join(work, 'Reserves.zip')
const reserves = pack('script', project, reserveZip, ...reserveFlags, '--difficulty', 'easy')
assert.equal(reserves.mod.campaignValues, 1)
assert.deepEqual(reserves.script.saved, {})
assert.deepEqual(reserves.script.proposal, { depot: 'North', open: true, stock: 25 })
const carried = pack('script', project, ...reserveFlags, '--mission', 'C03', '--saved', join(examples, 'reserves-start.json'))
assert.deepEqual(carried.script.saved, reserves.script.proposal)
assert.deepEqual(carried.script.proposal, { depot: 'North', open: false, stock: 0 })
assert.equal(carried.campaignSha256, reserves.campaignSha256, 'Offline snapshots must never be packed')
assert.equal(pack('verify', reserveZip, '--sha256', reserves.archiveSha256).mod.campaignValues, 1)
reject(/campaignValues 1 with a co-op mod or solo campaign/, 'script', join(project, 'solo.scx'), ...reserveFlags)
reject(/save capability/, 'script', project, ...flags, '--saved', join(examples, 'reserves-start.json'))
console.log('PASS saved-value rehearsal, opt-in, solo rejection and pack identity independent of test values')
const zip = join(work, 'New script.zip')
const preview = pack('script', project, ...flags)
assert.equal(preview.preview, true)
assert.equal(preview.canPackage, true)
assert.equal(pack('script', project, ...flags, '--frames', '0').campaignSha256, preview.campaignSha256)
const baseZip = join(work, 'base.zip')
pack('pack', project, baseZip)
assert.equal(pack('script', baseZip, ...flags).campaignSha256, preview.campaignSha256)
const built = pack('script', project, zip, ...flags)
assert.equal(built.campaignSha256, preview.campaignSha256)
assert.equal(built.archiveSha256, digest(zip))
assert.equal(built.mod.client.sha256, digest(client))
assert.equal(built.assets.count, 1)
assert.equal(built.script.overlayFrames, 240)
const gameLog = join(work, 'coop.0.log')
const header = '[src\\mod_assets.rs:12][INFO] SC1_MOD_'
writeFileSync(gameLog, [
  header + 'ASSETS 1 files ' + built.assets.sha256,
  header + 'READ scmod/script.json ' + built.assets.bytes,
  '[INFO] SCMOD_SCRIPT ready api=1 units=1 hits=1 images=1 actions=1 unwind=1',
  '[INFO] SCMOD_SCRIPT painted 4 commands',
  '[ERROR] SCMOD_SCRIPT stopped at frame 96. Private filename.',
  'Private invitation and chat.',
].join('\r\n'))
const report = pack('assets', zip, gameLog)
assert.equal(report.script.ready, true)
assert.equal(report.script.painted, true)
assert.equal(report.script.stoppedAt, 96)
assert.doesNotMatch(JSON.stringify(report), /private|invitation|filename/i)
reject(/asset|snapshot/i, 'assets', baseZip, gameLog)
const checked = pack('verify', zip, '--sha256', built.archiveSha256)
assert.deepEqual(checked.missions, base.missions)
assert.equal(checked.campaignSha256, preview.campaignSha256)
reject(/already|new local ZIP/i, 'script', project, zip, ...flags)
assert.equal(digest(zip), built.archiveSha256)
reject(/outside/i, 'script', project, join(project, 'copy.zip'), ...flags)
reject(/existing script/i, 'script', zip, ...flags)
if (existsSync(join(kit, 'custom', 'lua.json'))) {
  const inferred = pack('script', project, '--lua', join(examples, 'dispatch.lua'))
  assert.equal(inferred.campaignSha256, preview.campaignSha256)
  assert.equal(inferred.mod.client.sha256, digest(client))
  assert.equal(pack('script', project, ...reserveFlags.slice(2), '--difficulty', 'easy').campaignSha256,
    reserves.campaignSha256)
  console.log('PASS Map Kit default targets the identical launcher client, including saved campaigns')
} else reject(/--client/, 'script', project, '--lua', join(examples, 'dispatch.lua'))
reject(/--frames/, 'script', project, ...flags, '--frames', '518401')
reject(/rehearsal failed/i, 'script', project, '--client', client, '--lua', join(examples, 'radio.lua'))
assert.equal(pack('check', project).campaignSha256, base.campaignSha256)
assert.equal(existsSync(join(project, 'assets')), false)

// A standard row and an unrelated private table share this synthetic
// directory. Only the known entry can be used for a pose.
const poses = join(work, 'Animation project')
pack('init', project, poses)
const manifest = join(poses, 'mod.json')
writeFileSync(manifest, JSON.stringify({ ...parse(manifest), assets: true }))
const table = Buffer.alloc(40)
table.writeUInt16LE(28)
table[2] = 5
table.write('SCPE', 6)
table[14] = 2
table.write('DATA', 18)
table.set([42, 0, 6, 0, 77, 0, 18, 0, 255, 255, 0, 0], 28)
mkdirSync(join(poses, 'assets', 'scripts'), { recursive: true })
const asset = join(poses, 'assets', 'scripts', 'iscript.bin')
writeFileSync(asset, table)
const poseConfig = join(work, 'poses.json')
const poseSource = join(work, 'poses.lua')
const poseUnits = join(work, 'poses-units.json')
writeFileSync(poseConfig, JSON.stringify({ requires: ['animations'] }))
writeFileSync(poseSource, 'return function(f,g) if not g.play(1,0) or g.play(1,0,77) then invalid() end end')
writeFileSync(poseUnits, JSON.stringify({ units: [{ slot: 1, kind: 0, hp: 30, max_hp: 40, x: 32, y: 32, script: 42 }] }))
const poseArgs = ['script', poses, '--client', client, '--lua', poseSource,
  '--config', poseConfig, '--units', poseUnits, '--frames', '0']
const mixed = pack(...poseArgs).script
assert.deepEqual(mixed.skippedAnimations, [77])
assert.match(mixed.warnings[0], /iscript\.bin.*77/)
assert.equal(mixed.firstUnitWrite, 0)
table[14] = 18
writeFileSync(asset, table)
reject(/Invalid iscript\.bin/, ...poseArgs)

const edit = join(work, 'HUD project')
pack('init', project, edit)
const config = join(edit, 'mod.json')
const mod = { ...parse(config), assets: true }
const ui = join(edit, 'assets', 'scmod', 'ui')
mkdirSync(ui, { recursive: true })
copyFileSync(join(examples, 'ui', 'operator.png'), join(ui, 'operator.png'))
writeFileSync(config, JSON.stringify(mod))
{
  const dev = join(work, 'scratch')
  const entry = join(work, 'relay.lua')
  const script = readFileSync(join(examples, 'relay.lua'), 'utf8')
  const art = join(edit, 'assets', 'texture.dds')
  const bytes = Buffer.alloc(8 * 1024 * 1024, 23)
  writeFileSync(art, bytes)
  writeFileSync(entry, script)
  const inputs = ['--client', client, '--lua', entry, '--config', join(examples, 'relay.json'),
    '--units', join(examples, 'relay-field.json'), '--frames', '48']
  const build = () => pack('script', edit, ...inputs, '--dev', dev)
  const first = build()
  assert.equal(first.development.reusedFiles, 0)
  assert.equal(first.script.actionsAccepted, 2)
  assert.deepEqual(first.script.switches, [1, 256])
  assert.deepEqual(first.script.notes.map(n => n.frame), [8, 14, 21, 26])
  writeFileSync(entry, script.replace('pause = 13', 'pause = 17'))
  const second = build()
  assert.equal(second.development.copiedBytes, 0)
  assert.equal(second.development.reusedBytes, first.development.copiedBytes)
  assert.equal(second.script.notes[2].frame, 25)
  assert.notEqual(first.campaignSha256, second.campaignSha256)
  assert.equal(pack('check', first.development.folder).campaignSha256, first.campaignSha256)
  const exported = pack('script', edit, join(work, 'edited.zip'), ...inputs)
  assert.equal(exported.campaignSha256, second.campaignSha256)
  assert.equal(pack('verify', exported.output, '--sha256', exported.archiveSha256).campaignSha256, second.campaignSha256)
  console.log('PASS relay edit, recovery and verified ZIP. Asset bytes copied and elapsed ms',
    [first, second].map(r => [r.development.copiedBytes, r.development.elapsedMs]))
  bytes[1]++
  writeFileSync(art, bytes)
  const changed = build()
  assert.equal(changed.development.copiedBytes, bytes.length)
  assert.notEqual(changed.campaignSha256, second.campaignSha256)
  const corrupt = join(changed.development.folder, 'assets', 'texture.dds')
  writeFileSync(corrupt, Buffer.alloc(bytes.length, 22))
  assert.deepEqual(readFileSync(art), bytes)
  const repaired = build()
  assert.equal(repaired.development.copiedBytes, bytes.length)
  assert.equal(repaired.campaignSha256, changed.campaignSha256)
  reject(/outside/, 'script', edit, ...inputs, '--dev', join(edit, 'cache'))
  writeFileSync(entry, 'return function(f,g) g.switch(257) end')
  reject(/Frame 0 failed/, 'script', edit, ...inputs, '--dev', dev)
  assert.equal(pack('check', repaired.development.folder).campaignSha256, repaired.campaignSha256)
  unlinkSync(art)
}
const radio = join(work, 'Radio.zip')
const hud = pack('script', edit, radio, '--client', client, '--lua', join(examples, 'radio.lua'))
assert.deepEqual(hud.script.images, { 'operator.png': [128, 32] })
assert.equal(hud.assets.count, 2)
assert.equal(hud.script.overlayFrames, 240)
assert.equal(pack('verify', radio).campaignSha256, hud.campaignSha256)
const data = join(edit, 'assets', 'scmod', 'data')
mkdirSync(data)
const cards = join(data, 'dispatch.json')
copyFileSync(join(examples, 'dispatch.json'), cards)
const briefing = ['--client', client, '--lua', join(examples, 'briefing.lua'), '--config', join(examples, 'briefing.json')]
const trialZip = join(work, 'Briefing.zip')
const regular = pack('script', edit, trialZip, ...briefing)
assert.deepEqual(regular.script.info.humans, [1, 2])
assert.equal(regular.script.notes[0].text, 'C01 regular P1/P2')
assert.equal(regular.assets.count, 3)
assert.equal(pack('verify', trialZip).campaignSha256, regular.campaignSha256)
const easy = pack('script', edit, ...briefing, '--difficulty', 'easy')
assert.equal(easy.script.notes[0].text, 'C01 easy P1/P2')
const third = pack('script', edit, ...briefing, '--mission', 'C03')
assert.equal(third.script.notes[0].text, 'C03 regular P3/P8')
for (const r of [easy, third]) assert.equal(regular.campaignSha256, r.campaignSha256)
reject(/mission and difficulty/, 'script', edit, ...briefing, '--mission', 'C03', '--difficulty', 'easy')
const png = join(work, 'Preview.png')
const draw = ['check', join(examples, 'briefing.lua'), '48', '--images', ui, '--data', data,
  '--config', join(examples, 'briefing.json'), '--draw', png, '--slot', '1', '--view', '1680x720']
execFileSync(checker, draw, options)
const pixels = readFileSync(png)
assert.equal(pixels.readUInt32BE(16), 1680)
assert.equal(pixels.readUInt32BE(20), 720)
assert.equal(spawnSync(checker, draw, options).status, 1)
writeFileSync(cards, '{"regular":"New orders"}')
assert.notEqual(pack('script', edit, ...briefing).campaignSha256, regular.campaignSha256)
writeFileSync(cards, '{"regular":null}')
reject(/JSON values/, 'script', edit, ...briefing)
unlinkSync(cards)
reject(/Missing declared JSON/, 'script', edit, ...briefing)
const missing = join(work, 'unknown.json')
writeFileSync(missing, JSON.stringify({ requires: ['unsupported'] }))
reject(/capability/, 'script', edit, ...flags, '--config', missing)
writeFileSync(missing, JSON.stringify({ requires: ['modules'], sources: { 'outside': '../other.lua' } }))
reject(/filenames alongside/, 'script', edit, ...flags, '--config', missing)
console.log('PASS modules, data, capability checks, offline image and three campaign variants')
const controls = pack('script', edit, '--client', client, '--lua', join(examples, 'transfer.lua'),
  '--units', join(examples, 'actions.json'), '--frames', '48')
assert.equal(controls.script.actionsAccepted, 2)
assert.equal(controls.script.actionsIgnored, 2)
assert.notEqual(controls.campaignSha256, hud.campaignSha256)
const bad = join(work, 'should not exist.zip')
writeFileSync(config, JSON.stringify({ ...mod, client: { api: 'snapshot-v1', sha256: '0'.repeat(64) } }))
reject(/different game client/, 'script', edit, bad, ...flags)
assert.equal(existsSync(bad), false)
writeFileSync(config, JSON.stringify(mod))
reject(/enclosing mod/, 'script', join(edit, 'campaign.json'), bad, ...flags)
const standalone = join(work, 'solo project')
pack('init', join(project, 'solo.scx'), standalone)
reject(/enclosing mod/, 'script', join(standalone, 'solo.scx'), bad, ...flags)
assert.equal(pack('script', standalone, ...flags).mod.mode, 'solo')
const index = join(edit, 'assets.json')
writeFileSync(index, '{}')
reject(/assets\.json/, 'script', edit, bad, ...flags)
unlinkSync(index)
const bin = join(edit, 'bin')
mkdirSync(bin)
const legacy = join(bin, 'shieldbattery_64.dll')
writeFileSync(legacy, 'legacy')
reject(/bundled client/, 'script', edit, bad, ...flags)
unlinkSync(legacy)
const anim = join(edit, 'assets', 'anim')
mkdirSync(anim)
const sprite = join(anim, 'main_001.anim')
writeFileSync(sprite, 'sample')
const blocked = pack('script', edit, ...flags)
assert.equal(blocked.canPackage, false)
assert.equal(blocked.art.hdAnimations, 1)
reject(/mainsd\.anim/, 'script', edit, bad, ...flags)
unlinkSync(sprite)
assert.equal(existsSync(bad), false)
writeFileSync(join(ui, 'damaged.png'), 'incomplete')
reject(/rehearsal failed/i, 'script', edit, bad, ...flags)
assert.equal(existsSync(bad), false)
assert.equal(existsSync(join(edit, 'assets', 'scmod', 'script.json')), false)
unlinkSync(join(ui, 'damaged.png'))
const broken = join(work, 'damaged kit')
mkdirSync(broken)
for (const name of ['bin', 'custom', 'lib', 'coop-pack.exe']) {
  cpSync(join(kit, name), join(broken, name), { recursive: true })
}
writeFileSync(join(broken, 'scmod-script.exe'), 'changed')
exe = join(broken, 'coop-pack.exe')
reject(/rehearsal tool has changed/, 'script', project, bad, ...flags)
assert.equal(existsSync(bad), false)
console.log('PASS offline examples, solo, campaign, preview, pack, hashes, animation and actions')
console.log('PASS refused overwrites, nested output, client swaps, stale indexes, broken art and changed tool')
console.log('Verified package codes', built.packCode, hud.packCode)
