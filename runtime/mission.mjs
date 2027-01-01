import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { maps, storyViews, table } from '../windows/results.mjs'

const root = resolve(import.meta.dirname, '..')
export const users = [{ id: 1001, name: 'PilotOne' }, { id: 1002, name: 'PilotTwo' }]
export const sha256 = data => createHash('sha256').update(data).digest('hex')
export function hubObjectives(catalog, id, won = []) {
  const mission = catalog.get(id)
  const remaining = mission.hub?.requires.filter(key => !won.includes(key)).map(key => catalog.get(key).title)
  const text = mission.briefing?.objectives ?? ''
  return remaining?.length ? ['Still required: ' + remaining.join(', '), text].filter(Boolean).join('\n\n') : text
}

export const roles = (id, catalog = maps) => [Number(catalog.get(id).first_slot), Number(catalog.get(id).second_slot)]
// The original pack hash remains the campaign identity. The two players
// additionally compare the exact bytes of any verified compatibility copy.
const compatibility = new Map([
  ['P07', { option: '--shared-retreat', digest: 'f6d680bc3d592bd3ab08d71ca5a0ef64591136eee74c34883f50a2851c73c66e' }],
  ['P10', { option: '--shared-intro', digest: '7bcd734567ae702b649aef8657adda48dedfdefc56b915a4d83c51e8bb898748' }],
  ['BP02', { option: '--shared-ambush', digest: '291b02865a7270b4f97560ce69b443ba3d2f0872c247c5100929dac43cafb3c6' }],
  ['BT06', { option: '--shared-landing', digest: 'f6fb6589f9d98058fcde57346a34518363a16bb0c297208bf0f35d5976758c6a' }],
  ['BT08', { option: '--shared-surrender', digest: '973b1034ecd17d936a0eedef484d1cb936d959cf9b5f384d5a5bd2e66b3e8155' }],
  ['BZ02', { option: '--shared-disruptor', digest: 'ce040fb3d386ca91e7cd9d5adba0084d77aa2c917cbc887ed18cc8316943b6bd' }],
])
const easier = new Map()
for (const row of table('difficulty')) {
  const key = row.map + '/' + row.views
  if (!maps.has(row.map) || easier.has(key) || !['0', '1'].includes(row.views) ||
      (row.views === '1' && !storyViews.has(row.map)) ||
      ![row.map_sha256, row.scenario_sha256, row.regular_sha256].every(s => /^[a-f0-9]{64}$/.test(s))) {
    throw Error('Invalid difficulty catalog')
  }
  easier.set(key, row.map_sha256)
}
if (easier.size !== maps.size + storyViews.size) throw Error('Missing difficulty options')

export function playableDigest(id, views = false, difficulty = 'regular') {
  const camera = views && storyViews.has(id)
  if (difficulty === 'easy') return easier.get(id + '/' + Number(camera))
  if (difficulty !== 'regular') throw Error('Choose Regular or Easy')
  return camera ? storyViews.get(id) : compatibility.get(id)?.digest ?? maps.get(id).map_sha256
}

export async function stage(id, dir, archive, helper, original = false, views = false, difficulty = 'regular') {
  const map = maps.get(id)
  if (!map || existsSync(dir)) throw Error('Expected a known mission and a fresh directory')
  if (original && difficulty !== 'regular') throw Error('An original map has no difficulty changes')
  const args = [join(root, 'route', 'maps.tsv'), archive, id, dir]
  const withViews = !original && views && storyViews.has(id)
  const expected = original ? map.map_sha256 : playableDigest(id, withViews, difficulty)
  if (withViews) args.push('--story-views')
  else if (!original && compatibility.has(id)) args.push(compatibility.get(id).option)
  if (difficulty === 'easy') args.push('--easy')
  const { stdout } = await promisify(execFile)(helper, args, { windowsHide: true, encoding: 'utf8' })
    .catch(error => { throw Error(error.stderr?.trim().slice(0, 240) || 'Could not open the campaign archive') })
  const result = JSON.parse(stdout)
  if (result.id !== id || result.source !== map.map_sha256 || result.sha256 !== expected ||
      result.filename !== 'mission.' + map.relative_path.slice(-3).toLowerCase()) {
    throw Error('Staged map differs from the selected mission')
  }
  const file = join(dir, result.filename)
  if (sha256(readFileSync(file)) !== expected) throw Error('Staged map digest mismatch')
  const brief = result.brief
  if (!brief.objectives || !brief.updates || !brief.cues.length || !brief.cues.every((c, i) =>
    c.text && (c.sound == null || (c.sound === 'voice-' + i + '.wav' && existsSync(join(dir, c.sound)))))) {
    throw Error('Incomplete mission briefing')
  }
  return { file, digest: result.sha256, views: withViews, difficulty, brief, briefHash: sha256(JSON.stringify(brief)) }
}

// Build the same UMS setup on each side. File paths are local and never sent to a peer.
export function gameSetup(id, file, reader, digest, gameId = randomUUID(), seed = 431953, catalog = maps) {
  const map = catalog.get(id)
  const bytes = readFileSync(file)
  if (!map || sha256(bytes) !== digest) throw Error('Different map bytes')
  const summary = JSON.parse(reader.summarizeMapJson(bytes, '{}'))
  const slots = []
  const forces = Array.from({ length: 4 }, () => ({ players: [] }))
  const races = [map.first_race, map.second_race]
  let player = 0
  for (const [i, p] of summary.players.entries()) {
    if (p.controller < 1 || p.controller > 7) continue
    const race = ['z', 't', 'p', 't', 't', 'any'][p.race] ?? 't'
    const human = p.controller === 6
    if (human && (roles(id, catalog)[player] !== i + 1 || races[player] !== race.toUpperCase())) {
      throw Error('Map player order or race differs from the campaign catalog')
    }
    if (!forces[p.force]) throw Error('Unknown map force')
    slots.push({ id: 's' + i, playerId: i, typeId: p.controller, teamId: p.force + 1, race,
      type: human ? 'human' : 'umsComputer', userId: human ? users[player++].id : undefined })
    forces[p.force].players.push({ id: i, race })
  }
  if (player !== 2 || new Set(slots.filter(s => s.userId).map(s => s.teamId)).size !== 1) {
    throw Error('Expected two allied humans')
  }
  const mapData = {
    height: summary.height, width: summary.width, tileset: summary.tileset,
    slots: slots.length, umsSlots: 2, umsForces: forces.filter(f => f.players.length),
    isEud: summary.usesEud,
  }
  const hash = createHash('sha256').update(file.slice(-3).toLowerCase()).update(bytes).digest('hex')
  return {
    map: { id, hash, name: map.title, description: '', mapData, imageVersion: 0 },
    name: 'Coop ' + id, mapPath: file, gameType: 'ums', slots, users, seed,
    host: slots.find(s => s.userId === users[0].id), turnRate: 24, gameId,
  }
}
