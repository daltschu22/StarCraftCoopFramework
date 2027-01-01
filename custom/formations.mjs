// Authoring only. Add ordinary preplaced units to a fresh scenario archive.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { constants, copyFileSync, existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { inspect, readScenario, sections } from './scenario.mjs'

const digest = data => createHash('sha256').update(data).digest('hex')
const local = file => /^[a-z]:\\/i.test(file) && !file.slice(2).includes(':')
const between = (n, low, high) => Number.isInteger(n) && n >= low && n <= high
// Keep aligned with creatable() in scripting/src/orders.rs. Exclude turrets,
// projectiles, trigger effects, building links and other internal unit types.
const mobile = [[0, 3], [5, 5], [7, 12], [15, 17], [19, 23], [25, 25], [27, 30], [32, 32],
  [34, 34], [37, 44], [46, 46], [48, 58], [60, 72], [74, 84], [86, 89], [93, 96], [98, 100], [102, 104]]

function check(ok, message) {
  if (!ok) throw Error(message)
}

function fields(row, keys) {
  check(row && typeof row === 'object' && !Array.isArray(row) && Object.keys(row).every(k => keys.includes(k)),
    'Expected an object containing only ' + keys.join(', ') + '.')
}

function read(file, limit) {
  check(local(file), 'Use local files.')
  const stat = lstatSync(file)
  check(stat.isFile() && stat.size > 0 && stat.size <= limit, 'Invalid or oversized formation input.')
  return readFileSync(file)
}

export function placeFormations({ data, summary }, recipe) {
  fields(recipe, ['sourceSha256', 'extended', 'formations'])
  check(recipe.extended === undefined || typeof recipe.extended === 'boolean', 'Set extended to true or false.')
  check(Array.isArray(recipe.formations) && between(recipe.formations.length, 1, 128), 'Use 1 to 128 formations.')
  check(data && summary.usesEud === false, 'Use a standard map without EUD triggers.')
  const { parts } = sections(data)
  check(!parts.has('SCMF'), 'Use a Use Map Settings scenario. Native melee chooses its own starting units.')
  const dim = parts.get('DIM '), owners = parts.get('OWNR'), units = parts.get('UNIT')
  check(dim?.length === 4 && owners?.length === 12 && units && units.length % 36 === 0,
    'Export complete dimensions, player assignments and unit placements first.')
  const width = dim.readUInt16LE(0), height = dim.readUInt16LE(2)
  check(between(width, 1, 512) && between(height, 1, 512) && width === summary.width && height === summary.height,
    'Use matching map dimensions up to 512 × 512 tiles.')

  const before = units.length / 36
  const limit = recipe.extended ? 3400 : 1700
  let added = 0
  const formations = recipe.formations.map((row, i) => {
    fields(row, ['slot', 'type', 'x', 'y', 'columns', 'rows', 'spacingX', 'spacingY'])
    const { slot, type, x, y, columns, rows, spacingX, spacingY } = row
    const label = 'Formation ' + (i + 1) + '. '
    check(between(slot, 1, 8) && [5, 6].includes(owners[slot - 1]) &&
      owners[slot - 1] === summary.players[slot - 1]?.controller, label + 'Choose an active human or computer slot.')
    check(mobile.some(([lo, hi]) => between(type, lo, hi)), label + 'Use a supported mobile unit type.')
    check(between(columns, 1, 512) && between(rows, 1, 512) &&
      between(spacingX, 32, 16384) && between(spacingY, 32, 16384), label + 'Use positive rows and columns and spacing of at least 32 pixels.')
    check(between(x, 16, width * 32 - 16 - (columns - 1) * spacingX) &&
      between(y, 16, height * 32 - 16 - (rows - 1) * spacingY), label + 'Keep centers at least 16 pixels inside the map.')
    const count = columns * rows
    added += count
    check(before + added <= limit, label + 'Exceeds the ' + limit + ' placement budget including existing records.')
    return { slot, type, x, y, columns, rows, spacingX, spacingY, count }
  })

  const used = new Set(), centers = new Set()
  for (let pos = 0; pos < units.length; pos += 36) {
    used.add(units.readUInt32LE(pos))
    used.add(units.readUInt32LE(pos + 32)) // Avoid capturing an unresolved attachment.
    centers.add(units.readUInt32LE(pos + 4))
  }
  const extra = Buffer.alloc(36 * added)
  let serial = 1, offset = 0
  for (const grid of formations) {
    for (let row = 0; row < grid.rows; row++) {
      for (let column = 0; column < grid.columns; column++) {
        const x = grid.x + column * grid.spacingX, y = grid.y + row * grid.spacingY
        const center = y * 65536 + x
        check(!centers.has(center), 'A placement already uses center (' + x + ', ' + y + ').')
        centers.add(center)
        while (used.has(serial)) serial++
        extra.writeUInt32LE(serial++, offset)
        extra.writeUInt16LE(x, offset + 4)
        extra.writeUInt16LE(y, offset + 6)
        extra.writeUInt16LE(grid.type, offset + 8)
        extra[offset + 14] = 1 // Owner is valid. Use game defaults for all other properties.
        extra[offset + 16] = grid.slot - 1
        offset += 36
      }
    }
  }
  const start = units.byteOffset - data.byteOffset
  const end = start + units.length
  const revised = Buffer.concat([data.subarray(0, end), extra, data.subarray(end)])
  revised.writeUInt32LE(units.length + extra.length, start - 4)
  return { revised, report: { width, height, before, added, after: before + added, limit, formations } }
}

export function formations(input, recipePath, output, reader, helper) {
  return editScenario(input, recipePath, output, reader, helper, placeFormations)
}

export function editScenario(input, recipePath, output, reader, helper, transform) {
  const ext = extname(input).toLowerCase()
  check(ext === '.scm' || ext === '.scx', 'Select one SCM or SCX map.')
  check(!output || (local(output) && extname(output).toLowerCase() === ext && !existsSync(output)),
    'Use a new local map name with the same extension.')
  const limit = 64 * 1024 * 1024
  const source = read(input, limit)
  const recipe = JSON.parse(read(recipePath, 65536).toString('utf8').replace(/^\uFEFF/, ''))
  check(recipe?.sourceSha256 === digest(source), 'Source changed. Inspect the map again before editing.')
  const work = mkdtempSync(join(tmpdir(), 'coop-formations-'))
  try {
    const from = join(work, 'source' + ext), to = join(work, 'copy' + ext)
    writeFileSync(from, source, { flag: 'wx' })
    const { revised, report } = transform(readScenario(from, reader, helper), recipe)
    check(revised.length <= 32 * 1024 * 1024, 'Revised scenario exceeds 32 MiB.')
    try {
      execFileSync(helper, ['--variant', from, to],
        { input: revised, windowsHide: true, timeout: 30000, stdio: ['pipe', 'pipe', 'pipe'] })
    } catch { throw Error('Could not save and verify the edited scenario.') }
    const updated = readScenario(to, reader, helper)
    check(updated.data?.equals(revised), 'Scenario data changed during export.')
    const solo = updated.summary.players.filter(p => p.controller === 6).length === 1
    const review = {}
    const map = inspect(to, reader, helper, review, updated, solo)
    if (report.after > 1700) map.warnings.push('Extended placement count. Verify all arrivals on Remastered before sharing.')
    review.reviewInGame.push('Check terrain, collisions, supply and headroom for reinforcements and subunits.')
    const result = { preview: !output, output, sourceSha256: recipe.sourceSha256,
      mapSha256: digest(read(to, limit)), scenarioSha256: digest(revised), ...report, ...review, warnings: map.warnings }
    check(digest(read(input, limit)) === recipe.sourceSha256, 'The original changed during editing.')
    if (output) copyFileSync(to, output, constants.COPYFILE_EXCL)
    return result
  } finally { rmSync(work, { recursive: true, force: true, maxRetries: 3 }) }
}
