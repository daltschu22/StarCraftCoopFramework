import assert from 'node:assert/strict'
import test from 'node:test'
import { pairedLaunches } from './room-launch.mjs'

test('paired audits isolate startup across the BT04 to BT05a slot change while both games run', async () => {
  const start = pairedLaunches()
  let shared = 'original'
  for (const slots of ['7,8', '4,7']) {
    const events = []
    const finish = Promise.withResolvers()
    const children = [0, 1].map(role => start(async ({ notify }) => {
      const previous = shared
      shared = slots
      events.push(['start', role, previous])
      await Promise.resolve()
      assert.equal(shared, slots)
      shared = previous
      notify('process', { role })
      return finish.promise
    }, { notify(type, data) {
      events.push([type, data.role, shared])
      if (data.role === 1) finish.resolve('both ready')
    } }))
    assert.deepEqual(await Promise.all(children), ['both ready', 'both ready'])
    assert.deepEqual(events, [
      ['start', 0, 'original'], ['process', 0, 'original'],
      ['start', 1, 'original'], ['process', 1, 'original'],
    ])
    assert.equal(shared, 'original')
  }
})

test('a failed launch releases the next local audit client', async () => {
  const start = pairedLaunches()
  const first = start(async () => { throw Error('cancelled') }, {})
  const second = start(async () => 'next', {})
  await assert.rejects(first, /cancelled/)
  assert.equal(await second, 'next')
})
