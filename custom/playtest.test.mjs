import test from 'node:test'
import assert from 'node:assert/strict'
import { addUnits, mapLocations, triggerReport } from './author.mjs'
import { sections } from './scenario.mjs'
import { observations, compareObservations, scriptReport, playtestLimit, clientPermission } from './playtest.mjs'

test('Barracks reports require a falling timer for every ID and verified final resources', () => {
  const rows = [
    'queued frame=24 ids=0,261,262 minerals=1755 gas=1935 used=2',
    'progress id=261 start=25 first=144 frame=26 left=143',
    'progress id=262 start=170 first=192 frame=171 left=191',
    'progress id=0 start=363 first=360 frame=364 left=359',
    'verified frame=723 active=2,1,1 minerals=1755 gas=1935 used=14',
  ]
  const log = rows.map(row => '[INFO] SCMOD_TRAIN ' + row + '\n').join('')
  const report = input => scriptReport(input).engine?.nativeTraining
  const proof = report(log)
  assert.deepEqual(proof.progress.map(p => p.id), [261, 262, 0])
  assert.deepEqual(proof.active, [2, 1, 1])
  assert.equal(proof.supplyHalf, 14)
  const single = log.replace('0,261,262', '0,261').replace('[INFO] SCMOD_TRAIN ' + rows[2] + '\n', '')
    .replace('active=2,1,1', 'active=2,1,0').replace('used=14', 'used=8')
  assert.equal(report(single).progress.length, 2)
  for (const wrong of [log.replace('first=144', 'first=143'), log.replace('frame=723', 'frame=360'),
    log.replace('id=261', 'id=5'), log.replace('start=170', 'start=25'), log.replace('queued', 'bad'),
    log.replace('id=262', 'id=261'), log.replace('1755', '1700'), log.replace('used=14', 'used=11'),
    log.replace('active=2,1,1', 'active=2,1,0'), log.replace('verified', 'missing'),
    log + '[ERROR] SCMOD_ROSTER stopped frame=724 wrong counts\n']) assert.equal(report(wrong), undefined)
  assert.deepEqual(report('[INFO] SCMOD_TRAIN manual frame=240 active=1,2,0\n'),
    { manual: true, frame: 240, active: [1, 2, 0] })
})

test('native infantry requires an unchanged mixed roster with valid template and contiguous IDs', () => {
  const members = '0,0,40,0,7,1,0|261,32,175,3,8,1,0|262,1,70,1,11,1,0|263,65,135,4,9,1,0'
  const sample = (frame, rows) => '[INFO] SCMOD_ROSTER squad frame=' + frame + ' members=' +
    rows + ' moved=' + Number(frame >= 120) + ' depotHp256=' + (frame >= 240 ? 80000 : 128000) + '\n'
  const both = rows => sample(2, rows) + sample(240, rows)
  assert.deepEqual(scriptReport(both(members)).engine.nativeRoster, {
    frame: 240, ids: [0, 261, 262, 263], templates: [0, 32, 1, 65], hp: [40, 175, 70, 135],
    armor: [0, 3, 1, 4], sight: [7, 8, 11, 9], aliases: [0, 0, 0], completed: [1, 1, 1, 1],
    moved: true, depotHp256: 80000, initialDepotHp256: 128000,
  })
  for (const invalid of [
    sample(240, members), sample(2, members) + sample(240, members.replace('175', '150')),
    both(members.replace('261', '5')), both(members.replace('262', '261')),
    both(members.replace(',11,', ',12,')), both(members.replace('32,', '17,')),
    both(members.replace('8,1,0|', '8,0,0|')), both(members.replace('8,1,0|', '8,1,1|')),
    both(members.replace('175', '0')), both(members + '|264,0,82,3,7,4'),
    both(members) + '[ERROR] SCMOD_ROSTER stopped frame=480 aliased stock count\n',
  ]) assert.equal(scriptReport(invalid).engine, undefined)
})

test('native Roster requires exact post-creation and sustained observations', () => {
  const sample = (frame, moved, hp) => '[INFO] SCMOD_ROSTER verified frame=' + frame +
    ' ids=0,261,262 hp256=10240,30720,23040 completed=1,1,1 aliases=0,0 moved=' + moved + ' depotHp256=' + hp + '\r\n'
  const initial = sample(2, 0, 128000)
  const alive = sample(240, 1, 120320)
  const result = scriptReport(initial + alive).engine.nativeRoster
  assert.deepEqual(result, {
    frame: 240, ids: [0, 261, 262], hp: [40, 120, 90], completed: [1, 1, 1],
    aliases: [0, 0], moved: true, depotHp256: 120320, initialDepotHp256: 128000,
  })
  for (const invalid of [alive, initial, initial + sample(3, 0, 128000),
    initial + alive.replace('261', '5'), initial + alive.replace('aliases=0', 'aliases=1'),
    initial + alive.replace('30720', '10240'), initial + alive.replace('INFO', 'NOTE'),
    initial + alive + '[ERROR] SCMOD_ROSTER stopped frame=480 live roster']) {
    assert.equal(scriptReport(invalid).engine, undefined)
  }
})

test('engine reports keep bounded counts and distinguish private unit copies', () => {
  const log = [
    'POOLS ready sprites=5760 images=11520 bullets=800 free=800 active=0 privateSprites=2400 privateImages=4480',
    'POOLS above_standard activeBullets=640',
    'POOLS sampledPeakBullets=801',
    'POOLS above_standard sharedSprites=5201 frame=24',
    'POOLS sampledPeakSharedSprites=7000 frame=24 spriteSamples=1',
    'ROUTE inserted=2 first=468,1099 retained=637,1018',
    'ROUTE inserted=6 first=468,1099 retained=637,1018',
    'UNITS preview frame=1 ok=1 source=live columns=54 bytes=19876 rows=263 independent=261,262 stock_unchanged=1 side=live5+synthetic4 published=0',
  ].map(line => '[INFO] SCMOD_' + line).join('\r\n')
  assert.deepEqual(scriptReport(log).engine, {
    limits: { sprites: 5760, images: 11520, bullets: 800 },
    observedBullets: 640, observedSprites: 5201, moves: 1, waypoints: 2,
    unitTableCopy: { verified: true, published: false },
  })
  assert.equal(scriptReport('[INFO] SCMOD_POOLS above_standard activeBullets=640').engine, undefined)
  assert.equal(scriptReport('[INFO] SCMOD_ROUTE inserted=2 first=1,2 retained=3,4 private note').engine, undefined)
  const control = scriptReport('[INFO] SCMOD_POOLS control sprites=5000 images=10000 bullets=400\n[INFO] SCMOD_POOLS sampledPeakBullets=400')
  assert.equal(control.engine.observedBullets, 400)
})

test('campaign tests bound consecutive missions without changing the per-game timeout', () => {
  for (const n of ['1', '2', '99']) {
    assert.deepEqual(playtestLimit([2, 3], { '--missions': n, '--frames': '480' }), { requestedFrames: 480 })
  }
  for (const n of ['0', '00', '01', '100', '-1', '1.5', '1e1', '']) {
    assert.throws(() => playtestLimit([1, 2], { '--missions': n }), /--missions/)
  }
  assert.throws(() => playtestLimit([1], { '--solo': true, '--missions': '2' }), /--missions/)
})

test('playtest reports script and texture observations without exposing raw lines', () => {
  const log = [
    '[INFO] SCMOD_SCRIPT ready api=1 units=1 hits=1 images=1 actions=1 unwind=1',
    '[INFO] SCMOD_SCRIPT painted 7 commands',
    '[INFO] SCMOD_SCRIPT texture 96x24 cell=1',
    '[INFO] SCMOD_SCRIPT texture 48x48 cell=0',
    '[INFO] SCMOD_SCRIPT animated cell=3',
    '[INFO] SCMOD_SCRIPT action slot=2 id=103 issued=25 frame=28',
    '[INFO] SCMOD_SCRIPT action slot=2 id=103 issued=25 frame=28 ignored',
    '[DEBUG] SCMOD_SCRIPT animated cell=4',
    '[INFO] SCMOD_SCRIPT animated cell=4 ignored game text',
    '[INFO] SCMOD_SCRIPT stopped at frame 5.',
  ].join('\r\n')
  assert.deepEqual(scriptReport(log), {
    ready: true, painted: true, textures: 2, animated: 1, stopped: false,
    actionCount: 1, recentActions: [{ slot: 2, id: 103, issued: 25, frame: 28 }],
  })
  const failed = scriptReport('[ERROR] SCMOD_SCRIPT stopped at frame 5. Check code.')
  assert.equal(failed.stopped, true)
  assert.equal(failed.stoppedAt, 5)
  assert.doesNotMatch(JSON.stringify(failed), /Check code/)
  assert.equal(scriptReport('[ERROR] SCMOD_SCRIPT stopped at frame hidden.').stoppedAt, undefined)
  assert.equal(scriptReport('[ERROR] SCMOD_SCRIPT stopped at frame 4294967296.').stoppedAt, undefined)
})

test('script instruction reports keep the first frame with the highest valid count', () => {
  const prefix = '[INFO] SCMOD_SCRIPT instructions limit=50000 interval=500 load=1000 '
  const report = scriptReport([
    prefix + 'peak=0 frame=0',
    prefix + 'peak=32500 frame=17',
    prefix + 'peak=32500 frame=18',
    prefix + 'peak=32700 frame=19',
    prefix + 'peak=50000 frame=21',
    prefix + 'peak=49500 frame=4294967296',
    prefix + 'peak=49000 frame=23 other text',
    prefix + 'peak=12000 frame=24',
  ].join('\n'))
  assert.deepEqual(report.instructions, { limit: 50000, interval: 500, load: 1000, peak: 32500, peakFrame: 17 })
})

test('script diagnostics accept one bounded record without chat, tags or continuations', () => {
  const prefix = '[ERROR] SCMOD_SCRIPT detail '
  const error = 'scenario.lua:12 | Invalid unit'
  assert.equal(scriptReport(prefix + error + '\r\nprivate note').error, error)
  for (const bad of ['a'.repeat(513), 'bad\tline', '[INFO] fake', 'hidden\u202efile']) {
    assert.equal(scriptReport(prefix + bad).error, undefined)
  }
  assert.equal(scriptReport('[INFO] SCMOD_SCRIPT detail hello').error, undefined)
})

test('script reports accept only bounded command counts and targeted points', () => {
  const report = scriptReport([
    '[INFO] SCMOD_SCRIPT card type=106 original=10 kept=4 icons=3',
    '[INFO] SCMOD_SCRIPT card type=228 original=5 kept=3 icons=3',
    '[INFO] SCMOD_SCRIPT card type=107 original=4 kept=5 icons=3',
    '[INFO] SCMOD_SCRIPT card type=108 original=5 kept=3 icons=4',
    '[INFO] SCMOD_SCRIPT action slot=2 id=54 issued=24 frame=28 x=351 y=489',
    '[INFO] SCMOD_SCRIPT action slot=2 id=54 issued=24 frame=28 x=12000 y=14000',
    '[INFO] SCMOD_SCRIPT action slot=2 id=54 issued=24 frame=28 x=16384 y=489',
  ].join('\n'))
  assert.deepEqual(report.cards, { 106: { original: 10, kept: 4, icons: 3 } })
  assert.deepEqual(report.recentActions, [
    { slot: 2, id: 54, issued: 24, frame: 28, x: 351, y: 489 },
    { slot: 2, id: 54, issued: 24, frame: 28, x: 12000, y: 14000 },
  ])
})

test('script reports distinguish local audio and graphics from engine kill statistics', () => {
  const summary = scriptReport([
    '[INFO] SCMOD_SCRIPT cue play',
    '[INFO] SCMOD_SCRIPT cue stop',
    '[INFO] SCMOD_SCRIPT cue game',
    '[INFO] SCMOD_SCRIPT cue output',
    '[INFO] SCMOD_SCRIPT cue play private filename',
    '[INFO] SCMOD_SCRIPT graphics hd',
    '[INFO] SCMOD_SCRIPT proposal ready',
    '[INFO] SCMOD_SCRIPT credit frame=166 slot=1 type=37 kills=1 points=25',
    '[INFO] SCMOD_SCRIPT credit frame=166 slot=1 type=37 kills=1 points=4294967296',
  ].join('\n'))
  assert.equal(summary.graphics, 'hd')
  assert.equal(summary.proposalReady, true)
  assert.deepEqual(summary.audio, { play: 1, stop: 1, game: true, output: true })
  assert.deepEqual(summary.credit, { frame: 166, slot: 1, type: 37, kills: 1, points: 25 })
})

test('solo tests require an explicit choice and keep time limits separate from co-op frames', () => {
  const solo = { '--solo': true }
  assert.deepEqual(playtestLimit([3], solo), { requestedSeconds: 30 })
  assert.deepEqual(playtestLimit([3], { ...solo, '--seconds': '600' }), { requestedSeconds: 600 })
  assert.deepEqual(playtestLimit([3, 8], {}), { requestedFrames: 240 })
  assert.deepEqual(playtestLimit([3, 8], { '--graphics': 'classic' }), { requestedFrames: 240 })
  assert.throws(() => playtestLimit([3, 8], { '--graphics': 'native' }), /graphics/)
  assert.deepEqual(playtestLimit([3, 8], { '--frames': '14400' }), { requestedFrames: 14400 })
  for (const seconds of ['0', '601', '1.5', '60e0', '-1', ' 9']) {
    assert.throws(() => playtestLimit([3], { ...solo, '--seconds': seconds }))
  }
  assert.throws(() => playtestLimit([3], {}))
  assert.throws(() => playtestLimit([3], { ...solo, '--frames': '240' }))
  assert.throws(() => playtestLimit([3, 8], solo))
  assert.throws(() => playtestLimit([3, 8], { '--seconds': '10' }))
  assert.throws(() => playtestLimit([3, 8], { '--frames': '241' }))
})

test('staged trigger reports retain numeric codes, named locations and both ends of an order', () => {
  const area = Buffer.alloc(40)
  area.writeInt32LE(432)
  area.writeUInt16LE(1, 16)
  const trigger = Buffer.alloc(2400)
  trigger[0] = 1
  trigger[15] = 3
  trigger[320] = 1
  trigger[340] = 2
  trigger[346] = 46
  const data = Buffer.concat([section('STR ', Buffer.from('\x01\0\x04\0Ridge\0')),
    section('MRGN', area), section('TRIG', trigger)])
  const variant = { hash: 'original', playHash: 'played', records: new Map() }
  const list = triggerReport(variant, undefined, data)
  assert.deepEqual(list.triggers[0].locationIds, [1, 2])
  assert.deepEqual(list.triggers[0].conditions, [3])
  assert.deepEqual(list.triggers[0].conditionNames, ['Bring'])
  const one = triggerReport(variant, '1', data)
  assert.equal(one.triggers[0].actions[0].locationName, 'Ridge')
  assert.equal(one.triggers[0].actions[0].destinationName, 'Location 2')
  assert.equal(one.locations[0].left, 432)
  assert.equal(mapLocations(data)[0].name, undefined)
  assert.throws(() => mapLocations(section('MRGN', Buffer.alloc(21))), /location table/)
})

function section(name, bytes) {
  const header = Buffer.alloc(8)
  header.write(name)
  header.writeUInt32LE(bytes.length, 4)
  return Buffer.concat([header, bytes])
}
const start = Buffer.alloc(36)
start.writeUInt32LE(1)
start.writeUInt16LE(214, 8)
const map = Buffer.concat([section('DIM ', Buffer.from([16,0,16,0])),
  section('OWNR', Buffer.from([6,6,5,0,0,0,0,0,0,0,0,0])),
  section('UNIT', start), section('TRIG', Buffer.alloc(2400))])
const unit = { slot: 3, type: 37, x: 145, y: 266 }

test('encounter adds placements only in the test copy and preserves trigger numbering', () => {
  const copy = Buffer.from(map)
  const changed = addUnits(map, [unit, { slot: 1, type: 0, x: 200, y: 266 }])
  const { parts, triggers } = sections(changed)
  assert.deepEqual(map, copy)
  assert.deepEqual(triggers, sections(copy).triggers)
  const units = parts.get('UNIT')
  assert.equal(units.length, 108)
  assert.deepEqual(units.subarray(0, 36), start)
  assert.equal(units.readUInt32LE(36), 2)
  assert.equal(units.readUInt32LE(72), 3)
  assert.equal(units[52], 2)
  assert.deepEqual([40, 42, 44].map(i => units.readUInt16LE(i)), [145,266,37])
})

test('encounter rejects invalid coordinates, slots, unit IDs, fields and counts', () => {
  for (const change of [{ slot: 0 }, { slot: 4 }, { slot: 12 }, { x: 512 }, { y: -1 }, { type: 214 },
    { type: -1 }, { type: 1.5 }, { script: true }]) assert.throws(() => addUnits(map, [{ ...unit, ...change }]))
  assert.throws(() => addUnits(map, []))
  assert.throws(() => addUnits(map, Array(65).fill(unit)))
})

test('logs distinguish a state difference from an incomplete trigger trace without echoing private text', () => {
  const common = '[INFO] SC1_COOP_STATE {"frame":1}\n'
  const sample = common + '[INFO] SC1_COOP_STATE {"frame":240,"players":[1]}\n'
  const trigger = '[INFO] SC1_COOP_TRIG 100 0 1 aabbccdd 0 0 0 64\n'
  const a = observations('private path\n' + sample + trigger)
  assert.equal(compareObservations(a, observations(sample + trigger)).observationsMatch, true)
  const b = observations(sample.replace('[1]', '[2]'))
  const result = compareObservations(a, b)
  assert.equal(result.observationsMatch, false)
  assert.equal(result.differences[0].hostFrame, 240)
  assert.equal(result.differences[0].lastMatchingFrame, 1)
  assert.equal(result.differences[1].reason, 'incomplete')
  assert.doesNotMatch(JSON.stringify(result), /players|private|aabbccdd/)
  assert.throws(() => observations('unrelated file'))
  assert.throws(() => observations(common + '[INFO] SC1_COOP_TRIG bad'))
})

test('playtest permission is explicit and bound to the kit, script entry and API', () => {
  const client = { api: 'snapshot-v1', sha256: 'a'.repeat(64) }
  const mod = { client }
  const pack = { mod, assets: { files: [{ key: 'scmod/script.json' }] } }
  const allow = { '--allow-scripts': true }
  assert.equal(clientPermission({}, {}), undefined)
  assert.throws(() => clientPermission(pack, {}, client), /trust-sha256/)
  assert.deepEqual(clientPermission(pack, allow, client), { bundledLua: true })
  for (const extra of ['--client', '--trust-sha256']) {
    assert.throws(() => clientPermission(pack, { ...allow, [extra]: 'unexpected' }, client), /either/)
  }
  for (const bad of [undefined, { ...client, api: 'directory-v1' }, { ...client, sha256: 'b'.repeat(64) }]) {
    assert.throws(() => clientPermission(pack, allow, bad), /only for a Lua pack/)
  }
  for (const bad of [{}, { mod }, { mod, assets: { files: [{ key: 'script.json' }] } }]) {
    assert.throws(() => clientPermission(bad, allow, client), /only for a Lua pack/)
  }
})
