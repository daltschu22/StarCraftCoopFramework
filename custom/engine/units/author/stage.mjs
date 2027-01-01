// Data-only import for the opt-in engine-dat runtime. Run with Node 24.
// node stage.mjs mod/arr project/assets/scmod/data --mission mod/campaign/EXPTerran/terran01 --choice=-700:1
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync,
  readdirSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { dirname, join, parse, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

const tables = {
  // [required columns, minimum rows], matching runtime/mod.rs.
  units: [54, 261], weapons: [24, 130], flingy: [7, 209], sprites: [6, 517], images: [14, 999],
  upgrades: [12, 61], techdata: [11, 44], orders: [19, 189], buttons: [10, 1],
  portdata: [6, 1], mapdata: [1, 1],
}
const limit = 32 * 1024 * 1024
function check(ok, message) { if (!ok) throw Error(message) }
function stat(path) { return lstatSync(path, { throwIfNoEntry: false }) }

// Check every component before using a source or creating a child. Never
// traverse a symlink or Windows junction, even in an ancestor directory.
function directory(path, create = false) {
  const abs = resolve(path)
  let current = parse(abs).root
  for (const part of abs.slice(current.length).split(sep).filter(Boolean)) {
    current = join(current, part)
    if (create && !stat(current)) mkdirSync(current)
    const item = stat(current)
    check(item?.isDirectory() && !item.isSymbolicLink(), 'Expected a real directory without links: ' + current)
  }
  return abs
}

function read(path, max) {
  const item = stat(path)
  if (!item) return undefined
  check(!item.isSymbolicLink() && item.isFile() && item.size > 0 && item.size <= max,
    'Expected a bounded regular file without links: ' + path)
  const file = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const opened = fstatSync(file)
    check(opened.isFile() && opened.ino === item.ino && opened.dev === item.dev && opened.size === item.size,
      'Source changed during staging.')
    const bytes = readFileSync(file)
    check(bytes.length === item.size, 'Source size changed during staging.')
    return bytes
  } finally { closeSync(file) }
}

function validateTable(name, bytes) {
  const [columns, min] = tables[name]
  const reason = 'Invalid Dat+ table ' + name + '.dat'
  check(bytes.length >= 16 && bytes.readUInt32LE() === 0x2b746144 &&
    bytes.readUInt16LE(4) === 1 && bytes.readUInt16LE(6) >= 1 && bytes.readUInt16LE(6) <= 10, reason)
  const rows = bytes.readUInt32LE(8), count = bytes.readUInt32LE(12)
  const header = 16 + 12 * count
  check(rows >= min && rows <= 65535 && count >= columns && count <= 1024 && header <= bytes.length, reason)
  const seen = new Set(), spans = []
  for (let pos = 16; pos < header; pos += 12) {
    const id = bytes.readUInt16LE(pos), flags = bytes.readUInt16LE(pos + 2)
    const start = bytes.readUInt32LE(pos + 4), length = bytes.readUInt32LE(pos + 8)
    check(!seen.has(id) && flags <= 2 && start >= header && start + length <= bytes.length &&
      length % (1 << flags) === 0, reason)
    if (id < columns && !(name === 'buttons' && id >= 2)) {
      const rect = name === 'units' && id >= 36 && id <= 38
      const width = rect ? (id === 38 ? 8 : 4) : 1 << flags
      check((!rect || flags === 1) && length === rows * width, reason)
    }
    seen.add(id)
    if (length) spans.push([start, start + length])
  }
  for (let id = 0; id < columns; id++) check(seen.has(id), reason)
  spans.sort(([a], [b]) => a - b)
  for (let i = 1; i < spans.length; i++) check(spans[i - 1][1] <= spans[i][0], reason)
}

function settings(path, kind, files) {
  const data = read(join(path, kind + '.ini'), 65536)
  if (!data) return []
  const text = new TextDecoder('utf-8', { fatal: true }).decode(data)
  const lines = text.split(/\r?\n/).map(line => line.split('#', 1)[0].trim()).filter(Boolean)
  const prefix = kind === 'briefing' ? '[control:' : '[players:'
  check(!text.includes('\0') && lines[0]?.startsWith(prefix), 'Invalid ' + kind + '.ini')
  files.set(kind + '.bin', data)
  return lines
}

function selections(lines, choices) {
  const controls = new Map()
  for (const line of lines) {
    const m = /^\[control:(-?\d+)\s+choice:(\d+)\]$/.exec(line)
    if (!m) continue
    const id = Number(m[1])
    if (!controls.has(id)) controls.set(id, new Set())
    controls.get(id).add(Number(m[2]))
  }
  const selected = new Map()
  for (const [id, choice] of choices) {
    check(Number.isInteger(id) && id >= -2147483648 && id <= 2147483647 &&
      Number.isInteger(choice) && choice > 0 && choice <= 65535, 'Invalid control ID or choice.')
    check(!selected.has(id), 'Duplicate choice for control ' + id)
    check(controls.get(id)?.has(choice), 'Unknown briefing choice for control ' + id)
    selected.set(id, choice)
  }
  for (const id of controls.keys()) check(selected.has(id), 'Supply --choice=' + id + ':NUMBER for this briefing.')
  check(selected.size <= 128, 'Too many choices.')
  return [...selected].sort(([a], [b]) => a - b)
}

function hasPlugins(root) {
  const markers = /^(?:plugins(?:32|64)?(?:\.txt)?|.*\.dll)$/i
  for (const folder of [root, join(root, 'samase')]) {
    const item = stat(folder)
    if (item?.isDirectory() && !item.isSymbolicLink() && readdirSync(folder).some(name => markers.test(name))) return true
  }
  return false
}

export function stage(arrDir, outputDir, { mission, choices = [] } = {}) {
  const arr = directory(arrDir), output = resolve(outputDir)
  const files = new Map(), names = []
  let total = 0
  for (const name of Object.keys(tables)) {
    const file = name + '.dat'
    const bytes = read(join(arr, file), 8 * 1024 * 1024)
    check(bytes || name !== 'units', 'Missing required units.dat')
    if (!bytes) continue
    validateTable(name, bytes)
    total += bytes.length
    check(total <= limit, 'Table bundle exceeds 32 MiB.')
    files.set(file, bytes)
    names.push(name)
  }
  let briefing = []
  const root = mission === undefined ? undefined : directory(mission)
  if (root && stat(join(root, 'staredit'))) {
    const settingsDir = directory(join(root, 'staredit'))
    briefing = settings(settingsDir, 'briefing', files)
    settings(settingsDir, 'availability', files)
  }
  const manifest = {
    tables: names, briefing: files.has('briefing.bin'), availability: files.has('availability.bin'),
    choices: selections(briefing, choices),
  }
  files.set('engine.json', Buffer.from(JSON.stringify(manifest) + '\n'))
  const warnings = ['Data-only import. Plugins, scripts, map files and other assets are excluded.']
  if ([dirname(arr), arr, root].filter(Boolean).some(hasPlugins)) {
    warnings.push('Plugin dependencies detected. Behavior supplied by plugins is absent from this import.')
  }
  directory(dirname(output), true)
  mkdirSync(output) // Exclusively claim a new directory. Never merge into an existing one.
  const created = []
  try {
    for (const [name, bytes] of files) {
      const dest = join(output, name)
      writeFileSync(dest, bytes, { flag: 'wx' })
      created.push(dest)
    }
  } catch (error) {
    for (const path of created) { try { unlinkSync(path) } catch {} }
    try { rmdirSync(output) } catch {}
    throw error
  }
  return { manifest, warnings }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const [arr, output, ...args] = process.argv.slice(2)
    check(arr && output, 'Usage: node stage.mjs ARR_DIR NEW_DATA_DIR [--mission MISSION_FOLDER --choice=-700:1 ...]')
    let mission
    const choices = []
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '--mission') {
        check(mission === undefined && args[i + 1] && !args[i + 1].startsWith('--'), 'Expected one mission directory.')
        mission = args[++i]
      } else {
        const m = /^--choice=(-?\d+):(\d+)$/.exec(args[i])
        check(m, 'Expected --mission MISSION_FOLDER or --choice=CONTROL:NUMBER.')
        choices.push([Number(m[1]), Number(m[2])])
      }
    }
    const result = stage(arr, output, { mission, choices })
    for (const warning of result.warnings) console.error(warning)
    console.log(JSON.stringify(result.manifest))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
