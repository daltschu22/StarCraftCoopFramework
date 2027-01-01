import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { crc32, deflateSync } from 'node:zlib'
import { Library, cover, played, terrain } from '../runtime/library.mjs'

function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), 'launcher-history-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('resume the last played checkpoint, excluding unused rooms and completed campaigns', () => {
  const rows = [
    { attempt: 0, updated: 900 }, { attempt: 4, updated: 700, completed: true },
    { attempt: 1, updated: 300 }, { attempt: 2, updated: 600 },
  ]
  assert.deepEqual(played(rows), [rows[3], rows[2]])
})

test('keep ten recent pack versions, with local save hints but no permissions or invitations', t => {
  const dir = temporary(t)
  const history = new Library(dir)
  const campaign = { id: 'A', mission: 'C02', updated: 101, difficulty: 'easy', attempt: 1, guest: 'private' }
  const pack = n => ({ input: join(dir, 'maps.zip'), title: 'Two stages',
    digest: n.toString(16).padStart(64, '0'), maps: new Map([['C01', {}], ['C02', { title: 'Return' }]]),
    mod: { version: '1.' + n, client: { approved: 'private' } } })
  for (let i = 0; i <= 10; i++) history.remember(pack(i), [])
  history.remember(pack(3), [campaign])
  history.adapter = { name: 'Wi-Fi', ip: '10.0.0.9' }
  history.save()
  const copy = new Library(dir)
  assert.equal(copy.entries.length, 10)
  assert.equal(copy.entries[0].digest, pack(3).digest)
  assert.equal(copy.entries[0].saved.title, 'Return')
  assert.equal(copy.entries[0].client, true)
  assert.equal(copy.entries[1].digest, pack(10).digest)
  assert.equal(new Set(copy.entries.map(e => e.digest)).size, 10)
  assert.equal(readFileSync(copy.path, 'utf8').includes('private'), false)
  assert.equal(copy.preferred([{ name: 'Wi-Fi', ip: '10.0.0.4' }]), '10.0.0.4')
  assert.equal(copy.preferred([{ name: 'VPN', ip: '10.0.0.9' }]), undefined)
  writeFileSync(copy.path, JSON.stringify({ entries: [null, { ...copy.entries[0], saved: { updated: 'bad' } }] }))
  assert.equal(new Library(dir).entries[0].saved, undefined)
  writeFileSync(copy.path, '{')
  assert.deepEqual(new Library(dir).entries, [])
})

test('optional covers are bounded, checked and stripped of metadata', () => {
  function chunk(name, bytes) {
    const data = Buffer.alloc(12 + bytes.length)
    data.writeUInt32BE(bytes.length)
    data.write(name, 4)
    bytes.copy(data, 8)
    data.writeUInt32BE(crc32(data.subarray(4, -4)), data.length - 4)
    return data
  }
  const png = (width, pixels, extras = []) => {
    const header = Buffer.alloc(13)
    header.writeUInt32BE(width)
    header.writeUInt32BE(1, 4)
    header.set([8, 2], 8)
    return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
      ...extras, chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))])
  }
  const rgb = Buffer.from([0, 3, 4, 5])
  assert.equal(cover(png(1, rgb, [chunk('tEXt', Buffer.from('hidden'))])), png(1, rgb).toString('base64'))
  assert.equal(cover(png(513, Buffer.alloc(1540))), undefined)
  assert.equal(cover(png(1, Buffer.alloc(10000))), undefined)
  const broken = png(1, rgb)
  broken[19] ^= 1
  assert.equal(cover(broken), undefined)
})

test('schematic only marks human starts, including nonconsecutive slots', () => {
  function section(name, bytes) {
    const header = Buffer.alloc(8)
    header.write(name)
    header.writeUInt32LE(bytes.length, 4)
    return Buffer.concat([header, bytes])
  }
  const units = Buffer.alloc(4 * 36)
  for (const [i, slot] of [4, 5, 8, 4].entries()) {
    units.writeUInt16LE(16 + i * 32, i * 36 + 4)
    units.writeUInt16LE(i === 3 ? 1 : 214, i * 36 + 8)
    units[i * 36 + 16] = slot - 1
  }
  const data = Buffer.concat([section('DIM ', Buffer.from([4, 0, 1, 0])), section('UNIT', units)])
  assert.equal(terrain(data, [4, 8]), undefined)
  const map = terrain(Buffer.concat([data, section('MTXM', Buffer.alloc(8))]), [4, 8])
  assert.deepEqual(map.starts, [{ slot: 4, x: 0.5, y: 0 }, { slot: 8, x: 2.5, y: 0 }])
  assert.equal(Buffer.from(map.pixels, 'base64').length, 4)
})
