// The same data loader backs the agent CLI and both desktop clients.
import { createRequire } from 'node:module'
import { basename, join, resolve } from 'node:path'
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { stageMissionAssets } from './mod.mjs'
import { exportPack, initMod, openPack, fileDigest } from './pack.mjs'
import { inspect, readScenario } from './scenario.mjs'
import { adapt, compareWith, details } from './author.mjs'
import { inspectClient } from './client.mjs'
import { inspectArt } from './art.mjs'
import { arsenal } from './arsenal.mjs'
import { formations } from './formations.mjs'
import { terrain } from './terrain.mjs'
import { repair } from './repair.mjs'
import { compareLogs, scriptReport, testProject } from './playtest.mjs'

const root = resolve(import.meta.dirname, '..')
const reader = createRequire(import.meta.url)(join(root, 'lib/broodmap'))
const helper = join(root, 'bin/coop-inspect.exe')
const scriptKit = existsSync(join(root, 'custom/script.sha256'))
const bundledLua = scriptKit && existsSync(join(root, 'custom/lua.json'))
const scriptClientArg = bundledLua ? '[--client DLL]' : '--client DLL'
const permission = '[' + (bundledLua ? '--allow-scripts | ' : '') + '--client file --trust-sha256 hex]'
const usage = [
  ...(scriptKit ? ['coop-pack script <map-or-project-or-zip> [new.zip] --lua FILE ' + scriptClientArg + ' [--dev WORKSPACE] [--config FILE] [--frames 480] [--units FIXTURE] [--mission C01] [--difficulty regular|easy] [--saved VALUES.json] [--resumed true|false]'] : []),
  'coop-pack inspect <map-or-folder> [--solo] [--details] [--before original-map]',
  'coop-pack adapt <map> <edits.json> [new-map]',
  'coop-pack formations <map> <recipe.json> [new-map]',
  'coop-pack factions <map> <recipe.json> [new-map]',
  'coop-pack map-editor <map> [new-project.json]',
  'coop-pack map-editor <map> [new-map] --edits changes.json',
  ...(scriptKit ? [
    'coop-pack record FILE.lua NEW.json [--config FILE] [--units FILE] [--frames N] [--log FILE]',
    'coop-pack replay RECORD.json [--frames N] [--timeline NEW.html] [--draw NEW.png --slot N --view WxH --camera LEFT,TOP,WIDTH]',
    'coop-pack resume RECORD.json NEW.json [--frames N] [--units FILE]',
    'coop-pack demo MAP.scx [NEW.zip] --recording RECORD.json',
  ] : []),
  'coop-pack archive-replay FILE.rep NEW.rep [--metadata replay.json]',
  'coop-pack terrain <map> <recipe.json> [tileset-folder]',
  'coop-pack reskin <mod-or-zip> [new.zip] --edits recipe.json',
  'coop-pack init <map-or-campaign-or-zip> <new-folder>',
  'coop-pack arsenal <mod-or-zip> [new.zip] [--edits recipe.json]',
  'coop-pack client <trusted-build/bin/shieldbattery_64.dll>',
  'coop-pack repair <mod-or-zip> [new.zip] [--sd-from mod-or-zip] [--client file | --data-only]',
  'coop-pack triggers <map-or-project> [--mission C01] [--difficulty regular|easy] [--record number]',
  'coop-pack compare-logs <host-coop.0.log> <guest-coop.0.log>',
  'coop-pack playtest <one-human-map-or-project> --solo --launcher extracted-folder --install game-folder [--seconds 30] [--graphics classic|hd] [--encounter file.json] ' + permission,
  'coop-pack playtest <two-player-project> --launcher extracted-folder --install game-folder [--mission C01] [--difficulty regular|easy] [--frames 240] [--missions 1] [--graphics classic|hd] [--encounter file.json] ' + permission,
  'coop-pack assets <mod-folder-or-zip> <coop.0.log> [--mission C01]',
  'coop-pack check <map-or-folder-or-campaign.json-or-mod.json-or-zip> [--title NAME]',
  'coop-pack pack <map-or-folder-or-campaign.json-or-mod.json> <new.zip> [--title NAME] [--playtest]',
  'coop-pack verify <pack.zip> [--sha256 HEX]',
]

function describe(pack) {
  // Standalone selections may intentionally sit outside the main route.
  const reachable = new Set(['C01'])
  for (const id of reachable) {
    const m = pack.maps.get(id)
    for (const next of [m.next, m.hub?.then, ...m.targets.values()]) {
      if (pack.maps.has(next)) reachable.add(next)
    }
  }
  const routeWarnings = [...pack.maps.keys()].filter(id => !reachable.has(id))
    .map(id => id + ' cannot be reached by playing from C01.')
  const missions = [...pack.maps.values()].map(m => ({
    id: m.id, title: m.title, next: m.next, hub: m.hub, rules: m.regular.rules, assets: pack.spec.missions[Number(m.id.slice(1)) - 1].assets, branches: Object.fromEntries(m.targets),
    variants: [m.regular, m.easy].filter(Boolean).map(v => ({
      difficulty: v === m.regular ? 'regular' : 'easy', file: v.name, sha256: v.hash, players: v.slots,
      stagedSha256: v.rules ? v.playHash : undefined,
      widthTiles: v.width / 32, heightTiles: v.height / 32,
      races: v.races, force: v.team + 1, triggers: v.triggerCount, cameras: v.cameras, warnings: v.warnings,
    })),
  }))
  const needsEndings = [...pack.all.values()].some(v => v.warnings.some(w => w.includes('no active')))
  const assets = pack.assets && { count: pack.assets.files.length, bytes: pack.assets.bytes, sha256: pack.assets.sha256 }
  return { title: pack.title, campaignSha256: pack.digest, missions, needsEndings, routeWarnings, mod: pack.mod, assets }
}

// Only report paths already present in this pack. Never echo the game log
// or include unrelated paths, chat, addresses or machine information.
function assetReport(pack, path, mission = 'C01') {
  if (!pack.assets) throw Error('Select a mod with asset overrides.')
  const map = pack.maps.get(mission)
  if (!map) throw Error('Choose a valid mission for the asset log.')
  let assets = pack.assets
  if (map.resources) {
    const folder = mkdtempSync(join(tmpdir(), 'coop-assets-'))
    try { assets = stageMissionAssets(map.resources, folder) }
    finally { rmSync(folder, { recursive: true, force: true, maxRetries: 4 }) }
  }
  const { files, sha256 } = assets
  let log
  try {
    if (!/^[a-z]:\\/i.test(path) || path.slice(2).includes(':') || !/\.log$/i.test(path)) throw Error()
    const file = lstatSync(path)
    if (!file.isFile() || file.size > 64 * 1024 * 1024) throw Error()
    log = readFileSync(path, 'utf8')
  } catch { throw Error('Choose a local game log up to 64 MiB.') }
  const entries = new Map(files.map(f => [f.key, f]))
  const used = new Set()
  let verified = false
  for (const line of log.split(/\r?\n/)) {
    const event = /\[(?:src[\\/])?mod_assets\.rs:\d+\]\[INFO\] SC1_MOD_(.*)$/.exec(line)?.[1]
    if (!event) continue
    if (event === 'ASSETS ' + files.length + ' files ' + sha256 && !verified) {
      verified = true
      continue
    }
    const read = /^READ ([a-z0-9_. /-]{1,213}) (\d{1,9})$/.exec(event)
    if (!read || entries.get(read[1])?.size !== Number(read[2])) {
      throw Error('The recorded assets do not match this mod. Check the pack version and game log.')
    }
    used.add(read[1])
  }
  if (!verified) throw Error('Missing the matching asset snapshot. Choose a game log from this mod.')
  return { ok: true, assetSha256: sha256, total: files.length, opened: used.size,
    script: used.has('scmod/script.json') ? scriptReport(log) : undefined,
    requested: files.filter(f => used.has(f.key)).map(f => f.name),
    unobserved: files.filter(f => !used.has(f.key)).map(f => f.name) }
}

function auditOne(path, options) {
  const report = { file: basename(path) }
  try {
    const stat = lstatSync(path)
    if (!stat.isFile() || stat.size > 64 * 1024 * 1024) throw Error('Select a regular map up to 64 MiB.')
    const scenario = readScenario(path, reader, helper)
    if (options['--details'] && scenario.data) report.details = details(path, scenario.data)
    if (options['--before']) report.changes = compareWith(resolve(options['--before']), scenario.data, reader, helper)
    const map = inspect(path, reader, helper, report, scenario, options['--solo'])
    report.warnings = map.warnings
    if (map.triggerCount) report.edits.push(...map.warnings.filter(w => w.includes('no active')))
    report.status = report.edits.length ? 'needs-endings' : 'ready-for-playtest'
    report.reviewInGame.push(options['--solo'] ? 'Try victory and defeat.' : 'Try both victory and defeat. Check that both players get the same result.')
  } catch (e) {
    report.status = 'needs-edits'
    report.problem = String(e.message || 'Cannot parse map. Save an ordinary SCM or SCX export.').slice(0, 400)
  }
  return report
}

async function main(args) {
  const cmd = args.shift()
  if (!cmd || ['help', '--help', '-h'].includes(cmd)) return { ok: true, usage }
  const pos = [], options = {}
  const valueOptions = {
    'map-editor': ['--edits'],
    record: ['--units', '--config', '--saved', '--resumed', '--mission', '--difficulty', '--humans',
      '--width', '--height', '--locations', '--images', '--data', '--sounds', '--iscript', '--sd-iscript', '--frames', '--log'],
    replay: ['--frames', '--draw', '--slot', '--view', '--camera', '--timeline'],
    resume: ['--frames', '--units'],
    demo: ['--recording'],
    'archive-replay': ['--metadata'],
    assets: ['--mission'],
    arsenal: ['--edits'],
    reskin: ['--edits'],
    script: ['--lua', '--client', '--dev', '--units', '--frames', '--config', '--mission', '--difficulty', '--saved', '--resumed'],
    repair: ['--client', '--sd-from'],
    triggers: ['--mission', '--difficulty', '--record'],
    playtest: ['--launcher', '--install', '--seconds', '--mission', '--missions', '--difficulty', '--frames', '--encounter', '--client', '--trust-sha256', '--graphics'],
  }
  for (let i = 0; i < args.length; ++i) {
    const a = args[i]
    if (!a.startsWith('--')) pos.push(a)
    else if (cmd === 'playtest' && (a === '--solo' || (bundledLua && a === '--allow-scripts')) && !options[a]) options[a] = true
    else if (cmd === 'repair' && !Object.hasOwn(options, a) && a === '--data-only') options[a] = true
    else if (Object.hasOwn(valueOptions, cmd) && !Object.hasOwn(options, a) && valueOptions[cmd].includes(a) &&
        args[i + 1] && !args[i + 1].startsWith('--')) options[a] = args[++i]
    else if (!Object.hasOwn(options, a) && a === '--playtest' && cmd === 'pack') options[a] = true
    else if (!Object.hasOwn(options, a) && ['--details', '--solo'].includes(a) && cmd === 'inspect') options[a] = true
    else if (!Object.hasOwn(options, a) && i + 1 < args.length &&
        ((a === '--title' && ['check', 'pack'].includes(cmd)) || (a === '--sha256' && cmd === 'verify') ||
         (a === '--before' && cmd === 'inspect' && args[i + 1]))) {
      options[a] = args[++i]
    } else throw Error('Invalid option ' + a)
  }
  if (cmd === 'map-editor' && [1, 2].includes(pos.length)) {
    const { mapEditor } = await import('./map-editor/index.mjs')
    return await mapEditor(resolve(pos[0]), options['--edits'] && resolve(options['--edits']),
      pos[1] && resolve(pos[1]), reader, helper)
  }
  if (cmd === 'factions' && [2, 3].includes(pos.length)) {
    const { factions } = await import('./factions.mjs')
    return { ok: true, ...factions(resolve(pos[0]), resolve(pos[1]), pos[2] && resolve(pos[2]), reader, helper) }
  }
  if (cmd === 'terrain' && [2, 3].includes(pos.length)) {
    return { ok: true, ...terrain(resolve(pos[0]), resolve(pos[1]), pos[2] && resolve(pos[2]), reader, helper) }
  }
  if (['adapt', 'formations'].includes(cmd) && [2, 3].includes(pos.length)) {
    const edit = cmd === 'adapt' ? adapt : formations
    return { ok: true, ...edit(resolve(pos[0]), resolve(pos[1]), pos[2] && resolve(pos[2]), reader, helper) }
  }
  const counts = { inspect: [1], check: [1], verify: [1], pack: [2], init: [2], arsenal: [1, 2], reskin: [1, 2], assets: [2], client: [1],
    record: scriptKit ? [2] : [], replay: scriptKit ? [1] : [], resume: scriptKit ? [2] : [], 'archive-replay': [2],
    demo: scriptKit ? [1, 2] : [],
    script: scriptKit ? [1, 2] : [], repair: [1, 2], triggers: [1], playtest: [1], 'compare-logs': [2] }
  if (!Object.hasOwn(counts, cmd) || !counts[cmd].includes(pos.length) || pos.some(p => !p)) {
    throw Error('Unexpected command or number of paths.')
  }
  const [input, output] = pos.map(p => resolve(p))
  if (!/^[a-z]:\\/i.test(input) || input.slice(2).includes(':')) throw Error('Use a local file or folder.')
  if (['record', 'replay', 'resume', 'archive-replay'].includes(cmd)) {
    return await (await import('./rehearsal/index.mjs')).rehearsal(cmd, input, output, options)
  }
  if (cmd === 'client') return { ok: true, client: inspectClient(input).client }
  if (cmd === 'compare-logs') return compareLogs(input, output)
  if (cmd === 'inspect') {
    const directory = lstatSync(input).isDirectory()
    if (directory && (options['--before'] || options['--details'])) throw Error('Use a single map for details or comparison.')
    const files = directory ? readdirSync(input).sort().map(n => join(input, n)) : [input]
    const maps = files.filter(f => /\.sc[mx]$/i.test(f)).map(f => auditOne(f, options))
    if (!maps.length) throw Error('No .scm or .scx maps found directly in this folder.')
    return { ok: maps.every(m => m.status === 'ready-for-playtest'), maps }
  }
  if (cmd === 'verify' && !/\.zip$/i.test(input)) throw Error('Verification requires a campaign ZIP.')
  if (cmd === 'pack' && existsSync(output)) throw Error('Output already exists. Choose a new ZIP name.')
  const sha = /\.zip$/i.test(input) ? await fileDigest(input) : undefined
  if (options['--sha256'] !== undefined && options['--sha256'].toLowerCase() !== sha) throw Error('ZIP checksum mismatch.')
  const pack = openPack(input, reader, helper, options['--title'])
  try {
    if (cmd === 'demo') return await (await import('./rehearsal/demo.mjs')).demoPack(pack, output, options, reader, helper, describe)
    if (cmd === 'arsenal' || cmd === 'reskin') {
      const recipe = options['--edits'] && resolve(options['--edits'])
      if (recipe && (!/^[a-z]:\\/i.test(recipe) || recipe.slice(2).includes(':'))) throw Error('Use a local recipe.')
      if (cmd === 'reskin' && !recipe) throw Error('Supply --edits with a replacement recipe.')
      const transform = cmd === 'arsenal' ? arsenal : (await import('./reskin.mjs')).reskin
      const result = await transform(pack, recipe, output, reader, helper)
      return { ...result, archiveSha256: output ? await fileDigest(output) : undefined }
    }
    if (cmd === 'playtest' || cmd === 'triggers') return await testProject(cmd, pack, options, reader, helper, assetReport)
    if (cmd === 'script') {
      const { scriptPack } = await import('./scripts.mjs')
      return await scriptPack(pack, output, options, reader, helper, describe)
    }
    if (cmd === 'repair') {
      const result = repair(pack, output, options, reader, helper, describe)
      if (output && !result.canPackage) return { ok: false, ...result, error: result.art.blockers.join(' ') }
      return { ok: true, ...result, output, archiveSha256: output && await fileDigest(output) }
    }
    if (cmd === 'assets') return assetReport(pack, output, options['--mission'])
    if (cmd === 'init') {
      initMod(pack, output, reader, helper)
      return { ok: true, ...describe(openPack(output, reader, helper)), output }
    }
    const info = describe(pack)
    if (pack.assets && ['check', 'verify'].includes(cmd)) info.art = inspectArt(pack.assets)
    if (info.needsEndings && cmd !== 'verify' && !options['--playtest']) {
      return { ok: false, ...info, error: 'Each human needs Victory and Defeat actions. For an unfinished test only, pack with --playtest.' }
    }
    if (cmd === 'pack') exportPack(pack, output, reader, helper)
    return { ok: true, ...info, output, archiveSha256: output ? await fileDigest(output) : sha }
  } finally { pack.dispose?.() }
}

let result
try { result = await main(process.argv.slice(2)) }
catch (e) { result = { ok: false, error: e.message, usage } }
process.stdout.write(JSON.stringify({ schema: 1, ...result }) + '\n')
if (!result.ok) process.exitCode = 1
