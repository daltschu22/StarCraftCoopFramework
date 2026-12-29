// Report only mission progress from the two disposable audit profiles.
// Never print log lines, filesystem paths, room messages or player data.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { observed } from './results.mjs'

export function roomProgress(id, info, peers, fixtures) {
  return info.map((side, i) => {
    const parts = ['client ' + (i + 1), 'synced ' + side.synced]
    if (!side.playing) parts.push(side.brief ? 'at briefing' : 'before briefing')
    if (side.result) parts.push('reported result')
    const folder = peers[i]?.folder
    if (!folder) return parts.join(', ')
    try {
      const log = readFileSync(join(folder, 'logs', 'coop.0.log'), 'utf8')
      const rows = [...log.matchAll(/SC1_COOP_TRIG (\d+ [01] \d+ [0-9a-f]{8}(?: \d+){4})\s*$/gm)]
        .map(m => ['TRIG', m[1]])
      const { triggers } = observed(id, rows)
      const finished = new Set(triggers.filter(t => !t.row && t.role === 0 && t.action === 64).map(t => t.signature))
      const pending = fixtures?.[i]?.steps.find(([, key]) => !finished.has(key))
      const last = triggers.findLast(t => t.row)
      if (last) parts.push('record ' + last.row.record + ' at frame ' + last.frame)
      if (pending) parts.push('waiting for ' + pending[0])
    } catch {
      // A game that failed before initialization may have no log.
      parts.push('trigger progress unavailable')
    }
    return parts.join(', ')
  }).join(' / ')
}
