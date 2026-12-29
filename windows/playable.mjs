// Exercise the shipped staging code for every mission on both extractions.
// Only counts, slot IDs and hashes are retained outside the temporary folders.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { install } from './probe.mjs'
import { maps, storyViews, table } from './results.mjs'

const root = resolve(import.meta.dirname, '..')
const local = realpathSync(join(root, 'local'))
const pack = join(local, 'CoopCampaign_v1.2.3.35.zip')
const pkg = JSON.parse(readFileSync(join(local, 'release-package.json')))
const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex')
assert.equal(pkg.mode, 'release')
assert.equal(sha(pkg.archive), pkg.sha256)
assert.notEqual(realpathSync(pkg.host), realpathSync(pkg.guest))

async function load(folder, input) {
  const base = realpathSync(folder)
  assert.equal(dirname(dirname(base)), local)
  assert.equal(sha(join(base, 'build.json')), pkg.version)
  const link = file => import(pathToFileURL(join(base, 'runtime', file + '.mjs')))
  const { verifyPackage, verifyInputs, localRuntime } = await link('launcher')
  assert.equal(await verifyPackage(), pkg.version)
  await verifyInputs(install, input)
  const { stage, gameSetup } = await link('mission')
  const { helper, reader } = localRuntime()
  return async (id, directory, views = false, difficulty = 'regular') => {
    const m = await stage(id, directory, input, helper, false, views, difficulty)
    assert.equal(m.difficulty, difficulty)
    assert.equal(m.views, views && storyViews.has(id))
    const { map, slots } = gameSetup(id, m.file, reader, m.digest)
    return { file: m.file, id, map, slots, digest: m.digest, brief: m.briefHash,
      cues: m.brief.cues.length, voices: m.brief.cues.filter(c => c.sound != null).length }
  }
}

// Keep the original ZIP on one side. On the other, verify the same maps
// installed under a folder with spaces and non-ASCII characters.
const host = await load(pkg.host, pack)
const work = mkdtempSync(join(local, 'maps é-'))
assert.equal(dirname(realpathSync(work)), local)
try {
  execFileSync('tar.exe', ['-xf', pack, '-C', work], { windowsHide: true })
  const folder = realpathSync(join(work, 'CoopCampaign_v1.2.3'))
  assert.equal(dirname(folder), work)
  const guest = await load(pkg.guest, folder)
  const finish = await compare(host, guest)
  // An incomplete install must fail before starting the campaign, even
  // when the only missing map is the very last one in the catalog.
  const last = [...maps.values()].at(-1)
  const path = realpathSync(join(folder, last.relative_path))
  assert.ok(path.startsWith(folder + '\\'))
  rmSync(path)
  await assert.rejects(load(pkg.guest, folder), e => e.message.includes('Missing or different ' + last.id))
  await assert.rejects(guest(last.id, join(work, 'missing')), /Missing or incomplete map/)
  console.log('PASS incomplete folder rejected before joining and at staging')
  finish()
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 4 })
}

async function compare(host, guest) {
  const easier = table('difficulty')
  const easyLines = ['map\tviews\tslots\tbrief_sha256\teasy_sha256\tmanifest_sha256']
  const viewLines = ['map\tslots\tcues\tvoices\tstandard_sha256\tviews_sha256\tmanifest_sha256']
  const lines = ['map\tslots\tcues\tvoices\tcorrection\tcases\tscenario_sha256\tmap_sha256\tmanifest_sha256\thost_source\tguest_source']
  const inventory = readFileSync(join(root, 'evidence', 'inputs.tsv'), 'utf8').trimEnd().split(/\r?\n/)
  const corrections = new Set(inventory.slice(1).map(line => line.split('\t')).filter(r => r[3]).map(r => r[0]))
  let cases = 0, cues = 0, voices = 0
  // Verify changed missions first so a regression in a correction fails fast.
  for (const id of new Set([...storyViews.keys(), ...corrections, ...maps.keys()])) {
    const dir = mkdtempSync(join(local, 'playable-'))
    try {
      const { file, ...a } = await host(id, join(dir, 'host'))
      const { file: other, ...b } = await guest(id, join(dir, 'guest'))
      assert.notEqual(file, other)
      assert.deepEqual(a, b, id + ' different staged map or briefing')
      const source = maps.get(id)
      const humans = a.slots.filter(p => p.type === 'human').map(p => p.playerId + 1)
      assert.deepEqual(humans, [Number(source.first_slot), Number(source.second_slot)])
      assert.equal(a.digest !== source.map_sha256, corrections.has(id), id + ' correction mismatch')
      for (const entry of easier.filter(row => row.map === id)) {
        const views = entry.views === '1'
        const { file: left, ...ea } = await host(id, join(dir, 'easy-host-' + entry.views), views, 'easy')
        const { file: right, ...eb } = await guest(id, join(dir, 'easy-guest-' + entry.views), views, 'easy')
        assert.notEqual(left, right)
        assert.deepEqual(ea, eb, id + ' Easy differs between ZIP and folder')
        assert.notEqual(ea.digest, a.digest)
        assert.equal(ea.digest, entry.map_sha256)
        assert.deepEqual(ea.slots, a.slots, 'Easy changed the players')
        assert.deepEqual(ea.map.mapData, a.map.mapData, 'Easy changed map layout')
        assert.equal(ea.brief, a.brief, 'Easy changed the briefing')
        easyLines.push([id, entry.views, humans, ea.brief, ea.digest, pkg.version].join('\t'))
      }
      if (storyViews.has(id)) {
        const { file: hostView, ...hv } = await host(id, join(dir, 'host-views'), true)
        const { file: guestView, ...gv } = await guest(id, join(dir, 'guest-views'), true)
        assert.notEqual(hostView, guestView)
        assert.deepEqual(hv, gv)
        assert.equal(hv.digest, storyViews.get(id))
        assert.notEqual(hv.digest, a.digest)
        assert.deepEqual(hv.slots, a.slots)
        assert.equal(hv.brief, a.brief)
        viewLines.push([id, humans, a.cues, a.voices, a.digest, hv.digest, pkg.version].join('\t'))
      }
      const result = corrections.has(id) ? JSON.parse(execFileSync('python',
        [join(root, 'windows', 'playable.py'), id, file], { windowsHide: true, encoding: 'utf8' })) :
        { correction: '', cases: 0, scenario: source.scenario_sha256 }
      cases += result.cases
      cues += a.cues
      voices += a.voices
      lines.push([id, humans, a.cues, a.voices, result.correction, result.cases, result.scenario,
        a.digest, pkg.version, 'zip', 'folder'].join('\t'))
      console.log(lines.length - 1, id, 'both copies match', result.correction || 'original', result.cases)
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
    }
  }
  assert.deepEqual([lines.length - 1, cues, voices], [78, 559, 481])
  assert.equal(viewLines.length, 1 + storyViews.size)
  assert.equal(easyLines.length, 1 + maps.size + storyViews.size)
  return () => {
    writeFileSync(join(root, 'evidence', 'package-easy-13515-x86_64.tsv'), easyLines.join('\n') + '\n')
    console.log('PASS Regular and Easy on both sources, including', storyViews.size, 'camera variants')
    writeFileSync(join(root, 'evidence', 'package-views-13515-x86_64.tsv'), viewLines.join('\n') + '\n')
    const out = join(root, 'evidence', 'package-maps-13515-x86_64.tsv')
    writeFileSync(out, lines.join('\n') + '\n')
    console.log('PASS 78 ZIP/folder map pairs and', cases, 'corrected diagnostic scenarios')
  }
}
