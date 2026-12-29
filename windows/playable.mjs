// Exercise the shipped staging code for every mission on both extractions.
// Only counts, slot IDs and hashes are retained outside the temporary folders.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { install } from './probe.mjs'
import { maps } from './results.mjs'

const root = resolve(import.meta.dirname, '..')
const local = realpathSync(join(root, 'local'))
const pack = join(homedir(), 'Downloads', 'CoopCampaign_v1.2.3.35.zip')
const pkg = JSON.parse(readFileSync(join(local, 'release-package.json')))
const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex')
assert.equal(pkg.mode, 'release')
assert.equal(sha(pkg.archive), pkg.sha256)
assert.notEqual(realpathSync(pkg.host), realpathSync(pkg.guest))

async function load(folder) {
  const base = realpathSync(folder)
  assert.equal(dirname(dirname(base)), local)
  assert.equal(sha(join(base, 'build.json')), pkg.version)
  const link = file => import(pathToFileURL(join(base, 'runtime', file + '.mjs')))
  const { verifyPackage, verifyInputs, localRuntime } = await link('launcher')
  assert.equal(await verifyPackage(), pkg.version)
  await verifyInputs(install, pack)
  const { stage, gameSetup } = await link('mission')
  const { helper, reader } = localRuntime()
  return async (id, directory) => {
    const m = await stage(id, directory, pack, helper)
    const { map, slots } = gameSetup(id, m.file, reader, m.digest)
    return { file: m.file, id, map, slots, digest: m.digest, brief: m.briefHash,
      cues: m.brief.cues.length, voices: m.brief.cues.filter(c => c.sound != null).length }
  }
}

const host = await load(pkg.host), guest = await load(pkg.guest)
const lines = ['map\tslots\tcues\tvoices\tcorrection\tcases\tscenario_sha256\tmap_sha256\tmanifest_sha256']
const inventory = readFileSync(join(root, 'evidence', 'inputs.tsv'), 'utf8').trimEnd().split(/\r?\n/)
const corrections = new Set(inventory.slice(1).map(line => line.split('\t')).filter(r => r[3]).map(r => r[0]))
let cases = 0, cues = 0, voices = 0
// Verify changed missions first so a regression in a correction fails fast.
for (const id of new Set([...corrections, ...maps.keys()])) {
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
    const result = corrections.has(id) ? JSON.parse(execFileSync('python',
      [join(root, 'windows', 'playable.py'), id, file], { windowsHide: true, encoding: 'utf8' })) :
      { correction: '', cases: 0, scenario: source.scenario_sha256 }
    cases += result.cases
    cues += a.cues
    voices += a.voices
    lines.push([id, humans, a.cues, a.voices, result.correction, result.cases, result.scenario,
      a.digest, pkg.version].join('\t'))
    console.log(lines.length - 1, id, 'both copies match', result.correction || 'original', result.cases)
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
  }
}
assert.deepEqual([lines.length - 1, cues, voices], [78, 559, 481])
const out = join(root, 'evidence', 'package-maps-13515-x86_64.tsv')
writeFileSync(out, lines.join('\n') + '\n')
console.log('PASS 78 map pairs and', cases, 'corrected diagnostic scenarios')
