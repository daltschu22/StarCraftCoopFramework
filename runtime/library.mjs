// Local presentation only. Never trust a recent entry as proof of pack identity,
// a saved checkpoint, permission to run a client, or a reachable room.
import { readFileSync, writeFileSync, renameSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { crc32, inflateSync } from 'node:zlib'
import { request } from './native.mjs'
import { readScenario, sections } from '../custom/scenario.mjs'
import { stageCustom } from '../custom/pack.mjs'

export function played(campaigns) {
  return campaigns.filter(c => !c.completed && c.attempt > 0).sort((a, b) => b.updated - a.updated)
}

// Only small, non-interlaced truecolor covers. Strip ancillary chunks and
// validate the bounded pixel stream before passing a PNG to Windows.
export function cover(bytes) {
  if (!bytes || bytes.length > 65536 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return
  const out = [bytes.subarray(0, 8)], data = []
  let stride, rows
  for (let i = 8; i <= bytes.length - 12;) {
    const end = i + 8 + bytes.readUInt32BE(i)
    if (end + 4 > bytes.length || crc32(bytes.subarray(i + 4, end)) !== bytes.readUInt32BE(end)) return
    const name = bytes.toString('latin1', i + 4, i + 8)
    const part = bytes.subarray(i + 8, end)
    if (name === 'IHDR') {
      if (i !== 8 || part.length !== 13) return
      const w = part.readUInt32BE(0)
      rows = part.readUInt32BE(4)
      if (!w || !rows || w > 512 || rows > 512 || part[8] !== 8 || ![2, 6].includes(part[9]) ||
          part[10] || part[11] || part[12]) return
      stride = 1 + w * (part[9] === 2 ? 3 : 4)
    } else if (name === 'IDAT' && stride) data.push(part)
    else if (name === 'IEND' && data.length && !part.length && end + 4 === bytes.length) {
      let pixels
      try { pixels = inflateSync(Buffer.concat(data), { maxOutputLength: stride * rows }) } catch { return }
      if (pixels.length !== stride * rows) return
      for (let j = 0; j < pixels.length; j += stride) if (pixels[j] > 4) return
      return Buffer.concat([...out, bytes.subarray(i)]).toString('base64')
    } else if (!(bytes[i + 4] & 32)) return
    if (name === 'IHDR' || name === 'IDAT') out.push(bytes.subarray(i, end + 4))
    i = end + 4
  }
}

function artwork(source) {
  const asset = (key, limit) => {
    const file = source.assets?.files.find(f => f.key === 'launcher/' + key)
    if (file && file.size <= limit && statSync(file.path).size === file.size) return readFileSync(file.path)
  }
  let description, image
  try {
    const text = JSON.parse(asset('about.json', 2048)).description
    if (typeof text === 'string') description = text.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim().slice(0, 240)
  } catch { /* Optional author text. */ }
  try { image = cover(asset('cover.png', 65536)) } catch { /* The local file may have moved. */ }
  return { description, image }
}

function historyEntry(entry) {
  if (!entry || typeof entry.file !== 'string' || typeof entry.name !== 'string' ||
      !Number.isInteger(entry.count) || entry.count < 1 || entry.count > 10000 ||
      typeof entry.digest !== 'string' || !/^[0-9a-f]{64}$/.test(entry.digest)) return
  const { file, name, digest, count, saved, description, version, image } = entry
  const valid = saved && typeof saved.id === 'string' && typeof saved.mission === 'string' &&
    Number.isSafeInteger(saved.updated) && saved.updated > 0 && saved.updated < 253402300800000 &&
    ['easy', 'regular'].includes(saved.difficulty)
  return { file, name, digest, count, solo: entry.solo === true, client: entry.client === true,
    version: typeof version === 'string' ? version : undefined,
    description: typeof description === 'string' ? description.slice(0, 240) : undefined,
    image: typeof image === 'string' ? cover(Buffer.from(image, 'base64')) : undefined,
    saved: valid ? { id: saved.id, mission: saved.mission, difficulty: saved.difficulty,
      updated: saved.updated, title: typeof saved.title === 'string' ? saved.title : '' } : undefined }
}

export class Library {
  constructor(profile) {
    this.path = join(profile, 'library.json')
    this.entries = []
    try {
      const saved = JSON.parse(readFileSync(this.path))
      this.entries = saved.entries.slice(0, 10).map(historyEntry).filter(Boolean)
      this.adapter = saved.adapter
    } catch { /* A missing index cannot prevent access to saves. */ }
  }

  preferred(interfaces) {
    if (!this.adapter) return
    const matches = interfaces.filter(row => row.name === this.adapter.name)
    return matches.find(row => row.ip === this.adapter.ip)?.ip ?? (matches.length === 1 ? matches[0].ip : undefined)
  }

  remember(source, campaigns) {
    const latest = played(campaigns)[0]
    const entry = historyEntry({ file: source.input, name: source.title, digest: source.digest,
      version: source.mod?.version, solo: source.mod?.mode === 'solo', client: !!source.mod?.client,
      count: source.maps.size, ...artwork(source),
      saved: latest && { ...latest, title: source.maps.get(latest.mission)?.title } })
    if (!entry) return
    this.entries = [entry, ...this.entries.filter(e => e.digest !== entry.digest)].slice(0, 10)
    this.save()
  }

  save() {
    try {
      writeFileSync(this.path + '.tmp', JSON.stringify({ entries: this.entries, adapter: this.adapter }))
      renameSync(this.path + '.tmp', this.path)
    } catch { /* History is optional. Never interrupt settlement. */ }
  }
}

// A schematic made from local terrain groups, not a screenshot or a source
// of gameplay data. It shows human starts only, never hidden units or triggers.
export function terrain(data, slots) {
  let tiles
  const { parts } = sections(data, (name, bytes) => { if (name === 'MTXM') tiles = bytes })
  const dimensions = parts.get('DIM '), units = parts.get('UNIT')
  if (dimensions?.length !== 4 || !tiles || !units) return
  const width = dimensions.readUInt16LE(), height = dimensions.readUInt16LE(2)
  if (!width || !height || width > 512 || height > 512 || tiles.length < width * height * 2) return
  const pixels = Buffer.alloc(width * height)
  for (let i = 0; i < pixels.length; i++) pixels[i] = (tiles.readUInt16LE(i * 2) >>> 4) % 13
  const starts = []
  for (let i = 0; i + 36 <= units.length; i += 36) {
    const slot = units[i + 16] + 1
    if (units.readUInt16LE(i + 8) !== 214 || !slots.includes(slot) || starts.some(s => s.slot === slot)) continue
    const x = units.readUInt16LE(i + 4) / 32, y = units.readUInt16LE(i + 6) / 32
    if (x < width && y < height) starts.push({ slot, x, y })
  }
  return { width, height, pixels: pixels.toString('base64'), starts }
}

export function missionPreview(runtime, work, source, archive, mission, difficulty) {
  const dir = mkdtempSync(join(work, 'preview-'))
  try {
    const custom = source?.maps.get(mission)
    const loaded = source ? stageCustom(custom, dir, difficulty) :
      request(runtime.desktop, 'stage', { id: mission, folder: dir, source: archive, views: false, level: difficulty })
    const slots = custom?.regular.slots ?? [Number(runtime.catalog.get(mission).first_slot), Number(runtime.catalog.get(mission).second_slot)]
    if (createHash('sha256').update(readFileSync(loaded.file)).digest('hex') !== loaded.digest) throw Error('Mission changed.')
    let layout
    try {
      const { data } = readScenario(loaded.file, runtime.reader, runtime.inspector)
      layout = terrain(data, slots)
    } catch { /* Some maps have no readable terrain. Keep the verified briefing. */ }
    return { id: mission, layout, slots, objectives: loaded.brief.objectives }
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }) }
}
