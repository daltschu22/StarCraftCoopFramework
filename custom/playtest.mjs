// Local authoring only. Use the trusted launcher's normal room protocol
// with separate disposable profiles. Never start a program from a map.
import { spawn } from 'node:child_process'
import { closeSync, openSync, readSync } from 'node:fs'
import { once } from 'node:events'
import { rm } from 'node:fs/promises'
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { isDeepStrictEqual } from 'node:util'
import { encounter, stagedScenario, triggerReport } from './author.mjs'
import { inspectClient } from './client.mjs'
import { initMod, loadPack, stageCustom } from './pack.mjs'

function requireTest(ok, message) {
  if (!ok) throw Error(message)
}

export function scriptStageHash(map, difficulty, work) {
  const scratch = mkdtempSync(join(work, 'variant-'))
  try {
    const { file } = stageCustom(map, scratch, difficulty)
    return createHash('sha256').update(extname(file).slice(1).toLowerCase())
      .update(readFileSync(file)).digest('hex')
  } finally { rmSync(scratch, { recursive: true, force: true, maxRetries: 4 }) }
}

// An encounter changes staged map bytes. Update only the tested variant
// in this disposable copy, after verifying its source against the original.
function adaptEncounter(pack, project, work, mission, difficulty, reader, helper) {
  const entry = join(project, 'assets', 'scmod', 'script.json')
  if (!pack.mod?.client || !existsSync(entry)) return
  requireTest(lstatSync(entry).size <= 2 * 1024 * 1024, 'Oversized script document.')
  const doc = JSON.parse(readFileSync(entry, 'utf8'))
  if (doc?.api !== 1 || !Array.isArray(doc.variants) || !doc.variants.length) return
  const rows = doc.variants.filter(v => v.mission === mission && v.difficulty === difficulty)
  requireTest(rows.length === 1 && rows[0].hash === scriptStageHash(pack.maps.get(mission), difficulty, work),
    'The original script variant does not match the selected map.')
  const edited = loadPack(project, reader, helper)
  rows[0].hash = scriptStageHash(edited.maps.get(mission), difficulty, work)
  writeFileSync(entry, JSON.stringify(doc))
}

// Keep only fixed observations and one bounded author diagnostic. Render observations are local
// to each PC and must never participate in co-op state comparisons.
export function scriptReport(log) {
  const report = { ready: false, painted: false, textures: 0, animated: 0, stopped: false, actionCount: 0, recentActions: [] }
  const detail = /\[ERROR\] SCMOD_SCRIPT detail ([^\p{Cc}\p{Cf}\u2028\u2029\[\]]{1,512})(?=\r?\n|$)/u.exec(log)
  if (detail) report.error = detail[1]
  for (const match of log.matchAll(/\[(INFO|ERROR)\] SCMOD_SCRIPT ([^\r\n]{1,160})(?=\r?\n|$)/g)) {
    const [, level, line] = match
    if (level === 'ERROR') {
      if (line.startsWith('stopped at frame ')) {
        report.stopped = true
        const match = /^stopped at frame (\d{1,10})\./.exec(line)
        if (match && Number(match[1]) <= 0xffffffff) report.stoppedAt = Number(match[1])
      }
      continue
    }
    if (/^ready api=1( [a-z]+=\d+)*$/.test(line)) report.ready = true
    const usage = /^instructions limit=(\d{1,8}) interval=(\d{1,8}) load=(\d{1,8}) peak=(\d{1,8}) frame=(\d{1,10})$/.exec(line)
    if (usage) {
      const [limit, interval, load, peak, peakFrame] = usage.slice(1).map(Number)
      if (interval > 0 && limit % interval === 0 && load < limit && peak < limit &&
          load % interval === 0 && peak % interval === 0 && peakFrame <= 0xffffffff &&
          (!report.instructions || peak > report.instructions.peak)) {
        report.instructions = { limit, interval, load, peak, peakFrame }
      }
    }
    if (/^painted [1-9]\d{0,2} commands$/.test(line)) report.painted = true
    const card = /^card type=(\d{1,3}) original=(\d{1,2}) kept=(\d{1,2}) icons=(\d{1,2})$/.exec(line)
    if (card) {
      const [type, original, kept, icons] = card.slice(1).map(Number)
      if (type < 228 && original > 0 && original <= 64 && kept <= original && icons <= kept) {
        report.cards ??= {}
        report.cards[type] = { original, kept, icons }
      }
    }
    if (/^texture \d+x\d+ cell=\d+$/.test(line)) report.textures++
    if (/^animated cell=\d+$/.test(line)) report.animated++
    if (line === 'proposal ready') report.proposalReady = true
    if (/^graphics (classic|hd)$/.test(line)) report.graphics = line.slice(9)
    const credit = /^credit frame=(\d{1,10}) slot=([1-8]) type=(\d{1,3}) kills=(\d{1,10}) points=(\d{1,10})$/.exec(line)
    if (credit) {
      const [frame, slot, type, kills, points] = credit.slice(1).map(Number)
      if (type < 228 && Math.max(frame, kills, points) <= 0xffffffff) {
        report.credit ??= { frame, slot, type, kills, points }
      }
    }
    const cue = /^cue (play|stop|game|output)$/.exec(line)
    if (cue) {
      report.audio ??= { play: 0, stop: 0, game: false, output: false }
      if (cue[1] === 'game' || cue[1] === 'output') report.audio[cue[1]] = true
      else if (report.audio.play + report.audio.stop < 64) report.audio[cue[1]]++
    }
    const action = /^action slot=([1-8]) id=(\d{1,5}) issued=(\d{1,10}) frame=(\d{1,10})(?: x=(\d{1,5}) y=(\d{1,5}))?$/.exec(line)
    if (action) {
      const [slot, id, issued, frame, x, y] = action.slice(1).map(Number)
      if (id < 1 || id > 65535 || x >= 16384 || y >= 16384) continue
      report.actionCount++
      report.recentActions.push({ slot, id, issued, frame, ...(Number.isInteger(x) ? { x, y } : {}) })
      if (report.recentActions.length > 8) report.recentActions.shift()
    }
  }
  const engine = engineReport(log)
  if (engine) report.engine = engine
  return report
}

// An order alone cannot establish production. Require a falling build timer
// on every queued type, then the client's active-list and counter checks.
function trainingReport(log) {
  const lines = log.matchAll(/\[INFO\] SCMOD_TRAIN ([^\r\n]{1,128})(?=\r?\n|$)/g)
  let queued, manual, next
  const progress = []
  for (const [, line] of lines) {
    const panel = /^manual frame=(\d{1,6}) active=(\d{1,3}),(\d{1,3}),(\d{1,3})$/.exec(line)
    if (panel) {
      manual = { manual: true, frame: Number(panel[1]), active: panel.slice(2).map(Number) }
      continue
    }
    const order = /^queued frame=24 ids=0,261(,262)? minerals=(\d{1,4}) gas=(\d{1,4}) used=2$/.exec(line)
    if (order) {
      if (queued || manual) return
      queued = { ids: order[1] ? [261, 262, 0] : [261, 0], minerals: +order[2], gas: +order[3] }
      next = 24
      continue
    }
    if (!queued) continue
    const tick = /^progress id=(0|261|262) start=(\d{1,6}) first=(\d{1,4}) frame=(\d{1,6}) left=(\d{1,4})$/.exec(line)
    if (tick) {
      const [id, start, first, frame, left] = tick.slice(1).map(Number)
      if (id !== queued.ids[progress.length] || start <= next || frame <= start || first <= left || first > 1200) return
      progress.push({ id, start, first, frame, left })
      next = frame
      continue
    }
    const done = /^verified frame=(\d{1,6}) active=2,1,([01]) minerals=(\d{1,4}) gas=(\d{1,4}) used=(\d{1,3})$/.exec(line)
    if (done) {
      const [frame, last, minerals, gas, supplyHalf] = done.slice(1).map(Number)
      if (manual || frame <= next || progress.length !== queued.ids.length || last + 2 !== progress.length ||
          minerals !== queued.minerals || gas !== queued.gas || minerals > 2000 || gas > 2000 ||
          supplyHalf < 6 || supplyHalf > 36 || supplyHalf % 2) return
      return { frame, progress, active: [2, 1, last], minerals, gas, supplyHalf }
    }
  }
  if (!queued) return manual
}

// Only retain known numeric observations. No author text, addresses or raw
// game log lines are part of the playtest report or the sync comparison.
function engineReport(log) {
  const result = {}
  // A preview only proves that a private copy was built. Report native
  // units separately, after creation and a later active-list observation.
  let initialHp
  for (const [, frame, moved, hp] of log.matchAll(/\[INFO\] SCMOD_ROSTER verified frame=(2|3|24|120|168|240|480|960) ids=0,261,262 hp256=10240,30720,23040 completed=1,1,1 aliases=0,0 moved=([01]) depotHp256=(\d{1,8})(?=\r?\n|$)/g)) {
    if (frame === '2' && moved === '0' && Number(hp) > 0) initialHp = Number(hp)
    if (!initialHp || Number(frame) < 24 || Number(frame) <= (result.nativeRoster?.frame ?? 0)) continue
    result.nativeRoster = {
      frame: Number(frame), ids: [0, 261, 262], hp: [40, 120, 90], completed: [1, 1, 1],
      aliases: [0, 0], moved: moved === '1', depotHp256: Number(hp), initialDepotHp256: initialHp,
    }
  }
  // The current client emits one bounded record only after matching the
  // pool, completion flags, total/completed counters and low-byte aliases.
  let initialSquad
  for (const [, frame, raw, moved, hp] of log.matchAll(/\[INFO\] SCMOD_ROSTER squad frame=(2|3|24|120|168|240|480|960) members=([\d,|]{1,240}) moved=([01]) depotHp256=(\d{1,8})(?=\r?\n|$)/g)) {
    const members = raw.split('|')
    if (members.length < 2 || members.length > 9 || members[0] !== '0,0,40,0,7,1,0') continue
    const rows = members.map(member => member.split(',').map(Number))
    if (!rows.every(([id, from, health, armor, sight, completed, alias], i) =>
      members[i] === [id, from, health, armor, sight, completed, alias].join(',') &&
      completed === 1 && alias === 0 && id === (i === 0 ? 0 : 260 + i) && [0, 1, 32, 65].includes(from) &&
      health >= 1 && health <= 9999 && armor >= 0 && armor <= 255 && sight >= 1 && sight <= 11)) continue
    if (frame === '2' && moved === '0' && Number(hp) > 0) {
      initialSquad = { raw, hp: Number(hp) }
    }
    if (initialSquad?.raw !== raw || Number(frame) < 24 || Number(frame) <= (result.nativeRoster?.frame ?? 0)) continue
    result.nativeRoster = {
      frame: Number(frame), ids: rows.map(row => row[0]), templates: rows.map(row => row[1]),
      hp: rows.map(row => row[2]), armor: rows.map(row => row[3]), sight: rows.map(row => row[4]),
      completed: rows.map(row => row[5]), aliases: rows.slice(1).map(row => row[6]),
      moved: moved === '1', depotHp256: Number(hp), initialDepotHp256: initialSquad.hp,
    }
  }
  if (/\[ERROR\] SCMOD_ROSTER /i.test(log)) {
    delete result.nativeRoster
  } else if (!result.nativeRoster && log.includes('SCMOD_TRAIN ')) {
    const training = trainingReport(log)
    if (training) result.nativeTraining = training
  }
  for (const [, line] of log.matchAll(/\[INFO\] SCMOD_(POOLS [^\r\n]{1,160}|ROUTE [^\r\n]{1,100}|UNITS preview [^\r\n]{1,160})(?=\r?\n|$)/g)) {
    const pools = /^POOLS ready sprites=5760 images=11520 bullets=800 free=(\d{1,3}) active=(\d{1,3}) privateSprites=2400 privateImages=4480$/.exec(line)
    if (pools && Number(pools[1]) + Number(pools[2]) === 800) {
      result.limits = { sprites: 5760, images: 11520, bullets: 800 }
    }
    if (line === 'POOLS control sprites=5000 images=10000 bullets=400') {
      result.limits = { sprites: 5000, images: 10000, bullets: 400 }
    }
    const bullets = /^POOLS (?:above_standard activeBullets|sampledPeakBullets)=(\d{1,3})$/.exec(line)
    if (bullets && Number(bullets[1]) <= result.limits?.bullets) {
      result.observedBullets = Math.max(result.observedBullets ?? 0, Number(bullets[1]))
    }
    const sprites = /^POOLS (?:above_standard sharedSprites|sampledPeakSharedSprites)=(\d{1,4}) frame=\d{1,10}(?: spriteSamples=\d{1,10})?$/.exec(line)
    if (sprites && Number(sprites[1]) <= result.limits?.sprites) {
      result.observedSprites = Math.max(result.observedSprites ?? 0, Number(sprites[1]))
    }
    const route = /^ROUTE inserted=([1-5]) first=\d{1,5},\d{1,5} retained=\d{1,5},\d{1,5}$/.exec(line)
    if (route && (result.moves ?? 0) < 48) {
      result.moves = (result.moves ?? 0) + 1
      result.waypoints = (result.waypoints ?? 0) + Number(route[1])
    }
    if (line === 'UNITS preview frame=1 ok=1 source=live columns=54 bytes=19876 rows=263 independent=261,262 stock_unchanged=1 side=live5+synthetic4 published=0') {
      result.unitTableCopy = { verified: true, published: false }
    }
  }
  return Object.keys(result).length ? result : undefined
}

// Offline logs contain observations, not the live session's sync stamps.
// Compare each stream separately and never print text from a game log.
export function observations(log) {
  const streams = { STATE: [], TRIG: [] }
  for (const match of log.matchAll(/\[INFO\] SC1_COOP_(STATE|TRIG) ([^\r\n]*)/g)) {
    const [, kind, value] = match
    requireTest(value.length <= 262144 && streams[kind].length < 200000, 'Too many or oversized observations.')
    let frame
    if (kind === 'STATE') {
      try { frame = JSON.parse(value)?.frame } catch { throw Error('Invalid state observation.') }
    } else {
      const fields = /^(\d+) \d+ \d+ [0-9a-f]{8} \d+ \d+ \d+ \d+$/.exec(value)
      requireTest(fields, 'Invalid trigger observation.')
      frame = Number(fields[1])
    }
    requireTest(Number.isSafeInteger(frame) && frame >= 0, 'Invalid observation frame.')
    streams[kind].push({ frame, digest: createHash('sha256').update(value).digest('hex') })
  }
  requireTest(streams.STATE.length, 'No game state observations found. Choose a co-op game log.')
  return streams
}

export function compareObservations(host, guest) {
  const differences = []
  const counts = {}
  for (const kind of ['STATE', 'TRIG']) {
    const a = host[kind], b = guest[kind]
    let i = 0
    while (i < a.length && i < b.length && a[i].digest === b[i].digest) i++
    counts[kind] = { host: a.length, guest: b.length, matched: i }
    if (i < a.length || i < b.length) {
      differences.push({ kind, observation: i + 1, reason: !a[i] || !b[i] ? 'incomplete' : 'different',
        lastMatchingFrame: a[i - 1]?.frame ?? null, hostFrame: a[i]?.frame ?? null, guestFrame: b[i]?.frame ?? null })
    }
  }
  return { ok: true, observationsMatch: !differences.length, counts, differences }
}

export function compareLogs(...paths) {
  return compareObservations(...paths.map(path => {
    requireTest(/^[a-z]:\\/i.test(path) && !path.slice(2).includes(':') && /\.log$/i.test(path),
      'Select two local game logs.')
    const file = lstatSync(path)
    requireTest(file.isFile() && file.size <= 64 * 1024 * 1024, 'Choose game logs up to 64 MiB each.')
    return observations(readFileSync(path, 'utf8'))
  }))
}

function pathOption(options, key) {
  const path = options[key] && resolve(options[key])
  requireTest(path && /^[a-z]:\\/i.test(path) && !path.slice(2).includes(':'), 'Supply a local path for ' + key)
  return path
}

function selection(pack, options) {
  const mission = options['--mission'] ?? 'C01'
  const difficulty = options['--difficulty'] ?? 'regular'
  const map = pack.maps.get(mission)
  const variant = map && ['regular', 'easy'].includes(difficulty) && map[difficulty]
  requireTest(variant, 'Choose an existing mission and difficulty, for example C01 regular.')
  return { mission, difficulty, variant }
}

// Only explicitly selected fields enter the JSON report. No invitation,
// credentials, game paths, raw logs or map text are included.
function observe(stats, msg) {
  if (stats.role === 'solo' && ['relay', 'hosting', 'ready', 'network', 'briefing', 'slots', 'synced'].includes(msg.type)) {
    throw Error('Unexpected room activity during a solo test.')
  }
  switch (msg.type) {
    case 'assets': stats.snapshotConfirmed = true; break
    case 'clientData': stats.directoryReports++; break
    case 'playing': stats.playing = true; break
    case 'synced':
      requireTest(msg.frame === stats.samples * 240, 'Missing sync checkpoint.')
      stats.lastSynced = msg.frame
      stats.samples++
      break
    case 'trigger': {
      const { frame, record, role, cursor } = msg
      stats.triggerChanges++
      if (stats.recentTriggers.length === 40) stats.recentTriggers.shift()
      stats.recentTriggers.push({ frame, record, role, cursor })
      break
    }
    case 'state': {
      const { frame, minerals, gas, players } = msg
      stats.lastState = { frame, minerals, gas, players }
      break
    }
    case 'failure': {
      const mismatch = /simulations diverged at frame (\d+)/.exec(msg.message)
      if (mismatch) stats.divergedAt = Number(mismatch[1])
      stats.failure = /^[A-Z0-9_]{1,48}$/.test(msg.code) ? msg.code : 'LAUNCHER'
      if (stats.failure === 'MAP_REGIONS') {
        throw Error(stats.role + ' reached the 5,000 pathing region limit (MAP_REGIONS). Simplify scattered obstacles or narrow terrain boundaries.')
      }
      if (stats.failure === 'LARGE_MAP_INIT') {
        throw Error(stats.role + ' could not initialize the large map (LARGE_MAP_INIT). Check terrain and starting positions.')
      }
      throw Error(stats.role + (mismatch ? ' diverged at frame ' + mismatch[1] : ' failed during ' + stats.phase +
        ' (' + stats.failure + '). Check StarCraft, launcher version, client and pack.'))
    }
  }
}

function startSide(launcher, work, role) {
  const base = join(work, role)
  mkdirSync(base)
  const env = { ...process.env, LOCALAPPDATA: base, SB_GAME_BACKGROUND: '1' }
  delete env.COOP_TEST_PROFILE
  delete env.NODE_OPTIONS
  delete env.NODE_PATH
  const child = spawn(process.execPath, ['--no-warnings', 'runtime/launcher.mjs'], {
    cwd: launcher, env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const closed = once(child, 'close').catch(() => [-1])
  child.stdin.on('error', () => {}) // A closed pipe is reported by the reader.
  const stats = { role, phase: 'startup', samples: 0, lastSynced: null, triggerChanges: 0,
    recentTriggers: [], playing: false, snapshotConfirmed: false, directoryReports: 0 }
  let profile = 'StarCraft Co-op'
  const finishedLogs = new Set()
  return {
    stats,
    send(action, fields = {}) { child.stdin.write(JSON.stringify({ action, ...fields }) + '\n') },
    async wait(phase, accept = m => m.type === phase, timeout = 180000) {
      stats.phase = phase
      let timer
      const limit = new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error(role + ' timed out during ' + phase)), timeout)
      })
      async function readUntilAccepted() {
        for (;;) {
          const { done, value } = await lines.next()
          requireTest(!done, role + ' launcher stopped during ' + phase)
          const msg = JSON.parse(value)
          if (msg.type === 'home' && msg.preview === true) profile = 'StarCraft Co-op Preview'
          observe(stats, msg)
          if (accept(msg)) return msg
        }
      }
      try { return await Promise.race([readUntilAccepted(), limit]) }
      finally { clearTimeout(timer) }
    },
    async close() {
      // Closing the input asks the launcher to shut down its own game.
      // Bound cleanup if this particular worker becomes unresponsive.
      child.stdin.end()
      const timeout = setTimeout(() => child.kill(), 30000)
      try {
        const [exit] = await closed
        requireTest(exit === 0, role + ' launcher did not exit cleanly.')
      } finally { clearTimeout(timeout) }
    },
    resetMission() {
      const dir = join(base, profile, 'GameLogs')
      if (existsSync(dir)) for (const name of readdirSync(dir)) finishedLogs.add(name)
      for (const key of Object.keys(stats)) delete stats[key]
      Object.assign(stats, { role, phase: 'advance', samples: 0, lastSynced: null, triggerChanges: 0,
        recentTriggers: [], playing: false, snapshotConfirmed: false, directoryReports: 0 })
    },
    assetLog() {
      const dir = join(base, profile, 'GameLogs')
      const names = readdirSync(dir).filter(name => !finishedLogs.has(name))
      requireTest(names.length === 1, 'Missing or ambiguous game log.')
      return join(dir, names[0], 'logs', 'coop.0.log')
    },
  }
}

// The user must explicitly choose either the matching launcher’s Lua
// client or an independently trusted client file. Packs supply neither.
export function clientPermission(pack, options, included) {
  const required = pack.mod?.client
  if (options['--allow-scripts']) {
    requireTest(!options['--client'] && !options['--trust-sha256'],
      'Choose either --allow-scripts or a separately approved client.')
    requireTest(included?.api === 'snapshot-v1' && isDeepStrictEqual(required, included) &&
      pack.assets?.files.some(f => f.key === 'scmod/script.json'),
      'Use --allow-scripts only for a Lua pack built with this Map Kit and its matching launcher.')
    return { bundledLua: true }
  }
  if (!required && !options['--client'] && !options['--trust-sha256']) return
  requireTest(required && options['--client'] && options['--trust-sha256'] === required.sha256,
    'For a matching Lua pack, review the script and use --allow-scripts. For a separate client, supply --client and an independently trusted full --trust-sha256.')
  const file = pathOption(options, '--client')
  requireTest(isDeepStrictEqual(inspectClient(file).client, required), 'Different game client.')
  return { file, trustSha256: options['--trust-sha256'] }
}

async function paired(sides, config, mission, difficulty, slots, frames, advance) {
  const [host, guest] = sides
  if (advance !== undefined) {
    host.send('advance', { round: advance })
  } else {
    host.send('host', { ...config, mission, difficulty, ip: '127.0.0.1' })
    const { invite } = await host.wait('hosting')
    guest.send('join', { ...config, invite })
  }
  const briefs = await Promise.all(sides.map(s => s.wait('briefing')))
  requireTest(briefs.every((b, i) => b.role === i && b.id === mission && b.difficulty === difficulty &&
    b.round === briefs[0].round && isDeepStrictEqual(b.slots, slots) && isDeepStrictEqual(b.brief, briefs[0].brief)),
  'Briefing or slot mismatch.')
  for (const s of sides) s.send('ready', { round: briefs[0].round })
  const ends = await Promise.all(sides.map(s => s.wait('game',
    m => m.type === 'result' || m.type === 'synced' && m.frame === frames, 180000 + frames * 100)))
  requireTest(sides.every(s => s.stats.playing) && isDeepStrictEqual(ends[0], ends[1]),
    'The players did not reach the same checkpoint or result.')
  if (ends[0].type === 'synced') return { stop: 'checkpoint', frame: frames }
  requireTest(ends[0].trace !== 'unknown', 'Game ended with an unverified result.')
  for (const s of sides) s.send('return')
  const results = await Promise.all(sides.map(s => s.wait('complete')))
  requireTest(results[0].kind === results[1].kind && results[0].next === results[1].next,
    'The two launchers disagreed on the outcome.')
  requireTest(results[0].round === briefs[0].round && results[1].round === briefs[0].round,
    'The result is from another round.')
  return { stop: 'result', frame: ends[0].frame, decision: results[0].kind, next: results[0].next,
    advance: briefs[0].round }
}

// Solo has no remote sync samples. Measure a wall-clock limit only after
// the launcher confirms the human slot. Do not infer victory from a timeout.
export function playtestLimit(slots, options) {
  requireTest(options['--missions'] === undefined ||
    (slots.length === 2 && /^[1-9]\d?$/.test(options['--missions'])),
    'Use --missions 1 to 99 for a two-player campaign.')
  if (options['--graphics'] !== undefined) {
    requireTest(['classic', 'hd'].includes(options['--graphics']), 'Choose --graphics classic or --graphics hd.')
  }
  if (slots.length === 1) {
    requireTest(options['--solo'] === true && options['--frames'] === undefined,
      'Choose --solo for a one-human map and use --seconds instead of --frames.')
    const seconds = options['--seconds'] ?? '30'
    requireTest(/^[1-9]\d{0,2}$/.test(seconds) && Number(seconds) <= 600,
      'Choose a solo time limit of 1 to 600 seconds.')
    return { requestedSeconds: Number(seconds) }
  }
  const frames = Number(options['--frames'] ?? 240)
  requireTest(slots.length === 2 && !options['--solo'] && options['--seconds'] === undefined &&
    Number.isInteger(frames) && frames >= 240 && frames <= 14400 && frames % 240 === 0,
    'Choose a two-player mission and 240 to 14400 frames in steps of 240.')
  return { requestedFrames: frames }
}

async function single(side, config, slots, seconds) {
  side.send('solo', config)
  const playing = await side.wait('playing')
  requireTest(isDeepStrictEqual(playing.slots, slots), 'Wrong human slot in solo game.')
  let timedOut = false
  const limit = setTimeout(() => {
    timedOut = true
    side.send('leave')
  }, seconds * 1000)
  try {
    const end = await side.wait('solo game', m => ['home', 'soloResult'].includes(m.type), seconds * 1000 + 45000)
    clearTimeout(limit)
    if (end.type === 'home') {
      requireTest(timedOut && end.solo, 'Solo game stopped before its result or time limit.')
      return { stop: 'time-limit' }
    }
    // A result can cross a cancellation request on the pipe.
    if (!timedOut) side.send('return')
    requireTest((await side.wait('home')).solo, 'Solo game did not return to its own profile.')
    return { stop: 'result', outcome: end.result === 3 ? 'victory' : end.result === 2 ? 'defeat' : 'ended' }
  } finally { clearTimeout(limit) }
}

// A battle can finish before the first ordinary 240-frame army sample.
// Retain only numeric observations from the first client-side snapshot.
export function openingState(log) {
  const row = /\[INFO\] SC1_COOP_STATE (\{[^\r\n]{1,4096}\})(?=\r?\n|$)/.exec(log)?.[1]
  if (!row) return
  let data
  try { data = JSON.parse(row) } catch { return }
  const { frame, players, differentLimits } = data
  const unsigned = v => Number.isInteger(v) && v >= 0 && v <= 0xffffffff
  if (!unsigned(frame) || !Array.isArray(players) || players.length !== 2 ||
      !players.every(p => p && [p.bases, p.workers, p.mobile, p.defenses].every(unsigned))) return
  const counts = players.map(({ bases, workers, mobile, defenses }) => ({ bases, workers, mobile, defenses }))
  const state = { frame, players: counts }
  if (Array.isArray(differentLimits) && differentLimits.length === 3 && differentLimits.every(unsigned)) {
    state.differentLimits = differentLimits
  }
  return state
}

function readEvidence(side, staged, assetReport, mission) {
  if (side.stats.role !== 'solo') {
    try {
      const file = side.assetLog()
      if (lstatSync(file).isFile()) {
        const fd = openSync(file, 'r')
        try {
          const prefix = Buffer.alloc(1024 * 1024)
          const bytes = readSync(fd, prefix)
          side.stats.firstState = openingState(prefix.toString('utf8', 0, bytes))
        } finally { closeSync(fd) }
      }
    } catch { /* Optional on older clients or an incomplete startup. */ }
  }
  if (!staged.assets || staged.mod.client?.api === 'directory-v1') return
  requireTest(side.stats.snapshotConfirmed, 'Missing asset receipt.')
  const { opened, total, requested, script } = assetReport(staged, side.assetLog(), mission)
  side.stats.assets = { opened, total, requested }
  if (script) {
    side.stats.script = script
    requireTest(!script.stopped, 'The mod script stopped. Check the reported frame and rehearse it again.')
  }
}

export async function testProject(cmd, pack, options, reader, helper, assetReport) {
  const { mission, difficulty, variant } = selection(pack, options)
  const summary = { mission, difficulty, slots: variant.slots, warnings: variant.warnings }
  if (cmd === 'triggers') {
    const data = stagedScenario(pack.maps.get(mission), difficulty, reader, helper)
    return { ok: true, ...summary, ...triggerReport(variant, options['--record'], data) }
  }
  const solo = variant.slots.length === 1
  const limit = playtestLimit(variant.slots, options)
  requireTest(!solo || pack.mod?.entry === 'campaign.json' || (mission === 'C01' && difficulty === 'regular'),
    'Choose C01 Regular for a standalone solo map.')
  const launcher = pathOption(options, '--launcher')
  const install = pathOption(options, '--install')
  requireTest(lstatSync(launcher).isDirectory() && existsSync(join(launcher, 'build.json')) &&
    existsSync(join(launcher, 'runtime', 'launcher.mjs')), 'Choose an extracted, trusted Windows launcher ZIP.')
  const included = options['--allow-scripts']
    ? (await import('./scripts.mjs')).defaultClient(resolve(import.meta.dirname, '..')).client : undefined
  const permission = clientPermission(pack, options, included)
  const work = mkdtempSync(join(tmpdir(), 'coop-playtest-'))
  const sides = []
  const testGraphics = options['--graphics']
  const report = { ...summary, ...limit, sourcePack: pack.digest, players: [], testGraphics }
  let result
  try {
    const project = join(work, 'project')
    initMod(pack, project, reader, helper)
    if (options['--encounter']) {
      const copy = join(work, 'encounter' + extname(variant.name))
      report.encounter = encounter(variant, pathOption(options, '--encounter'), copy, reader, helper)
      copyFileSync(copy, join(project, variant.name))
      adaptEncounter(pack, project, work, mission, difficulty, reader, helper)
    }
    const staged = loadPack(project, reader, helper)
    report.testPack = staged.digest
    const config = { install, archive: '', muted: true, width: 736, height: 608, testGraphics }
    let completed = false
    try {
      for (const role of solo ? ['solo'] : ['host', 'guest']) {
        const side = startSide(launcher, work, role)
        sides.push(side)
        report.players.push(side.stats)
      }
      const selected = await Promise.all(sides.map(async side => {
        const home = await side.wait('home')
        requireTest(!home.custom && !home.campaigns.length, 'Expected an isolated launcher profile.')
        requireTest(!testGraphics || home.graphicsTest === true, 'Use the matching launcher for --graphics.')
        requireTest(!staged.mod?.campaignValues || home.valuesSupported === true,
          'Saved values require a newer launcher than v0.3.0.')
        side.send('select', { file: project })
        const choice = await side.wait('home')
        requireTest(choice.custom && choice.solo === solo && choice.packCode === staged.digest.slice(0, 10),
          'Launcher opened a different project.')
        if (solo) requireTest(!choice.interfaces.length && !choice.campaigns.length &&
          isDeepStrictEqual(choice.missions.find(m => m.id === mission)?.slots, variant.slots), 'Unexpected solo mission or room data.')
        if (permission) {
          requireTest(choice.clientPack === staged.digest && choice.clientHash === staged.mod.client.sha256,
            'Client requirement changed.')
          // Automated rehearsals target the kit's exact build. Only an
          // interactive player can accept a different included client.
          requireTest(!permission.bundledLua || (choice.bundledLua === true && choice.luaHash === included.sha256),
            'Extract the launcher ZIP from the same release as this Map Kit.')
          side.send('client', { ...permission, pack: choice.clientPack })
          requireTest((await side.wait('home')).clientApproved, 'Client approval failed.')
        }
        return choice
      }))
      requireTest(selected.every(s => s.hd === !!staged.mod?.hd), 'Launcher changed the requested graphics preference.')
      report.app = selected[0].version
      report.hdRequested = selected[0].hd
      if (solo) {
        Object.assign(report, await single(sides[0], { ...config, mission, difficulty }, variant.slots, limit.requestedSeconds))
      } else {
        requireTest(selected[0].multiplayer === selected[1].multiplayer, 'Different CO-OP codes.')
        report.coop = selected[0].multiplayer
        const max = Number(options['--missions'] ?? 1)
        if (max > 1) report.previous = []
        let round
        for (let n = 1; n <= max; n++) {
          const { advance, ...outcome } = await paired(sides, config, report.mission,
            report.difficulty, report.slots, limit.requestedFrames, round)
          if (n === max || outcome.decision !== 'NEXT') {
            Object.assign(report, outcome)
            break
          }
          const next = staged.maps.get(outcome.next)
          requireTest(next && advance, 'Missing a verified next mission.')
          for (const side of sides) readEvidence(side, staged, assetReport, report.mission)
          report.previous.push({ mission: report.mission, difficulty: report.difficulty,
            slots: report.slots, ...outcome, players: structuredClone(report.players) })
          for (const side of sides) side.resetMission()
          round = advance
          report.mission = outcome.next
          if (!next[report.difficulty]) report.difficulty = 'regular'
          report.slots = next[report.difficulty].slots
          report.warnings = next[report.difficulty].warnings
        }
      }
      completed = true
    } finally {
      const closed = await Promise.allSettled(sides.map(s => s.close()))
      if (closed.some(c => c.status === 'rejected')) report.cleanupWarning = 'A launcher stopped unexpectedly.'
      // A failed script can stop the launcher before a result. Collect
      // available evidence from each side without hiding the original error.
      let issue
      for (const side of sides) {
        try { readEvidence(side, staged, assetReport, report.mission) }
        catch (error) { issue ??= error }
      }
      if (completed && issue) throw issue
    }
    result = { ok: true, ...report }
  } catch (error) {
    const failure = report.players.find(p => p.script?.stoppedAt !== undefined)
    if (failure) {
      const at = failure.script.stoppedAt
      result = { ok: false, ...report, error: 'Mod script stopped on ' + failure.role +
        ' at frame ' + at + '. ' + (failure.script.error ?? 'Rehearse through this frame with the same inputs.') }
    } else result = { ok: false, ...report, error: error.message }
  } finally {
    // On Windows another process can briefly hold the game log open
    // after exit. A cleanup error must not replace the actual game result.
    try { await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 }) }
    catch (error) {
      if (!result) throw error
      result.cleanupWarning = [result.cleanupWarning,
        'Could not remove temporary playtest folder (' + error.code + ').'].filter(Boolean).join(' ')
    }
  }
  return result
}
