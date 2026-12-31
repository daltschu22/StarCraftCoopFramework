import assert from 'node:assert/strict'
import test from 'node:test'
import { orderAnimation, inspectMask, inspectArt } from './art.mjs'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('art inventory separates HD and Classic and reports missing script files without following paths', t => {
  const dir = mkdtempSync(join(tmpdir(), 'art-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'script.json')
  writeFileSync(path, JSON.stringify({ images: ['face.png', '../bad.png'], sounds: ['ok.wav'], data: ['lines.json'] }))
  const files = ['scmod/script.json', 'scmod/sound/ok.wav', 'anim/main_020.anim', 'hd2/field.dds', 'sd/field.dds']
    .map(key => ({ key, name: key, path, size: 120 }))
  const { graphics, blockers } = inspectArt({ files })
  assert.deepEqual(graphics.hd, ['anim/main_020.anim', 'hd2/field.dds'])
  assert.deepEqual(graphics.classic, ['sd/field.dds'])
  assert.deepEqual(graphics.missing.map(r => r.path), ['scmod/ui/face.png', 'scmod/data/lines.json', 'sd/mainsd.anim'])
  assert.equal(blockers.length, 3)
})

// Two reordered records, a reference and an obsolete unindexed record.
function spriteFile() {
  const data = Buffer.alloc(344 + 3 * 56 + 12)
  data.write('ANIM')
  data.writeUInt32LE(0x101, 4)
  data.writeUInt16LE(2, 8)
  data.writeUInt16LE(3, 10)
  for (const [i, p] of [400, 344, 512].entries()) data.writeUInt32LE(p, 332 + 4 * i)
  for (const [i, p] of [344, 400, 456].entries()) {
    data.writeUInt16LE(1, p)
    data.writeUInt16LE(0xffff, p + 2)
    data.writeUInt32LE(p + 40, p + 8)
    data.writeUInt32LE(p + 36, p + 12)
    data.writeUInt32LE(4, p + 16)
    data.fill(i + 1, p + 36, p + 56)
  }
  data.writeUInt16LE(1, 514)
  return data
}

test('order Classic sprites by index without altering frames, references or the original', () => {
  const input = spriteFile()
  const { out, count, moved } = orderAnimation(input)
  assert.deepEqual(input, spriteFile())
  assert.equal(count, 3)
  assert.equal(moved, 3)
  assert.equal(out.length, 468)
  for (const [i, p] of [344, 400].entries()) {
    assert.equal(out.readUInt32LE(332 + i * 4), p)
    assert.equal(out.readUInt32LE(p + 8), p + 40)
    assert.equal(out.readUInt32LE(p + 12), p + 36)
    assert.deepEqual(out.subarray(p + 36, p + 56), Buffer.alloc(20, 2 - i))
  }
  assert.equal(out.readUInt32LE(340), 456)
  assert.equal(out.readUInt16LE(458), 1)
  assert.equal(orderAnimation(out).moved, 0)
  assert.deepEqual(orderAnimation(out).out, out)
})

test('reject unknown ANIM layout, overlap, cycles, truncation and invalid offsets', () => {
  for (const [offset, value] of [[4, 0x202], [332, 344], [332, 300], [344 + 12, 345], [344 + 8, 0xffffffff], [514, 2]]) {
    const data = spriteFile()
    data.writeUInt32LE(value, offset)
    assert.throws(() => orderAnimation(data))
  }
  assert.throws(() => orderAnimation(spriteFile().subarray(0, -1)))
})

test('mask diagnostics distinguish transparent skips from literal and repeated colors', () => {
  const grp = (...run) => Buffer.from([1,0,2,0,1,0, 0,0,2,1,14,0,0,0, 2,0, ...run])
  assert.equal(inspectMask(grp(0x82)).allSkipped, true)
  assert.equal(inspectMask(grp(0x42, 0)).allSkipped, false)
  assert.equal(inspectMask(grp(0x81, 1, 0)).allSkipped, false)
  for (const run of [[], [0], [0x80], [0x83], [0x42], [2, 1]]) assert.throws(() => inspectMask(grp(...run)))
})
