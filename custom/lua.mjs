// Read the same API and capabilities in the Map Kit and desktop launcher.
// Markers describe features only. The package manifest authenticates the
// included DLL and the player still checks the selected bytes before use.
import { lstatSync, readFileSync } from 'node:fs'

const clientMarker = 'SCMOD_SCRIPT ready api=1 units=1 hits=1 images=1 actions=1 unwind=1'

export function luaCapabilities(bytes) {
  if (!bytes.includes(clientMarker)) return
  const start = bytes.indexOf('SCMOD_CAPS/1 ')
  const record = start < 0 ? '' : bytes.toString('latin1', start, start + 512)
  return /^SCMOD_CAPS\/1 ([a-z0-9-]+(?: [a-z0-9-]+)*);/.exec(record)?.[1].split(' ') ?? []
}

// Only consider a different build for an API 1 document with supported
// requirements. Never load Lua here. The game validates the full snapshot.
export function supportsScript(entry, capabilities, campaignValues) {
  if (!capabilities?.length || !entry?.size || entry.size > 2 * 1024 * 1024) return false
  try {
    const stat = lstatSync(entry.path)
    if (!stat.isFile() || stat.size !== entry.size) return false
    const bytes = readFileSync(entry.path)
    if (bytes.length !== entry.size) return false
    const { api, source, requires = [] } = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    return api === 1 && typeof source === 'string' && !!source.trim() &&
      Array.isArray(requires) && requires.length <= capabilities.length &&
      new Set(requires).size === requires.length && requires.every(name => capabilities.includes(name)) &&
      requires.includes('save') === (campaignValues === 1)
  } catch { return false }
}
