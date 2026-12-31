import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { connectionLog, problem, setupFailure } from '../runtime/diagnostics.mjs'
import { withGameLogs } from '../runtime/launcher.mjs'
import { Session } from '../runtime/session.mjs'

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
  const overflow = setupFailure('The mod script failed. HIT_LIMIT')
  assert.equal(overflow.code, 'SCRIPT_HIT_LIMIT')
  assert.match(overflow.message, /512 weapon impacts/)
  for (const [extra, code] of [
    ['The mod script failed. Check the game log.', 'SCRIPT_ERROR'],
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

test('room cleanup preserves full game and launcher errors locally across attempts', async t => {
  const profile = mkdtempSync(join(tmpdir(), 'coop-private-'))
  t.after(() => rmSync(profile, { recursive: true, force: true }))
  const version = 'a'.repeat(64)
  const summary = connectionLog(profile, version)
  const native = '[2026-12-30][00:55:46.452][src\\game_state.rs:975][ERROR] Error on running game: private detail\r\n'
  const folders = []
  for (const role of [0, 1]) {
    const staging = mkdtempSync(join(profile, 'mission-'))
    const options = withGameLogs({
      store: {}, multiplayer: version, emit: summary,
      async launch({ folder }) {
        folders.push(folder)
        assert.notEqual(folder, staging)
        mkdirSync(join(folder, 'logs'))
        writeFileSync(join(folder, 'logs', 'coop.0.log'), native)
        writeFileSync(join(folder, 'logs', 'coop.1.log'), 'earlier bytes')
        writeFileSync(join(folder, 'settings.json'), '{}')
        writeFileSync(join(folder, 'logs', 'latest_crash.dmp'), 'fixture')
        if (!role) throw Error('Unclassified launcher detail')
      },
    }, profile, version, summary)
    const session = new Session(options)
    session.folder = staging
    session.game = 'test'
    const job = session.launch({ role, id: 'C01', folder: staging, loaded: { difficulty: 'regular' } })
    if (role) await job
    else {
      await assert.rejects(job, /Unclassified launcher detail/)
      session.emit('failure', { message: 'Local diagnostic detail' })
    }
    session.release()
    assert.ok(!existsSync(staging))
    const dir = folders[role]
    assert.equal(readFileSync(join(dir, 'logs', 'coop.0.log'), 'utf8'), native)
    assert.equal(readFileSync(join(dir, 'logs', 'coop.1.log'), 'utf8'), 'earlier bytes')
    assert.ok(!existsSync(join(dir, 'settings.json')))
    assert.ok(!existsSync(join(dir, 'logs', 'latest_crash.dmp')))
  }
  assert.equal(readdirSync(join(profile, 'GameLogs')).length, 2)
  const detail = readFileSync(join(folders[0], 'launcher.log'), 'utf8')
  assert.match(detail, /Unclassified launcher detail/)
  assert.match(detail, /Local diagnostic detail/)
  const data = readFileSync(join(profile, 'connection.log'), 'utf8')
  assert.match(data, /client error game_state.rs:975/)
  assert.doesNotMatch(data, /private detail|diagnostic detail|launcher detail/)
})
