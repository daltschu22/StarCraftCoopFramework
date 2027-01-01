// Read-only authoring check. Each walk cell is an 8 x 8 pixel minitile.
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { readScenario, sections } from './scenario.mjs'

const eras = ['badlands', 'platform', 'install', 'ashworld', 'jungle', 'desert', 'ice', 'twilight']
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const integer = (v, min, max) => Number.isInteger(v) && v >= min && v <= max
const list = (v, min, max) => Array.isArray(v) && integer(v.length, min, max)

function check(ok, message) {
  if (!ok) throw Error(message)
}

function fields(value, names) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(k => names.includes(k)), 'Expected only ' + names.join(', ') + '.')
}

// MTXM group and variation -> CV5 megatile -> 16 row-major VF4 flags.
function decode(grid, stride, tiles, { cv5, vf4 }) {
  check(Buffer.isBuffer(cv5) && integer(cv5.length, 52, 52 * 2048) && cv5.length % 52 === 0,
    'Expected complete 52-byte CV5 groups.')
  check(Buffer.isBuffer(vf4) && integer(vf4.length, 32, 32 * 65536) && vf4.length % 32 === 0,
    'Expected complete 32-byte VF4 records.')
  const columns = (stride - 2) / 4
  for (let i = 0; i < tiles.length / 2; i++) {
    const tile = tiles.readUInt16LE(i * 2)
    const offset = ((tile & 0x7ff0) >> 4) * 52 + 20 + (tile & 15) * 2
    check(offset + 2 <= cv5.length, 'Missing CV5 group for map tile ' + i + '.')
    const flags = cv5.readUInt16LE(offset) * 32
    check(flags + 32 <= vf4.length, 'Missing VF4 record for map tile ' + i + '.')
    const start = stride + 1 + (Math.floor(i / columns) * stride + i % columns) * 4
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) grid[start + y * stride + x] = vf4[flags + y * 8 + x * 2] & 1
    }
  }
}

// Padded grid prevents a horizontal step from wrapping to the next row.
// One backwards pass finds the largest empty square at every top-left cell.
function clearance(grid, stride, rows) {
  let open = 0
  for (let y = rows; y >= 1; y--) {
    for (let i = y * stride + stride - 2; i > y * stride; i--) {
      if (grid[i]) {
        open++
        grid[i] = 1 + Math.min(grid[i + 1], grid[i + stride], grid[i + stride + 1])
      }
    }
  }
  return open
}

function searcher(grid, stride, rows) {
  const queue = new Uint32Array(grid.length)
  const previous = new Uint32Array(grid.length)
  const steps = [1, -1, stride, -stride]
  return (route, size, nextSize) => {
    const cells = size / 8
    const snap = point => point.map(p => Math.round((p - size / 2) / 8) * 8 + size / 2)
    const index = ([x, y]) => {
      x = (x - size / 2) / 8
      y = (y - size / 2) / 8
      return x < 0 || y < 0 || x >= stride - 2 || y >= rows ? 0 : (y + 1) * stride + x + 1
    }
    const center = i => [(i % stride - 1) * 8 + size / 2, (Math.floor(i / stride) - 1) * 8 + size / 2]
    const from = snap(route.from), to = snap(route.to)
    const start = index(from), goal = index(to)
    const result = { size, from, to, connected: false }
    if (grid[start] < cells || grid[goal] < cells) {
      const blocked = []
      if (grid[start] < cells) blocked.push('from')
      if (grid[goal] < cells) blocked.push('to')
      return { ...result, status: 'blocked', blocked }
    }

    previous.fill(0)
    let head = 0, tail = 0
    queue[tail++] = start
    previous[start] = start
    while (head < tail && !previous[goal]) {
      const here = queue[head++]
      for (let n = 0; n < 4; n++) {
        const next = here + steps[n]
        if (grid[next] >= cells && !previous[next]) {
          queue[tail++] = next
          previous[next] = here
        }
      }
    }
    if (previous[goal]) {
      let distance = 0, tight
      // Walk backwards so we retain the first restriction after the spawn.
      // For odd size differences, either nearest snapped center can fit.
      const shift = Math.floor(((nextSize ?? size) - size) / 16)
      const other = Math.ceil(((nextSize ?? size) - size) / 16)
      const fits = (i, dx, dy) => i % stride > dx && i >= (dy + 1) * stride && grid[i - dx - dy * stride] >= nextSize / 8
      for (let i = goal; i !== start; i = previous[i]) {
        distance += 8
        if (nextSize && i !== goal && !fits(i, shift, shift) && !fits(i, other, shift) &&
            !fits(i, shift, other) && !fits(i, other, other)) tight = i
      }
      return { ...result, connected: true, status: 'connected', distance, tight: tight && center(tight) }
    }
    // When cut off, give an editor coordinate on the reachable side of the gap.
    let closest = start, best = Infinity
    for (let j = 0; j < tail; j++) {
      const i = queue[j]
      const distance = Math.abs(i % stride - goal % stride) +
        Math.abs(Math.floor(i / stride) - Math.floor(goal / stride))
      if (distance < best) { closest = i; best = distance }
    }
    return { ...result, status: 'disconnected', closest: center(closest) }
  }
}

export function analyzeTerrain({ summary, data }, recipe, loadTileset) {
  fields(recipe, ['footprints', 'routes', 'planning', 'open', 'blocked'])
  check(data && summary.usesEud === false, 'Use a standard map without EUD triggers.')
  const extra = new Map()
  const { parts } = sections(data, (name, bytes) => {
    if (name !== 'MTXM' && name !== 'ERA ') return
    check(!extra.has(name), 'Duplicate terrain section ' + name + '.')
    extra.set(name, bytes)
  })
  const dim = parts.get('DIM '), era = extra.get('ERA '), tiles = extra.get('MTXM')
  check(dim?.length === 4 && era?.length === 2, 'Missing or incomplete map dimensions or tileset.')
  const width = dim.readUInt16LE(0), height = dim.readUInt16LE(2)
  check(integer(width, 1, 512) && integer(height, 1, 512) && width === summary.width && height === summary.height,
    'Use matching dimensions up to 512 × 512 tiles.')
  check(tiles?.length === width * height * 2, 'Expected one complete MTXM terrain grid.')
  const tileset = eras[era.readUInt16LE(0) & 7]
  const stride = width * 4 + 2, rows = height * 4
  const { routes, footprints, planning } = recipe
  check(list(footprints, 1, 8) && footprints.every((v, i) => integer(v, 8, 512) && v % 8 === 0 &&
    (!i || v > footprints[i - 1])), 'Use 1 to 8 increasing square footprints, multiples of 8 through 512 pixels.')
  check(list(routes, 1, 128) && routes.length * footprints.length * width * height * 16 <= 64 * 1024 * 1024,
    'Use 1 to 128 routes. Split large maps into batches of at most 67,108,864 walk cells across all checks.')
  for (const route of routes) {
    fields(route, ['from', 'to'])
    for (const p of [route.from, route.to]) {
      check(list(p, 2, 2) && integer(p[0], 0, width * 32 - 1) && integer(p[1], 0, height * 32 - 1),
        'Use [x, y] pixel coordinates inside the map.')
    }
  }
  const grid = new Uint16Array(stride * (rows + 2))
  const report = { width, height, tileset, mode: loadTileset ? 'tileset' : 'planning' }
  if (loadTileset) {
    check(planning === undefined && recipe.open === undefined, 'Do not mix a tileset folder with planning or open.')
    const files = loadTileset(tileset)
    decode(grid, stride, tiles, files)
    report.cv5Sha256 = hash(files.cv5)
    report.vf4Sha256 = hash(files.vf4)
  } else {
    check(planning === 'open' || planning === 'blocked', 'Supply a tileset folder or set planning to open or blocked.')
    report.planning = planning
    if (planning === 'open') {
      for (let y = 1; y <= rows; y++) grid.fill(1, y * stride + 1, (y + 1) * stride - 1)
    }
  }
  let painted = 0
  for (const key of ['open', 'blocked']) {
    const rects = recipe[key]
    if (rects === undefined) continue
    check(list(rects, 1, 1024), 'Use 1 to 1024 rectangles per list.')
    for (const rect of rects) {
      check(list(rect, 4, 4) && rect.every(v => integer(v, 0, 16384) && v % 8 === 0),
        'Use [x, y, width, height] rectangles aligned to 8 pixels.')
      const [x, y, w, h] = rect.map(v => v / 8)
      check(w && h && x + w <= width * 4 && y + h <= rows, 'Keep nonempty rectangles inside the map.')
      painted += w * h
      check(painted <= 16 * 1024 * 1024, 'Too many overlapping rectangles.')
      for (let row = y; row < y + h; row++) {
        const start = (row + 1) * stride + x + 1
        grid.fill(key === 'open' ? 1 : 0, start, start + w)
      }
    }
  }
  report.openCells = clearance(grid, stride, rows)
  const search = searcher(grid, stride, rows)
  report.routes = routes.map(route => {
    const checks = footprints.map((size, i) => search(route, size, footprints[i + 1]))
    for (const [i, c] of checks.entries()) {
      if (c.tight && checks[i + 1]?.status === 'disconnected') checks[i + 1].tightSpot = c.tight
      delete c.tight
    }
    return { ...route, largestConnected: checks.findLast(c => c.connected)?.size ?? null, checks }
  })
  report.allConnected = report.routes.every(route => route.checks.every(c => c.connected))
  report.warning = (loadTileset ? 'Static minitile flags only.' : 'Planning grid only. Map walkability was ignored.') +
    ' Units, buildings, collisions and engine movement need in-game verification.'
  return report
}

function read(file, limit) {
  check(/^[a-z]:\\/i.test(file) && !file.slice(2).includes(':'), 'Select a local file.')
  const stat = lstatSync(file)
  check(stat.isFile() && integer(stat.size, 1, limit), 'Invalid or oversized terrain input.')
  return readFileSync(file)
}

export function terrain(input, recipePath, tilesetFolder, reader, helper) {
  check(['.scm', '.scx'].includes(extname(input).toLowerCase()), 'Select a single SCM or SCX.')
  const sourceSha256 = hash(read(input, 64 * 1024 * 1024))
  const recipe = JSON.parse(read(recipePath, 128 * 1024).toString('utf8').replace(/^\uFEFF/, ''))
  const report = analyzeTerrain(readScenario(input, reader, helper), recipe, tilesetFolder ? era => ({
    cv5: read(join(tilesetFolder, era + '.cv5'), 2048 * 52),
    vf4: read(join(tilesetFolder, era + '.vf4'), 65536 * 32),
  }) : undefined)
  check(hash(read(input, 64 * 1024 * 1024)) === sourceSha256, 'Map changed during terrain analysis.')
  return { sourceSha256, ...report }
}
