// Run from the extracted experimental Script Kit. Move the selected stock
// starting forces to a new map's UNIT section. The source remains untouched.
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { encounter } from '../../../author.mjs'
import { fileDigest, initMod, loadPack } from '../../../pack.mjs'
import { readScenario } from '../../../scenario.mjs'
import { checkDatMap } from '../../../scripts.mjs'
import { stage } from './stage.mjs'

const kit = resolve(import.meta.dirname, '../../../..')
const helper = join(kit, 'bin/coop-inspect.exe')
const checker = join(kit, 'scmod-script.exe')

async function place(map, arr, mission, destination, ...args) {
  if (!destination || !/\.sc[mx]$/i.test(map) || !lstatSync(map).isFile()) {
    throw Error('Use place.mjs MAP.scx ARR_DIR MISSION_DIR NEW_PROJECT --choice=CONTROL:NUMBER ...')
  }
  const output = resolve(destination)
  if (!/^[a-z]:\\/i.test(output) || output.slice(2).includes(':') || existsSync(output)) {
    throw Error('Choose a new local project directory.')
  }
  if (existsSync(join(dirname(resolve(map)), 'mod.json'))) {
    throw Error('Use a standalone map. Do not detach a map from an existing mod.')
  }
  if (!existsSync(helper) || !existsSync(checker)) throw Error('Run the copy in the extracted engine Script Kit.')
  const expected = readFileSync(join(kit, 'custom/script.sha256'), 'utf8').trim()
  if (!lstatSync(checker).isFile() || await fileDigest(checker) !== expected) {
    throw Error('The kit checker changed. Extract the complete Script Kit again.')
  }
  const choices = args.map(arg => {
    const m = /^--choice=(-?\d+):(\d+)$/.exec(arg)
    if (!m) throw Error('Use --choice=CONTROL:NUMBER.')
    return [Number(m[1]), Number(m[2])]
  })
  const reader = createRequire(import.meta.url)(join(kit, 'lib/broodmap'))
  const source = loadPack(resolve(map), reader, helper)
  const variant = source.maps.get('C01').regular
  const { data } = readScenario(variant.path, reader, helper)
  if (!data) throw Error('Select an ordinary non-EUD map.')
  checkDatMap(data, basename(map))
  const run = args => JSON.parse(execFileSync(checker, args, {
    windowsHide: true, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'],
  }))
  const temp = mkdtempSync(join(dirname(output), 'scmod-start-'))
  try {
    const staged = join(temp, 'data')
    const { manifest, warnings } = stage(arr, staged, { mission, choices })
    if (!manifest.briefing) throw Error('This mission has no briefing to place.')
    const width = String(variant.width), height = String(variant.height)
    const { units, briefing } = run(['placements', staged, width, height])
    // The checker emitted one fixed control containing only the remaining
    // non-placement effects. Rehearse them against the actual imported tables.
    writeFileSync(join(staged, 'briefing.bin'), briefing)
    writeFileSync(join(staged, 'engine.json'), JSON.stringify({ ...manifest, choices: [[-700, 1]] }) + '\n')
    const lua = join(temp, 'check.lua'), config = join(temp, 'config.json')
    writeFileSync(lua, 'return function() end\n', { flag: 'wx' })
    writeFileSync(config, '{"requires":["engine-dat"]}\n', { flag: 'wx' })
    run(['check', lua, '1', '--config', config, '--data', staged, '--width', width, '--height', height,
      '--humans', variant.slots.join(',')])
    const recipe = join(temp, 'recipe.json')
    writeFileSync(recipe, JSON.stringify({ sourceSha256: variant.hash, units }), { flag: 'wx' })
    const copy = join(temp, 'Forces' + extname(map))
    const { sourceSha256, mapSha256 } = encounter(variant, recipe, copy, reader, helper)
    const project = join(temp, 'project')
    initMod(loadPack(copy, reader, helper), project, reader, helper)
    mkdirSync(join(project, 'assets/scmod'), { recursive: true })
    renameSync(staged, join(project, 'assets/scmod/data'))
    const file = join(project, 'mod.json')
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), assets: true }, null, 2) + '\n')
    const ready = loadPack(project, reader, helper)
    const revised = ready.maps.get('C01').regular
    if (revised.hash !== mapSha256 || await fileDigest(map) !== sourceSha256 ||
        revised.slots.join(',') !== variant.slots.join(',')) {
      throw Error('Map identity or player slots changed during copy.')
    }
    if (existsSync(output)) throw Error('The destination already exists.')
    renameSync(project, output)
    return { project: output, sourceSha256, mapSha256, choices: manifest.choices, units,
      warnings: [...warnings, ...revised.warnings,
        'Starting units are present at map initialization. Check terrain, ownership and building behavior in game.'] }
  } finally {
    rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
  }
}

try {
  console.log(JSON.stringify(await place(...process.argv.slice(2)), null, 2))
} catch (error) {
  console.error(error.stderr?.toString().trim() || error.message)
  process.exitCode = 1
}
