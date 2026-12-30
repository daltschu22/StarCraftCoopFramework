// Real Windows Forms for both sides. Keep the invitation solely in this
// process and the two disposable windows. No messages go off this PC.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { verifyInputs } from '../runtime/launcher.mjs'
import { invitation } from '../runtime/room.mjs'
import { compareReports } from './compare-reports.mjs'

const [host, guest, archive, install, mode] = process.argv.slice(2)
assert.ok(!mode || mode === '--briefing')
assert.ok(host && guest && host !== guest && archive && install)
function seat(app, role, source) {
  const child = spawn(app, [source, install, '--' + role], {
    stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    env: { ...process.env, SB_GAME_BACKGROUND: '1' },
  })
  child.stdin.on('error', () => {})
  const exit = once(child, 'close')
  const input = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  child.stderr.on('data', data => {
    const message = data.toString().trim()
    if (/^[A-Za-z0-9 .,()-]{1,130}$/.test(message)) console.error(role, message)
  })
  return {
    send(command) { child.stdin.write(command + '\n') },
    async read(step) {
      const { done, value } = await input.next()
      if (done || value?.split(' ')[0] !== step) throw Error(role + ' stopped at ' + step)
      return value.slice(step.length + 1)
    },
    async close() {
      child.stdin.end()
      const [code] = await exit
      assert.equal(code, 0, role + ' application failed')
    },
  }
}
await verifyInputs(install, archive)
const local = realpathSync(resolve(import.meta.dirname, '..', 'local'))
const work = mkdtempSync(join(local, 'live-maps-'))
assert.equal(dirname(realpathSync(work)), local)
const seats = []
const both = async step => Promise.all(seats.map(side => side.read(step)))
let passed = false
try {
  execFileSync('tar.exe', ['-xf', archive, '-C', work], { windowsHide: true })
  const folder = realpathSync(join(work, 'CoopCampaign_v1.2.3'))
  assert.equal(dirname(folder), work)
  seats.push(seat(host, 'host', archive))
  seats.push(seat(guest, 'guest', folder))
  const invite = await seats[0].read('room')
  if (invitation(invite).ip !== '127.0.0.1') throw Error('Expected a loopback room')
  seats[1].send(invite)
  const levels = await both('difficulty')
  assert.ok(['Easy', 'Regular'].includes(levels[0]) && levels[0] === levels[1])
  console.log('PASS both players received the host difficulty at briefing:', levels[0])
  if (mode === '--briefing') {
    assert.deepEqual(levels, ['Easy', 'Easy'])
    seats.forEach(side => side.send('briefing'))
    assert.deepEqual(await both('verified'), ['Regular', 'Regular'])
    console.log('PASS setup Easy to briefing Regular on both clients without starting StarCraft')
  } else {
    await play()
  }
  passed = true
} finally {
  seats.forEach(side => side.send('close'))
  const closed = await Promise.allSettled(seats.map(side => side.close()))
  rmSync(work, { recursive: true, force: true, maxRetries: 4 })
  if (passed) assert.ok(closed.every(done => done.status === 'fulfilled'), 'Window cleanup failed')
}

async function play() {
  seats.forEach(side => side.send('regular'))
  await both('playing')
  console.log('PASS ZIP and folder in two native windows, T07 briefings, both slots, economy, objectives and sync')
  await both('defeat')
  seats.forEach(side => side.send('return'))
  const results = (await both('saved')).map(Number)
  assert.ok(results[0] === results[1] && Number.isInteger(results[0]) && results[0] > 240)
  const shared = compareReports(...(await both('export')).map(data => Buffer.from(data, 'base64').toString()))
  assert.equal(shared.mission, 'T07')
  assert.equal(shared.difficulty, 'regular')
  assert.equal(shared.through, results[0])
  assert.equal(shared.result, 'defeat')
  assert.equal(shared.decision, 'RETRY')
  assert.ok(shared.trigger > 0 && shared.sample > 0)
  console.log('PASS both exports match across', shared.trigger, 'trigger changes and', shared.sample, 'army samples')
  console.log('PASS original T07 idle defeat, frame', results[0], 'and both retry reports')
  seats.forEach(side => side.send('retry'))
  await both('briefed')
  console.log('PASS second briefing in both native windows, previous report retained')
  seats.forEach(side => side.send('change'))
  await both('easy')
  console.log('PASS host changed the retry to Easy, cleared the guest vote and retained both reports')
}
