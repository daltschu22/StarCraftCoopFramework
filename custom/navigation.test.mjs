// Real API-1 checker. Select the matching build with SCMOD_SCRIPT.
// Synthetic arrivals stand in for engine movement only in the test harness.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test as nodeTest } from 'node:test'
import { loadReport } from './navigation/load-report.mjs'

const here = join(import.meta.dirname, 'navigation')
const checker = resolve(process.env.SCMOD_SCRIPT || join(here, '../scripting/target/debug/scmod-script.exe'))
const test = process.env.SCMOD_SCRIPT || existsSync(checker) ? nodeTest : nodeTest.skip
const fixture = () => JSON.parse(readFileSync(join(here, 'field.json'), 'utf8'))
const marine = (x, y, slot = 1) => ({ x, y, slot, kind: 0, hp: 40, max_hp: 40 })
const orders = report => report.unitEvents.filter(e => e.operation === 'order')
const points = report => orders(report).map(e => [e.id, e.value.order, e.value.x, e.value.y])

function run(field, { source, config = 'route', frames = 80, width = 1024, height = 768, humans = '1,2' } = {}) {
  const scratch = mkdtempSync(join(tmpdir(), 'sc-route-'))
  try {
    const input = join(scratch, 'field.json')
    writeFileSync(input, JSON.stringify(field))
    const file = source ? join(scratch, 'test.lua') : join(here, config + '.lua')
    if (source) writeFileSync(file, source)
    const out = execFileSync(checker, ['check', file, String(frames), '--config', join(here, config + '.json'),
      '--units', input, '--humans', humans, '--width', String(width), '--height', String(height)],
    { windowsHide: true, encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024 })
    const report = JSON.parse(out)
    assert.ok(report.instructions.peak < report.instructions.limit)
    return report
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

// The offline checker records orders but never walks a unit. Advance one
// fixture unit to the previous verified waypoint on the following frame.
function request(width, x, y, { animate = false, setup = '', tick = '' } = {}) {
  return `
    local nav = import("navigator")
    local c = nav.new(${width})
    local report, status
    return function(frame, g)
        if frame == 0 then
            ${setup}
            local ok, r = nav.send(c, g, 1, {1}, ${x}, ${y})
            if ok then report = r else g.log(r) end
        end
        ${tick}
        ${animate ? `local u = g.unit(1)
        if u and u.order == 6 and (u.x ~= u.target_x or u.y ~= u.target_y) then
            g.move_to(1, u.target_x, u.target_y)
        end` : ''}
        nav.tick(c, frame, g)
        if report and report.status ~= status then
            status = report.status
            g.log(status)
        end
    end`
}

test('two private target buttons choose opposite detours with one shared path per squad', () => {
  const field = fixture()
  const r = run(field)
  assert.equal(r.actionsAccepted, 2)
  assert.deepEqual(points(r), [[1, 'Move', 480, 256], [2, 'Move', 480, 256], [3, 'Move', 544, 320]])
  assert.deepEqual(orders(run(field)), orders(r))
  assert.equal(r.unitEventCount, 3)
  const otherSlots = structuredClone(field)
  otherSlots.units[0].slot = otherSlots.units[1].slot = 3
  otherSlots.units[2].slot = 8
  otherSlots.selected = { 3: [1, 2], 8: [3] }
  otherSlots.actions[0] = { ...field.actions[0], slot: 3, id: 843 }
  otherSlots.actions[1] = { ...field.actions[1], slot: 8, id: 848 }
  assert.deepEqual(points(run(otherSlots, { humans: '3,8' })), points(r))
})

test('one-cell-thick wall with a narrow off-grid pass routes infantry and rejects wider groups', () => {
  const blocked = []
  for (let y = 0; y < 256; y += 8) if (y < 80 || y >= 96) blocked.push([184, y])
  const field = { units: [marine(64, 160)], blocked }
  const cross = width => run(field, { width: 384, height: 256, frames: 400,
    source: request(width, 320, 160, { animate: true }) })
  const small = cross(16)
  assert.equal(small.notes.at(-1).text, 'arrived')
  assert.ok(orders(small).some(e => e.value.y === 88))
  assert.deepEqual(points(small).at(-1), [1, 'Move', 320, 160])
  let last = [64, 160]
  for (const [, , x, y] of points(small)) {
    if (Math.min(last[0], x) < 192 && Math.max(last[0], x) > 184) assert.deepEqual([last[1], y], [88, 88])
    last = [x, y]
  }
  const large = cross(32)
  assert.equal(large.notes.at(-1).text, 'disconnected')
  assert.deepEqual(orders(large), [])
})

test('an obstructed destination, footprint edges and touching corners fail closed', () => {
  const field = { units: [marine(64, 64)], blocked: [[200, 200]] }
  const why = (source, data = field) => {
    const r = run(data, { source })
    assert.equal(r.unitEventCount, 0)
    return r.notes.at(-1).text
  }
  assert.equal(why(request(16, 200, 200)), 'goal-blocked')
  assert.equal(why(request(32, 190, 190)), 'goal-blocked')
  assert.equal(why(request(16, 0, 80)), 'goal-blocked')
  assert.equal(why(request(16, 1024, 80)), 'outside-map')
  assert.equal(why(request(16, 300, 128), { ...field, blocked: [[56, 56]] }), 'start-blocked')
  const pinch = { units: [marine(4, 4)], blocked: [[0, 8], [8, 0]] }
  assert.equal(why(request(8, 12, 12), pinch), 'disconnected')
})

test('a newly closed gate stops the old order then chooses the remaining passage', () => {
  const field = { units: [marine(64, 160)] }
  const source = request(16, 320, 160, { tick: `
    if frame >= 2 then nav.gates(c, {{176,80,208,256}}) end
    local u = g.unit(1)
    if frame > 3 and u.order == 6 then g.move_to(1, u.target_x, u.target_y) end` })
  const r = run(field, { source, width: 384, height: 256, frames: 120 })
  assert.deepEqual(points(r).slice(0, 2), [[1, 'Move', 320, 160], [1, 'Stop', 64, 160]])
  assert.ok(orders(r).some(e => e.value.y < 80))
  assert.equal(r.notes.at(-1).text, 'arrived')
  assert.equal(orders(r).filter(e => e.value.order === 'Stop').length, 1)
})

test('manual orders, cancellation and unit loss give control back without reissuing movement', () => {
  const field = { units: [marine(64, 160)] }
  for (const [tick, order, status] of [
    ['if frame == 2 then g.order(1, "hold") end', 'Hold', 'released'],
    ['if frame == 2 then g.order(1, "move", 300, 88) end', 'Move', 'released'],
    ['if frame == 2 then nav.cancel(c, g, 1) end', 'Stop', 'cancelled'],
  ]) {
    const r = run(field, { source: request(16, 320, 160, { tick }), frames: 200 })
    assert.deepEqual(orders(r).map(e => e.value.order), ['Move', order])
    assert.equal(r.notes.at(-1).text, status)
  }
  const dead = run({ ...field, changes: [{ frame: 2, id: 1, hp: 0 }] }, { source: request(16, 320, 160) })
  assert.equal(dead.notes.at(-1).text, 'released')
  assert.equal(orders(dead).length, 1)
})

test('two no-progress retries are bounded and produce an alternate waypoint before giving up', () => {
  const r = run({ units: [marine(64, 160)] }, { source: request(16, 800, 160), frames: 440 })
  assert.equal(r.notes.at(-1).text, 'stalled')
  const moves = orders(r).filter(e => e.value.order === 'Move')
  assert.equal(moves.length, 3)
  assert.notDeepEqual(moves[0].value, moves[1].value)
  assert.equal(orders(r).at(-1).value.order, 'Stop')
})

test('only the owner can route active ground units, and a dispersed selection stays untouched', () => {
  const field = fixture()
  field.actions.length = 1
  field.units[0].air = true
  field.units[1].building = true
  field.selected[1].push(3)
  assert.deepEqual(orders(run(field)), [])
  for (const flag of ['invincible', 'disabled', 'stun_ticks']) {
    const f = fixture()
    f.actions.length = 1
    f.units[0][flag] = flag === 'stun_ticks' ? 32 : true
    assert.deepEqual(orders(run(f)).map(o => o.id), [2])
  }
  const scattered = fixture()
  scattered.units[1].x = 512
  scattered.actions.length = 1
  assert.deepEqual(orders(run(scattered)), [])
})

test('long diagonal crosses 512 tiles incrementally, preserving the exact target', () => {
  const field = { units: [marine(64, 64)] }
  const r = run(field, { source: request(32, 16321, 16321), width: 16384, height: 16384 })
  assert.deepEqual(points(r), [[1, 'Move', 16321, 16321]])
  assert.ok(r.firstUnitWrite > 10 && r.firstUnitWrite <= 64)
})

test('a long 512-tile attack lane checks the whole wall and steers through the open gap', () => {
  const source = request(32, 15872, 7000, {
    setup: 'nav.gates(c, {{8176,0,8208,6336}, {8176,6464,8208,16384}})', animate: true,
  })
  const r = run({ units: [marine(512, 7000)] }, { source, width: 16384, height: 16384, frames: 700 })
  assert.equal(r.notes.at(-1).text, 'arrived')
  const crossing = points(r).find(([, , x]) => x > 8208)
  assert.ok(crossing[3] >= 6352 && crossing[3] <= 6448)
  assert.deepEqual(points(r).at(-1), [1, 'Move', 15872, 7000])
  assert.ok(r.instructions.peak < 45000)
})

test('two enclosed destinations on a maximum-size map exhaust the search budget safely', () => {
  const source = `
    local nav = import("navigator")
    local c = nav.new(32)
    return function(frame, g)
        if frame == 0 then
            nav.gates(c, {{8000,8000,8384,8032},{8000,8352,8384,8384},
                {8000,8032,8032,8352},{8352,8032,8384,8352}})
            nav.send(c, g, 1, {1}, 8192, 8192)
            nav.send(c, g, 2, {2}, 8192, 8192)
        end
        nav.tick(c, frame, g)
        if frame == 3000 then g.log(c.reports[1].status .. " " .. c.reports[2].status) end
    end`
  const r = run({ units: [marine(64, 64), marine(16000, 16000, 2)] },
    { source, width: 16384, height: 16384, frames: 3000 })
  assert.equal(r.notes.at(-1).text, 'limit limit')
  assert.deepEqual(orders(r), [])
  assert.ok(r.instructions.peak < 45000)
})

test('two artillery batteries sustain 512 timed shells with bounded markers and real splash edits', () => {
  const field = JSON.parse(readFileSync(join(here, 'artillery-field.json'), 'utf8'))
  const r = run(field, { config: 'artillery', frames: 336 })
  assert.equal(r.actionsAccepted, 2)
  assert.deepEqual(r.notes.map(n => [n.frame, n.text]), [
    [135, 'Artillery airborne 512 markers 384'],
    [327, 'Artillery landed 768 hits 576 kills 0'],
  ])
  assert.equal(r.unitEventCount, 1152)
  assert.equal(r.weaponHits, 0)
  assert.ok(r.instructions.peak < 25000)
})

const wave = () => JSON.parse(readFileSync(join(here, 'waves-field.json'), 'utf8'))
function volley(count) {
  const field = wave()
  field.units[0].hp = field.units[0].max_hp = 2000
  field.changes = Array.from({ length: count }, (_, i) => ({ frame: 0, id: 1, source: 2, weapon: 0, hp: 1999 - i }))
  return field
}

test('computer Marines launch in batches, and optional reinforcements leave from a clear exit', () => {
  const r = run(wave(), { config: 'waves', frames: 24 })
  assert.deepEqual(r.switches, [])
  assert.deepEqual(orders(r).map(o => o.frame), [...Array(8).fill(0), ...Array(8).fill(6)])
  assert.ok(orders(r).every(e => e.value.order === 'AttackMove' && e.value.x === 800 && e.value.y === 332))
  assert.equal(r.unitEvents.filter(e => e.operation === 'create').length, 1)
  assert.equal(r.weaponHits, 2)
  assert.equal(r.overlayFrames, 8)
  const human = run(wave(), { config: 'waves', frames: 12, humans: '1,6' })
  assert.equal(human.unitEventCount, 0)
  const blocked = run({ ...wave(), blocked: [[224, 592]] }, { config: 'waves', frames: 12 })
  assert.deepEqual(blocked.switches, [247])
  assert.equal(blocked.unitEvents.filter(e => e.operation === 'create').length, 0)
})

test('heavy volleys pause the wave for 24 ticks including an overflowing 513-hit frame', () => {
  for (const count of [128, 512, 513]) {
    const r = run(volley(count), { config: 'waves', frames: 40 })
    assert.equal(r.weaponHits, count)
    assert.equal(r.hitsDropped, Math.max(0, count - 512))
    assert.equal(r.overlayFrames, 0)
    assert.equal(r.unitEvents[0].frame, 24)
    assert.ok(r.notes.some(n => n.text === 'Wave pause at 0 omitted hits ' + r.hitsDropped))
    assert.equal(orders(r).length, 16)
    assert.deepEqual(r.switches, [])
  }
})

test('at 3,400 active units no spawn is staged and the wave rate drops to four every twelve ticks', () => {
  const field = wave()
  while (field.units.length < 3400) field.units.push(marine(712, 700, 6))
  const r = run(field, { config: 'waves', frames: 36 })
  assert.equal(r.unitEventCount, 16)
  assert.deepEqual(orders(r).map(o => o.frame), [0, 12, 24, 36].flatMap(f => Array(4).fill(f)))
  assert.equal(r.overlayFrames, 0)
  assert.deepEqual(r.switches, [247])
})

test('burst visuals coalesce repeated hits and draw at most eight private markers', () => {
  const field = wave()
  for (let i = 1; i <= 14; i++) field.units[i].slot = 2
  field.changes = Array.from({ length: 14 }, (_, i) => ({ frame: 1, id: i+2, source: 1, weapon: 0, hp: 39 }))
  const source = `
    local pressure = import("pressure")
    local s = pressure.new()
    return function(frame, g, ui)
        pressure.tick(s, frame, g, ui)
        if frame == 1 or frame == 9 then g.log("markers " .. s.markerCount) end
    end`
  const r = run(field, { config: 'waves', source, frames: 10 })
  assert.deepEqual(r.notes.map(n => n.text), ['markers 8', 'markers 0'])
  assert.equal(run(volley(12), { config: 'waves', source, frames: 10 }).notes[0].text, 'markers 1')
})

nodeTest('load summary separates sampled bullets from client-only pool failures and drops raw log data', () => {
  const hex = 'deadbeef1234abcd'
  const probe = (frame, units, bullets) =>
    'SECRET Sync probe: frame ' + frame + ' rng [a, b] minerals [1, 2] gas [3, 4] trigger_timer 1 hash ' +
    hex + ' frame_rng ' + hex + ' economy ' + hex + ' supply ' + hex + ' tech ' + hex + ' units ' +
    units + '/' + hex + ' bullets ' + bullets + '/' + hex
  const lines = [
    'Client-only sprite pool in use: 1200 private sprites, 4000 private images (sprite and image pool capacities ...)',
    probe(0, 1856, 0), probe(240, 1820, 91), probe(480, 1330, 20),
    'Client-only sprite pool: the private sprite records ran out, 1 so far this game',
    'Client-only sprite pool: the private sprite records ran out, 2 so far this game',
    'Client-only sprite pool high-water marks: 1200 sprites, 2100 images',
    'SCMOD_SCRIPT detail ' + probe(720, 3000, 1000),
  ]
  const result = loadReport(lines.join('\r\n'))
  assert.deepEqual(result.combat, { samples: 3, mostUnits: { frame: 0, count: 1856 }, mostBullets: { frame: 240, count: 91 } })
  assert.deepEqual(result.clientOnlyPool, { status: 'active', reserved: { sprites: 1200, images: 4000 },
    highWater: { sprites: 1200, images: 2100 }, exhaustionLowerBound: { sprites: 2, images: 0 } })
  assert.doesNotMatch(JSON.stringify(result), /SECRET|deadbeef/)
  assert.equal(loadReport('no observations').combat.mostBullets, null)
  assert.equal(loadReport('Client-only sprite pool unavailable: ...').clientOnlyPool.status, 'unavailable')
  assert.throws(() => loadReport([lines[0], lines[0]].join('\n')), /one game/)
  assert.throws(() => loadReport([lines[2], lines[1]].join('\n')), /increasing/)
})
