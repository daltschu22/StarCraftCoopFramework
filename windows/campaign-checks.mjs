// Verify mission-owned changes independently of step completion. A few
// preserved records never expose a finished cursor, so the driver also
// checks their consequences inside the game.
import assert from 'node:assert/strict'

export function campaignChecks(id, path, entries, states, bothAt) {
  const changed = (n, cursor = 1, role) => {
    const hit = entries.find(t => Number(t.row.record) === n && t.action >= cursor &&
      (role === undefined || t.role === role))
    assert.ok(hit, id + ' missing record ' + n + ' at cursor ' + cursor)
    return hit.frame
  }
  const completed = (...ns) => ns.map(n => changed(n, 64))
  const ordered = (sequence, finished = false) => {
    let last = -1
    for (const n of sequence) {
      const frame = changed(n, finished ? 64 : 1)
      assert.ok(frame >= last, id + ' record out of sequence at ' + n)
      last = frame
    }
  }
  const saved = states.filter(s => s.frame > 0)
  const loss = path === 'loss'
  if (id === 'T05') {
    for (const n of [3, 5, 6, 12]) bothAt(n, 64)
    ordered([5, 4, 6, 2, 12])
    assert.ok(saved.some(s => s.players?.every(p => p.bases && p.workers >= 2)), 'Missing transferred bases')
  }
  if (id === 'T06') {
    for (const n of [1, 4, 12]) bothAt(n, 64)
    bothAt(3, 10)
    assert.ok(changed(3) >= 75 * 16, 'Evacuation started with one dropship')
  }
  if (id === 'T08') {
    bothAt(5, 64)
    completed(24, 26)
    bothAt(2, 9)
    assert.ok(changed(2) >= 204 * 16, 'Early landing victory')
  }
  if (id === 'T09') {
    bothAt(3, 64)
    bothAt(1, 10)
    assert.ok(changed(1) >= 115 * 16 && !entries.some(t => t.row.record === '6'),
      'Wrong target group or allied base lost')
  }
  if (id === 'T10') {
    bothAt(3, 64)
    assert.ok(states.at(-1).frame >= 1260 * 16, 'The later AI orders were skipped')
  }
  if (id === 'Z04') {
    completed(2, 8)
    assert.ok(saved.some(s => s.timer === 600), 'Missing original chrysalis clock')
    if (loss) bothAt(7, 1)
    else {
      bothAt(3, 64)
      completed(4, 9)
      changed(5)
      changed(10)
    }
  }
  if (id === 'Z05') {
    for (const n of [2, 4, 5, 10, path === 'doors' ? 35 : 36]) bothAt(n, 64)
    completed(33)
    assert.ok(!entries.some(t => Number(t.row.record) === (path === 'doors' ? 36 : 35)),
      'Both alternative door scripts fired')
    if (path === 'doors') bothAt(26, 64)
    bothAt(6, 1)
  }
  if (id === 'Z08') {
    changed(12, 64, 0)
    const expected = { west: 14, east: 15, south: 16, intercept: 23 }[path]
    bothAt(expected, 1)
    assert.ok(!entries.some(t => [1, 2, 14, 15, 16, 23].includes(Number(t.row.record)) &&
      Number(t.row.record) !== expected), 'Unexpected second ending in Z08')
  }
  if (id === 'P01') {
    for (const n of [2, 4, 7, 8]) bothAt(n, 64)
    ordered([2, 4, 7, 8, 5])
    bothAt(5, 1)
  }
  if (id === 'BP01') {
    if (path === 'allies') {
      bothAt(87, 64)
      assert.ok(changed(87, 64) < changed(97, 64), 'Outpost did not precede the gate')
    }
    changed(97, 64, 0)
    bothAt(101, 1)
    // The first instruction is a five-second Wait. The terminal result
    // can release the trigger before its next cursor is recorded.
    for (const role of [0, 1]) {
      const end = entries.find(t => t.role === role && t.row.record === '104' &&
        !(t.prior & 8) && (t.flags & 1))
      assert.ok(end && end.frame >= changed(101, 64, role) &&
        states.at(-1).frame >= end.frame + 5 * 16, 'Evacuation wait missing or ended early')
    }
  }
  if (id === 'BP02') {
    const first = changed(23, 64, 0)
    const second = changed(40, 64, 1)
    assert.ok(changed(24, 64, 0) > first && changed(41, 64, 1) > second, 'Missing second objectives')
    bothAt(34, 64)
    assert.ok(changed(18, 1, 0) > first && changed(3, 1, 1) > second, 'Missing gate encounters')
  }
  if (id === 'BP04') {
    completed(9, 11, 12, 8, 14, 18, 21)
    if (!loss) {
      bothAt(23, 64)
      bothAt(24, 1)
    }
  }
  if (id === 'BP07') {
    bothAt(3, 64)
    ordered([7, 9, 13, 15, 16, 22, 26, 27])
  }
  if (id === 'BT02') {
    const boarding = [8, 9, 10, 44, 45, 46, 47, 67, 68, 69, 70, 71, 72, 78, 79, 80, 81, 82]
    const seen = entries.filter(t => t.role === 1 && boarding.includes(Number(t.row.record)) && t.action === 64)
    assert.deepEqual(seen.map(t => Number(t.row.record)), boarding, 'A pilot missed or repeated a ship')
    ordered([13, 17, 49, 50, 51, 56, 61, 63, 64, 65, 66])
    completed(63, 100)
    changed(101)
    const timer = saved.find(s => s.timer === 60)
    assert.ok(timer && changed(64) - timer.frame >= 59 * 16, 'Incomplete regrouping clock')
    assert.ok(saved.some(s => s.players?.every(p => p.mobile === 9)), 'Missing even fleet split')
  }
  if (id === 'BT03') {
    bothAt(19, 64)
    changed(4, 64)
    if (!loss) {
      bothAt(27)
      bothAt(21, 64)
      bothAt(24, 2)
    }
  }
  if (id === 'BT05a' || id === 'BT05b') {
    const [first, second, winFirst, winSecond] = id === 'BT05a' ? [60, 49, 61, 52] : [33, 30, 34, 32]
    const start = changed(first, 1, 0)
    changed(second, 1, 1)
    const end = completed(first, second)
    assert.ok(end.every(f => f > start + 100 * 16), 'Skipped escape scene')
    changed(winFirst, 1, 0)
    changed(winSecond, 1, 1)
  }
  if (id === 'BT06') {
    completed(31, 32, 33, 34, 35, 50, 70, 71, 72, 73, 74, 75)
    const armed = changed(23, 64)
    if (path === 'stranded') {
      // A single commander can arm the shared switch. Instant defeat
      // frees the trigger list before the next cursor sample.
      assert.ok(armed >= 155 * 16 && armed < 158 * 16, 'Original defeat missed the Force 4 building')
    } else {
      bothAt(23, 64)
      assert.ok(armed >= 15 * 16 && armed <= 25 * 16, 'Defeat rule missed the landing')
    }
    if (loss || path === 'stranded') {
      const earliest = (loss ? 115 : 155) * 16
      const final = saved.at(-1)
      assert.ok(final.frame >= earliest && final.frame < earliest + 5 * 16 &&
        final.state.result.every(code => code === 2), 'Both players must lose on the first active check')
    } else {
      completed(7, 25)
      changed(8)
      changed(26)
    }
  }
  if (id === 'BT08') {
    for (const [record, active] of [[29, path === 'cleared'], [30, path !== 'medics']]) {
      if (active) bothAt(record, 64)
      else assert.ok(!entries.some(t => Number(t.row.record) === record), 'Unexpected surrender announcement')
    }
    ordered([32, 33, 34, 35, 36, 44, 46, 47, 48, 49, 52, 53])
    completed(44, 63, 46, 64, 49, 66, 53)
    // Record 75 starts with a three-second Wait. The following instant
    // victory frees the list before the new cursor can be observed.
    const end = saved.at(-1)
    for (const role of [0, 1]) {
      const wait = entries.find(t => t.role === role && t.row.record === '75' &&
        !(t.prior & 8) && (t.flags & 1))
      assert.ok(wait && wait.frame >= changed(53, 64) && end.frame >= wait.frame + 3 * 16 &&
        end.state.result[role] === 3, 'Missing BT08 evacuation or victory after the wait')
    }
  }
  if (id === 'BZ01') {
    if (loss) {
      completed(12)
      bothAt(77, 1)
      assert.ok(!entries.some(t => t.row.record === '78'), 'Lost the squad instead of the hive')
    } else ordered([12, 22, 28, 36, 47, 59, 65, 67], true)
  }
  if (id === 'BZ05') {
    bothAt(5, 64)
    bothAt(11, 64)
    assert.ok(saved.some(s => s.timer === 180), 'Missing enemy arrival clock')
    if (!loss) ordered([17, 6, 7, 8])
  }
  if (id === 'BZ06') {
    bothAt(34, 64)
    bothAt(35, 64)
    for (const role of [0, 1]) {
      const updates = entries.filter(t => t.role === role && t.action === 64 &&
        Number(t.row.record) >= 43 && Number(t.row.record) <= 73)
      assert.deepEqual(updates.map(t => 73 - Number(t.row.record)),
        Array.from({ length: 31 }, (_, i) => 30 - i), 'Missing or repeated target count')
    }
    bothAt(2, 1)
  }
  if (id === 'BZ08') {
    ordered([21, 22, 24, 25, 26, 31])
    completed(28, 30)
  }
  if (id === 'BZbonus') {
    completed(24, 25, 31)
    if (loss) bothAt(3)
    else {
      for (const n of [7, 8, 9]) bothAt(n, 64)
      bothAt(10, 1)
    }
  }
}
