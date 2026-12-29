import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, constants, createReadStream, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync,
  rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { inspect } from './scenario.mjs'

const sha256 = data => createHash('sha256').update(data).digest('hex')
const zip = (helper, ...args) => execFileSync(helper, args, { windowsHide: true, encoding: 'utf8',
  timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] })

export async function fileDigest(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(localFile(path))) hash.update(chunk)
  return hash.digest('hex')
}

const isMap = name => /\.(scm|scx)$/i.test(name)
const id = i => 'C' + String(i + 1).padStart(2, '0')
function fields(obj, names) {
  if (!obj || Array.isArray(obj) || typeof obj !== 'object') throw Error('Expected a campaign object.')
  for (const name of Object.keys(obj)) if (!names.includes(name)) throw Error('Unknown field ' + name.slice(0, 40))
}
function label(s, max) {
  if (typeof s !== 'string' || !s.trim() || s.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s) ||
      (max <= 80 && /[\r\n\t]/.test(s))) throw Error('Expected nonempty text up to ' + max + ' characters.')
  return s.trim()
}
function localFile(input) {
  if (typeof input !== 'string' || !input || !/^[a-z]:\\/i.test(resolve(input))) throw Error('Choose a local file.')
  const path = resolve(input)
  if (path.slice(2).includes(':') || !lstatSync(path).isFile()) throw Error('Choose a regular local file.')
  return path
}
function member(dir, name) {
  if (typeof name !== 'string' || name.length > 220 || !isMap(name)) throw Error('Expected a relative .scm or .scx filename.')
  const parts = name.split('/')
  for (const part of parts) {
    if (!part || /[. ]$|[\\<>:"|?*\x00-\x1f]|^(con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)) {
      throw Error('Use ordinary relative map paths inside the campaign folder.')
    }
    dir = join(dir, part)
    if (lstatSync(dir).isSymbolicLink()) throw Error('Map paths must not use links.')
  }
  return localFile(dir)
}
function bytes(file, limit) {
  const item = lstatSync(file)
  if (!item.isFile() || !item.size || item.size > limit) throw Error('Invalid file size for ' + basename(file))
  return readFileSync(file)
}
function checked(variant) {
  const data = bytes(variant.path, 64 * 1024 * 1024)
  if (sha256(data) !== variant.hash) throw Error('Map changed. Open the campaign again on both PCs.')
  return data
}

function fromFolder(dir, title) {
  const names = readdirSync(dir).filter(isMap).sort(new Intl.Collator('en', { numeric: true }).compare)
  const entries = names.filter(n => !/\.easy\.sc[xm]$/i.test(n))
  const missions = entries.map(file => {
    const key = file.replace(/\.sc[xm]$/i, '').toLowerCase()
    const easy = names.filter(n => n.toLowerCase() === key + '.easy' + extname(file).toLowerCase())
    if (easy.length > 1) throw Error('Multiple Easy variants for ' + file)
    return easy.length ? { file, easy: easy[0] } : { file }
  })
  if (!entries.length || entries.length + missions.filter(m => m.easy).length !== names.length) {
    throw Error('Add .scm or .scx files and pair each .easy map with a regular map of the same extension.')
  }
  return { format: 1, title: title ?? basename(dir), missions }
}

export function loadPack(path, reader, helper, titleOverride) {
  if (!path || !/^[a-z]:\\/i.test(resolve(path))) throw Error('Choose a local campaign or map.')
  const folder = lstatSync(path).isDirectory()
  const manifest = folder && join(path, 'campaign.json')
  const generate = folder && !existsSync(manifest)
  const input = generate ? resolve(path) : localFile(manifest || path)
  const dir = realpathSync(generate ? input : dirname(input))
  const standalone = !generate && isMap(input)
  if (!generate && !standalone && extname(input).toLowerCase() !== '.json') throw Error('Select a map or campaign.json.')
  let spec
  if (generate) spec = fromFolder(dir, titleOverride)
  else try {
    spec = standalone ? { format: 1, missions: [{ file: basename(input) }] } :
      JSON.parse(bytes(input, 256 * 1024).toString('utf8').replace(/^\uFEFF/, ''))
  } catch { throw Error('Cannot read campaign.json. Check its size, encoding and JSON syntax.') }
  fields(spec, ['format', 'title', 'missions'])
  if (spec.format !== 1 || !Array.isArray(spec.missions) || !spec.missions.length || spec.missions.length > 99) {
    throw Error('Use campaign format 1 with 1 to 99 missions.')
  }
  const missions = spec.missions
  const files = new Set()
  const all = new Map()
  const maps = new Map()
  const work = mkdtempSync(join(tmpdir(), 'coop-read-'))
  try {
    function load(name) {
      const file = member(dir, name)
      const key = name.toLowerCase()
      if (files.has(key)) throw Error('Each map file must be unique. Check ' + name)
      files.add(key)
      const data = bytes(file, 64 * 1024 * 1024)
      const temp = join(work, 'map-' + files.size + extname(file))
      writeFileSync(temp, data, { flag: 'wx' })
      const info = inspect(temp, reader, helper)
      const variant = { ...info, hash: sha256(data), path: file, name }
      all.set(name, variant)
      return variant
    }
    for (const [i, m] of missions.entries()) {
      try {
        fields(m, ['file', 'title', 'easy', 'objectives', 'briefing', 'next'])
        const regular = load(m.file)
        const easy = m.easy === undefined ? null : load(m.easy)
        if (easy && (regular.hash === easy.hash || String(regular.slots) !== String(easy.slots) ||
            regular.team !== easy.team || String(regular.races) !== String(easy.races))) {
          throw Error('Easy must be a different map with the same human slots, races and team.')
        }
        const title = m.title === undefined ? regular.title || basename(m.file, extname(m.file)).slice(0, 80) : label(m.title, 80)
        const objectives = m.objectives === undefined ? regular.objectives : label(m.objectives, 4000)
        const cues = m.briefing === undefined ? regular.cues : [{ text: label(m.briefing, 8000), ms: 30000 }]
        const briefing = { objectives, cues: cues.length ? cues : [{ text: title, ms: 10000 }] }
        let next = m.next === undefined ? (i === missions.length - 1 ? 'end' : id(i + 1)) : m.next
        const targets = new Map()
        for (const variant of [regular, easy].filter(Boolean)) {
          if (next === 'branch') {
            for (const { row, key, target, position } of variant.choices) {
              const to = missions.findIndex(entry => typeof entry?.file === 'string' &&
                entry.file.toLowerCase() === target.replaceAll('\\', '/').toLowerCase())
              if (to <= i || row.roles !== '12' || !variant.records.has(key) || row.destination) {
                throw Error('Each branch needs a unique shared Set Next Scenario trigger naming a later map.')
              }
              Object.assign(row, { destination: id(to), position })
            }
            const choices = new Map(variant.choices.map(c => [Number(c.row.record), c.row.destination]))
            if (new Set(choices.values()).size < 2) throw Error('A branch needs at least two different destinations.')
            if (variant === easy && JSON.stringify([...targets]) !== JSON.stringify([...choices])) {
              throw Error('Match the branch record numbers and destinations on both difficulties.')
            }
            for (const [n, dest] of choices) targets.set(n, dest)
          } else if (variant.choices.length) {
            variant.warnings.push('Set Next Scenario is ignored unless next is "branch".')
          }
        }
        if (m.next !== undefined && !['end', 'branch'].includes(next)) {
          const to = missions.findIndex(entry => entry?.file === next)
          if (to <= i || typeof next !== 'string') throw Error('next must name a later map, "branch" or "end".')
          next = id(to)
        }
        maps.set(id(i), { id: id(i), title, regular, easy, targets, briefing, next,
          map_sha256: regular.hash, first_slot: regular.slots[0], second_slot: regular.slots[1],
          first_race: regular.races[0], second_race: regular.races[1] })
      } catch (e) { throw Error(id(i) + '  ' + e.message) }
    }
  } finally { rmSync(work, { recursive: true, force: true, maxRetries: 3 }) }
  const title = label(titleOverride ?? (standalone ? maps.get('C01').title : spec.title), 80)
  // Compare the whole campaign, including future missions. Local directories,
  // JSON indentation and OS timestamps are deliberately excluded.
  const digest = sha256(JSON.stringify([1, title, [...maps.values()].map(m =>
    [m.id, m.title, m.briefing, m.next, [...m.targets], ...[m.regular, m.easy].map(v =>
      v && [v.hash, extname(v.name).toLowerCase()])])]))
  return { title, digest, maps, all, input, spec: { format: 1, title, missions } }
}

export function stageCustom(map, folder, difficulty) {
  const variant = map[difficulty]
  if (!['regular', 'easy'].includes(difficulty) || !variant) throw Error('Unavailable difficulty.')
  const voices = join(folder, difficulty)
  mkdirSync(voices)
  const file = join(voices, 'mission' + extname(variant.path).toLowerCase())
  writeFileSync(file, checked(variant), { flag: 'wx' })
  return { file, voices, digest: variant.hash, difficulty, views: false,
    brief: { ...map.briefing, updates: variant.updates }, briefHash: sha256(JSON.stringify(map.briefing)) }
}

export function openPack(input, reader, helper, title) {
  if (extname(input).toLowerCase() !== '.zip') return loadPack(input, reader, helper, title)
  if (title !== undefined) throw Error('Set the title before packaging.')
  const path = localFile(input)
  if (lstatSync(path).size > 1100000000) throw Error('Oversized campaign ZIP.')
  const work = mkdtempSync(join(tmpdir(), 'coop-unpack-'))
  const dispose = () => rmSync(work, { recursive: true, force: true, maxRetries: 3 })
  try {
    const folder = join(work, 'source')
    let count
    try { count = Number(zip(helper, '--read', path, folder)) }
    catch { throw Error('Invalid custom ZIP. Package the campaign folder with coop-pack.') }
    const pack = loadPack(join(folder, 'campaign.json'), reader, helper)
    if (count !== pack.all.size + 1) throw Error('The ZIP contains files outside the campaign.')
    return { ...pack, input: path, dispose }
  } catch (error) {
    dispose()
    throw error
  }
}

export function exportPack(pack, output, reader, helper) {
  if (typeof output !== 'string' || !/^[a-z]:\\/i.test(resolve(output)) ||
      !/\.zip$/i.test(output) || resolve(output).slice(2).includes(':')) throw Error('Select a new local ZIP filename.')
  const work = mkdtempSync(join(tmpdir(), 'coop-export-'))
  try {
    const input = join(work, 'campaign')
    mkdirSync(input)
    writeFileSync(join(input, 'campaign.json'), JSON.stringify(pack.spec, null, 2) + '\n', { flag: 'wx' })
    for (const variant of pack.all.values()) {
      const file = join(input, variant.name)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, checked(variant), { flag: 'wx' })
    }
    const archive = join(work, 'maps.zip')
    zip(helper, '--write', input, archive)
    const check = openPack(archive, reader, helper)
    try {
      if (pack.digest !== check.digest) throw Error('The exported campaign differs from the selected maps.')
    } finally { check.dispose() }
    copyFileSync(archive, output, constants.COPYFILE_EXCL)
  } finally { rmSync(work, { recursive: true, force: true, maxRetries: 3 }) }
}
