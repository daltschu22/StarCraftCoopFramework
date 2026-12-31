// Authoring only. Classic ANIM index entries can point to replacements
// appended after the original sprites. Some readers still see the old
// physical sequence. Only relocate records with a known inline layout.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const sha = data => createHash('sha256').update(data).digest('hex')

function requireFormat(condition, message) {
  if (!condition) throw Error(message)
}

function getRecords(data) {
  requireFormat(data.length >= 332 && data.toString('latin1', 0, 4) === 'ANIM' &&
    data.readUInt32LE(4) === 0x101 && data.readUInt16LE(8) === 2,
    'Expected a two-layer SD mainSD.anim, version 0x101.')
  const count = data.readUInt16LE(10)
  const start = 332 + count * 4
  requireFormat(count > 0 && count <= 4096 && start < data.length, 'Invalid sprite count or index.')
  const records = []
  for (let i = 0; i < count; i++) {
    const p = data.readUInt32LE(332 + i * 4)
    const check = (ok, part) => requireFormat(ok, 'Sprite ' + i + ' has invalid or unsupported ' + part + '.')
    check(p >= start && p + 12 <= data.length, 'record bounds')
    const frames = data.readUInt16LE(p)
    const ref = data.readUInt16LE(p + 2)
    const table = data.readUInt32LE(p + 8)
    const pointers = []
    let end = p + 12
    if (!frames) {
      check(ref < count && ref !== i && table === 0, 'reference')
    } else {
      check(ref === 0xffff && p + 36 <= data.length, 'layer header')
      let cursor = p + 36
      for (const k of [12, 24]) {
        const position = data.readUInt32LE(p + k)
        const bytes = data.readUInt32LE(p + k + 4)
        if (!position && !bytes) continue
        check(position === cursor && bytes > 0 && position + bytes <= data.length, 'layer range')
        pointers.push(k)
        cursor += bytes
      }
      end = table + frames * 16
      check(cursor === table && end <= data.length, 'frame table')
      pointers.push(8)
    }
    records.push({ p, end, pointers, ref })
  }
  let last = start
  for (const r of [...records].sort((a, b) => a.p - b.p)) {
    requireFormat(r.p >= last, 'Overlapping sprite data. Please re-export from source.')
    last = r.end
  }
  for (const rec of records) {
    let r = rec
    for (let n = 0; r.ref !== 0xffff; n++) {
      requireFormat(n < count, 'Cyclic sprite reference.')
      r = records[r.ref]
    }
  }
  return { records, start }
}

export function orderAnimation(data) {
  const { records, start } = getRecords(data)
  const size = records.reduce((n, r) => n + r.end - r.p, start)
  const breaks = records.filter((r, i) => r.p !== (i ? records[i - 1].end : start)).length
  if (!breaks) return { out: data, count: records.length, breaks, moved: 0 }
  const out = Buffer.alloc(size)
  data.copy(out, 0, 0, start)
  let off = start, moved = 0
  records.forEach(({ p, end, pointers }, i) => {
    if (p !== off) moved++
    out.writeUInt32LE(off, 332 + 4 * i)
    data.copy(out, off, p, end)
    for (const k of pointers) out.writeUInt32LE(off + (data.readUInt32LE(p + k) - p), off + k)
    off += end - p
  })
  const checked = getRecords(out)
  let first = start
  checked.records.forEach(({ p, end, pointers }, i) => {
    const src = records[i]
    requireFormat(p === first && end - p === src.end - src.p, 'Record order check failed.')
    const copy = Buffer.from(out.subarray(p, end))
    for (const k of pointers) copy.writeUInt32LE(src.p + (copy.readUInt32LE(k) - p), k)
    requireFormat(copy.equals(data.subarray(src.p, src.end)), 'Record verification failed.')
    first = end
  })
  requireFormat(first === size, 'Unexpected output length.')
  return { out, count: records.length, moved, breaks }
}

// Count frames made entirely of transparent skips. Art and selection
// masks are separate resources, so a warning never changes a GRP.
export function inspectMask(data, budget = { remaining: 32_000_000 }) {
  if (data.length < 6) throw Error('Truncated GRP header.')
  const u16 = p => data.readUInt16LE(p)
  const frames = u16(0)
  if (!frames || !u16(2) || !u16(4) || data.length < 6 + 8 * frames) throw Error('Invalid GRP header.')
  const headerSize = 6 + 8 * frames
  let empty = 0
  const rows = new Map()
  for (let i = 0; i < frames; i++) {
    const frame = 6 + 8 * i
    const width = data[frame + 2], height = data[frame + 3], offset = data.readUInt32LE(frame + 4)
    if (offset < headerSize || offset + 2 * height > data.length) throw Error('Invalid row table.')
    if ((budget.remaining -= height + 1) < 0) throw Error('GRP inspection limit reached.')
    let solid = false
    for (let y = 0; y < height; y++) {
      const row = offset + u16(offset + 2 * y)
      if (row < offset + height * 2 || row >= data.length) throw Error('Invalid row offset.')
      const key = row * 256 + width
      if (!rows.has(key)) {
        let p = row, x = 0, color = false
        while (x < width) {
          if (p >= data.length || --budget.remaining < 0 || rows.size >= 1_000_000) throw Error('Invalid or oversized GRP row.')
          const code = data[p++]
          const length = code & 128 ? code & 127 : code & 63
          if (!length || x + length > width) throw Error('Invalid GRP run.')
          if (!(code & 128)) {
            color = true
            p += code & 64 ? 1 : length
            if (p > data.length) throw Error('Missing palette indices.')
          }
          x += length
        }
        rows.set(key, color)
      }
      if (rows.get(key)) solid = true
    }
    if (!solid) empty++
  }
  return { frames, skippedFrames: empty, allSkipped: frames === empty }
}

export const mainSD = 'sd/mainsd.anim'
export const hdSprite = /^anim\/main_\d+\.anim$/

// The caller supplies the validated asset list, never paths from a report.
// Inspection does not modify the source or imply that a mod will play.
export function inspectArt(assets, writeAnimation) {
  const warnings = [], blockers = []
  const files = assets.files
  const graphics = { classic: [], hd: [], shared: [], missing: [] }
  for (const { key, name } of files) {
    if (key.startsWith('sd/') || (/^unit\/.+\.grp$/.test(key) && !key.endsWith('.dds.grp'))) graphics.classic.push(name)
    else if (/^(hd2|anim)\//.test(key) || key.endsWith('.dds.grp')) graphics.hd.push(name)
    else if (/\.(png|dds|pcx|anim|grp|webm)$/.test(key)) graphics.shared.push(name)
  }
  const entry = files.find(f => f.key === 'scmod/script.json')
  if (entry && entry.size <= 2 * 1024 * 1024) {
    // Report only validated references. Never open a path from the document.
    const supplied = new Set(files.map(f => f.key))
    let doc
    try { doc = JSON.parse(readFileSync(entry.path, 'utf8')) } catch {}
    for (const [field, dir] of [['images', 'ui'], ['sounds', 'sound'], ['data', 'data']]) {
      if (!Array.isArray(doc?.[field])) continue
      for (const leaf of doc[field].slice(0, 64)) {
        if (typeof leaf !== 'string' || !/^[a-z0-9_-]{1,80}\.(png|wav|ogg|json)$/.test(leaf)) continue
        const path = 'scmod/' + dir + '/' + leaf
        if (!supplied.has(path)) {
          graphics.missing.push({ mode: 'both', path })
          blockers.push('Missing script asset assets/' + path + '.')
        }
      }
    }
  }
  const hdAnimations = files.filter(f => hdSprite.test(f.key)).length
  const file = files.find(f => f.key === mainSD)
  let animation
  if (file) {
    try {
      const input = readFileSync(file.path)
      const { out, count, moved, breaks } = orderAnimation(input)
      animation = { records: count, discontinuities: breaks, moved, removedUnindexedBytes: input.length - out.length,
        inputSha256: sha(input), orderedSha256: sha(out) }
      if (breaks) {
        if (writeAnimation) writeAnimation(file.path, out)
        else warnings.push('Classic animation records are out of order. Use coop-pack repair on a copy.')
      }
    } catch (error) {
      blockers.push(mainSD + ': ' + error.message)
    }
  } else if (hdAnimations) {
    graphics.missing.push({ mode: 'classic', path: mainSD })
    blockers.push('Missing sd/mainsd.anim for custom animations. Supply matching Classic assets with --sd-from or review the HD-only pack manually.')
  }
  const budget = { remaining: 32_000_000 }
  const masks = { checked: 0, empty: [], invalid: [] }
  for (const { path, key } of files) {
    if (!/^(sd\/)?unit\/.+\.grp$/.test(key) || key.endsWith('.dds.grp')) continue
    if (budget.remaining <= 0) {
      warnings.push('GRP inspection limit reached. Review remaining masks manually.')
      break
    }
    try {
      const result = inspectMask(readFileSync(path), budget)
      masks.checked++
      if (result.allSkipped) masks.empty.push(key)
    } catch (error) {
      masks.invalid.push({ file: key, error: error.message })
    }
  }
  if (masks.empty.length) warnings.push('Empty GRP masks detected. Test single-click selection and orders on both players.')
  if (masks.invalid.length) warnings.push('Some GRP masks could not be parsed. Inspect them in the source editor.')
  return { hdAnimations, animation, graphics, masks, warnings, blockers }
}
