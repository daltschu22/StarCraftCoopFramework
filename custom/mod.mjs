import { createHash } from 'node:crypto'
import { closeSync, constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, openSync,
  readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { readRules } from './rules.mjs'
import { clientRequirement } from './client.mjs'

const mib = 1024 * 1024
const assetType = /\.(anim|bin|cv5|dat|dds|fol|grp|json|lo[dfgosu]|ogg|pcx|png|tbl|vf4|vr4|vx4ex|wav|webm|wpe)$/i

export function mapPath(name) {
  if (typeof name !== 'string' || name.length > 220 || !/\.sc[xm]$/i.test(name)) {
    throw Error('Expected a relative .scm or .scx filename.')
  }
  const parts = name.split('/')
  for (const part of parts) {
    if (!part || /[. ]$|[\\<>:"|?*\x00-\x1f]|^(con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)) {
      throw Error('Use ordinary relative map paths inside the campaign folder.')
    }
  }
  return parts
}

export function starter(title, hash, entry, solo = false) {
  return readMod({ format: 1, id: 'scenario-' + hash.slice(0, 12), version: '1.0.0', title,
    gameBuild: 13515, mode: solo ? 'solo' : 'coop', players: solo ? 1 : 2, entry })
}

export function readMod(data) {
  const { format, id, version, gameBuild, mode, players, entry, title, assets = false, hd = false } = data ?? {}
  const mod = { format, id, version, gameBuild, mode, players, entry, title, assets, hd, rules: readRules(data?.rules) }
  if (data?.client !== undefined) {
    mod.client = clientRequirement(data.client)
    if (mod.client.api === 'directory-v1' && (mode !== 'coop' || assets !== true)) {
      throw Error('Directory clients require a co-op mod with assets.')
    }
  }
  if (data?.campaignValues !== undefined) {
    if (data.campaignValues !== 1 || mode !== 'coop' || !assets || mod.client?.api !== 'snapshot-v1') {
      throw Error('Use campaignValues 1 with a co-op client and an asset snapshot.')
    }
    mod.campaignValues = 1
  }
  if (format !== 1 || Object.keys(data).some(k => !Object.hasOwn(mod, k))) throw Error('Unknown mod format or field.')
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9.-]{0,62}$/.test(id) ||
      typeof version !== 'string' || !/^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(version)) {
    throw Error('Use a lowercase mod id and a three-part version such as 1.0.0.')
  }
  if (gameBuild !== 13515) throw Error('This launcher supports StarCraft build 13515 only.')
  if (!['solo', 'coop'].includes(mode) || players !== (mode === 'solo' ? 1 : 2)) {
    throw Error('Solo mods require 1 player and co-op mods require 2 players.')
  }
  if (typeof title !== 'string' || !title.trim() || title.length > 80 || /[\x00-\x1f\x7f]/.test(title)) {
    throw Error('Set a mod title of 1 to 80 characters.')
  }
  if (typeof entry !== 'string' || (!/\.sc[xm]$/i.test(entry) && !(mode === 'coop' && entry === 'campaign.json'))) {
    throw Error('Set entry to a relative map filename or, for co-op, campaign.json.')
  }
  if (entry !== 'campaign.json' && mapPath(entry)[0].toLowerCase() === 'assets') {
    throw Error('Keep map files outside assets/.')
  }
  if (typeof assets !== 'boolean' || typeof hd !== 'boolean') throw Error('assets and hd must be booleans.')
  return { ...mod, title: title.trim() }
}

// Only the launcher resolves paths. The game receives a single snapshot with
// length-prefixed names and payloads, never a directory to search on demand.
export function scanAssets(root, write = () => {}, index) {
  const hash = createHash('sha256')
  const files = [], seen = new Set()
  let bytes = 0, visited = 0, size = 0
  const append = data => { hash.update(data); write(data) }
  append(Buffer.from('SCMOD1\n'))
  function visit(dir, prefix) {
    if (!lstatSync(dir).isDirectory()) throw Error('Expected an assets folder without links.')
    for (const leaf of readdirSync(dir)) {
      const name = prefix + leaf, key = name.toLowerCase()
      if (++visited > 8192 || name.length > 213 || !/^[a-zA-Z0-9_ .-]+$/.test(leaf) ||
          /[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(leaf) || seen.has(key)) {
        throw Error('Invalid or duplicate asset path: ' + name)
      }
      seen.add(key)
      const path = join(dir, leaf)
      const stat = lstatSync(path)
      if (stat.isDirectory()) { visit(path, name + '/'); continue }
      if (!stat.isFile() || !assetType.test(name) || !stat.size || stat.size > 128 * mib ||
          files.length >= 4096 || (size += 8 + key.length + stat.size) + 7 > 1024 * mib) {
        throw Error('Unsupported asset or size limit exceeded: ' + name)
      }
      bytes += stat.size
      files.push({ name, path, key, size: stat.size })
    }
  }
  visit(root, '')
  if (index !== undefined) {
    if (!index || typeof index !== 'object' || Array.isArray(index)) throw Error('Invalid assets.json file list.')
    const actual = new Set(files.map(f => 'assets/' + f.name))
    const missing = Object.keys(index).filter(name => !actual.has(name))
    const extra = [...actual].filter(name => !Object.hasOwn(index, name))
    if (missing.length || extra.length) {
      const show = paths => paths.slice(0, 12).map(p => JSON.stringify(p.slice(0, 224))).join(', ')
      throw Error([missing.length && 'Missing assets (' + missing.length + '): ' + show(missing),
        extra.length && 'Absent from assets.json (' + extra.length + '): ' + show(extra)].filter(Boolean).join('. '))
    }
  }
  if (!files.length) throw Error('Add at least one file in assets/ or disable assets.')
  files.sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  for (const { path, name, key, size } of files) {
    const data = readFileSync(path)
    if (data.length !== size) throw Error('Asset changed during import.')
    if (index !== undefined) {
      const expected = index['assets/' + name]
      if (typeof expected !== 'string' || createHash('sha256').update(data).digest('hex') !== expected.toLowerCase()) {
        throw Error('Missing or changed asset in assets.json: ' + name)
      }
    }
    if (data.length >= 64 && data.readUInt16LE() === 0x5a4d) {
      const pe = data.readUInt32LE(60)
      if (pe <= data.length - 4 && data.readUInt32LE(pe) === 0x4550) throw Error('Executable asset: ' + key)
    }
    const header = Buffer.alloc(8)
    header.writeUInt32LE(key.length)
    header.writeUInt32LE(data.length, 4)
    append(header)
    append(Buffer.from(key))
    append(data)
  }
  return { root, files, bytes, sha256: hash.digest('hex') }
}

export function exportAssets(assets, folder) {
  for (const { name, path } of assets.files) {
    const file = join(folder, 'assets', name)
    mkdirSync(dirname(file), { recursive: true })
    copyFileSync(path, file, constants.COPYFILE_EXCL)
  }
}

export function snapshotAssets(assets, parent = tmpdir()) {
  const dir = mkdtempSync(join(parent, 'sc-mod-'))
  const path = join(dir, 'assets.pack')
  const dispose = () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  try {
    const fd = openSync(path, 'wx')
    try {
      const snapshot = scanAssets(assets.root, data => writeFileSync(fd, data))
      if (snapshot.sha256 !== assets.sha256) throw Error('Mod assets changed. Reopen the mod.')
    } finally { closeSync(fd) }
    return { path, sha256: assets.sha256, dispose }
  } catch (error) { dispose(); throw error }
}

// Older campaign clients read a directory. Give them a fresh, checked
// copy containing only declared data. Never expose the source tree.
export function stageDirectory(assets, parent) {
  const dir = mkdtempSync(join(parent, 'sc-mod-'))
  exportAssets(assets, dir)
  const directory = join(dir, 'assets')
  if (scanAssets(directory).sha256 !== assets.sha256) throw Error('Mod assets changed. Reopen the mod.')
  return { directory, sha256: assets.sha256 }
}
