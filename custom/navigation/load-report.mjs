// Read an existing private game log. Export only counts and sample frames.
// The native client emits these records in bw_scr/client_sprite_pool.rs,
// rollback/desync_evidence.rs and rollback/state_hash.rs.
import { lstatSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const sample = /Sync probe: frame (\d{1,10}) rng \[[^\]]{0,160}\] minerals \[[^\]]{0,96}\] gas \[[^\]]{0,96}\] trigger_timer \d{1,5} hash [a-f0-9]{16} frame_rng [a-f0-9]{16} economy [a-f0-9]{16} supply [a-f0-9]{16} tech [a-f0-9]{16} units (\d{1,5})\/[a-f0-9]{16} bullets (\d{1,5})\/[a-f0-9]{16}\s*$/
const capacity = /Client-only sprite pool in use: (\d{1,6}) private sprites, (\d{1,6}) private images\b/
const exhausted = /Client-only sprite pool: the private (sprite|image) records ran out, (\d{1,10}) so far this game\b/
const water = /Client-only sprite pool high-water marks: (\d{1,6}) sprites, (\d{1,6}) images\b/

export function loadReport(log) {
  const local = { status: 'unobserved', reserved: null, highWater: null, exhaustionLowerBound: null }
  const combat = { samples: 0, mostUnits: null, mostBullets: null }
  const warnings = []
  let firstPool = true, frame = -1
  for (const [line] of log.matchAll(/[^\r\n]+/g)) {
    if (line.length > 4096 || line.includes('SCMOD_SCRIPT')) continue
    if (line.includes('Sync probe:')) {
      const m = sample.exec(line)
      if (!m) continue
      const now = Number(m[1]), units = Number(m[2]), bullets = Number(m[3])
      if (now <= frame) throw Error('Expected increasing sample frames from one game.')
      frame = now
      combat.samples++
      if (!combat.mostUnits || units > combat.mostUnits.count) combat.mostUnits = { frame, count: units }
      if (!combat.mostBullets || bullets > combat.mostBullets.count) combat.mostBullets = { frame, count: bullets }
    }
    if (!line.includes('Client-only sprite pool')) continue
    const active = capacity.exec(line)
    const inactive = /Client-only sprite pool (off|unavailable):/.exec(line)
    if (active || inactive) {
      if (!firstPool) throw Error('Provide a log from one game at a time.')
      firstPool = false
      local.status = active ? 'active' : inactive[1]
      if (active) local.reserved = { sprites: Number(active[1]), images: Number(active[2]) }
    }
    const high = water.exec(line)
    if (high) local.highWater = { sprites: Number(high[1]), images: Number(high[2]) }
    const out = exhausted.exec(line)
    if (out) {
      // The engine reports the first failure, then powers of two only.
      local.exhaustionLowerBound ??= { sprites: 0, images: 0 }
      const key = out[1] + 's'
      local.exhaustionLowerBound[key] = Math.max(local.exhaustionLowerBound[key], Number(out[2]))
    }
  }
  if (!combat.samples) warnings.push('No sync probe counts in this log. Bullet load is unknown.')
  if (local.status !== 'active') warnings.push('Could not confirm a separate client-only sprite pool.')
  if (local.exhaustionLowerBound) warnings.push('Private records ran out. Inspect fog sprites and pylon power fields.')
  return { combat, clientOnlyPool: local, warnings }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw Error('Usage: node load-report.mjs <one-game-log>')
    const file = resolve(process.argv[2])
    if (process.platform === 'win32' && (!/^[a-z]:\\/i.test(file) || file.slice(2).includes(':'))) {
      throw Error('Use a local game log.')
    }
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.size > 64 * 1024 * 1024) throw Error('Choose one regular file up to 64 MiB.')
    console.log(JSON.stringify(loadReport(readFileSync(file, 'utf8')), null, 2))
  } catch (err) {
    console.error(err.code ? 'Could not read the selected log.' : err.message)
    process.exitCode = 1
  }
}
