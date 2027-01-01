import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, constants, createReadStream, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync,
  renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { inspect, readScenario } from './scenario.mjs'
import { mapPath, readMod, scanAssets, exportAssets, starter, missionAssets } from './mod.mjs'
import { writeVariant, missionRules } from './rules.mjs'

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
  for (const part of mapPath(name)) {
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

// A hub is a playable branch map. Its side missions explicitly return to it.
// All other edges point forward, so finishing a hub cannot trap the campaign.
export function validateRoutes(maps) {
  const reachable = new Set(['C01'])
  const hubs = [...maps.values()].some(m => m.hub)
  for (const m of maps.values()) {
    if (hubs && !reachable.has(m.id)) throw Error('Unreachable mission ' + m.id)
    const children = new Set(m.targets.values())
    if (m.hub) {
      const { requires, then } = m.hub
      if (m.next !== 'branch' || !requires.length || requires.some(id => !children.has(id)) ||
          new Set(requires).size !== requires.length || [...children].some(id => maps.get(id)?.next !== m.id) ||
          (then !== 'end' && (!maps.has(then) || then <= m.id || children.has(then)))) {
        throw Error(m.id + ' needs returning branch maps, unique requirements and a later ending or "end".')
      }
      reachable.add(then)
    }
    if (m.next === 'branch') {
      for (const to of children) {
        if (!maps.has(to) || to <= m.id) throw Error('Expected a later branch destination.')
        reachable.add(to)
      }
    } else if (m.next !== 'end') {
      const target = maps.get(m.next)
      if (!target || (m.next <= m.id && !(target.hub && [...target.targets.values()].includes(m.id)))) {
        throw Error('next must name a later map or return to its own hub.')
      }
      reachable.add(m.next)
    }
  }
}

function savePolicy(value, mod, maps) {
  if (value === undefined) return
  fields(value, ['schema', 'from'])
  const { schema, from = [] } = value
  if (mod?.entry !== 'campaign.json' || !Number.isSafeInteger(schema) || schema < 1 ||
      !Array.isArray(from) || from.length > 16 || new Set(from).size !== from.length ||
      from.some(v => typeof v !== 'string' || !/^[0-9a-f]{64}$/.test(v))) {
    throw Error('Declare a positive save schema in a campaign mod and up to 16 previous full pack hashes.')
  }
  const layout = [...maps.values()].map(m =>
    [m.id, m.regular.name, m.next, [...m.targets], m.hub, m.regular.slots])
  const family = sha256(JSON.stringify([mod.id, mod.mode, schema, mod.campaignValues, layout]))
  return { family, from }
}

export function loadPack(path, reader, helper, titleOverride) {
  if (!path || !/^[a-z]:\\/i.test(resolve(path))) throw Error('Choose a local campaign or map.')
  const folder = lstatSync(path).isDirectory()
  const manifest = folder && join(path, existsSync(join(path, 'mod.json')) ? 'mod.json' : 'campaign.json')
  const generate = folder && !existsSync(manifest)
  // Some authors keep the campaign and the game's resource tree beside
  // each other. Read only these data directories and the optional checksum
  // list. Never load a project's launcher, libraries or build settings.
  const bundled = generate && existsSync(join(path, 'campaign', 'campaign.json')) &&
    (existsSync(join(path, 'assets')) || existsSync(join(path, 'assets.json')))
  const input = generate ? resolve(path) : localFile(manifest || path)
  const root = realpathSync(generate ? input : dirname(input))
  const dir = bundled ? join(root, 'campaign') : root
  const standalone = !generate && isMap(input)
  if (!generate && !standalone && extname(input).toLowerCase() !== '.json') throw Error('Select a map or campaign.json.')
  const json = (file, limit = 256 * 1024) => {
    try { return JSON.parse(bytes(localFile(file), limit).toString('utf8').replace(/^\uFEFF/, '')) }
    catch { throw Error('Cannot read ' + basename(file) + '. Check its size, encoding and JSON syntax.') }
  }
  let spec, mod, assets
  if (bundled) {
    if (!lstatSync(dir).isDirectory()) throw Error('Choose a campaign folder without links.')
    if (titleOverride !== undefined) throw Error('Set the title in campaign/campaign.json.')
    if (!existsSync(join(root, 'assets'))) throw Error('Missing assets/ beside campaign/.')
    spec = json(join(dir, 'campaign.json'))
    const index = join(root, 'assets.json')
    assets = scanAssets(join(root, 'assets'), undefined, existsSync(index) ? json(index, 2 * 1024 * 1024) : undefined)
  } else if (generate) spec = fromFolder(dir, titleOverride)
  else if (standalone) spec = { format: 1, missions: [{ file: basename(input) }] }
  else if (basename(input).toLowerCase() === 'mod.json') {
    if (titleOverride !== undefined) throw Error('Set the title in mod.json.')
    mod = readMod(json(input))
    spec = mod.entry === 'campaign.json' ? json(join(dir, mod.entry)) :
      { format: 1, title: mod.title, missions: [{ file: mod.entry }] }
    const root = join(dir, 'assets')
    if (mod.assets) {
      if (!existsSync(root)) throw Error('Missing assets/ beside mod.json.')
      assets = scanAssets(root)
    } else if (existsSync(root)) throw Error('Declare assets in mod.json or remove the assets/ folder.')
  } else spec = json(input)
  fields(spec, ['format', 'title', 'missions', 'save'])
  if (spec.format !== 1 || !Array.isArray(spec.missions) || !spec.missions.length || spec.missions.length > 99) {
    throw Error('Use campaign format 1 with 1 to 99 missions.')
  }
  const missions = spec.missions
  const scoped = missions.some(m => m?.assets !== undefined)
  const destination = file => {
    if (file === 'end') return file
    const to = missions.findIndex(entry => entry?.file === file)
    if (typeof file !== 'string' || to < 0) throw Error('Unknown campaign destination.')
    return id(to)
  }
  const files = new Set()
  const all = new Map()
  const maps = new Map()
  let expanded = assets?.bytes ?? 0
  const work = mkdtempSync(join(tmpdir(), 'coop-read-'))
  try {
    function load(name, rules) {
      const file = member(dir, name)
      const key = name.toLowerCase()
      if ((mod || bundled) && key.startsWith('assets/')) throw Error('Keep map files outside assets/.')
      if (files.has(key)) throw Error('Each map file must be unique. Check ' + name)
      files.add(key)
      const data = bytes(file, 64 * 1024 * 1024)
      if ((mod || bundled) && (expanded += data.length) > 1024 * 1024 * 1024) throw Error('Mod exceeds 1 GiB.')
      const temp = join(work, 'map-' + files.size + extname(file))
      writeFileSync(temp, data, { flag: 'wx' })
      const hash = sha256(data)
      const playable = rules ? join(work, 'variant-' + files.size + extname(file)) : temp
      if (rules) writeVariant(helper, temp, playable, rules)
      const playHash = rules ? sha256(bytes(playable, 64 * 1024 * 1024)) : hash
      const scenario = readScenario(playable, reader, helper)
      // A loose map infers solo mode. Manifest campaigns declare a consistent roster size.
      const solo = standalone ? scenario.summary.players.filter(p => p.controller === 6).length === 1 : mod?.mode === 'solo'
      const info = inspect(playable, reader, helper, {}, scenario, solo)
      if (info.melee && (missions.length !== 1 || mod?.entry === 'campaign.json' && mod?.mode === 'solo' || mod?.client || rules || mod?.hd || mod?.campaignValues)) {
        throw Error('Native melee requires one map with the built-in classic client and standard game rules.')
      }
      const variant = { ...info, hash, playHash, path: file, name, rules, helper,
        width: scenario.summary.width * 32, height: scenario.summary.height * 32 }
      all.set(name, variant)
      return variant
    }
    for (const [i, m] of missions.entries()) {
      try {
        fields(m, ['file', 'title', 'easy', 'objectives', 'briefing', 'next', 'hub', 'rules', 'assets'])
        const rules = missionRules(mod?.rules, m.rules)
        const resources = scoped ? missionAssets(assets, m.assets) : undefined
        const regular = load(m.file, rules)
        const easy = m.easy === undefined ? null : load(m.easy, rules)
        if (easy && (regular.hash === easy.hash || regular.playHash === easy.playHash || String(regular.slots) !== String(easy.slots) ||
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
              if (to <= i || row.roles !== (variant.slots.length === 1 ? '1' : '12') || !variant.records.has(key) || row.destination) {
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
          next = destination(next)
        }
        let hub
        if (m.hub !== undefined) {
          fields(m.hub, ['requires', 'then'])
          if (!Array.isArray(m.hub.requires)) throw Error('List required hub missions.')
          hub = { requires: m.hub.requires.map(destination), then: destination(m.hub.then) }
        }
        maps.set(id(i), { id: id(i), title, regular, easy, targets, briefing, next, hub, resources,
          map_sha256: regular.hash, first_slot: regular.slots[0], second_slot: regular.slots[1],
          first_race: regular.races[0], second_race: regular.races[1] })
      } catch (e) { throw Error(id(i) + '  ' + e.message) }
    }
  } finally { rmSync(work, { recursive: true, force: true, maxRetries: 3 }) }
  validateRoutes(maps)
  const title = label(mod?.title ?? titleOverride ?? (standalone ? maps.get('C01').title : spec.title), 80)
  if (standalone && maps.get('C01').regular.slots.length === 1) {
    mod = starter(title, maps.get('C01').regular.hash, basename(input), true)
  }
  // Compare the whole campaign, including future missions. Local directories,
  // JSON indentation and OS timestamps are deliberately excluded.
  const campaign = sha256(JSON.stringify([1, title, [...maps.values()].map(m =>
    [m.id, m.title, m.briefing, m.next, [...m.targets], ...[m.regular, m.easy].map(v =>
      v && [v.hash, extname(v.name).toLowerCase()])])]))
  if (bundled) {
    mod = { ...starter(title, campaign, 'campaign.json'), assets: true,
      hd: assets.files.some(f => f.key.startsWith('hd2/')) }
  }
  const save = savePolicy(spec.save, mod, maps)
  // Keep the original identity for packs without new campaign features.
  const extras = [...maps.values()].map((m, i) => [m.hub, missions[i].rules && m.regular.rules,
    missions[i].assets && Object.entries(missions[i].assets).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)])
  const identity = save || extras.some(row => row.some(Boolean))
    ? sha256(JSON.stringify(['campaign-2', campaign, extras, save])) : campaign
  const digest = mod ? sha256(JSON.stringify(['mod-1', mod, identity, assets?.sha256])) : identity
  return { title, digest, maps, all, input, mod, assets, save, spec: { ...spec, title } }
}

export function stageCustom(map, folder, difficulty) {
  const variant = map[difficulty]
  if (!['regular', 'easy'].includes(difficulty) || !variant) throw Error('Unavailable difficulty.')
  const voices = join(folder, difficulty)
  mkdirSync(voices)
  const file = join(voices, 'mission' + extname(variant.path).toLowerCase())
  const data = checked(variant)
  if (variant.rules) {
    const source = join(voices, 'original' + extname(file))
    writeFileSync(source, data, { flag: 'wx' })
    try { writeVariant(variant.helper, source, file, variant.rules) }
    finally { rmSync(source, { force: true }) }
    if (sha256(bytes(file, 64 * 1024 * 1024)) !== variant.playHash) throw Error('Staged mod rules differ from the selected map.')
  } else writeFileSync(file, data, { flag: 'wx' })
  return { file, voices, digest: variant.playHash, difficulty, views: false,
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
    const pack = loadPack(join(folder, existsSync(join(folder, 'mod.json')) ? 'mod.json' : 'campaign.json'), reader, helper)
    const manifests = pack.mod?.entry === 'campaign.json' ? 2 : 1
    if (count !== pack.all.size + manifests + (pack.assets?.files.length ?? 0)) throw Error('The ZIP contains undeclared files.')
    return { ...pack, input: path, dispose }
  } catch (error) {
    dispose()
    throw error
  }
}

function writeProject(pack, folder, copyAssets = exportAssets) {
  mkdirSync(folder)
  const write = (name, value) => writeFileSync(join(folder, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
  if (pack.mod) write('mod.json', pack.mod)
  if (!pack.mod || pack.mod.entry === 'campaign.json') write('campaign.json', pack.spec)
  if (pack.assets) copyAssets(pack.assets, folder)
  for (const variant of pack.all.values()) {
    const file = join(folder, variant.name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, checked(variant), { flag: 'wx' })
  }
}

// Create an editable mod, including only referenced files. Validate the
// copy before moving it into place. Never write into an existing project.
export function initMod(pack, output, reader, helper, copyAssets) {
  if (!/^[a-z]:\\/i.test(output) || output.slice(2).includes(':') || existsSync(output)) {
    throw Error('Choose a new local project folder.')
  }
  const work = mkdtempSync(join(dirname(output), 'coop-new-'))
  try {
    const folder = join(work, 'project')
    const entry = isMap(pack.input) ? basename(pack.input) : 'campaign.json'
    writeProject({ ...pack, mod: pack.mod ?? starter(pack.title, pack.digest, entry) }, folder, copyAssets)
    const check = loadPack(folder, reader, helper)
    if (pack.mod && pack.digest !== check.digest) throw Error('The copied mod differs from its source.')
    renameSync(folder, output)
  } finally { rmSync(work, { recursive: true, force: true, maxRetries: 3 }) }
}

export function exportPack(pack, output, reader, helper) {
  if (typeof output !== 'string' || !/^[a-z]:\\/i.test(resolve(output)) ||
      !/\.zip$/i.test(output) || resolve(output).slice(2).includes(':')) throw Error('Select a new local ZIP filename.')
  const work = mkdtempSync(join(tmpdir(), 'coop-export-'))
  try {
    const input = join(work, 'campaign')
    writeProject(pack, input)
    const archive = join(work, 'maps.zip')
    zip(helper, '--write', input, archive)
    const check = openPack(archive, reader, helper)
    try {
      if (pack.digest !== check.digest) throw Error('The exported campaign differs from the selected maps.')
    } finally { check.dispose() }
    copyFileSync(archive, output, constants.COPYFILE_EXCL)
  } finally { rmSync(work, { recursive: true, force: true, maxRetries: 3 }) }
}
