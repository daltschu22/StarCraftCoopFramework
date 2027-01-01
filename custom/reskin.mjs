// Authoring only. Import specific presentation files into a disposable copy.
// The launcher sees an ordinary asset snapshot, never a recipe or local paths.
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, parse } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { inspectArt } from './art.mjs'
import { exportPack, initMod, loadPack } from './pack.mjs'
import { checkProjectFiles } from './repair.mjs'

const hash = data => createHash('sha256').update(data).digest('hex')
const media = /\.(anim|dds|grp|lo[dfosu]|ogg|pcx|png|vr4|wav|webm|wpe)$/i
const record = obj => obj && typeof obj === 'object' && !Array.isArray(obj)
const local = path => typeof path === 'string' && /^[a-z]:\\/i.test(path) && !path.slice(2).includes(':')

function relativeMedia(name) {
  if (typeof name !== 'string' || name.length > 213 || !media.test(name) ||
      name.split('/').some(part => !/^[a-zA-Z0-9_ .-]+$/.test(part) ||
        /[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part))) {
    throw Error('Choose a relative art or sound filename with forward slashes.')
  }
}

function fileSize(file, limit) {
  // lstat the whole chain. A nested junction must not escape the recipe folder.
  let folder = dirname(file)
  const root = parse(file).root
  while (folder !== root) {
    if (!lstatSync(folder).isDirectory()) throw Error('Do not use linked folders in replacement paths.')
    folder = dirname(folder)
  }
  const st = lstatSync(file)
  if (!st.isFile() || st.nlink !== 1 || !st.size || st.size > limit) {
    throw Error('Expected a nonempty regular file without links, up to ' + limit + ' bytes.')
  }
  return st.size
}

// Only call this on a fresh copy created by initMod. The destination directory
// and any existing files in it are controlled by the kit, never the recipe.
export function applyReplacements(recipe, digest, folder, assets, project) {
  if (!record(recipe) || recipe.sourceSha256 !== digest || !/^[a-f0-9]{64}$/.test(digest)) {
    throw Error('Check the original mod and supply its full campaignSha256 as sourceSha256.')
  }
  const edits = recipe.replacements
  if (Object.keys(recipe).length !== 2 || !Array.isArray(edits) || !edits.length || edits.length > 4096) {
    throw Error('Use only sourceSha256 and a list of 1–4096 replacements.')
  }
  const old = new Map(assets?.files.map(file => [file.key, file]))
  const seen = new Set()
  let total = assets?.bytes ?? 0
  return edits.map(edit => {
    if (!record(edit) || Object.keys(edit).some(k => !['target', 'source', 'sha256'].includes(k))) {
      throw Error('Each replacement needs target, source and optionally sha256.')
    }
    relativeMedia(edit.target)
    relativeMedia(edit.source)
    const key = edit.target.toLowerCase()
    if (key.startsWith('assets/') || key.split('/').includes('scmod') ||
        extname(edit.source).toLowerCase() !== extname(key)) {
      throw Error('Use matching media suffixes and a target relative to assets/ outside scmod/.')
    }
    if (seen.has(key)) throw Error('Duplicate replacement for ' + key)
    seen.add(key)

    const existing = old.get(key)
    const source = join(folder, edit.source)
    const size = fileSize(source, 128 * 1024 * 1024)
    total += size - (existing?.size ?? 0)
    if (total > 1024 ** 3) throw Error('Replacements exceed the 1 GiB asset limit.')
    const bytes = readFileSync(source)
    const after = hash(bytes)
    if (size !== bytes.length || (edit.sha256 !== undefined && edit.sha256 !== after)) {
      throw Error('Replacement file changed for ' + key)
    }
    const target = existing?.name ?? edit.target
    const path = join(project, 'assets', target)
    const before = existing ? hash(readFileSync(path)) : null
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, bytes, { flag: existing ? 'w' : 'wx' })
    return { target, before, after, bytes: size }
  })
}

export function reskin(pack, recipePath, output, reader, helper) {
  if (!pack.mod) throw Error('Select an enclosing mod project. Use init to create one.')
  if (!local(recipePath)) throw Error('Choose a local recipe file with --edits.')
  if (output && (!local(output) || !/\.zip$/i.test(output) || existsSync(output))) {
    throw Error('Choose a new local ZIP filename.')
  }
  const folder = lstatSync(pack.input).isDirectory()
  if (folder || extname(pack.input).toLowerCase() !== '.zip') {
    if (!folder && basename(pack.input).toLowerCase() !== 'mod.json') {
      throw Error('Select the enclosing mod.json or use init to create one.')
    }
    const root = realpathSync(folder ? pack.input : dirname(pack.input))
    if (existsSync(join(root, 'bin', 'shieldbattery_64.dll'))) {
      throw Error('Choose a clean data project. A bundled client may contain required gameplay.')
    }
    checkProjectFiles(pack, root, output)
  }
  fileSize(recipePath, 256 * 1024)
  const recipe = JSON.parse(readFileSync(recipePath, 'utf8').replace(/^\uFEFF/, ''))
  const temp = mkdtempSync(join(tmpdir(), 'coop-reskin-'))
  try {
    const project = join(temp, 'project')
    initMod(pack, project, reader, helper)
    const changes = applyReplacements(recipe, pack.digest, dirname(recipePath), pack.assets, project)
    const mod = { ...pack.mod, assets: true }
    if (!pack.assets) writeFileSync(join(project, 'mod.json'), JSON.stringify(mod))
    const next = loadPack(project, reader, helper)
    if (next.digest === pack.digest) throw Error('The recipe changed no bytes.')
    if (!isDeepStrictEqual(mod, next.mod)) throw Error('Unexpected mod settings after replacing assets.')
    const maps = []
    for (const [file, map] of pack.all) {
      const revised = next.all.get(file)
      if (revised?.hash !== map.hash || revised.playHash !== map.playHash) throw Error('A map changed during replacement.')
      maps.push({ file, sha256: map.hash, stagedSha256: map.playHash })
    }
    const art = inspectArt(next.assets)
    if ([...next.all.values()].some(v => v.warnings.some(w => w.includes('no active')))) {
      art.blockers.push('Review missing mission endings before export.')
    }
    if (output && art.blockers.length) throw Error(art.blockers.join(' '))
    if (output) exportPack(next, output, reader, helper)
    return { ok: true, preview: !output, output, canPackage: !art.blockers.length,
      sourceSha256: pack.digest, campaignSha256: next.digest, client: next.mod.client,
      assets: { count: next.assets.files.length, bytes: next.assets.bytes, sha256: next.assets.sha256 },
      maps, changes, art }
  } finally { rmSync(temp, { recursive: true, force: true, maxRetries: 3 }) }
}
