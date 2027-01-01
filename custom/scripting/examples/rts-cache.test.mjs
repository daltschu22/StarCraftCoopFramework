// SCMod's offline Lua checker can count roster queries without timing a live game.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test as nodeTest } from 'node:test'

const examples = import.meta.dirname
const checker = resolve(process.env.SCMOD_SCRIPT || join(examples, '../target/debug/scmod-script.exe'))
const test = process.env.SCMOD_SCRIPT || existsSync(checker) ? nodeTest : nodeTest.skip
const fixture = () => JSON.parse(readFileSync(join(examples, 'rts-field.json'), 'utf8'))
const scenario = readFileSync(join(examples, 'rts.lua'), 'utf8')

function run(field, frames, source) {
  const dir = mkdtempSync(join(tmpdir(), 'rts-cache-'))
  try {
    const lua = join(dir, 'test.lua')
    const units = join(dir, 'field.json')
    writeFileSync(lua, source)
    writeFileSync(units, JSON.stringify(field))
    return JSON.parse(execFileSync(checker, ['check', lua, String(frames),
      '--config', join(examples, 'rts.json'), '--units', units, '--humans', '1,2',
      '--width', '2048', '--height', '2048'],
    { windowsHide: true, encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024 }))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('Crosswind skips repeated building searches on a large roster without changing orders', () => {
  const field = fixture()
  for (let i = field.units.length; i < 3300; i++) {
    field.units.push({ slot: 6, kind: 37, x: i % 64 * 32, y: 640 + Math.floor(i / 64) * 16, hp: 35, max_hp: 35 })
  }
  const count = `
    local kit = import("rts")
    local first = kit.first
    function kit.first(g, slot, kind)
        g.log("Building scan")
        return first(g, slot, kind)
    end
  `
  const uncached = `
    function kit.track(slot, kind)
        return function(g) return kit.first(g, slot, kind) end
    end
  `
  const before = run(field, 1500, count + uncached + scenario)
  const after = run(field, 1500, count + scenario)
  const scans = r => r.notes.filter(n => n.text === 'Building scan').map(n => n.frame)
  assert.equal(scans(before).length, 192)
  assert.deepEqual(scans(after), [0, 0, 0, 1488])
  const gameplay = r => r.notes.filter(n => n.text !== 'Building scan')
  assert.deepEqual(gameplay(after), gameplay(before))
  for (const key of ['unitEvents', 'units', 'switches', 'counters', 'actionsAccepted', 'actionsIgnored']) {
    assert.deepEqual(after[key], before[key], key)
  }
})

test('a second headquarters and barracks keep the mission running after the originals fall', () => {
  const field = fixture()
  field.units.push({ ...field.units[0], x: 640 }, { ...field.units[2], x: 1096 })
  field.changes = [
    { frame: 20, id: 1, hp: 0 }, { frame: 20, id: 3, hp: 0 },
    { frame: 725, id: field.units.length, hp: 0 },
  ]
  const result = run(field, 750, scenario)
  assert.deepEqual(result.notes.slice(-2), [
    { frame: 720, text: 'Raid on P1 with 5' },
    { frame: 744, text: 'Objective switch 251' },
  ])
  assert.deepEqual(result.switches, [250, 251])
})

test('a tracker refreshes coordinates and rejects transferred, changed or absent units', () => {
  const result = run(fixture(), 5, `
    local find = import("rts").track(1, 106)
    local rows = {}
    for i = 1, 3 do rows[i] = {id=i, slot=1, type=106, x=i*100} end
    local roster = {
        unit = function(id) return rows[id] end,
        units = function(slot, kind)
            for id = 1, 3 do
                local u = rows[id]
                if u and u.slot == slot and u.type == kind then return {id} end
            end
            return {}
        end
    }
    return function(frame, g)
        if frame == 1 then rows[1] = {id=1, slot=1, type=106, x=150}
        elseif frame == 2 then rows[1].slot = 2
        elseif frame == 3 then rows[2].type = 111
        elseif frame == 4 then rows[3] = nil
        elseif frame == 5 then rows[1].slot = 1 end
        local u = find(roster)
        g.log(u and ("x=" .. u.x) or "missing")
    end
  `)
  assert.deepEqual(result.notes.map(n => n.text), ['x=100', 'x=150', 'x=200', 'x=300', 'missing', 'x=150'])
})
