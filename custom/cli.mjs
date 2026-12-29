// The same data loader backs the agent CLI and both desktop clients.
import { createRequire } from 'node:module'
import { basename, join, resolve } from 'node:path'
import { existsSync, lstatSync, readdirSync } from 'node:fs'
import { exportPack, openPack, fileDigest } from './pack.mjs'
import { inspect, readScenario } from './scenario.mjs'
import { adapt, compareWith, details } from './author.mjs'

const root = resolve(import.meta.dirname, '..')
const reader = createRequire(import.meta.url)(join(root, 'lib/broodmap'))
const helper = join(root, 'bin/coop-inspect.exe')
const usage = [
  'coop-pack inspect <map-or-folder> [--details] [--before original-map]',
  'coop-pack adapt <map> <edits.json> [new-map]',
  'coop-pack check <map-or-folder-or-campaign.json-or-zip> [--title NAME]',
  'coop-pack pack <map-or-folder-or-campaign.json> <new.zip> [--title NAME] [--playtest]',
  'coop-pack verify <campaign.zip> [--sha256 HEX]',
]

function describe(pack) {
  const missions = [...pack.maps.values()].map(m => ({
    id: m.id, title: m.title, next: m.next, branches: Object.fromEntries(m.targets),
    variants: [m.regular, m.easy].filter(Boolean).map(v => ({
      difficulty: v === m.regular ? 'regular' : 'easy', file: v.name, sha256: v.hash, players: v.slots,
      races: v.races, force: v.team + 1, triggers: v.triggerCount, cameras: v.cameras, warnings: v.warnings,
    })),
  }))
  const needsEndings = [...pack.all.values()].some(v => v.warnings.some(w => w.includes('no active')))
  return { title: pack.title, campaignSha256: pack.digest, missions, needsEndings }
}

function auditOne(path, options) {
  const report = { file: basename(path) }
  try {
    const stat = lstatSync(path)
    if (!stat.isFile() || stat.size > 64 * 1024 * 1024) throw Error('Select a regular map up to 64 MiB.')
    const scenario = readScenario(path, reader, helper)
    if (options['--details'] && scenario.data) report.details = details(path, scenario.data)
    if (options['--before']) report.changes = compareWith(resolve(options['--before']), scenario.data, reader, helper)
    const map = inspect(path, reader, helper, report, scenario)
    report.warnings = map.warnings
    if (map.triggerCount) report.edits.push(...map.warnings.filter(w => w.includes('no active')))
    report.status = report.edits.length ? 'needs-endings' : 'ready-for-playtest'
    report.reviewInGame.push('Try both victory and defeat. Check that both players get the same result.')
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
  for (let i = 0; i < args.length; ++i) {
    const a = args[i]
    if (!a.startsWith('--')) pos.push(a)
    else if (!Object.hasOwn(options, a) && a === '--playtest' && cmd === 'pack') options[a] = true
    else if (!Object.hasOwn(options, a) && a === '--details' && cmd === 'inspect') options[a] = true
    else if (!Object.hasOwn(options, a) && i + 1 < args.length &&
        ((a === '--title' && ['check', 'pack'].includes(cmd)) || (a === '--sha256' && cmd === 'verify') ||
         (a === '--before' && cmd === 'inspect' && args[i + 1]))) {
      options[a] = args[++i]
    } else throw Error('Invalid option ' + a)
  }
  if (cmd === 'adapt' && [2, 3].includes(pos.length)) {
    return { ok: true, ...adapt(resolve(pos[0]), resolve(pos[1]), pos[2] && resolve(pos[2]), reader, helper) }
  }
  if (!['inspect', 'check', 'verify', 'pack'].includes(cmd) || pos.length !== (cmd === 'pack' ? 2 : 1)) {
    throw Error('Unexpected command or number of paths.')
  }
  const [input, output] = pos.map(p => resolve(p))
  if (!/^[a-z]:\\/i.test(input) || input.slice(2).includes(':')) throw Error('Use a local file or folder.')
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
    const info = describe(pack)
    if (info.needsEndings && cmd !== 'verify' && !options['--playtest']) {
      return { ok: false, ...info, error: 'Both players need Victory and Defeat actions. For an unfinished test only, pack with --playtest.' }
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
