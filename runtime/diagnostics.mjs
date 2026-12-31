// Record only fixed event names and known causes. Raw game errors may contain
// addresses, installation paths or relay credentials.
import { appendFileSync, closeSync, fstatSync, openSync, readSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

const causes = {
  MAP_REGIONS: 'This map reached the 5,000 pathing region limit while loading. Simplify scattered obstacles or narrow terrain boundaries and try again.',
  LARGE_MAP_INIT: 'StarCraft could not initialize this large map. Check its terrain and starting positions.',
  SCRIPT_HIT_LIMIT: 'More than 512 weapon impacts occurred in one frame. The mod script stopped when it tried to read the hit list. Check the game log for the frame and source line.',
  SCRIPT_ERROR: 'The mod script stopped. Use the Script Kit to check the game log for the source line and frame.',
  MOD_ASSETS: 'StarCraft could not verify the mod assets. Reopen the pack with a compatible launcher.',
  UDP_TIMEOUT: 'The game relay did not answer in time. Check that both PCs can use UDP on the host’s private network.',
  UDP_BIND: 'This PC could not open a UDP socket for the game. Check the network connection and try again.',
  RELAY_REFUSED: 'The game relay refused the connection. Open a fresh room and send a new invitation.',
  RELAY_CERT: 'The game could not verify the relay certificate. Check both PCs’ clocks and reopen the room.',
  RELAY_AUTH: 'The game could not finish signing in to the relay. Reopen the room with a new invitation.',
  RELAY_CONNECT: 'The room connected, but StarCraft could not reach the game relay. Check UDP on the host’s LAN or VPN.',
  RELAY_SETUP: 'StarCraft could not configure the private game connection. Check that both PCs have the same launcher.',
  RELAY_STOPPED: 'The private game relay stopped. Have the host open a new room.',
  HOST_RELAY: 'The host could not reach its own game relay. Check the host’s network and reopen the room.',
  ROOM_RELAY: 'The game relay did not answer through the private room. Check both connection logs and reopen the room.',
  NETWORK_TIMEOUT: 'The other launcher did not finish checking the game connection. Reopen the room on both PCs.',
  GRAPHICS: 'StarCraft lost the graphics device while loading. Restart StarCraft and check the display settings.',
  ROSTER: 'StarCraft could not assign the two players to the mission slots.',
  LOBBY: 'StarCraft could not create the game lobby. Check the selected map on both PCs.',
  GAME_SETUP: 'StarCraft could not initialize this mission. Check the connection log on both PCs.',
  GAME_TIMEOUT: 'StarCraft took too long to start the match. Check the last step in both connection logs.',
  GAME_EXIT: 'StarCraft exited before the result could be verified.',
  ROOM_CLOSED: 'Room closed. Compare the connection logs on both PCs. The host can resume the saved mission.',
  ROOM_TIMEOUT: 'The other launcher did not reply. Check that both players still have the room open.',
  ROOM_UNAVAILABLE: 'Room unavailable. Check the private network and invitation.',
  ROOM_REFUSED: 'The host is no longer listening. Ask for a new invitation from an open room.',
  ROOM_REJECTED: 'The host rejected this invitation or the room is full. Ask for a new invitation.',
  ROOM_UNREACHABLE: 'Could not reach the host. Check that you share the host’s private LAN or VPN.',
  INVITE: 'Paste the entire invitation from your friend.',
  OLD_INVITE: 'This invitation came from an older launcher. Update both PCs to the same release, then ask the host for a new invitation.',
  ROOM_CERT: 'This invitation does not match the open room. Ask the host to copy a new invitation.',
  VERSION: 'Different co-op versions or campaign packs. Check that both players selected the same campaign and have matching CO-OP codes.',
  PLAYER_PAIR: 'This save belongs to another pair of players.',
  MAP_MISMATCH: 'Different maps, difficulty, briefings or player slots.',
  PROFILE: 'Use two separate player profiles. Each PC needs its own local save folder.',
  ROOM_LOST: 'The room closed during sign-in. Check the host’s APP and CO-OP codes, then create a fresh invitation.',
  LOCAL_FILES: 'A game or campaign file check failed. Run Check files on both PCs.',
}

export function problem(code) {
  if (!Object.hasOwn(causes, code)) code = 'ROOM_CLOSED'
  return Object.assign(Error(causes[code]), { code })
}

export function setupFailure(extra) {
  const reason = typeof extra === 'string' ? extra : ''
  for (const [pattern, code] of [
    [/^The mod script failed\. HIT_LIMIT$/, 'SCRIPT_HIT_LIMIT'],
    [/^The mod script failed\./i, 'SCRIPT_ERROR'],
    [/scenario asset snapshot/i, 'MOD_ASSETS'],
    [/graphics device/i, 'GRAPHICS'], [/binding the client UDP|os error 10048/i, 'UDP_BIND'],
    [/certificate|unknownissuer|certnotvalid/i, 'RELAY_CERT'],
    [/timed out|timeout|os error 10060/i, 'UDP_TIMEOUT'],
    [/relay refused|connection refused/i, 'RELAY_REFUSED'],
    [/handshake|authorization/i, 'RELAY_AUTH'],
    [/relay could not be dialed|QUIC connection/i, 'RELAY_CONNECT'],
    [/slot|roster|player name/i, 'ROSTER'], [/BW error|game type/i, 'LOBBY'],
    [/netcode v2/i, 'RELAY_SETUP'],
  ]) if (pattern.test(reason)) return problem(code)
  return problem('GAME_SETUP')
}

// The native log also contains settings, chat, paths and machine details.
// Keep recognized milestones and the origin of errors without copying payloads.
const gameSteps = [
  [/^\[SESSION_START\]/, 'client initialized'],
  [/^Found all necessary BW data/, 'game data found'],
  [/^Netcode v2 turn hooks installed/, 'multiplayer initialized'],
  [/^Connected to Shieldbattery app/, 'launcher connected'],
  [/^Received netcode v2 setup/, 'relay configured'],
  [/^Netcode v2 session established/, 'relay connected'],
  [/^Waiting for the session-start directive/, 'waiting for players'],
  [/^Game play task ended/, 'match ended'],
  [/^Async thread end/, 'client stopped'],
]

function gameHistory(file) {
  const fd = openSync(file, 'r')
  const messages = []
  try {
    // Bound work even after a multi-hour game. Sample the start and end.
    const chunk = Buffer.alloc(128 * 1024)
    const size = fstatSync(fd).size
    const offsets = [0]
    if (size > chunk.length) offsets.push(Math.max(chunk.length, size - chunk.length))
    for (const offset of offsets) {
      const n = readSync(fd, chunk, 0, chunk.length, offset)
      for (const line of chunk.toString('utf8', 0, n).split(/\r?\n/)) {
        const parsed = /^\[(\d{4}-\d\d-\d\d)\]\[(\d\d:\d\d:\d\d\.\d{3})\]\[([^\]]{1,120}):(\d{1,6})\]\[(DEBUG|INFO|WARN|ERROR)\] (.*)$/.exec(line)
        if (!parsed) continue
        const [, day, time, source, number, level, text] = parsed
        let event = gameSteps.find(([pattern]) => pattern.test(text))?.[1]
        if (/^Failed to init game|^netcode v2 (?:dial .* failed|link failed)|graphics device was lost/i.test(text)) {
          event = setupFailure(text).code
        } else if (!event && level === 'ERROR') event = 'client error'
        if (!event) continue
        const module = /^(?:src[\\/])?(?:netcode_v2[\\/])?(game_state|app_socket|session|credentials|lib|mod)\.rs$/.exec(source)
        const origin = module ? ' ' + module[1] + '.rs:' + number : ''
        const os = /os error (\d{1,5})\b/i.exec(text)
        messages.push(day + 'T' + time + 'Z game ' + event + origin + (os ? ' Windows ' + os[1] : ''))
      }
    }
  } finally { closeSync(fd) }
  return messages.slice(-40)
}

const events = new Set(['opened', 'host', 'join', 'hosting', 'connected', 'network', 'verified', 'checking', 'checked', 'loading',
  'briefing', 'changing', 'difficulty', 'ready', 'relay', 'starting', 'process', 'gameSocket',
  'gameNetwork', 'gameStart', 'slots', 'playing', 'result', 'verifying', 'complete', 'departed',
  'solo', 'assets', 'leave', 'failure', 'closed'])

export function connectionLog(profile, version) {
  const file = join(profile, 'connection.log')
  const app = /^[a-f0-9]{64}$/.test(version) ? version.slice(0, 10) : 'unknown'
  let role = 'setup'
  const log = (event, data = {}) => {
    if (!events.has(event)) return
    if (event === 'host' || event === 'join') role = event === 'host' ? 'host' : 'guest'
    if (event === 'solo') role = 'solo'
    let detail = ''
    if (event === 'failure') {
      const code = Object.hasOwn(causes, data.code) ? data.code : 'OTHER'
      detail = ' ' + (data.peer ? 'peer ' : '') + code + ' ' + (causes[code] ?? '')
    } else if (event === 'network' || event === 'verified') {
      detail = (data.start ? ' before launch' : ' before briefing') + (data.room ? ' via room' : ' direct UDP')
    } else if (event === 'ready') {
      detail = ' local=' + Boolean(data.local) + ' partner=' + Boolean(data.peer)
    } else if (event === 'loading' && /^[A-Z]{1,2}\d{2,4}[a-z]?$/.test(data.id)) {
      detail = ' ' + data.id
    }
    try {
      if (statSync(file, { throwIfNoEntry: false })?.size >= 256 * 1024) {
        renameSync(file, join(profile, 'connection.previous.log'))
      }
      appendFileSync(file, new Date().toISOString() + ' ' + app + ' ' + role + ' ' + event + detail + '\r\n')
    } catch { /* A locked log must never interrupt play. */ }
    if (event === 'leave') role = 'setup'
  }
  log.capture = folder => {
    try {
      const lines = gameHistory(join(folder, 'logs', 'coop.0.log'))
      if (lines.length) appendFileSync(file, lines.map(line => line.replace(' game ', ' ' + app + ' ' + role + ' game ')).join('\r\n') + '\r\n')
    } catch { /* The game can fail before creating a native log. */ }
  }
  return log
}
