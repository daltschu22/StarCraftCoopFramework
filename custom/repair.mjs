// The author explicitly selects a source, optional matching SD resources
// and (only when needed) a separate client. Never run anything from a mod.
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'
import { hdSprite, inspectArt, mainSD } from './art.mjs'
import { inspectClient } from './client.mjs'
import { scanAssets, stageDirectory } from './mod.mjs'
import { exportPack, initMod, loadPack, openPack } from './pack.mjs'

function projectRoot(pack) {
  if (extname(pack.input).toLowerCase() === '.zip') return
  return realpathSync(dirname(pack.assets.root))
}

function checkProject(pack, output) {
  if (!pack.mod || !pack.assets) throw Error('Choose the enclosing mod with declared assets.')
  checkProjectFiles(pack, projectRoot(pack), output)
}

export function checkProjectFiles(pack, root, output) {
  if (!root) return
  if (output) {
    const path = relative(root, realpathSync(dirname(output)))
    if (path !== '..' && !path.startsWith('..' + sep) && !/^[a-z]:\\/i.test(path)) {
      throw Error('Choose a ZIP outside the source projects.')
    }
  }
  // Sibling imports already validate this file. Also honor it when
  // repairing an explicit manifest project that keeps its own index.
  const index = join(root, 'assets.json')
  if (pack.assets && existsSync(index) && extname(pack.input).toLowerCase() === '.json') {
    const stat = lstatSync(index)
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw Error('Invalid assets.json.')
    const list = JSON.parse(readFileSync(index, 'utf8').replace(/^\uFEFF/, ''))
    if (scanAssets(pack.assets.root, undefined, list).sha256 !== pack.assets.sha256) throw Error('Assets changed.')
  }
}

// Import missing presentation files only. Never merge gameplay tables,
// animations for another mod, map logic, client declarations or scripts.
function supplement(project, source, other, work) {
  const original = new Set(source.files.map(f => f.key))
  const hd = source.files.filter(f => hdSprite.test(f.key))
  if (!hd.length) throw Error('Cannot match the Classic source without anim/main_*.anim files.')
  const { directory } = stageDirectory(other, work)
  const candidates = new Map(other.files.map(f => [f.key, f]))
  for (const { key, name, size } of hd) {
    const match = candidates.get(key)
    if (!match || match.size !== size ||
        !readFileSync(join(project, 'assets', name)).equals(readFileSync(join(directory, match.name)))) {
      throw Error('Different or missing animation in --sd-from: ' + key)
    }
  }
  const added = []
  for (const { key, name } of other.files) {
    if (!key.startsWith('sd/') || original.has(key) ||
        !(key === mainSD || /\.(dds|grp|lo[dfgosu]|webm|dds\.vr4)$/.test(key))) continue
    const file = join(project, 'assets', name)
    mkdirSync(dirname(file), { recursive: true })
    copyFileSync(join(directory, name), file, constants.COPYFILE_EXCL)
    added.push(key)
  }
  return { matchedAnimations: hd.length, added }
}

export function repair(pack, output, options, reader, helper, describe) {
  if (output && (!/^[a-z]:\\/i.test(output) || output.slice(2).includes(':') ||
      extname(output).toLowerCase() !== '.zip' || existsSync(output))) {
    throw Error('Choose a new local ZIP filename.')
  }
  checkProject(pack, output)
  const client = options['--client'] && inspectClient(resolve(options['--client'])).client
  const declared = pack.mod.client
  if (options['--data-only'] && (declared || client)) throw Error('Cannot drop a required client.')
  if (declared && client && (declared.api !== client.api || declared.sha256 !== client.sha256)) {
    throw Error('Client differs from the declared requirement.')
  }
  const root = projectRoot(pack)
  const legacy = root && !declared && !client && !options['--data-only'] &&
    existsSync(join(root, 'bin', 'shieldbattery_64.dll'))
  const work = mkdtempSync(join(tmpdir(), 'coop-art-'))
  try {
    const project = join(work, 'project')
    initMod(pack, project, reader, helper)
    const source = options['--sd-from']
    const changes = { sourceSha256: pack.digest, added: [] }
    if (source) {
      const donor = openPack(resolve(source), reader, helper)
      try {
        checkProject(donor, output)
        Object.assign(changes, supplement(project, pack.assets, donor.assets, work), { sdSourceSha256: donor.digest })
      } finally { donor.dispose?.() }
    }
    if (client && !declared) {
      writeFileSync(join(project, 'mod.json'), JSON.stringify({ ...pack.mod, client }, null, 2) + '\n')
      changes.client = client
    }
    const art = inspectArt(scanAssets(join(project, 'assets')), (file, bytes) => writeFileSync(file, bytes))
    if (legacy) art.blockers.push('Found a bundled game client. Select --client FILE or confirm --data-only.')
    const revised = loadPack(project, reader, helper)
    for (const [name, map] of pack.all) {
      if (revised.all.get(name)?.hash !== map.hash) throw Error('Repair changed a map.')
    }
    const info = describe(revised)
    if (info.needsEndings) art.blockers.push('Review missing mission endings before export.')
    if (output && !art.blockers.length) exportPack(revised, output, reader, helper)
    return { ...info, preview: !output, changes, art, canPackage: !art.blockers.length }
  } finally { rmSync(work, { recursive: true, force: true, maxRetries: 3 }) }
}
