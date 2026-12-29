// Record only fixed event names and known causes. Raw game errors may contain
// addresses, installation paths or relay credentials.
import { appendFileSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'

const causes = {
  UDP_TIMEOUT: 'The game relay did not answer in time. Check that both PCs can use UDP on the host’s private network.',
  UDP_BIND: 'This PC could not open a UDP socket for the game. Check the network connection and try again.',
  RELAY_REFUSED: 'The game relay refused the connection. Open a fresh room and send a new invitation.',
  RELAY_CERT: 'The game could not verify the relay certificate. Check both PCs’ clocks and reopen the room.',
  RELAY_AUTH: 'The game could not finish signing in to the relay. Reopen the room with a new invitation.',
  RELAY_CONNECT: 'The room connected, but StarCraft could not reach the game relay. Check UDP on the host’s LAN or VPN.',
  RELAY_SETUP: 'StarCraft could not configure the private game connection. Check that both PCs have the same launcher.',
  RELAY_STOPPED: 'The private game relay stopped. Have the host open a new room.',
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
  VERSION: 'Different co-op versions or campaign packs. Check that both players selected the same campaign and have matching CO-OP codes.',
  PLAYER_PAIR: 'This save belongs to another pair of players.',
  MAP_MISMATCH: 'Different maps, difficulty, briefings or player slots.',
}

export function problem(code) {
  if (!Object.hasOwn(causes, code)) code = 'ROOM_CLOSED'
  return Object.assign(Error(causes[code]), { code })
}

export function setupFailure(extra) {
  const reason = typeof extra === 'string' ? extra : ''
  for (const [pattern, code] of [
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

const events = new Set(['host', 'join', 'hosting', 'connected', 'checking', 'checked', 'loading',
  'briefing', 'changing', 'difficulty', 'ready', 'relay', 'starting', 'process', 'gameSocket',
  'gameNetwork', 'gameStart', 'slots', 'playing', 'result', 'verifying', 'complete', 'departed',
  'leave', 'failure', 'closed'])

export function connectionLog(profile, version) {
  const file = join(profile, 'connection.log')
  const app = /^[a-f0-9]{64}$/.test(version) ? version.slice(0, 10) : 'unknown'
  let role = 'setup'
  return (event, data = {}) => {
    if (!events.has(event)) return
    if (event === 'host' || event === 'join') role = event === 'host' ? 'host' : 'guest'
    let detail = ''
    if (event === 'failure') {
      const code = Object.hasOwn(causes, data.code) ? data.code : 'OTHER'
      detail = ' ' + (data.peer ? 'peer ' : '') + code + ' ' + (causes[code] ?? '')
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
}
