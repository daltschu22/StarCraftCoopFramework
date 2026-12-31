import assert from 'node:assert/strict'
import test from 'node:test'
import { inspect } from './scenario.mjs'
import { soloLobby } from './player.mjs'
import { MatchHistory } from '../runtime/game.mjs'

function inspectMelee({ mode = 'solo-melee-v1', solo = true, triggers = 0, computers = [1, 2],
  starts = [0, 1, 2], x = 12000, report = {} } = {}) {
  const players = Array.from({ length: 8 }, (_, i) => ({
    controller: i === 0 || (!solo && i === 1) ? 6 : computers.includes(i) ? 5 : 0, force: 0, race: i % 3,
  }))
  const summary = { players, width: 512, height: 512, triggerCount: triggers, startLocations: starts.length }
  const units = Buffer.alloc(starts.length * 36)
  for (const [i, p] of starts.entries()) {
    units.writeUInt16LE(x, 36 * i + 4)
    units.writeUInt16LE(1500 + i * 2300, 36 * i + 6)
    units.writeUInt16LE(214, 36 * i + 8)
    units[36 * i + 16] = p
  }
  const forces = Buffer.alloc(20)
  if (!solo) forces[16] = 14
  const chunks = [['FORC', forces], ['UNIT', units], ['TRIG', Buffer.alloc(2400 * triggers)]]
  if (mode !== null) chunks.push(['SCMF', Buffer.from(mode)])
  const data = Buffer.concat(chunks.flatMap(([name, bytes]) => {
    const header = Buffer.alloc(8)
    header.write(name)
    header.writeUInt32LE(bytes.length, 4)
    return [header, bytes]
  }))
  return inspect('', null, null, report, { summary, data }, solo)
}

test('engine melee handles endings only for an explicit solo roster', () => {
  const report = {}
  const map = inspectMelee({ report })
  assert.equal(map.melee, true)
  assert.equal(report.gameType, 'melee')
  assert.deepEqual(report.computers, [2, 3])
  assert.deepEqual(report.edits, [])
  assert.deepEqual(map.warnings, [])
  const ums = inspectMelee({ mode: null })
  assert.equal(ums.melee, false)
  assert.match(ums.warnings.join(' '), /no active Victory/)
})

test('invalid melee declarations cannot silently replace scenario rules', () => {
  assert.throws(() => inspectMelee({ mode: 'unknown' }), /SCMF/)
  assert.throws(() => inspectMelee({ solo: false }), /solo/)
  assert.throws(() => inspectMelee({ triggers: 1 }), /without triggers/)
  for (const computers of [[], [1, 3]]) assert.throws(() => inspectMelee({ computers }), /Computers/)
  for (const starts of [[0, 1], [0, 2, 2], [0, 1, 2, 5]]) {
    assert.throws(() => inspectMelee({ starts }), /start location/)
  }
  assert.throws(() => inspectMelee({ x: 16384 }), /start location/)
})

test('Top vs Bottom keeps two humans, at least one opponent, and no UMS triggers', () => {
  const report = {}
  const input = { solo: false, mode: 'coop-melee-v1', computers: [2], report }
  assert.deepEqual(inspectMelee(input).slots, [1, 2])
  assert.equal(report.gameType, 'topVBottom')
  assert.equal(report.sharedVision, true)
  assert.deepEqual(report.edits, [])
  assert.throws(() => inspectMelee({ ...input, solo: true }), /mismatch/)
  assert.throws(() => inspectMelee({ ...input, computers: [] }), /Computers/)
  assert.throws(() => inspectMelee({ ...input, triggers: 1 }), /without triggers/)
})

test('solo lobby choices are bounded by available starts and isolated from the next attempt', () => {
  const slots = [{ type: 'human', race: 't', userId: 1001 },
    ...Array.from('pztpztp', race => ({ type: 'computer', race }))]
  const config = { host: slots[0], slots, users: [{ id: 1001 }], gameType: 'melee', map: { mapData: { slots: 8 } } }
  const initial = structuredClone(config)
  const options = { count: 2, race: 'z', opponents: 'p' }
  const duel = soloLobby(config, options)
  assert.deepEqual(duel.slots.map(s => s.race), ['z', 'p', 'p'])
  assert.equal(duel.map.mapData.slots, 3)
  assert.deepEqual(duel.host, duel.slots[0])
  assert.equal(duel.host.userId, 1001)
  assert.deepEqual(soloLobby(config, { count: 7, race: 't', opponents: '*' }), initial)
  for (const count of [0, 8, NaN, 1.5, '1']) assert.throws(() => soloLobby(config, { ...options, count }))
  assert.throws(() => soloLobby(duel, { ...options, count: 3 }))
  assert.throws(() => soloLobby(config, { ...options, race: 'random' }))
  assert.throws(() => soloLobby(config, { ...options, opponents: 'bad' }))
  for (const gameType of ['ums', 'topVBottom']) assert.throws(() => soloLobby({ ...config, gameType }, options))
  assert.deepEqual(config, initial)
})

test('an eliminated teammate can confirm a later shared loss only with matching live evidence', () => {
  const map = { id: 'C01', title: 'Teams', next: 'end', targets: new Map(), map_sha256: 'a'.repeat(64),
    regular: { slots: [1, 2], races: ['T', 'P'], melee: true } }
  const custom = { catalog: new Map([['C01', map]]), records: new Map() }
  for (const desktop of new Set([undefined, process.env.COOP_TEST_DESKTOP])) {
    for (const role of [0, 1]) {
      const first = role === 0 ? [2, 0] : [0, 2]
      const provisional = role === 0 ? [1, 0] : [0, 1]
      function run(teamRole, { raw = provisional, end = [2, 2], drop = [0, 0], previous = first } = {}) {
        const h = new MatchHistory('C01', custom, desktop)
        for (const [frame, result] of [[0, [0, 0]], [85, previous], [292, end]]) {
          if (!result) continue
          const s = { frame, state: { result, force: [1, 1], drop, objectives: [0, 0], next: 0, centers: [0, 0] } }
          h.push('STATE', JSON.stringify(s), s)
          if (frame === 85) h.push('DIALOG', 'defeat')
        }
        return h.finish(raw, [[0, '10', '0123456789abcdef'], [240, '12', 'aaaaaaaaaaaaaaaa']], teamRole)
      }
      const confirmed = run(role)
      assert.equal(confirmed.trace, 'loss')
      assert.equal(confirmed.frame, 292)
      assert.deepEqual(confirmed, run(1 - role, { raw: [2, 2] }))
      for (const invalid of [run(), run(1 - role), run(role, { drop: [0, 1] }), run(role, { end: null }),
        run(role, { end: [3, 3] }), run(role, { end: [2, 3] }), run(role, { previous: [0, 0] })]) {
        assert.equal(invalid.trace, 'unknown')
      }
    }
  }
})
