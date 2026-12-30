import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Download, partBytes, validateOffer } from '../runtime/sharing.mjs'

const offer = { archive: 'd'.repeat(64), digest: 'e'.repeat(64), client: null, script: false,
  size: partBytes + 3, title: 'Signal' }
const part = { offset: 0, data: Buffer.alloc(partBytes).toString('base64') }

test('room offers carry bounded metadata and no paths', () => {
  assert.deepEqual(validateOffer({ ...offer, file: 'someone-else.zip' }), offer)
  for (const wrong of [{ size: 1100000001 }, { size: 0 }, { size: 0.5 }, { script: 1 },
    { client: 'other.dll' }, { digest: 'abcd' }, { title: 'hide\u202e.exe' }, { archive: '' }]) {
    assert.throws(() => validateOffer({ ...offer, ...wrong }))
  }
})

test('drop out-of-order, duplicate, damaged and oversize chunks before import', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pack-check-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const receiver = new Download(dir, offer)
  try {
    assert.throws(() => receiver.write({ ...part, offset: 1 }))
    assert.throws(() => receiver.write({ ...part, data: '!' + part.data.slice(1) }))
    assert.equal(receiver.position, 0)
    receiver.write(part)
    assert.throws(() => receiver.write(part))
    assert.throws(() => receiver.write({ ...part, offset: partBytes }))
    assert.throws(() => receiver.finish(dir, {}))
    receiver.write({ offset: partBytes, data: 'YWJj' })
    assert.equal(receiver.position, offer.size)
    assert.throws(() => receiver.finish(dir, {}), /Invalid room download/)
  } finally { receiver.close() }
  assert.deepEqual(readdirSync(dir), [])
  const fake = new Download(dir, { ...offer, size: 3, archive: createHash('sha256').update('abc').digest('hex') })
  fake.write({ offset: 0, data: 'YWJj' })
  assert.throws(() => fake.finish(dir, {}), /Invalid custom ZIP/)
  fake.close()
  assert.deepEqual(readdirSync(dir), [])
})

test('closing a download erases its own partial copy and permits a fresh transfer', t => {
  const dir = mkdtempSync(join(tmpdir(), 'pack-check-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const a = new Download(dir, offer)
  a.write(part)
  const b = new Download(dir, offer)
  a.close()
  a.close()
  assert.equal(readdirSync(dir).length, 1)
  b.close()
  assert.deepEqual(readdirSync(dir), [])
})
