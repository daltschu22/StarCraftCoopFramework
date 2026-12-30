import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { connectionLog, problem, setupFailure } from '../runtime/diagnostics.mjs'

test('preserve startup causes, never user or network data', t => {
  const folder = mkdtempSync(join(tmpdir(), 'coop-log-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const log = connectionLog(folder, 'a'.repeat(64))
  const secret = 'SC1C1~10.0.0.1~secret'
  log('join', { invite: secret })
  log('loading', { id: 'BP01' })
  log('gameSocket')
  mkdirSync(join(folder, 'logs'))
  const prefix = '[2026-12-29][22:02:55.005][src\\game_state.rs:944][ERROR] '
  writeFileSync(join(folder, 'logs', 'coop.0.log'), [
    prefix + 'Failed to init game: netcode v2 relay could not be dialed: os error 10060 ' + secret,
    prefix + 'Netcode v2 session established',
    prefix + secret, secret,
  ].join('\r\n'))
  log.capture(folder)
  log(secret)
  for (const [extra, code] of [
    ['netcode v2 relay could not be dialed: dial timed out', 'UDP_TIMEOUT'],
    ['binding the client UDP socket failed', 'UDP_BIND'],
    ['The graphics device was lost while loading', 'GRAPHICS'],
    ['BW error', 'LOBBY'], ['other', 'GAME_SETUP'],
  ]) {
    const error = setupFailure(extra + secret)
    assert.equal(error.code, code)
    assert.ok(!error.message.includes(secret))
    log('failure', { code, message: secret })
  }
  assert.equal(problem(secret).code, 'ROOM_CLOSED')
  log('failure', { code: secret })
  const file = join(folder, 'connection.log')
  const data = readFileSync(file, 'utf8')
  assert.doesNotMatch(data, /SC1C1|10\.0\.0\.1|secret/)
  assert.match(data, /guest loading BP01/)
  assert.match(data, /guest game UDP_TIMEOUT game_state\.rs:944 Windows 10060/)
  assert.match(data, /guest game relay connected/)
  assert.match(data, /failure UDP_TIMEOUT/)
  writeFileSync(file, 'a'.repeat(256 * 1024))
  log('closed')
  assert.ok(readFileSync(file).length < 100)
})
