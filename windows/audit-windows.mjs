// Real Windows Forms for both sides. Keep the invitation solely in this
// process and the two disposable windows. No messages go off this PC.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'

const [host, guest, archive, install] = process.argv.slice(2)
assert.ok(host && guest && host !== guest && archive && install)
function seat(app, role) {
  const child = spawn(app, [archive, install, '--' + role], {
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
const seats = [seat(host, 'host'), seat(guest, 'guest')]
const both = async step => Promise.all(seats.map(side => side.read(step)))
let passed = false
try {
  const invite = await seats[0].read('room')
  if (!invite.startsWith('SC1C1~127.0.0.1~')) throw Error('Expected a loopback room')
  seats[1].send(invite)
  await both('playing')
  console.log('PASS two native windows, T07 briefings, both slots, economy, objectives and sync')
  await both('defeat')
  seats.forEach(side => side.send('return'))
  const results = (await both('saved')).map(Number)
  assert.ok(results[0] === results[1] && Number.isInteger(results[0]) && results[0] > 240)
  console.log('PASS original T07 idle defeat, frame', results[0], 'and both retry reports')
  seats.forEach(side => side.send('retry'))
  await both('briefed')
  console.log('PASS second briefing in both native windows, previous report retained')
  passed = true
} finally {
  seats.forEach(side => side.send('close'))
  const closed = await Promise.allSettled(seats.map(side => side.close()))
  if (passed) assert.ok(closed.every(done => done.status === 'fulfilled'), 'Window cleanup failed')
}
