import { lstatSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { MiB, check, local, loggedActions, object, read, reserved } from './files.mjs'

const limit = 48 * MiB
const individual = {
  'main.lua': 256 * 1024, 'config/script.json': 65536, 'field.json': 4 * MiB,
  'saved.json': 256 * 1024, 'locations.json': 65536, 'iscript.bin': 65536, 'sd-iscript.bin': 65536,
}
const groups = {
  config: [/^[a-z0-9_-]{1,64}\.lua$/, 256 * 1024],
  sounds: [/^[a-z0-9_-]{1,64}\.(?:wav|ogg)$/, 16 * MiB],
  images: [/^[a-z0-9_-]{1,76}\.png$/, 16 * MiB],
  data: [/^[a-z0-9_-]{1,64}\.json$/, 128 * 1024],
}
const params = {
  '--config': 'config/script.json', '--units': 'field.json', '--saved': 'saved.json',
  '--locations': 'locations.json', '--iscript': 'iscript.bin', '--sd-iscript': 'sd-iscript.bin',
}
const isText = name => /\.(lua|json)$/.test(name)
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

// Engine data is a separate, opt-in input to the checker. Keep the public
// module data list limited to JSON and never read arbitrary manifest paths.
const engineFile = 'data/engine.json'
const engineTables = new Set(['units', 'weapons', 'flingy', 'sprites', 'images', 'upgrades',
  'techdata', 'orders', 'buttons', 'portdata', 'mapdata'])
const needsEngine = config => Array.isArray(config?.requires) && config.requires.includes('engine-dat')

function engineInputs(text) {
  check(typeof text === 'string' && Buffer.byteLength(text) <= 8192, 'Expected engine.json up to 8192 bytes.')
  const config = JSON.parse(text)
  const tables = config?.tables
  check(Array.isArray(tables) && tables.length <= engineTables.size && tables.includes('units') &&
    new Set(tables).size === tables.length && tables.every(name => engineTables.has(name)), 'Invalid engine.json tables.')
  const inputs = new Map([[engineFile, 8192]])
  for (const name of tables) inputs.set('data/' + name + '.dat', 8 * MiB)
  for (const key of ['briefing', 'availability']) {
    if (config[key] === true) inputs.set('data/' + key + '.bin', 65536)
  }
  return inputs
}

function maximum(key) {
  if (Object.hasOwn(individual, key)) return individual[key]
  const [folder, name, ...tail] = key.split('/')
  check(!tail.length && Object.hasOwn(groups, folder) && typeof name === 'string' &&
    groups[folder][0].test(name) && !reserved(name), 'Unexpected file in rehearsal.')
  return groups[folder][1]
}

export function capture(input, options) {
  const files = Object.create(null)
  let remaining = limit
  function add(name, path, size = maximum(name)) {
    if (Object.hasOwn(files, name)) return
    const data = read(path, Math.min(size, remaining))
    remaining -= data.length
    files[name] = isText(name) ? utf8.decode(data) : data.toString('base64')
  }
  add('main.lua', local(input, '.lua'))
  for (const [flag, name] of Object.entries(params)) if (options[flag]) add(name, options[flag])

  const config = JSON.parse(files['config/script.json'] ?? '{}')
  check(object(config), 'Expected a script configuration object.')
  if (needsEngine(config)) {
    const folder = options['--data'] && local(options['--data'])
    check(folder && lstatSync(folder).isDirectory(), 'Supply the --data folder for engine-dat.')
    add(engineFile, join(folder, 'engine.json'), 8192)
    for (const [key, max] of engineInputs(files[engineFile])) add(key, join(folder, basename(key)), max)
  }
  const sources = config.sources ?? {}
  check(object(sources), 'Expected named Lua modules.')
  for (const [group, names] of [
    ['config', Object.values(sources)], ['data', config.data ?? []], ['sounds', config.sounds ?? []],
    ['images', options['--images'] ? readdirSync(local(options['--images'])).sort() : []],
  ]) {
    check(Array.isArray(names) && names.length <= (group === 'sounds' ? 128 : 64), 'Too many or invalid ' + group + ' files.')
    if (!names.length) continue
    const folder = group === 'config' ? dirname(local(options['--config'])) : options['--' + group]
    check(folder && lstatSync(local(folder)).isDirectory(), 'Supply the --' + group + ' folder.')
    for (const name of names) {
      check(typeof name === 'string' && groups[group][0].test(name) && !reserved(name),
        'Use regular files with lowercase names in ' + group + '.')
      add(group + '/' + name, join(folder, name))
    }
  }
  if (options['--log']) {
    const actions = loggedActions(read(options['--log'], 32 * MiB).toString('utf8'))
    const field = JSON.parse(files['field.json'] ?? '{}')
    check(object(field) && (field.actions === undefined || Array.isArray(field.actions) && !field.actions.length),
      'Remove fixture actions before importing accepted inputs from a game log.')
    files['field.json'] = JSON.stringify({ ...field, actions })
    return { files, imported: actions.length }
  }
  return { files, imported: 0 }
}

export function recover(files, checkpoint, fixture) {
  check(checkpoint && object(checkpoint.values), 'The recorded script requested no checkpoint.')
  const next = { ...files, 'saved.json': JSON.stringify(checkpoint.values) }
  if (fixture) next['field.json'] = utf8.decode(read(fixture, individual['field.json']))
  else if (next['field.json']) {
    // Restart the same initial scenario without automatically repeating the
    // actions and casualties from the failed attempt.
    const field = JSON.parse(next['field.json'])
    delete field.actions
    delete field.changes
    if (['units', 'resources', 'switches', 'blocked', 'allies'].some(name => field[name]?.length) || field.locations) {
      next['field.json'] = JSON.stringify(field)
    } else delete next['field.json']
  }
  return next
}

export function materialize(dir, files) {
  check(object(files) && typeof files['main.lua'] === 'string', 'Invalid rehearsal input list.')
  const config = files['config/script.json'] ?? '{}'
  check(typeof config === 'string' && Buffer.byteLength(config) <= individual['config/script.json'], 'Invalid recorded config.')
  const engine = needsEngine(JSON.parse(config)) ? engineInputs(files[engineFile]) : new Map()
  check(Object.keys(files).length <= 328 + engine.size &&
    [...engine.keys()].every(key => Object.hasOwn(files, key)), 'Invalid rehearsal input list.')
  let remaining = limit
  for (const [name, value] of Object.entries(files)) {
    const max = engine.get(name) ?? maximum(name)
    check(typeof value === 'string', 'Invalid recorded file.')
    const text = isText(name)
    const bytes = Buffer.from(value, text ? 'utf8' : 'base64')
    check(bytes.length <= max && bytes.length <= remaining, 'Recorded inputs exceed the size limit.')
    check(value === bytes.toString(text ? 'utf8' : 'base64'), 'Invalid recorded file encoding.')
    remaining -= bytes.length
    const target = join(dir, name)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, bytes, { flag: 'wx' })
  }
  const args = []
  for (const [flag, name] of Object.entries(params)) if (Object.hasOwn(files, name)) args.push(flag, join(dir, name))
  for (const group of ['images', 'data', 'sounds']) {
    if (Object.keys(files).some(name => name.startsWith(group + '/'))) args.push('--' + group, join(dir, group))
  }
  return args
}
