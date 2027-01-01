// Authoring kit only. The browser never receives raw CHK bytes or an MPQ.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { constants, copyFileSync, existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import { inspect, readScenario, readText, sections } from '../scenario.mjs'
import { mapLocations } from '../author.mjs'
import model from './model.js'

const { check, definitions, int, limit, validateEdits, validateProject, validateTrigger } = model
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const eras = ['Badlands', 'Space platform', 'Installation', 'Ashworld', 'Jungle', 'Desert', 'Ice', 'Twilight']

// Each entry describes a named CHK field (offset, width, optional display bias).
// No offsets, raw flags, scripts or bytes are ever accepted from the recipe.
const layout = {
  conditions: { start: 0, size: 20, count: 16, kind: 15, flags: 17, fields: {
    location: [0, 4], player: [4, 4], amount: [8, 4], seconds: [8, 4], unit: [12, 2],
    compare: [14, 1], state: [14, 1], switch: [16, 1, 1], resource: [16, 1],
  } },
  actions: { start: 320, size: 32, count: 64, kind: 26, flags: 28, fields: {
    location: [0, 4], string: [4, 4], ms: [12, 4], player: [16, 4], destination: [20, 4],
    amount: [20, 4], seconds: [20, 4], switch: [20, 4, 1], unit: [24, 2], create: [24, 2],
    resource: [24, 2], modify: [27, 1], change: [27, 1], count: [27, 1], quantity: [27, 1], order: [27, 1],
  } },
}

function decode(record, bytes, project) {
  const owners = []
  for (let i = 0; i < 27; i++) if (bytes[2372 + i]) owners.push(i + 1)
  const result = { record, owners, disabled: !!(bytes[2368] & 8) }
  try {
    check(owners.every(id => bytes[2371 + id] === 1), 'Special owner flags')
    for (const [group, spec] of Object.entries(layout)) {
      const rows = result[group] = []
      for (let i = 0; i < spec.count; i++) {
        const p = spec.start + i * spec.size
        const kind = bytes[p + spec.kind]
        if (!kind) continue
        check(rows.length === i && !(bytes[p + spec.flags] & 2), 'Disabled or non-contiguous ' + group)
        const def = definitions[group][kind]
        check(def, 'Unsupported ' + (group === 'actions' ? 'action ' : 'condition ') + kind)
        const row = { kind }
        for (const key of def.slice(1)) {
          const [offset, length, bias = 0] = spec.fields[key]
          row[key] = bytes.readUIntLE(p + offset, length) + bias
        }
        rows.push(row)
      }
    }
    validateTrigger(result, project)
    return result
  } catch (error) {
    return { record, locked: error.message }
  }
}

function encode(bytes, trigger) {
  for (const [group, spec] of Object.entries(layout)) {
    for (let i = 0; i < spec.count; i++) {
      const row = trigger[group][i]
      const p = spec.start + spec.size * i
      const kind = bytes[p + spec.kind]
      // Unused padding and flags survive when editing a row in place.
      if (!row && !kind) continue
      if (row?.kind !== kind) {
        bytes.fill(0, p, p + spec.size)
        if (!row) continue
        bytes[p + spec.kind] = row.kind
        if (group === 'actions') bytes[p + spec.flags] = row.kind === 9 ? 4 : 0
      }
      for (const key of definitions[group][row.kind].slice(1)) {
        const [offset, length, bias = 0] = spec.fields[key]
        bytes.writeUIntLE(row[key] - bias, p + offset, length)
      }
    }
  }
  bytes[2368] = (bytes[2368] & ~8) | (trigger.disabled ? 8 : 0)
  bytes.fill(0, 2372, 2399)
  for (const id of trigger.owners) bytes[2371 + id] = 1
}

function tables(data) {
  const extra = new Map()
  const { parts, triggers } = sections(data, (name, bytes) => {
    if (!['MTXM', 'TILE', 'ERA ', 'MRGN'].includes(name)) return
    check(!extra.has(name), 'Duplicate map section ' + name + '.')
    extra.set(name, bytes)
  })
  return { parts, triggers, terrain: extra.get('MTXM'), editor: extra.get('TILE'),
    era: extra.get('ERA '), regions: extra.get('MRGN') }
}

export function mapProject({ data, summary }, sourceSha256, name) {
  check(data && !summary.usesEud, 'Use an unprotected map with standard triggers.')
  const { parts, triggers, terrain, editor, era } = tables(data)
  const dim = parts.get('DIM ')
  const { width, height } = summary
  check(int(width, 1, 512) && int(height, 1, 512) && dim?.length === 4 &&
    dim.readUInt16LE() === width && dim.readUInt16LE(2) === height, 'Expected matching dimensions up to 512 × 512.')
  check(era?.length === 2 && terrain?.length === width * height * 2 &&
    (!editor || editor.length === terrain.length), 'Export a map with complete ERA, MTXM and optional TILE sections.')
  const tiles = Array.from({ length: width * height }, (_, i) => terrain.readUInt16LE(i * 2))
  const positions = parts.get('UNIT') ?? Buffer.alloc(0)
  check(positions.length % 36 === 0 && positions.length <= 8192 * 36 && triggers.length <= 8192,
    'Use a standard map with at most 8,192 placements and 8,192 triggers.')
  const units = []
  for (let p = 0; p < positions.length; p += 36) {
    units.push({ x: positions.readUInt16LE(p + 4), y: positions.readUInt16LE(p + 6),
      type: positions.readUInt16LE(p + 8), slot: positions[p + 16] + 1 })
  }
  const locations = mapLocations(data, true).map(({ id, name, left, top, right, bottom }) =>
    ({ id, name: id === 64 ? 'Anywhere' : name, left, top, right, bottom }))
  const strings = [], text = readText(parts)
  for (let id = 1; id <= 1024; id++) {
    const label = text(id).replace(/\s+/g, ' ').slice(0, 100)
    if (label) strings.push([id, label])
  }
  const project = { format: 'map-project-1', sourceSha256, name, width, height, tileset: eras[era.readUInt16LE() & 7],
    melee: parts.has('SCMF'), units, locations, tiles, strings }
  project.triggers = triggers.map((t, i) => decode(i + 1, t, project))
  return validateProject(project)
}

export function editScenario(data, project, recipe) {
  validateEdits(recipe, project)
  const changed = Buffer.from(data)
  const { terrain, editor, regions, triggers } = tables(changed)
  for (const [i, tile] of recipe.tiles) {
    if (terrain.readUInt16LE(i * 2) === tile) continue
    terrain.writeUInt16LE(tile, i * 2)
    editor?.writeUInt16LE(tile, i * 2)
  }
  for (const r of recipe.locations) {
    const p = (r.id - 1) * 20
    for (const [j, key] of ['left', 'top', 'right', 'bottom'].entries()) regions.writeUInt32LE(r[key], p + j * 4)
  }
  const extra = []
  for (const t of recipe.triggers) {
    const row = triggers[t.record - 1] ?? Buffer.alloc(2400)
    encode(row, t)
    if (t.record > triggers.length) extra.push(row)
  }
  if (!extra.length) return changed
  // TRIG sections concatenate in file order. Append without relocating a
  // single original record, even if the original has several TRIG sections.
  check(changed.length + 8 + extra.length * 2400 <= 32 * 1024 * 1024, 'Edited scenario exceeds 32 MiB.')
  const header = Buffer.alloc(8)
  header.write('TRIG')
  header.writeUInt32LE(extra.length * 2400, 4)
  return Buffer.concat([changed, header, ...extra])
}

function local(path) {
  return typeof path === 'string' && /^[a-z]:\\/i.test(path) && !path.slice(2).includes(':')
}
function read(file, max) {
  check(local(file), 'Use a local file.')
  const stat = lstatSync(file)
  check(stat.isFile() && stat.size && stat.size <= max, 'Expected a regular file within the size limit.')
  return readFileSync(file)
}
export function mapEditor(input, edits, output, reader, helper) {
  check(local(input) && /\.sc[mx]$/i.test(input), 'Choose a local SCM or SCX map.')
  const ext = extname(input).toLowerCase()
  const suffix = edits ? ext : '.json'
  check(!output || local(output) && extname(output).toLowerCase() === suffix && !existsSync(output),
    'Choose a new local ' + suffix + ' filename.')
  const original = read(input, 64 * 1024 * 1024), sourceSha256 = digest(original)
  const work = mkdtempSync(join(tmpdir(), 'map-editor-'))
  try {
    const from = join(work, 'source' + ext), chk = join(work, 'copy.chk'), to = join(work, 'edited' + ext)
    writeFileSync(from, original, { flag: 'wx' })
    const source = readScenario(from, reader, helper)
    const project = mapProject(source, sourceSha256, basename(input))
    const { width, height, tileset, triggers } = project
    const result = { ok: true, preview: !output, output, sourceSha256, width, height, tileset,
      triggerCount: triggers.length, lockedTriggers: triggers.filter(t => t.locked).length }
    if (!edits) {
      const json = JSON.stringify(project) + '\n'
      check(Buffer.byteLength(json) <= limit, 'Map project exceeds 16 MiB.')
      if (output) writeFileSync(output, json, { flag: 'wx' })
      return result
    }
    check(/\.json$/i.test(edits), 'Supply a map edits JSON file.')
    const recipe = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(read(edits, limit)))
    const revised = editScenario(source.data, project, recipe)
    check(!source.data.equals(revised), 'Make at least one change before exporting.')
    writeFileSync(chk, revised, { flag: 'wx' })
    execFileSync(join(dirname(helper), 'coop-edit-copy.exe'), [from, chk, to],
      { timeout: 30000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const updated = readScenario(to, reader, helper)
    check(updated.data?.equals(revised), 'Scenario did not survive saving and reopening.')
    const review = {}
    const solo = source.summary.players.filter(p => p.controller === 6).length === 1
    const map = inspect(to, reader, helper, review, updated, solo)
    check(sourceSha256 === digest(read(input, 64 * 1024 * 1024)), 'Original changed while editing.')
    const mapSha256 = digest(read(to, 64 * 1024 * 1024))
    if (output) copyFileSync(to, output, constants.COPYFILE_EXCL)
    return { ...result, mapSha256, scenarioSha256: digest(revised), triggerCount: map.triggerCount,
      tilesEdited: recipe.tiles.length, locationsEdited: recipe.locations.map(r => r.id),
      triggersEdited: recipe.triggers.map(t => t.record), warnings: map.warnings, ...review }
  } finally { rmSync(work, { recursive: true, force: true, maxRetries: 3 }) }
}
