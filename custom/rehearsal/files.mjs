// Only paths chosen locally by the author can be opened. Names stored in a
// recording are checked again before use inside a disposable directory.
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, resolve } from 'node:path'

export const MiB = 1024 * 1024
export const sha = data => createHash('sha256').update(data).digest('hex')
export const digest = data => sha(JSON.stringify(data))
export const check = (valid, message) => { if (!valid) throw Error(message) }
export const object = value => !!value && typeof value === 'object' && !Array.isArray(value)

export function local(input, extension) {
  check(typeof input === 'string' && input && !input.includes('\0'), 'Choose a local file.')
  const path = resolve(input)
  if (process.platform === 'win32') {
    check(/^[a-z]:\\/i.test(path) && !path.slice(2).includes(':') &&
      !path.split('\\').some(reserved), 'Use ordinary local filenames.')
  }
  if (extension) check(extname(path).toLowerCase() === extension, 'Expected a ' + extension + ' file.')
  return path
}

export function reserved(name) {
  return /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(name) || /[ .]$/.test(name)
}

export function read(input, limit) {
  const path = local(input)
  const stat = lstatSync(path)
  check(stat.isFile() && stat.size <= limit, 'Expected a regular file within the size limit. Check ' + basename(path))
  const data = readFileSync(path)
  check(data.length === stat.size, 'Input changed during recording. Repeat with a stable copy.')
  return data
}

export function fresh(input, extension) {
  const path = local(input, extension)
  check(lstatSync(dirname(path)).isDirectory(), 'Choose an existing local output folder.')
  try { lstatSync(path) } catch (error) {
    if (error.code === 'ENOENT') return path
    throw error
  }
  throw Error('Choose a new output file.')
}

// Native .rep files and Lua recordings have separate trust boundaries. Never
// follow a location from replay.json. The author supplies both paths directly.
export function archive(input, output, options) {
  const path = local(input, '.rep')
  const target = fresh(output, '.rep')
  const file = read(path, 256 * MiB)
  // ShieldBattery game/src/replay.rs REPLAY_MAGIC for current Remastered.
  check(file.length > 16 && file.subarray(0, 16).equals(Buffer.from('c219c293010000000400000073655253', 'hex')),
    'Expected a current StarCraft Remastered replay header.')
  const replaySha256 = sha(file)
  const manifest = fresh(target + '.json', '.json')
  const result = { format: 1, kind: 'native-replay', replaySha256, bytes: file.length }
  if (options['--metadata']) {
    const metadata = JSON.parse(read(local(options['--metadata'], '.json'), 128 * 1024))
    // Compare strings against the selected file, without opening the metadata path.
    check(metadata?.format === 1 && typeof metadata.path === 'string' &&
      metadata.path.replaceAll('/', '\\').toLowerCase() === path.replaceAll('/', '\\').toLowerCase(),
    'Select the replay file named by this attempt’s replay.json.')
    check(typeof metadata.mission === 'string' && /^[A-Z]{1,2}[0-9]{2}$/.test(metadata.mission) &&
      ['regular', 'easy'].includes(metadata.difficulty) && ['solo', 'coop'].includes(metadata.mode) &&
      Array.isArray(metadata.slots) && metadata.slots.length === (metadata.mode === 'solo' ? 1 : 2) &&
      new Set(metadata.slots).size === metadata.slots.length && metadata.slots.every(n => Number.isInteger(n) && n >= 1 && n <= 8) &&
      typeof metadata.largeMap === 'boolean', 'Invalid attempt metadata.')
    for (const key of ['mission', 'difficulty', 'mode', 'slots', 'largeMap']) result[key] = metadata[key]
    for (const key of ['mapSha256', 'campaignSha256', 'clientSha256', 'snapshotSha256']) {
      if (key !== 'mapSha256' && metadata[key] === undefined) continue
      check(typeof metadata[key] === 'string' && /^[0-9a-f]{64}$/.test(metadata[key]), 'Invalid attempt digest.')
      result[key] = metadata[key]
    }
  }
  writeFileSync(target, file, { flag: 'wx' })
  check(sha(read(target, 256 * MiB)) === replaySha256, 'The replay copy did not verify.')
  writeFileSync(manifest, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' })
  return { ok: true, ...result, output: target, manifest }
}

// Import accepted deliveries only. Ignore notes, chat, user names, paths and
// non-game lines. Reject malformed deliveries rather than dropping late inputs.
export function loggedActions(log) {
  const actions = []
  const pattern = /^slot=(\d+) id=(\d+) issued=(\d+) frame=(\d+)(?: x=(\d+) y=(\d+))?$/
  for (const line of log.split(/\r?\n/)) {
    const entry = /^[^\r\n]*?\[INFO\] SCMOD_SCRIPT action (.*)$/.exec(line)
    if (!entry || line.indexOf('[INFO]') !== line.indexOf('[INFO] SCMOD_SCRIPT action ')) continue
    const match = pattern.exec(entry[1])
    check(match, 'Malformed script delivery in the game log.')
    const [, slot, id, issued, frame, x, y] = match.map(v => v === undefined ? undefined : Number(v))
    check(slot >= 1 && slot <= 8 && id >= 1 && id <= 65535 && issued < frame && frame <= 518400 &&
      (x === undefined || x <= 65535 && y <= 65535) &&
      (!actions.length || frame >= actions.at(-1).frame), 'Invalid or unordered script deliveries. Use one attempt log.')
    actions.push({ slot, id, issued, frame, ...(x !== undefined && { x, y }) })
    check(actions.length <= 65536, 'Too many logged script actions.')
  }
  check(actions.length, 'No accepted script actions found. Use one game log with an accepted button press.')
  return actions
}
