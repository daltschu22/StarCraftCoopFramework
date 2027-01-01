import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scanAssets } from './mod.mjs'
import { applyReplacements } from './reskin.mjs'

const digest = '2'.repeat(64)
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const voice = { target: 'sound/alert.wav', source: 'voice.wav' }
const recipe = (...edits) => ({ sourceSha256: digest, replacements: edits })

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'skin-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }))
  const src = join(dir, 'inputs'), project = join(dir, 'copy'), dest = join(project, 'assets')
  mkdirSync(src)
  mkdirSync(project)
  writeFileSync(join(src, 'voice.wav'), 'sound fixture')
  return { dir, src, dest, apply: (plan, assets) => applyReplacements(plan, digest, src, assets, project) }
}

test('reskin creates assets, updates existing names case-insensitively and preserves unrelated files', t => {
  const { apply, src, dest } = setup(t)
  const sha256 = hash('sound fixture')
  assert.deepEqual(apply(recipe({ ...voice, sha256 })), [
    { target: voice.target, before: null, after: sha256, bytes: 13 },
  ])
  mkdirSync(join(dest, 'scmod'))
  writeFileSync(join(dest, 'scmod/script.json'), 'untouched')
  mkdirSync(join(src, 'new'))
  writeFileSync(join(src, 'new/look.dds'), 'texture fixture')
  writeFileSync(join(src, 'voice.wav'), 'new sound')
  const edits = recipe({ ...voice, target: 'Sound/Alert.wav' }, { source: 'new/look.dds', target: 'hd2/portrait/look.dds' })
  const changes = apply(edits, scanAssets(dest))
  assert.equal(changes[0].before, sha256)
  assert.equal(changes[0].after, hash('new sound'))
  assert.equal(changes[0].target, voice.target)
  assert.equal(changes[1].before, null)
  assert.equal(readFileSync(join(src, 'new/look.dds'), 'utf8'), 'texture fixture')
  assert.equal(readFileSync(join(dest, 'hd2/portrait/look.dds'), 'utf8'), 'texture fixture')
  assert.equal(readFileSync(join(dest, 'scmod/script.json'), 'utf8'), 'untouched')
  assert.equal(scanAssets(dest).files.length, 3)
})

test('reskin requires pinned input, matching formats, unambiguous targets and ordinary relative paths', t => {
  const { apply, dest } = setup(t)
  for (const bad of [null, {}, recipe(), { ...recipe(voice), extra: true }, { ...recipe(voice), sourceSha256: '3'.repeat(64) },
    recipe({ ...voice, client: {} }), recipe({ ...voice, sha256: 'f'.repeat(64) })]) assert.throws(() => apply(bad))
  for (const name of ['../voice.wav', '/voice.wav', 'a//b.wav', './voice.wav', 'C:/voice.wav', 'con.wav',
    'a./b.wav', 'dir\\file.wav', 'voice.wav:stream.wav', 'scmod/script.json', 'arr/units.dat', 'lib.dll',
    'scripts/iscript.bin', 'file.log']) {
    assert.throws(() => apply(recipe({ ...voice, target: name })))
    assert.throws(() => apply(recipe({ ...voice, source: name })))
  }
  for (const target of ['voice.ogg', 'assets/sound/voice.wav', 'SCMOD/sound/voice.wav', 'sd/scmod/ui/voice.wav']) {
    assert.throws(() => apply(recipe({ ...voice, target })))
  }
  assert.equal(existsSync(dest), false)
  assert.throws(() => apply(recipe(voice, { ...voice, target: 'SOUND/Alert.WAV' })), /Duplicate/)
})

test('reskin rejects linked inputs and leaves executable checks to the shared asset reader', t => {
  const { apply, dir, src, dest } = setup(t)
  linkSync(join(src, 'voice.wav'), join(src, 'hard.wav'))
  assert.throws(() => apply(recipe({ ...voice, source: 'hard.wav' })), /without links/)
  const other = join(dir, 'other')
  mkdirSync(other)
  writeFileSync(join(other, 'voice.wav'), 'outside')
  symlinkSync(other, join(src, 'nest'), 'junction')
  assert.throws(() => apply(recipe({ ...voice, source: 'nest/voice.wav' })), /linked folders/)
  const bytes = Buffer.alloc(100)
  bytes.write('MZ')
  bytes.writeUInt32LE(68, 60)
  bytes.write('PE', 68)
  writeFileSync(join(src, 'fake.wav'), bytes)
  apply(recipe({ ...voice, source: 'fake.wav' }))
  assert.throws(() => scanAssets(dest), /Executable/)
})
