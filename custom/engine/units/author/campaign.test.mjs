// Optional regression test. Only use an extracted local source snapshot with
// arr/ and campaign/ and the experimental kit built from this checkout.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { addUnits } from '../../../author.mjs'
import { fileDigest } from '../../../pack.mjs'
import { sections } from '../../../scenario.mjs'
import { checkDatMap } from '../../../scripts.mjs'
import { stage } from './stage.mjs'

const campaign = process.env.SCMOD_MISSION_CAMPAIGN
const kit = process.env.SCMOD_KIT
test('UEDAIP x64 snapshot, map references and selected starting forces', {
  skip: !campaign || !kit,
}, async t => {
  const checker = join(kit, 'scmod-script.exe')
  assert.equal(await fileDigest(checker), readFileSync(join(kit, 'custom/script.sha256'), 'utf8').trim())
  const temp = mkdtempSync(join(tmpdir(), 'scmod-campaign-'))
  t.after(() => rmSync(temp, { recursive: true, force: true, maxRetries: 3 }))
  const script = join(temp, 'probe.lua'), config = join(temp, 'config.json')
  writeFileSync(script, 'return function(_,g) g.set_minerals(1,g.dat_count("units")) end')
  writeFileSync(config, JSON.stringify({ requires: ['engine-dat', 'orders'] }))
  const run = (...args) => {
    const result = spawnSync(checker, args, { windowsHide: true, encoding: 'utf8', timeout: 30000 })
    if (result.error) throw result.error
    return result
  }
  const totals = { maps: 0, nativeIds: 0, direct: 0, placed: 0, refused: 0, stockAndAccepted: 0 }
  for (const episode of ['EXPProtoss', 'EXPTerran', 'EXPZerg']) {
    const folder = join(campaign, episode)
    for (const entry of readdirSync(folder, { withFileTypes: true }).filter(d => d.isDirectory())) {
      const mission = join(folder, entry.name)
      const file = name => join(mission, 'staredit', name)
      const chk = readFileSync(file('scenario.chk'))
      const dim = sections(chk).parts.get('DIM ')
      const width = String(dim.readUInt16LE(0) * 32), height = String(dim.readUInt16LE(2) * 32)
      let stock = true
      totals.maps++
      try { checkDatMap(chk, entry.name) } catch (error) {
        assert.match(error.message, /uses unit 2[67]\d/)
        totals.nativeIds++
        stock = false
      }
      const text = existsSync(file('briefing.ini')) ? readFileSync(file('briefing.ini'), 'utf8') : ''
      const selections = [...text.matchAll(/^\s*\[control:(-?\d+) choice:(\d+)\]/gm)]
        .map(([, id, number]) => [[Number(id), Number(number)]])
      if (!selections.length) selections.push([])
      for (const choices of selections) {
        const key = entry.name + '-' + (choices[0]?.[1] ?? 0)
        const data = join(temp, key)
        const { manifest } = stage(join(campaign, '..', 'arr'), data, { mission, choices })
        const check = () => run('check', script, '2', '--data', data, '--config', config,
          '--width', width, '--height', height)
        let result = check()
        if (key === 'zerg08-2') {
          assert.match(result.stderr, /upgrade 78 outside 77 rows/)
          totals.refused++
          continue
        }
        if (result.status !== 0) {
          assert.match(result.stderr, /Unsupported briefing spawn/)
          const placement = run('placements', data, width, height)
          if (key === 'zerg03-2') {
            assert.match(placement.stderr, /Unsupported starting placement for P3 unit 262/)
            totals.refused++
            continue
          }
          assert.equal(placement.status, 0, key + ' ' + placement.stderr)
          const { units, briefing } = JSON.parse(placement.stdout)
          const revised = addUnits(chk, units)
          const before = sections(chk).parts.get('UNIT')
          const after = sections(revised).parts.get('UNIT')
          assert.ok(before.equals(after.subarray(0, before.length)))
          assert.equal(after.length - before.length, 36 * units.length)
          writeFileSync(join(data, 'engine.json'), JSON.stringify({ ...manifest, choices: [[-700, 1]] }))
          writeFileSync(join(data, 'briefing.bin'), briefing)
          result = check()
          totals.placed++
        } else totals.direct++
        assert.equal(result.status, 0, key + ' ' + result.stderr)
        assert.equal(JSON.parse(result.stdout).counters['Minerals(1)'], 276)
        if (stock) totals.stockAndAccepted++
      }
    }
  }
  assert.deepEqual(totals, { maps: 28, nativeIds: 10, direct: 39, placed: 6, refused: 2, stockAndAccepted: 34 })
})
