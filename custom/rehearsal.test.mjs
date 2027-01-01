import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { runInNewContext } from 'node:vm'
import { timeline, timelineModel } from './rehearsal/timeline.mjs'
import { rehearsal, verifiedRecording } from './rehearsal/index.mjs'
import { demoPlan } from './rehearsal/demo.mjs'
import { loggedActions, digest, sha } from './rehearsal/files.mjs'
import { capture, materialize } from './rehearsal/inputs.mjs'

const root = join(import.meta.dirname, 'rehearsal')
const example = join(root, 'hold-line')
const options = { '--config': example + '.json', '--units': example + '-field.json',
  '--frames': '800', '--width': '2048', '--height': '2048' }
const fixture = () => JSON.parse(readFileSync(options['--units']))
const dir = t => {
  const path = mkdtempSync(join(tmpdir(), 'rehearsal-test-'))
  t.after(() => rmSync(path, { recursive: true, force: true, maxRetries: 4 }))
  return path
}
const json = (path, data) => { writeFileSync(path, JSON.stringify(data)); return path }

const bin = process.env.SCMOD_SCRIPT || resolve(import.meta.dirname, '../local/lua-release/scmod-script.exe')
const checkerTest = process.env.SCMOD_KIT || process.env.SCMOD_SCRIPT || existsSync(bin) ? test : test.skip
function tool(t) {
  if (process.env.SCMOD_KIT) return resolve(process.env.SCMOD_KIT)
  const kit = dir(t)
  mkdirSync(join(kit, 'custom'))
  copyFileSync(bin, join(kit, 'scmod-script.exe'))
  writeFileSync(join(kit, 'custom/script.sha256'), sha(readFileSync(bin)))
  return kit
}

test('only accepted synchronized deliveries are retained, including non-targeted actions', () => {
  const log = [
    '[INFO] SCMOD_NOTE frame=12 [INFO] SCMOD_SCRIPT action slot=1 id=4 issued=1 frame=2',
    '01:23:45 [INFO] SCMOD_SCRIPT action slot=2 id=99 issued=8 frame=12 x=432 y=0',
    '01:23:45 [INFO] SCMOD_SCRIPT action slot=1 id=7 issued=8 frame=12',
    '[INFO] SCMOD_SCRIPT other private data',
  ]
  assert.deepEqual(loggedActions(log.join('\r\n')), [
    { slot: 2, id: 99, issued: 8, frame: 12, x: 432, y: 0 }, { slot: 1, id: 7, issued: 8, frame: 12 },
  ])
  assert.throws(() => loggedActions(log[0]), /No accepted/)
  assert.throws(() => loggedActions(log[1] + ' bad'), /Malformed/)
  assert.throws(() => loggedActions(log[2].replace('issued=8', 'issued=12')), /Invalid/)
  assert.throws(() => loggedActions(log[2] + '\n' + log[2].replace('frame=12', 'frame=10')), /unordered/)
})

test('archives copy only the explicitly selected .rep, never open paths from metadata or overwrite', t => {
  const base = dir(t)
  const source = join(base, 'Last Replay.rep'), output = join(base, 'private.rep')
  const metadata = join(base, 'replay.json')
  const attempt = { format: 1, mission: 'C01', slots: [1, 2], mode: 'coop', largeMap: false,
    difficulty: 'regular', mapSha256: '1'.repeat(64), path: source, unrelated: 'private' }
  const archive = () => rehearsal('archive-replay', source, output, { '--metadata': metadata })
  json(metadata, { ...attempt, path: join(base, 'missing.rep') })
  writeFileSync(source, 'not a replay')
  assert.throws(archive, /header/)
  const sample = Buffer.from('c219c29301000000040000007365525301020304', 'hex') // Header-only test
  writeFileSync(source, sample)
  assert.throws(archive, /named by this attempt/)
  assert.ok(!existsSync(output))
  json(metadata, attempt)
  const r = archive()
  assert.equal(r.replaySha256, sha(sample))
  assert.deepEqual(readFileSync(output), sample)
  const manifest = JSON.parse(readFileSync(output + '.json'))
  assert.equal(manifest.mapSha256, attempt.mapSha256)
  assert.ok(!('path' in manifest || 'unrelated' in manifest))
  assert.throws(archive, /new output/)
})

test('a recorded filename cannot leave the scratch folder or select executable input', t => {
  const base = dir(t)
  for (const name of ['../payload.lua', 'config/../bad.lua', 'config/..\\outside.lua', 'config/com1.lua',
    'data/evil.json:stream', 'main.exe', 'images/.png', 'sounds/C.wav']) {
    const folder = mkdtempSync(join(base, 'scratch-'))
    assert.throws(() => materialize(folder, { 'main.lua': '', [name]: '' }), /Unexpected file/)
  }
  const bad = json(join(base, 'bad.json'), { sources: { m: '../secret.lua' } })
  assert.throws(() => capture(example + '.lua', { '--config': bad }), /lowercase names/)
})

test('engine-dat rehearses only declared tables and mission data alongside public JSON', t => {
  const src = dir(t), out = dir(t)
  const config = json(join(src, 'script.json'), { requires: ['engine-dat', 'modules'], data: ['cards.json'] })
  const opts = { '--config': config, '--data': src }
  json(join(src, 'cards.json'), { card: 1 })
  json(join(src, 'engine.json'), { tables: ['units', 'weapons'], briefing: true, availability: true })
  const names = ['units.dat', 'weapons.dat', 'briefing.bin', 'availability.bin']
  for (const name of [...names, 'images.dat']) {
    writeFileSync(join(src, name), Buffer.alloc(name === 'units.dat' ? 200 * 1024 : 32, 255))
  }
  const { files } = capture(example + '.lua', opts)
  assert.equal(files['data/images.dat'], undefined)
  assert.deepEqual(materialize(out, files), ['--config', join(out, 'config/script.json'), '--data', join(out, 'data')])
  for (const name of [...names, 'cards.json', 'engine.json']) {
    assert.deepEqual(readFileSync(join(out, 'data', name)), readFileSync(join(src, name)))
  }
  const replay = patch => materialize(dir(t), { ...files, ...patch })
  assert.throws(() => replay({ 'config/script.json': '{}' }), /Unexpected file/)
  assert.throws(() => replay({ 'data/images.dat': '' }), /Unexpected file/)
  assert.throws(() => replay({ 'data/briefing.bin': Buffer.alloc(65537).toString('base64') }), /size limit/)
  assert.throws(() => replay({ 'data/engine.json': '{"tables":["units","../bad"]}' }), /Invalid engine/)
  delete files['data/units.dat']
  assert.throws(() => replay({}), /input list/)
})

test('engine input limits and privileges stay separate from ordinary Lua data', t => {
  const src = dir(t), config = join(src, 'config.json')
  const record = () => capture(example + '.lua', { '--config': config, '--data': src })
  const manifest = join(src, 'engine.json'), units = join(src, 'units.dat')
  json(manifest, { tables: ['units'] })
  writeFileSync(units, 'table')
  json(config, { requires: ['modules'], data: ['engine.json'] })
  assert.equal(record().files['data/units.dat'], undefined)
  writeFileSync(manifest, ' '.repeat(128 * 1024 + 1))
  assert.throws(record, /size limit/)
  json(config, { requires: ['engine-dat'] })
  assert.throws(() => capture(example + '.lua', { '--config': config }), /--data/)
  for (const tables of [['units', 'units'], ['units', '../outside'], ['units', 'evil.dll'], ['orders']]) {
    json(manifest, { tables })
    assert.throws(record, /Invalid engine/)
  }
  json(manifest, { tables: ['units'] })
  writeFileSync(units, Buffer.alloc(8 * 1024 * 1024 + 1))
  assert.throws(record, /size limit/)
  json(config, { requires: ['modules'], data: ['units.dat'] })
  assert.throws(record, /lowercase names/)
})

checkerTest('record embeds the real modules, verifies the full report before seeking and draws a PNG', t => {
  const out = dir(t), kit = tool(t)
  const src = join(import.meta.dirname, 'scripting/examples')
  for (const file of ['rts.lua', 'rts-kit.lua', 'rts.json', 'rts-field.json']) copyFileSync(join(src, file), join(out, file))
  const tape = join(out, 'fight.json'), png = join(out, 'frame.png')
  const recorded = rehearsal('record', join(out, 'rts.lua'), tape, { ...options,
    '--config': join(out, 'rts.json'), '--units': join(out, 'rts-field.json'), '--frames': '1500' }, kit)
  writeFileSync(join(out, 'rts-kit.lua'), 'changed on disk')
  const repeat = rehearsal('replay', tape, undefined, {}, kit)
  assert.deepEqual(repeat.report, recorded.report)
  const page = join(out, 'watch.html')
  rehearsal('replay', tape, undefined, { '--timeline': page }, kit)
  assert.ok(readFileSync(page, 'utf8').includes('Previous event'))
  assert.deepEqual(repeat.report.switches, [250, 251])
  const early = rehearsal('replay', tape, undefined, { '--draw': png, '--frames': '16',
    '--view': '640x360', '--slot': '2', '--camera': '1024,1100,960' }, kit)
  assert.equal(early.verifiedThrough, 1500)
  assert.equal(early.report.lastFrame, 16)
  assert.deepEqual(early.report.switches, [250])
  assert.equal(early.report.actionsAccepted, 2)
  assert.equal(readFileSync(png).readUInt32BE(16), 640)
  assert.throws(() => rehearsal('replay', tape, undefined, { '--frames': '1501' }, kit), /within the recording/)
  assert.throws(() => rehearsal('resume', tape, join(out, 'restore.json'), {}, kit), /no checkpoint/)
})

checkerTest('changed inputs, checker version and mismatched reports fail without exporting a frame or checkpoint', t => {
  const out = dir(t), kit = tool(t), tape = join(out, 'trial.json')
  rehearsal('record', example + '.lua', tape, options, kit)
  const copy = JSON.parse(readFileSync(tape))
  const preview = join(out, 'preview.png')
  const replay = () => rehearsal('replay', tape, undefined, { '--draw': preview, '--frames': '4' }, kit)
  const original = copy.record.checkerSha256
  copy.record.checkerSha256 = '0'.repeat(64)
  json(tape, copy)
  assert.throws(replay, /changed rehearsal/)
  copy.sha256 = digest(copy.record)
  json(tape, copy)
  assert.throws(replay, /same Map Kit/)
  copy.record.checkerSha256 = original
  copy.record.reportSha256 = '0'.repeat(64)
  copy.sha256 = digest(copy.record)
  json(tape, copy)
  assert.throws(replay, /Playback differs/)
  assert.throws(() => rehearsal('resume', tape, join(out, 'bad.json'), {}, kit), /Playback differs/)
  assert.ok(!existsSync(preview) && !existsSync(join(out, 'bad.json')))
})

checkerTest('accepted game inputs replay on the supplied field without copying raw logs', t => {
  const out = dir(t), kit = tool(t), log = join(out, 'coop.log'), tape = join(out, 'game.json')
  const field = fixture()
  const lines = field.actions.map(a => '[INFO] SCMOD_SCRIPT action slot=' + a.slot +
    ' id=' + a.id + ' issued=' + a.issued + ' frame=' + a.frame)
  writeFileSync(log, ['[INFO] private contents', ...lines].join('\r\n'))
  const opts = { ...options, '--log': log }
  const record = () => rehearsal('record', example + '.lua', tape, opts, kit)
  assert.throws(record, /Remove fixture actions/)
  delete field.actions
  opts['--units'] = json(join(out, 'field.json'), field)
  opts['--frames'] = '9'
  assert.throws(record, /reproduce all logged actions/)
  opts['--frames'] = '800'
  const result = record()
  assert.equal(result.imported, 2)
  assert.equal(result.report.actionsAccepted, 2)
  assert.ok(!readFileSync(tape, 'utf8').includes('private contents'))
  assert.deepEqual(rehearsal('replay', tape, undefined, {}, kit).report, result.report)
})

for (const difficulty of ['regular', 'easy']) {
  checkerTest(difficulty + ' recovery restores the agreed army, banks and next wave without replaying old damage', t => {
    const out = dir(t), kit = tool(t), tape = join(out, 'battle.json')
    const recorded = rehearsal('record', example + '.lua', tape, { ...options, '--difficulty': difficulty }, kit)
    const checkpoint = recorded.report.checkpoint
    assert.equal(checkpoint.values.holdWave, 1)
    assert.equal(checkpoint.frame, difficulty === 'easy' ? 721 : 720)
    assert.deepEqual(recorded.report.switches, [250])
    const next = join(out, 'next.json')
    const result = rehearsal('resume', tape, next, { '--frames': '730' }, kit)
    assert.deepEqual(result.recoveredFrom, { sha256: recorded.sha256, frame: checkpoint.frame })
    const r = result.report
    assert.equal(r.resumed, true)
    assert.deepEqual(r.saved, checkpoint.values)
    assert.deepEqual(r.counters, { 'Minerals(1)': 100, 'Gas(1)': 25, 'Minerals(2)': 100, 'Gas(2)': 25 })
    assert.equal(r.actionsAccepted, 0)
    assert.equal(r.units[4].hp, 17)
    assert.deepEqual([r.units[6].x, r.units[6].y], [1456, 1328])
    assert.equal(checkpoint.values.holdPositions, 9)
    assert.deepEqual(r.switches, [250])
    assert.equal(r.checkpoint.values.holdWave, difficulty === 'easy' ? 2 : 3)
    assert.ok(r.notes.some(n => n.text === 'Wave 2 against P2'))
    assert.equal(r.checkpoint.values.hold1_0, 2)
    assert.equal(r.checkpoint.values.hold2_7, 0)
    assert.equal(r.checkpoint.values.hold6_0, difficulty === 'easy' ? 6 : 7)
    assert.deepEqual(rehearsal('replay', next, undefined, {}, kit).report, r)

    const finish = fixture()
    finish.actions = []
    finish.changes = [{ id: 3, frame: 10, hp: 0 }]
    const victory = rehearsal('resume', tape, join(out, 'win.json'),
      { '--frames': '80', '--units': json(join(out, 'win-field.json'), finish) }, kit)
    assert.deepEqual(victory.report.switches, [250, 251])
  })
}

test('timeline verifies marker positions and isolates author text from the playback controls', () => {
  const field = { units: [{ slot: 1, kind: 0, x: 512, y: 512, hp: 40, max_hp: 40 }] }
  const note = '</script><script>throw new Error("injected")</script>'
  const report = {
    lastFrame: 48, unitEventCount: 1, actionsAccepted: 0, actionsIgnored: 0,
    info: { mission: 'C02', width: 1024, height: 1024, humans: [1, 2], difficulty: 'easy' },
    notes: [{ frame: 24, text: note }], units: { 1: { ...field.units[0], x: 700 } },
    unitEvents: [{ frame: 24, operation: 'move', value: [700, 512], id: 1 }],
  }
  assert.throws(() => timelineModel(field, { ...report, unitEventCount: 257 }, 48), /256 unit events/)
  assert.throws(() => timelineModel(field, { ...report, units: {} }, 48), /did not match/)
  const html = timeline(timelineModel(field, report, 48))
  assert.ok(!html.includes(note) && !html.includes('innerHTML'))
  const script = html.match(/<script>([^]*?)<\/script>/)[1]
  const hash = createHash('sha256').update(script).digest('base64')
  assert.ok(html.includes("script-src 'sha256-" + hash + "'"))
  const noop = () => {}
  const context = new Proxy({}, { get: () => noop })
  const element = () => ({
    value: '1', children: [], style: {}, getContext: () => context,
    append(...items) { this.children.push(...items) }, replaceChildren() { this.children = [] },
  })
  const fields = Object.fromEntries([...html.matchAll(/\bid="(\w+)"/g)].map(m => [m[1], element()]))
  fields.data.textContent = html.match(/id="data">([^<]+)</)[1]
  let next
  runInNewContext(script, {
    document: { getElementById: id => fields[id], createElement: element }, TextDecoder, atob,
    performance: { now: () => 0 }, requestAnimationFrame: fn => { next = fn; return 1 }, cancelAnimationFrame: noop,
  }, { timeout: 1000 })
  assert.equal(fields.frame.textContent, 0)
  assert.equal(fields.events.children[0].children[1].textContent, note)
  fields.next.onclick()
  assert.equal(fields.frame.textContent, 24)
  fields.prev.onclick()
  assert.equal(fields.frame.textContent, 0)
  fields.play.onclick()
  next(500)
  assert.equal(fields.frame.textContent, 12)
  fields.play.onclick()
  assert.equal(fields.play.textContent, 'Play')
  fields.seek.value = '48'
  fields.seek.oninput()
  assert.equal(fields.frame.textContent, 48)
  assert.equal(fields.play.textContent, 'Replay')
})

checkerTest('losing one base stays lost after a retry and simultaneous defeat takes precedence', t => {
  const kit = tool(t), out = dir(t), tape = join(out, 'base-loss.json')
  const field = fixture()
  field.changes.push({ id: 1, frame: 300, hp: 0 })
  const record = rehearsal('record', example + '.lua', tape,
    { ...options, '--units': json(join(out, 'loss.json'), field) }, kit)
  assert.equal(record.report.checkpoint.values.hold1_base, false)
  field.actions = []
  field.changes = [{ id: 2, frame: 32, hp: 0 }, { id: 3, frame: 32, hp: 0 }]
  const recovery = rehearsal('resume', tape, join(out, 'tie.json'),
    { '--frames': '100', '--units': json(join(out, 'tie-field.json'), field) }, kit)
  assert.equal(recovery.report.units[1], undefined)
  assert.deepEqual(recovery.report.switches, [250, 252])
})

checkerTest('a same-frame reserve can defer an autosave but cannot checkpoint a completed battle', t => {
  const kit = tool(t), out = dir(t), field = fixture()
  field.actions = Array.from({ length: 8 }, () => ({ slot: 1, id: 601, issued: 714, frame: 720 }))
  field.changes = [{ id: 3, frame: 721, hp: 0 }]
  const result = rehearsal('record', example + '.lua', join(out, 'finish.json'),
    { ...options, '--units': json(join(out, 'end-field.json'), field) }, kit)
  assert.equal(result.report.counters['Minerals(1)'], 100)
  assert.equal(result.report.checkpoint, null)
  assert.deepEqual(result.report.switches, [250, 251])
})

function demo(t) {
  const out = dir(t), kit = tool(t), tape = join(out, 'trial.json')
  const source = join(root, 'solo-drill')
  const field = JSON.parse(readFileSync(source + '-field.json'))
  const variant = { slots: [1], width: 2048, height: 2048 }
  const raw = Buffer.alloc(field.units.length * 36)
  field.units.forEach((unit, i) => {
    const pos = i * 36
    raw[pos + 16] = unit.slot - 1
    raw.writeUInt16LE(unit.x, pos + 4)
    raw.writeUInt16LE(unit.y, pos + 6)
    raw.writeUInt16LE(unit.kind, pos + 8)
  })
  rehearsal('record', source + '.lua', tape, { ...options, '--humans': '1', '--config': source + '.json',
    '--units': source + '-field.json', '--frames': '720' }, kit)
  const checked = verifiedRecording(tape, kit)
  return { out, kit, field, raw, variant, checked }
}

checkerTest('solo demo replays fixed accepted decisions through the original script without clickable controls', t => {
  const { checked, field, variant, raw } = demo(t)
  const { files, deliveries } = demoPlan(checked, variant, raw)
  assert.equal(files['config/scene.lua'], readFileSync(join(root, 'solo-drill.lua'), 'utf8'))
  assert.deepEqual(JSON.parse(files['data/replay.json']).actions, field.actions)
  assert.ok(!JSON.parse(files['field.json']).actions)
  assert.deepEqual(deliveries.map(n => n.frame), [240, 360])
  const r = checked.rehearse(files)
  assert.equal(r.actionsAccepted, 0)
  assert.equal(r.actionsIgnored, 0)
  assert.equal(r.counters['Minerals(1)'], 950)
  assert.deepEqual(r.unitEvents, checked.report.unitEvents)
  assert.deepEqual(r.switches, [251])
  assert.ok(r.firstOverlay.some(row => row.Text?.text.startsWith('SOLO REPLAY')))
  assert.ok(!r.firstOverlay.some(row => row.Button))
})

checkerTest('demo refuses co-op, stale units, hidden state, unsupported scripts and out-of-bounds targets', t => {
  const { checked, field, raw, variant } = demo(t)
  assert.throws(() => demoPlan(checked, { ...variant, slots: [1, 2] }, raw), /solo recording/)
  assert.throws(() => demoPlan(checked, { ...variant, slots: [2] }, raw), /same human slot/)
  assert.throws(() => demoPlan(checked, { ...variant, width: 1024 }, raw), /map dimensions/)
  assert.throws(() => demoPlan(checked, variant, raw.subarray(36)), /positions differ/)
  for (const capability of ['save', 'selection', 'damage', 'modules', 'commands', 'barracks-vulture']) {
    const report = { ...checked.report, requires: [capability] }
    assert.throws(() => demoPlan({ ...checked, report }, variant, raw), /self-contained/)
  }
  const update = changes => {
    const files = { ...checked.record.files, 'field.json': JSON.stringify({ ...field, ...changes }) }
    return demoPlan({ ...checked, record: { ...checked.record, files } }, variant, raw)
  }
  assert.throws(() => update({ changes: [] }), /No simulated changes/)
  assert.throws(() => update({ selected: { 1: [1] } }), /No simulated changes/)
  assert.throws(() => update({ actions: field.actions.toReversed() }), /ordered/)
  for (const change of [{ slot: 2 }, { id: 0 }, { frame: 900 }, { issued: 0 }, { y: 2048 }, { x: '0' }]) {
    assert.throws(() => update({ actions: [field.actions[0], { ...field.actions[1], ...change }] }), /ordered/)
  }
})

checkerTest('the Lua adapter independently halts on extra humans and on a missing live button', t => {
  const { checked, field, variant, raw, out, kit } = demo(t)
  const { files } = demoPlan(checked, variant, raw)
  const scratch = join(out, 'inputs')
  const args = materialize(scratch, files)
  const flags = { '--width': '2048', '--height': '2048', '--frames': '720' }
  for (let i = 0; i < args.length; i += 2) flags[args[i]] = args[i + 1]
  const multi = rehearsal('record', join(scratch, 'main.lua'), join(out, 'blocked.json'),
    { ...flags, '--humans': '1,2' }, kit)
  assert.deepEqual(multi.report.notes, [{ frame: 0, text: 'Replay stopped Solo only' }])
  assert.deepEqual(multi.report.unitEvents, [])
  const copy = JSON.parse(files['field.json'])
  copy.resources[0].minerals = 0
  const blocked = checked.rehearse({ ...files, 'field.json': JSON.stringify(copy) })
  assert.deepEqual(blocked.notes, [{ frame: field.actions[0].frame, text: 'Replay stopped Button unavailable' }])
  assert.deepEqual(blocked.unitEvents, [])
  assert.deepEqual(blocked.switches, [])
})
