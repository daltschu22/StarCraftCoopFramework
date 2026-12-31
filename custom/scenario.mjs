// Read the same CHK the game will use. Support ordinary editor exports.
// A trigger that exists on disk is never proof of a completed mission.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

export function sections(data, visit) {
  const parts = new Map(), triggers = [], briefing = []
  for (let pos = 0; pos < data.length;) {
    if (data.length - pos < 8) throw Error('Incomplete map header.')
    const name = data.toString('ascii', pos, pos + 4)
    const len = data.readUInt32LE(pos + 4)
    pos += 8
    if (len > data.length - pos) throw Error('Incomplete or protected map section.')
    const bytes = data.subarray(pos, pos + len)
    visit?.(name, bytes)
    pos += len
    if (name === 'TRIG' || name === 'MBRF') {
      if (len % 2400) throw Error('Incomplete trigger record.')
      const records = name === 'TRIG' ? triggers : briefing
      for (let i = 0; i < len; i += 2400) records.push(bytes.subarray(i, i + 2400))
    } else if (['FORC', 'STRx', 'STR ', 'UNIT', 'OWNR', 'SIDE', 'IOWN', 'DIM ', 'SCMF'].includes(name)) {
      if (parts.has(name)) throw Error('Duplicate map section ' + name)
      parts.set(name, bytes)
    }
  }
  return { parts, triggers, briefing }
}

export function readText(parts) {
  const wide = parts.has('STRx')
  const bytes = parts.get(wide ? 'STRx' : 'STR ')
  const size = wide ? 4 : 2
  return n => {
    if (!n || !bytes || bytes.length < size || n > bytes.readUIntLE(0, size) || (n + 1) * size > bytes.length) return ''
    const start = bytes.readUIntLE(n * size, size)
    if (!start || start >= bytes.length) return ''
    const end = bytes.indexOf(0, start)
    if (end < 0 || end - start > 16384) throw Error('Invalid or oversized map text.')
    const raw = bytes.subarray(start, end)
    let text
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(raw) }
    catch { text = new TextDecoder('windows-1252').decode(raw) }
    return clean(text)
  }
}

const clean = s => String(s ?? '').replace(/[\x00-\x09\x0b-\x1f\x7f]/g, '').trim()

// Match the session observer's signature, including the mutable wait flags.
function signature(t) {
  let hash = 2166136261
  for (let i = 0; i < 2368; ++i) {
    const mask = i >= 320 && i % 32 === 28 && [4, 7, 10].includes(t[i - 2]) ? 254 : 255
    hash = Math.imul(hash ^ (t[i] & mask), 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function* actions(t) {
  for (let pos = 320; pos < 2368 && t[pos + 26]; pos += 32) {
    if (t[pos + 28] & 2) continue
    yield { kind: t[pos + 26], index: t.readUInt32LE(pos + 4),
      position: 1 + (pos - 320) / 32, ms: t.readUInt32LE(pos + 12) }
  }
}

export function readScenario(file, reader, helper) {
  let summary, data
  try {
    summary = JSON.parse(reader.summarizeMapJson(readFileSync(file), '{}'))
    if (!summary.usesEud) data = execFileSync(helper, [file], { timeout: 20000,
      maxBuffer: 32 * 1024 * 1024, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  } catch { throw Error('Cannot read this map. Export an unprotected SCM or SCX from your editor.') }
  return { summary, data }
}

// Mirror maps::native_melee. Only an explicit marker selects engine rules.
function nativeMelee({ parts, triggers, briefing }, summary, solo) {
  const marker = parts.get('SCMF')
  if (!marker) return false
  if (!marker.equals(Buffer.from(solo ? 'solo-melee-v1' : 'coop-melee-v1'))) {
    throw Error('Unknown SCMF game mode or solo/co-op mismatch.')
  }
  if (triggers.length || briefing.length) {
    throw Error('Native melee requires a map without triggers or briefing.')
  }
  const humans = solo ? 1 : 2
  const players = summary.players.slice(0, 8)
  const count = players.filter(p => p.controller !== 0).length
  if (count <= humans || players.some(({ controller, race }, i) =>
    controller !== (i < humans ? 6 : i < count ? 5 : 0) || i < count && ![0, 1, 2].includes(race))) {
    throw Error('Melee requires humans first followed by Computers with fixed races.')
  }
  const units = parts.get('UNIT')
  const starts = new Set()
  for (let i = 0; units && i + 36 <= units.length; i += 36) {
    if (units.readUInt16LE(i + 8) !== 214) continue
    const owner = units[i + 16]
    if (owner >= count || starts.has(owner) || units.readUInt16LE(i + 4) >= summary.width * 32 ||
        units.readUInt16LE(i + 6) >= summary.height * 32) throw Error('Invalid melee start location.')
    starts.add(owner)
  }
  if (starts.size !== count) throw Error('Missing melee start location.')
  return true
}

export function inspect(file, reader, helper, review = {}, scenario = readScenario(file, reader, helper), solo = false) {
  const { summary, data } = scenario
  const slots = summary.players.flatMap((p, i) => p.controller === 6 ? [i + 1] : [])
  const players = slots.map(slot => summary.players[slot - 1])
  const races = players.map(p => ['Z', 'T', 'P'][p.race])
  Object.assign(review, {
    humans: players.map((p, i) => ({ slot: slots[i], force: p.force + 1, race: races[i] ?? 'unfixed' })),
    computers: summary.players.flatMap((p, i) => p.controller === 5 ? [i + 1] : []),
    startLocations: summary.startLocations, triggerCount: summary.triggerCount, eud: summary.usesEud,
    edits: [], reviewInGame: [],
  })
  if (summary.usesEud) throw Error('Use standard StarCraft triggers. EUD triggers are unsupported.')
  const parsed = sections(data)
  const { parts, triggers, briefing } = parsed
  const melee = nativeMelee(parsed, summary, solo)
  const text = readText(parts)
  const { edits, reviewInGame } = review
  if (slots.length !== (solo ? 1 : 2)) {
    edits.push('Set exactly ' + (solo ? 'one Human player' : 'two Human players') + '. Found ' + slots.length + '.')
  }
  const team = players[0]?.force
  const forces = parts.get('FORC')
  if (team === undefined || team > 3 || !forces || forces.length < 20 ||
      players.some((p, i) => p.force !== team || forces[slots[i] - 1] !== team)) {
    edits.push(solo ? 'Check the Human player’s force.' : 'Put both Human players in the same force.')
  } else {
    const flags = forces[16 + team]
    if (!solo && !(flags & 2)) edits.push('Enable Allies for Force ' + (team + 1) + '.')
    if (flags & 1) edits.push('Turn off Random Start Location for Force ' + (team + 1) + '.')
    review.alliedVictory = !!(flags & 4)
    review.sharedVision = !!(flags & 8)
    if (!solo && !review.sharedVision) reviewInGame.push('Shared Vision is off. Check that each player can see the objectives they need.')
  }
  const units = parts.get('UNIT')
  if (units && units.length % 36) edits.push('Re-export the map with complete unit placements.')
  for (const [index, slot] of slots.entries()) {
    if (!races[index]) edits.push('Choose a fixed race for P' + slot + '.')
    let starts = 0
    for (let pos = 0; units && pos + 36 <= units.length; pos += 36) {
      if (units[pos + 16] === slot - 1 && units.readUInt16LE(pos + 8) === 214) ++starts
    }
    if (starts !== 1) edits.push('Place one Start Location for P' + slot + '. Found ' + starts + '.')
  }
  const setupErrors = edits.length
  if (melee) {
    review.gameType = solo ? 'melee' : 'topVBottom'
    reviewInGame.push('Check mining and construction at every start. Native Melee handles victory and defeat.')
  } else {
    if (!triggers.length) edits.push('No triggers found. Add shared Victory and Defeat conditions for Use Map Settings.')
    reviewInGame.push('Check that each commander has usable starting units or a scripted arrival.')
    if (review.computers.length) reviewInGame.push('Check that the intended computer opponents act under Use Map Settings.')
  }
  if (edits.length && triggers.length) reviewInGame.push('Recheck trigger ownership after fixing the player setup.')
  if (setupErrors) throw Error(edits.join(' '))

  const records = new Map(), duplicates = new Set(), choices = []
  const updates = {}, wins = new Set(), losses = new Set(), warnings = []
  const owners = t => slots.map((slot, i) =>
    t[2372 + slot - 1] || t[2372 + 17] || t[2372 + 18 + team] ? String(i + 1) : '').join('')
  if (triggers.length !== summary.triggerCount) throw Error('Map readers disagree on trigger count.')
  let cameras = 0, textLength = 0
  for (const [i, t] of triggers.entries()) {
    if (t[2368] & 8) continue
    const roles = owners(t)
    if (!roles) continue
    const key = signature(t)
    const row = { roles, record: String(i + 1) }
    if (records.has(key)) duplicates.add(key)
    records.set(key, row)
    for (const a of actions(t)) {
      if (a.kind === 1) for (const role of roles) wins.add(role)
      if (a.kind === 2) for (const role of roles) losses.add(role)
      if (a.kind === 28) cameras++
      if (a.kind === 12 && !Object.hasOwn(updates, a.index)) {
        const value = text(a.index)
        textLength += value.length
        if (textLength > 131072) throw Error('Too much objective text.')
        if (value) updates[a.index] = value
      }
      if (a.kind === 41) choices.push({ row, key, target: text(a.index), position: a.position })
    }
  }
  // Identical duplicated triggers have no unique record number. Keep them
  // in the synchronized history but do not attribute them or infer a route.
  for (const key of duplicates) records.delete(key)
  for (const [i, slot] of slots.entries()) {
    const role = String(i + 1)
    Object.assign(review.humans[i], { victory: wins.has(role), defeat: losses.has(role) })
    if (!melee && !wins.has(role)) warnings.push('P' + slot + ' has no active Victory action.')
    if (!melee && !losses.has(role)) warnings.push('P' + slot + ' has no active Defeat action.')
  }
  if (duplicates.size) warnings.push('Duplicate triggers will be omitted from numbered reports.')
  if (wins.size === slots.length && !review.computers.length) {
    warnings.push('No computer opponent. If every slot wins, StarCraft may record a draw.')
  }

  let objectives = ''
  const cues = []
  for (const t of briefing) {
    if (t[2368] & 8 || owners(t) !== (solo ? '1' : '12')) continue
    for (const a of actions(t)) {
      if (![3, 4, 8].includes(a.kind)) continue
      const value = text(a.index)
      if (!value) continue
      textLength += value.length
      if (textLength > 131072) throw Error('Too much briefing text.')
      if (a.kind === 4) objectives = value
      else cues.push({ text: value, ms: Math.min(120000, a.ms || 8000) })
    }
  }
  objectives ||= clean(summary.description) || 'Follow the objectives shown in the game.'
  return { slots, races, team, melee, opponents: review.computers.length,
    title: clean(summary.name).replace(/\s+/g, ' ').slice(0, 80),
    triggerCount: triggers.length, cameras, warnings, records, choices, objectives, updates, cues }
}
