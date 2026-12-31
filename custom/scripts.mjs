// Map Kit only. Read any explicitly selected alternate client as
// data. Only the kit's own, checked rehearsal executable may run here.
import { spawnSync } from 'node:child_process'
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { inspectArt } from './art.mjs'
import { clientRequirement, inspectClient } from './client.mjs'
import { checkProjectFiles } from './repair.mjs'
import { exportPack, fileDigest, initMod, loadPack, openPack } from './pack.mjs'
import { scriptStageHash } from './playtest.mjs'

const clientMarker = 'SCMOD_SCRIPT ready api=1 units=1 hits=1 images=1 actions=1 unwind=1'

function local(file) {
  if (!file || !/^[a-z]:\\/i.test(resolve(file)) || resolve(file).slice(2).includes(':')) {
    throw Error('Choose a local drive path.')
  }
  return resolve(file)
}

function checkSource(pack, output) {
  if (output && (existsSync(output) || !/\.zip$/i.test(local(output)))) {
    throw Error('Choose a new local ZIP file.')
  }
  const ext = extname(pack.input).toLowerCase()
  const folder = lstatSync(pack.input).isDirectory()
  if (!folder && ext === '.zip') return
  const root = realpathSync(folder ? pack.input : dirname(pack.input))
  if (existsSync(join(root, 'bin', 'shieldbattery_64.dll'))) {
    throw Error('Choose a clean data project. A bundled client may contain required gameplay.')
  }
  if (!folder && basename(pack.input).toLowerCase() !== 'mod.json' && existsSync(join(root, 'mod.json'))) {
    throw Error('Select the enclosing mod to preserve its rules, assets and client requirement.')
  }
  checkProjectFiles(pack, root, folder || ext === '.json' ? output : undefined)
}

// The release builder records the exact client's identity and supported
// calls. Authors can package a mod with just the Map Kit. A pack cannot
// change this default or point the kit at another executable.
export function scriptClient(file) {
  const { bytes, client } = inspectClient(file)
  if (client.api !== 'snapshot-v1' || !bytes.includes(clientMarker)) {
    throw Error('Select the current Lua client with callback error handling. Older previews and the regular client are unsupported.')
  }
  const start = bytes.indexOf('SCMOD_CAPS/1 ')
  const record = start < 0 ? '' : bytes.toString('latin1', start, start + 512)
  const capabilities = /^SCMOD_CAPS\/1 ([a-z0-9-]+(?: [a-z0-9-]+)*);/.exec(record)?.[1].split(' ') ?? []
  return { client, capabilities }
}

export function defaultClient(kit) {
  const file = join(kit, 'custom', 'lua.json')
  if (!existsSync(file)) throw Error('This development kit needs --client DLL from a reviewed Lua build.')
  const { client, capabilities } = JSON.parse(readFileSync(file, 'utf8'))
  if (clientRequirement(client).api !== 'snapshot-v1' || !Array.isArray(capabilities) ||
      !capabilities.length || capabilities.some(s => typeof s !== 'string' || !/^[a-z0-9-]+$/.test(s))) {
    throw Error('Invalid Lua client information. Extract the matching Map Kit again.')
  }
  return { client, capabilities }
}

// Older launchers supply the hash of the staged map, including its normalized
// extension. Use the same staging step so rule edits and Easy are accounted for.
function variants(pack, work) {
  const result = []
  for (const map of pack.maps.values()) {
    for (const difficulty of ['regular', 'easy']) {
      if (!map[difficulty]) continue
      const hash = scriptStageHash(map, difficulty, work)
      if (result.some(row => row.mission === map.id && row.hash === hash)) {
        throw Error('Easy and regular stage the same mission. Use distinct variants.')
      }
      result.push({ mission: map.id, difficulty, hash })
    }
  }
  return result
}

function rehearse(tool, source, project, options, pack, supported) {
  const frames = options['--frames'] ?? '480'
  if (!/^(0|[1-9][0-9]{0,5})$/.test(frames) || Number(frames) > 518400) {
    throw Error('Use 0 to 518400 for --frames.')
  }
  const assets = join(project, 'assets', 'scmod')
  const entry = join(assets, 'script.json')
  if (existsSync(entry)) throw Error('An existing script cannot be replaced. Use the unscripted base project.')
  mkdirSync(assets, { recursive: true })
  const args = ['build', source, entry, frames]
  if (options['--units']) args.push('--units', local(options['--units']))
  if (options['--config']) args.push('--config', local(options['--config']))
  if (options['--resumed']) args.push('--resumed', options['--resumed'])
  if (options['--saved']) args.push('--saved', local(options['--saved']))
  const mission = options['--mission'] ?? 'C01'
  const difficulty = options['--difficulty'] ?? 'regular'
  const variant = ['regular', 'easy'].includes(difficulty) && pack.maps.get(mission)?.[difficulty]
  if (!variant) throw Error('Select a mission and difficulty available in this pack.')
  args.push('--mission', mission, '--difficulty', difficulty, '--humans', variant.slots.join(','),
    '--width', String(variant.width), '--height', String(variant.height))
  const iscript = join(project, 'assets', 'scripts', 'iscript.bin')
  const sdScript = join(project, 'assets', 'sd', 'scripts', 'iscript.bin')
  if (existsSync(iscript)) args.push('--iscript', iscript)
  if (existsSync(sdScript)) args.push('--sd-iscript', sdScript)
  const sound = join(assets, 'sound')
  if (existsSync(sound)) args.push('--sounds', sound)
  const data = join(assets, 'data')
  if (existsSync(data)) args.push('--data', data)
  const ui = join(assets, 'ui')
  if (existsSync(ui)) args.push('--images', ui)
  const child = spawnSync(tool, args, { cwd: dirname(tool), windowsHide: true, encoding: 'utf8',
    timeout: Number(frames) > 14400 ? 1800000 : 120000, maxBuffer: 16 * 1024 * 1024 })
  if (child.error || child.status !== 0) {
    const reason = (child.stderr ?? '').trim().slice(0, 2048)
    throw Error('Script rehearsal failed. ' + (reason || 'Check the Map Kit and frame limit.'))
  }
  const r = JSON.parse(child.stdout)
  if (r.api !== 1 || r.lastFrame !== Number(frames)) throw Error('Unexpected script rehearsal result.')
  for (const name of r.requires) {
    if (!supported.has(name)) throw Error('The selected Lua client lacks the required capability ' + name + '.')
  }
  if (r.skippedAnimations?.length && !supported.has('partial-animations')) {
    throw Error('This Lua client requires standard animation tables throughout. Rebuild the skipped entries or use a matching newer client.')
  }
  if (r.requires.includes('info')) {
    const doc = JSON.parse(readFileSync(entry, 'utf8'))
    doc.variants = variants(pack, dirname(project))
    writeFileSync(entry, JSON.stringify(doc))
  }
  return { api: r.api, requires: r.requires, info: r.info, notes: r.notes.slice(-8),
    instructions: r.instructions, warnings: r.warnings, skippedAnimations: r.skippedAnimations,
    hitsDropped: r.hitsDropped,
    ...(r.requires.includes('save') && { saved: r.saved, proposal: r.proposal, checkpoint: r.checkpoint, resumed: r.resumed }),
    soundFrames: r.soundFrames, soundCount: r.soundCount, commands: r.commands,
    lastFrame: r.lastFrame, images: r.images, firstWrite: r.firstWrite,
    firstUnitWrite: r.firstUnitWrite, overlayFrames: r.overlayFrames, weaponHits: r.weaponHits,
    actionsAccepted: r.actionsAccepted, actionsIgnored: r.actionsIgnored }
}

export async function scriptPack(pack, output, options, reader, helper, describe) {
  if (!options['--lua']) throw Error('Select a reviewed --lua source.')
  const kit = resolve(import.meta.dirname, '..')
  const tool = join(kit, 'scmod-script.exe')
  const expected = readFileSync(join(kit, 'custom', 'script.sha256'), 'utf8').trim()
  if (!lstatSync(tool).isFile() || !/^[a-f0-9]{64}$/.test(expected) || await fileDigest(tool) !== expected) {
    throw Error('The kit rehearsal tool has changed. Extract the complete Map Kit again.')
  }
  checkSource(pack, output)
  const { client, capabilities } = options['--client'] ? scriptClient(local(options['--client'])) : defaultClient(kit)
  if (pack.mod?.client && !isDeepStrictEqual(pack.mod.client, client)) {
    throw Error('This project already requires a different game client.')
  }
  const original = describe(pack)
  if (original.needsEndings) throw Error('Check the mission endings before packaging.')
  const work = mkdtempSync(join(tmpdir(), 'scmod-author-'))
  try {
    const project = join(work, 'project')
    initMod(pack, project, reader, helper)
    const file = join(project, 'mod.json')
    const mod = JSON.parse(readFileSync(file, 'utf8'))
    const script = rehearse(tool, local(options['--lua']), project, options, pack, new Set(capabilities))
    if (script.requires.includes('save')) mod.campaignValues = 1
    else if (mod.campaignValues) throw Error('The campaign requires a script with the save capability.')
    writeFileSync(file, JSON.stringify({ ...mod, assets: true, client }) + '\n')
    const revised = loadPack(project, reader, helper)
    const details = describe(revised)
    if (!isDeepStrictEqual(details.missions, original.missions) || !isDeepStrictEqual(revised.mod.client, client)) {
      throw Error('The script build changed the maps or the client declaration.')
    }
    const art = inspectArt(revised.assets)
    const report = { ...details, art, script, preview: !output, canPackage: !art.blockers.length,
      packCode: revised.digest.slice(0, 10) }
    if (!output) return { ok: true, ...report }
    if (!report.canPackage) return { ok: false, ...report, error: art.blockers.join(' ') }
    const zip = join(work, 'verified.zip')
    exportPack(revised, zip, reader, helper)
    const checked = openPack(zip, reader, helper)
    try {
      if (checked.digest !== revised.digest || !isDeepStrictEqual(describe(checked).missions, original.missions)) {
        throw Error('Export changed the pack or mission identity.')
      }
    } finally { checked.dispose() }
    const archiveSha256 = await fileDigest(zip)
    copyFileSync(zip, output, constants.COPYFILE_EXCL)
    if (await fileDigest(output) !== archiveSha256) throw Error('The new ZIP failed verification.')
    return { ok: true, ...report, output, archiveSha256 }
  } finally { rmSync(work, { recursive: true, force: true, maxRetries: 4 }) }
}
