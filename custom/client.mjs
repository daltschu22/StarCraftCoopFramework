// Only inspect files selected locally. Client metadata in a pack is a
// compatibility requirement, never a filename, download or permission to run.
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'

export function clientRequirement(spec) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec) ||
      Object.keys(spec).some(key => !['api', 'sha256'].includes(key)) ||
      !['snapshot-v1', 'directory-v1'].includes(spec.api) ||
      typeof spec.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(spec.sha256)) {
    throw Error('Expected client.api and client.sha256 from coop-pack client.')
  }
  return { api: spec.api, sha256: spec.sha256 }
}

// Catch common packaging mistakes. Header and protocol markers do not
// establish trust. Players must independently trust the native publisher.
export function inspectClient(file) {
  if (typeof file !== 'string' || !/^[a-z]:\\/i.test(file) || file.slice(2).includes(':') ||
      basename(file).toLowerCase() !== 'shieldbattery_64.dll') {
    throw Error('Choose a local shieldbattery_64.dll from a trusted framework build.')
  }
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.size < 64 || stat.size > 128 * 1024 * 1024) {
    throw Error('Expected a regular x64 game client up to 128 MiB.')
  }
  const bytes = readFileSync(file)
  const pe = bytes.length >= 64 && bytes.readUInt32LE(60)
  if (bytes.length !== stat.size || bytes.readUInt16LE(0) !== 0x5a4d ||
      pe < 64 || pe > bytes.length - 26 || bytes.readUInt32LE(pe) !== 0x4550 ||
      bytes.readUInt16LE(pe + 4) !== 0x8664 || !(bytes.readUInt16LE(pe + 22) & 0x2000) ||
      bytes.readUInt16LE(pe + 24) !== 0x20b ||
      !['SB_COOP_SLOTS', 'SC1_COOP', 'netcodeV2'].every(s => bytes.includes(s))) {
    throw Error('Expected a framework-compatible x64 ShieldBattery client.')
  }
  const api = bytes.includes('SC1_MOD_ASSETS') ? 'snapshot-v1' :
    bytes.includes('SB_COOP_ASSETS') && bytes.includes('SC1_COOP_DATA') ? 'directory-v1' : null
  if (!api) throw Error('This client does not support a known mod asset protocol.')
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  return { bytes, client: { api, sha256 } }
}
