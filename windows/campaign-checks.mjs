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
  if (id === 'BP01') {
    changed(97, 64, 0)
    bothAt(101, 1)
    bothAt(104, 1)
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
    completed(23, 31, 32, 33, 34, 35, 50, 70, 71, 72, 73, 74, 75)
    if (!loss) {
      completed(7, 25)
      changed(8)
      changed(26)
    }
  }
  if (id === 'BT08') {
    ordered([32, 33, 34, 35, 36, 44, 46, 47, 48, 49, 52, 53, 75])
    completed(63)
  }
  if (id === 'BZ01') {
    if (loss) bothAt(77, 1)
    else ordered([12, 22, 28, 36, 47, 59, 65, 67], true)
  }
  if (id === 'BZ05') {
    bothAt(5, 64)
    bothAt(11, 64)
    assert.ok(saved.some(s => s.timer === 180), 'Missing enemy arrival clock')
    if (!loss) ordered([17, 6, 7, 8])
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
