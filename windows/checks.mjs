// These are live acceptance criteria. No mocks and no saved campaign writes.
import { bridge, compareThrough, decide, maps, outcome } from './results.mjs'
import { campaignChecks } from './campaign-checks.mjs'

function requireThat(condition, message) {
  if (!condition) throw Error(message)
}

// The full defenses should advance with the game's elapsed clock. A long
// run by itself wouldn't catch a jump, pause or missed wave. BP08 starts
// the timer on each commander's turn during the opening transmission.
function defenseClock(states, entries, duration, events) {
  const first = states.find(s => s.timer === duration)
  const start = states.findLast(s => s.timer === duration)
  requireThat(first && start.elapsed - first.elapsed < 5, 'Missing or restarted defense clock')
  const samples = states.filter(s => s.frame >= start.frame)
  requireThat(samples.every(s => s.timer === Math.max(0, duration - (s.elapsed - start.elapsed))),
    'Countdown disagreed with elapsed game time')
  const byFrame = new Map(samples.map(s => [s.frame, s]))
  const cues = []
  for (const [number, threshold] of events) {
    const times = [0, 1].map(role => {
      const cue = entries.find(t => t.role === role && Number(t.row.record) === number)
      const sample = byFrame.get(cue?.frame)
      // UMS triggers run in cycles. Allow two game seconds to notice the
      // crossing, including the last cycle when the clock reads zero.
      const delay = sample?.elapsed - start.elapsed - (duration - threshold)
      requireThat(delay >= 0 && delay <= 2, 'Mistimed defense record ' + number + ' on role ' + role)
      return sample.frame
    })
    cues.push([number, threshold, ...times].join('/'))
  }
  return { clock_start: start.frame, clock_samples: samples.length, clock_cues: cues }
}

export function checkRun(id, test, goal, peers) {
  const rows = peers.map(p => p.observations)
  const reports = test && peers.map(p => outcome(id, p.observations, p.result))
  const end = test ? reports[0].frame : goal
  requireThat(Number.isInteger(end) && end >= goal, 'Mission ended before the required samples')
  for (let frame = 0; frame <= end; frame += 240) {
    const [a, b] = peers.map(p => p.checkpoints.get(frame))
    requireThat(a && a === b, 'Missing or mismatched simulation sample at ' + frame)
  }
  const { states, triggers } = compareThrough(id, ...rows, end)
  const latest = states.at(-1).state
  const start = states.find(s => s.frame === 240)
  const entries = triggers.filter(t => t.row)
  const records = events => [...new Set(events.map(t => Number(t.row.record)))].sort((a, b) => a - b)
  const numbers = records(entries)
  const evidence = { id, test: test || 'opening', frame: end, samples: 1 + Math.floor(end / 240),
    records: numbers, changes: entries.length, roles: [0, 1].map(i => entries.filter(t => t.role === i).length),
    force: latest.force[0], allied: latest.allies.every(a => a > 0), vision: latest.vision.every(Boolean),
    objectives: latest.objectives.every(Boolean), centers: latest.centers }
  for (const [role, key] of ['first', 'second'].entries()) {
    const owned = entries.filter(t => t.role === role)
    evidence[key + '_records'] = records(owned)
    evidence[key + '_finished'] = records(owned.filter(t => t.action === 64))
  }
  requireThat(states.every(s => s.state.force[0] === s.state.force[1] && !s.state.drop.some(Boolean)),
    'Different teams or a player drop during the mission')
  if (start?.players) {
    requireThat(start.players.length === 2 && start.minerals.length === 2 && start.gas.length === 2 &&
      start.differentLimits.length === 3, 'Incomplete economy sample')
    for (const key of ['workers', 'bases', 'mobile', 'defenses']) {
      evidence[key] = start.players.map(p => p[key])
    }
    Object.assign(evidence, { minerals: start.minerals, gas: start.gas, limits: start.differentLimits,
      opening_objectives: start.state.objectives })
  }
  requireThat(evidence.allied, 'Missing two-way alliance')
  if (!test || test === 'idle') {
    requireThat(entries.length === triggers.length, 'Unknown trigger on original map')
  }
  if (!test || (id === 'BZ02' && test.startsWith('story-'))) {
    if (!test) requireThat(!latest.result.some(Boolean), 'Unexpected end during opening')
    const units = p => p.workers > 0 || p.mobile > 0
    const samples = states.filter(s => s.players && s.frame % 240 === 0 && s.frame >= 240)
    const joint = samples.find(s => s.players.every(units))
    for (const [i, key] of ['first', 'second'].entries()) {
      evidence[key + '_units_at'] = samples.find(s => units(s.players[i]))?.frame
    }
    if (joint) {
      evidence.joint_frame = joint.frame
      for (const k of ['workers', 'bases', 'mobile']) evidence['joint_' + k] = joint.players.map(p => p[k])
    }
    if (id === 'BZ02' && goal >= 2880) {
      // The second player must take the emitter to the two drones.
      // The separately driven rescue checks joint play after that order.
      requireThat(numbers.includes(40) && evidence.second_units_at && samples.some(s =>
        s.players[1].workers === 1 && s.players[0].workers === 0 && s.players[0].mobile === 0),
        'No initial SCV for P4')
      requireThat(!numbers.includes(70) && !joint, 'A rescue occurred without moving the carrier')
    } else if (goal >= 1920) requireThat(joint, 'No simultaneous worker or troop access by frame ' + goal)
    if (id === 'T08' && goal >= 1920) {
      requireThat(String(evidence.mobile) === '0,0', 'Map revealers counted as troops')
      requireThat(samples.some(s => s.players.every(p => p.workers >= 3 && p.bases && p.mobile >= 5)),
        'Incomplete T08 landing or base transfer')
      requireThat([24, 26].every(n => evidence.records.includes(n)), 'Missing T08 dropship sequence')
    }
  }
  if (!test) {
    const info = bridge.get(id)
    if (info.p4_centers !== '') {
      requireThat(states.some(s => String(s.state.centers) === [info.p4_centers, info.p8_centers].join(',')),
        'Infested Command Centers differ from the chosen variant')
    }
    return evidence
  }
  const decision = decide(id, 1, reports)
  const outcomeCode = decision.kind === 'NEXT' ? decision.next : decision.kind
  const standard = maps.get(id).next === 'end' ? 'END' : maps.get(id).next
  const routeTest = test.replace(/^story-/, '')
  const escaped = id === 'Z08' && ['west', 'east', 'south'].includes(routeTest)
  const expected = escaped ? 'RETRY' : {
    win: standard,
    loss: 'RETRY', idle: 'RETRY', expired: 'RETRY', timeout: 'RETRY', exposed: 'RETRY', meltdown: 'RETRY',
    overrun: 'RETRY', collapse: 'RETRY', fallen: 'RETRY', stranded: 'RETRY', carrier: 'HOLD', stagger: 'HOLD',
    survive: 'T04', 'lose-first': 'RETRY', 'lose-second': 'RETRY',
    labs: 'BT05a', silos: 'BT05b', bonus: 'BZbonus', finale: 'BZ10', demolition: 'BZ04a',
    300: 'BZbonus', 299: 'BZ10', contested: 'BZ04d', both: 'BT05a', 'labs-first': 'BT05a', 'silos-first': 'BT05a',
    'under-fire': 'HOLD', 'late-switch': 'HOLD', overlap: 'HOLD',
  }[routeTest] ?? (peers[0].proofs.length ? standard : /^BZ04[a-u]$/.test(test) ? test : null)
  requireThat(expected && expected === outcomeCode,
    'Expected ' + expected + ', got ' + outcomeCode + ' ' + (decision.reason ?? ''))
  if (maps.get(id).next === 'branch') {
    const choices = entries.filter(t => t.row.destination)
    const marked = choices.filter(t => t.crossed)
    evidence.choices = choices.map(t => [t.role + 1, t.row.record, t.action, t.frame].join('/'))
    evidence.markers = marked.map(t => [t.role + 1, t.row.record, t.frame].join('/'))
    if (!['HOLD', 'RETRY'].includes(expected)) {
      requireThat(marked.every(t => t.row.destination === expected) &&
        new Set(marked.map(t => t.role)).size === 2, 'Missing a joint campaign action')
    }
  }
  const bothAt = (record, action = 0) => {
    const matching = entries.filter(t => Number(t.row.record) === record && t.action >= action)
    requireThat(new Set(matching.map(t => t.role)).size === 2, 'Missing both roles at record ' + record)
  }
  if (test === 'idle') {
    requireThat(!peers.some(peer => peer.proofs.length), 'Unexpected input in idle scenario')
    if (id === 'T07') bothAt(1, 3)
    if (id === 'T03') {
      bothAt(1, 64)
      requireThat(start.timer === 1785 && end > 240 && end < 28800, 'Unexpected defense countdown')
    }
  } else if (peers[0].proofs.length) {
    evidence.steps = []
    let previous = -1
    for (const [name, key] of peers[0].proofs) {
      const match = triggers.find(t => !t.row && t.signature === key && t.role === 0 && t.action === 64)
      // An instantaneous victory frees the entire list before it can be sampled.
      if (!match && name === 'both-ready' && end >= 80 * 16) continue
      requireThat(match && match.frame >= previous, 'Unconfirmed or out-of-order step ' + name)
      previous = match.frame
      evidence.steps.push(name + '@' + previous)
    }
    campaignChecks(id, routeTest, entries, states, bothAt)
    if (['BZ01:hives', 'T05:revolt'].includes(id + ':' + routeTest)) {
      // The final staged fight must not end the game by simply removing
      // all opposition. Verify both sides still play after the last input.
      requireThat(states.some(s => s.frame > previous && s.frame < end &&
        !s.state.result.some(Boolean) && s.players?.every(p => p.mobile > 0 && p.bases > 0)),
      'Missing live combat interval after the last objective input')
    }
    if (routeTest === 'coalition') {
      const info = bridge.get(id)
      const expected = [info.p4_centers, info.p8_centers].join(',')
      requireThat(states.filter(s => s.frame >= 240).every(s => String(s.state.centers) === expected),
        'The inherited Infested Command Centers changed hands')
    }
    // Three shared loss sequences have a switch writer between the two
    // owners' turns. Confirm the writer finished before the loss, then
    // compare every wait and transmission across the two commanders.
    const lossScene = {
      'P08:fallen': [3, 2], 'BT07:meltdown': [165, 166], 'BZbonus:loss': [31, 3],
    }[id + ':' + routeTest]
    if (lossScene) {
      const [writer, reader] = lossScene
      const ready = entries.filter(t => Number(t.row.record) === writer && t.action === 64)
      const paths = [0, 1].map(role => entries.filter(t => t.role === role && Number(t.row.record) === reader)
        .map(t => [t.frame, t.action]))
      requireThat(ready.length && paths[0].length && ready.every(t => t.frame < paths[0][0][0]),
        'Loss started before the enabling sequence completed')
      requireThat(JSON.stringify(paths[0]) === JSON.stringify(paths[1]), 'Loss scene timing differed between commanders')
      evidence.finalCue = paths.map(path => path.at(-1)[0])
    }
    if (id === 'T01') {
      bothAt(3, 64)
      requireThat(numbers.includes(6) && numbers.includes(9), 'Both construction sequences required')
    }
    if (id === 'T02') {
      for (const n of [3, 4, 5, 6, 16]) bothAt(n, 64)
      const entries16 = entries.filter(t => t.row.record === '16')
      requireThat(entries16[0].role === (test.endsWith('second') ? 1 : 0), 'Wrong rescue order')
      requireThat(numbers.includes(10) && numbers.includes(test.endsWith('second') ? 12 : 11),
        'Missing contact at the infested base')
      bothAt(15, 12)
    }
    if (id === 'T03') {
      for (const n of test === 'no-shortcut' ? [1] : [1, 2, 3, 10]) bothAt(n, 64)
      requireThat(!numbers.includes(5), 'Disabled T03 early ending ran unexpectedly')
      bothAt(7, 7)
      requireThat(states.some(s => s.timer === 1800), 'Original timer did not start')
      if (test === 'full-clock') {
        requireThat(end >= 28800, 'Defense ended early')
        Object.assign(evidence, defenseClock(states, entries, 1800, [[2, 600], [3, 300], [10, 60], [7, 0]]))
      }
    }
    if (id === 'T04') for (const n of [4, 6, 7, 8, 10]) bothAt(n, 64)
    if (id === 'Z01') {
      for (const n of [2, 5, 6, 7, 8, 9, 10, 11, 12, 13]) bothAt(n, 64)
      requireThat(latest.objectives.every((o, i) => o && o !== start.state.objectives[i]),
        'Missing new orders after the spawning pool')
    }
    if (id === 'Z02') {
      for (const n of [3, 4, 10]) bothAt(n, 64)
      requireThat(numbers.includes(6) && states.some(s => s.timer === 120), 'Missing original warning')
      if (routeTest === 'recover') {
        requireThat(numbers.includes(8) && !numbers.includes(7), 'Did not cancel loss timer')
        bothAt(2, 2)
      } else {
        requireThat(!numbers.includes(8), 'Loss timer was cancelled')
        bothAt(7, 4)
      }
    }
    if (id === 'Z06') {
      bothAt(3, 64)
      bothAt(8, 64)
      const arrival = entries.find(t => t.row.record === '5' && t.role === 0 && t.action === 64)
      requireThat(arrival, 'Missing the hallucination trigger')
      for (const role of [0, 1]) {
        const scene = entries.filter(t => t.role === role && t.row.record === '6')
        requireThat(scene[0]?.frame === arrival.frame && scene[0].action === 0 &&
          scene.some(t => t.action >= 11 && t.frame > arrival.frame + 160) &&
          scene.some(t => t.action >= 13 && t.frame > previous), 'Incomplete duel and departure')
      }
    }
    if (id === 'P07') {
      bothAt(4, 64)
      if (routeTest === 'fallen') {
        bothAt(1, 1)
        requireThat(!numbers.includes(7) && !numbers.includes(5), 'Retreat after a leader was lost')
      } else {
        bothAt(7, 64)
        bothAt(5, 15)
        const scenes = [0, 1].map(role => entries.filter(t => t.role === role && t.row.record === '5')
          .map(t => [t.frame, t.action]))
        evidence.intro = scenes.map(steps => steps[0][0])
        evidence.finalCue = scenes.map(steps => steps.find(([, cursor]) => cursor === 15)[0])
        requireThat(end > Math.max(...evidence.intro) + 16 * 140, 'Missing the full retreat scene')
        if (routeTest === 'stagger') {
          requireThat(evidence.intro[0] > evidence.intro[1] && evidence.finalCue[0] > evidence.finalCue[1] &&
            String(latest.result) === '2,3', 'Expected P8 to finish ahead of P7 on the original map')
        } else {
          requireThat(String(scenes[0]) === String(scenes[1]), 'Retreat timing differed between commanders')
          const introEnd = entries.find(t => t.row.record === '4' && t.action === 64).frame
          const key = peers[0].proofs.find(([label]) => label === 'last-nexus')[1]
          const lastBase = triggers.find(t => t.signature === key).frame
          requireThat((lastBase < introEnd) === (routeTest === 'early'), 'Wrong introduction overlap')
        }
      }
    }
    if (id === 'P08') {
      bothAt(3, 64)
      requireThat(!numbers.includes(1), 'Lost the wrong leader in P08')
      if (routeTest === 'fallen') {
        bothAt(2, 1)
        requireThat(!numbers.includes(4), 'The council fell before the defeat')
      } else {
        bothAt(4, 33)
        requireThat(!numbers.includes(2) && end > previous + 16 * 90, 'Incomplete council scene')
      }
    }
    if (id === 'P09') {
      const east = routeTest === 'east'
      requireThat(numbers.includes(east ? 7 : 8), 'Unattended cerebrate did not return')
      bothAt(east ? 5 : 6, 64)
      requireThat(end > previous && end - previous <= 62, 'Missing second strike')
    }
    if (id === 'BZ07') {
      const beacons = routeTest === 'beacons' ? [7, 8, 9, 10, 11] : [11, 10, 9, 8, 7]
      for (const [r, sequence] of [beacons, beacons.map(n => n + 8)].entries()) {
        const seen = entries.filter(t => t.role === r && sequence.includes(Number(t.row.record)) && t.action === 64)
        requireThat(String(seen.map(t => t.row.record)) === String(sequence), 'Missing or out-of-order beacons')
      }
      bothAt(13, 64)
      bothAt(14, 4)
      requireThat(states.some(s => s.timer === 5), 'No original detonation timer')
    }
    if (id === 'BZ10') {
      for (const n of [14, 15, 16]) bothAt(n, 1)
      const order = [...new Set(entries.filter(t => [14, 15, 16].includes(Number(t.row.record)))
        .map(t => t.row.record))]
      requireThat(String(order) === (routeTest === 'terran' ? '14,15,16' : '15,16,14'),
        'Enemy production sites fell out of order')
      requireThat(end > previous + 160, 'Victory before final response')
    }
    if (id === 'BP08') {
      for (const n of [9, 10]) requireThat(entries.some(t => Number(t.row.record) === n && t.action === 64),
        'Missing leader at the beacon ' + n)
      bothAt(11, 64)
      requireThat(states.some(s => s.timer === 900), 'Missing original temple clock')
      if (routeTest === 'collapse') {
        requireThat(!numbers.includes(12), 'Evacuation before temple destruction')
      } else {
        for (const n of [19, 20, 21, 22, 23, 24, 28, 12, 29]) bothAt(n, 1)
        const start = states.find(s => s.timer === 900)
        if (routeTest === 'vigil') {
          requireThat(end - start.frame >= 900 * 16, 'Temple defense ended early')
          Object.assign(evidence, defenseClock(states, entries, 900,
            [[20, 750], [21, 600], [22, 450], [23, 300], [24, 120], [28, 60], [12, 0]]))
        }
      }
    }
    if (id === 'P05') {
      bothAt(test.endsWith('first') ? 7 : 8, 64)
      bothAt(4, 64)
      bothAt(5, 1)
    }
    if (id === 'BZ02') {
      for (const n of [36, 39, 40, 41, 45, 70, 71, 72, 74, 77, 78, 80]) {
        requireThat(entries.some(t => Number(t.row.record) === n && t.action === 64),
          'Missing carrier or transfer record ' + n)
      }
      requireThat(states.some(s => s.players.every(p => p.workers >= 1 && p.mobile >= 4)),
        'No joint workforce and army after the rescue')
      requireThat(states.some(s => s.minerals.every(v => v === 850) && s.gas.every(v => v === 200)),
        'Both commanders need their economy')
      if (routeTest === 'overrun') requireThat(!numbers.includes(49), 'Target fell during the loss case')
      else if (['carrier', 'after'].includes(routeTest)) bothAt(49)
      if (routeTest === 'carrier') {
        requireThat(String(latest.result) === '2,3' && peers.map(p => p.dialog).join() === 'defeat,victory',
          'Expected the original split verdict during the rescue')
      }
      if (['together', 'delayed'].includes(routeTest)) {
        requireThat(end > previous && end - previous <= 62, 'Unexpected target resolution time')
        requireThat(states.filter(s => s.frame >= 240).every(s => String(s.state.allies) === '1,1'),
          'Unexpected team status at the objective')
        requireThat(entries.filter(t => t.row.record === '49').every(t => t.signature === '14851751'),
          'Unexpected original wait')
      }
    }
    if (id === 'BZ09') {
      if (routeTest === 'timeout') {
        bothAt(5, 6)
        requireThat(!numbers.includes(22) && !numbers.includes(23), 'Unexpected successful branch')
      } else {
        for (const n of [7, 8, 10, 11, 17, 18, 34, 39, 40]) {
          requireThat(entries.some(t => Number(t.row.record) === n && t.action === 64),
            'Missing rescue sequence at record ' + n)
        }
      }
    }
    if (id === 'BP06') {
      const beacon = ['drone-first', 'revival'].includes(routeTest) ? 11 : 9
      requireThat(String(numbers.filter(n => [9, 10, 11].includes(n))) === String(beacon),
        'Unexpected worker or pickup activated the beacon')
      requireThat(entries.some(t => Number(t.row.record) === beacon && t.action === 64),
        'Incomplete beacon activation')
      bothAt(7, 2)
      if (['remission', 'revival'].includes(routeTest)) {
        const at = n => entries.find(t => t.row.record === String(n))?.frame
        requireThat(at(12) < at(15) && at(15) < at(beacon), 'Missing Overmind remission before pickup')
        bothAt(15)
        if (routeTest === 'revival') {
          bothAt(1)
          requireThat(at(1) > at(15) + 60 * 16 && at(1) < at(beacon),
            'The Overmind must recover after the delay and before crystal pickup')
        } else requireThat(!at(1) && end < at(15) + 60 * 16, 'Missed the remission window')
      }
    }
    if (id === 'BP05') {
      const sectors = [23, 51, 68, 85, 100]
      if (routeTest === 'reverse') sectors.reverse()
      const seen = [...new Set(entries.map(t => Number(t.row.record)).filter(n => sectors.includes(n)))]
      requireThat(String(seen) === String(sectors), 'Sectors were not cleared in the expected order')
      requireThat(numbers.includes(4), 'Missing final sector condition')
      requireThat(start.players.every(p => p.mobile === 8), 'Unexpected BP05 starting squads')
      evidence.reinforcements = []
      for (const [wave, total] of [12, 19, 26, 37].entries()) {
        const grant = entries.find(t => Number(t.row.record) === 30 + wave && t.role === 0 && t.action === 64)
        const escort = entries.find(t => Number(t.row.record) === 104 + wave && t.role === 1 && t.action === 64)
        requireThat(grant && escort, 'Incomplete reinforcement scene ' + (wave + 1))
        const counts = states.find(s => s.frame === grant.frame)?.players.map(p => p.mobile)
        requireThat(counts?.length === 2 && counts.every(n => n === total),
          'Missing units after BP05 reinforcement ' + (wave + 1))
        evidence.reinforcements.push([grant.frame, ...counts].join('/'))
      }
    }
    if (id === 'BT07') {
      for (const n of [6, 8, 9, 44, 46, 85, 88, 106, 133, 153, 154, 155, 162, 163, 164]) bothAt(n, 64)
      requireThat(entries.some(t => t.role === 1 && t.row.record === '165' && t.action === 64) &&
        entries.some(t => t.role === 0 && t.row.record === '210' && t.action === 64),
        'Both roles need the new mission orders')
      requireThat(states.some(s => s.timer >= 890 && s.timer <= 901), 'Missing reactor countdown')
      if (routeTest === 'meltdown') {
        requireThat(!numbers.includes(7) && numbers.includes(166), 'Reactor timer did not expire')
      } else {
        bothAt(179, 64)
        bothAt(198, 64)
        bothAt(7, 2)
        const unlocked = entries.filter(t => t.row.record === '198' && t.action === 64)
        const reactor = entries.find(t => t.row.record === '7')
        requireThat(unlocked.every(t => t.frame < reactor.frame), 'Reactor reached during the unlock scene')
      }
    }
    if (id === 'T07') {
      for (const n of [2, 11]) requireThat(numbers.includes(n), 'Missing commander introduction ' + n)
      requireThat(String(evidence.workers) === '5,4' && String(evidence.minerals) === '170,170',
        'Unexpected worker split or resources')
      bothAt(test === 'exposed' ? 1 : 3, 3)
      if (test === 'exposed') requireThat(!numbers.includes(3), 'Delivery happened in the exposed case')
      if (test === 'covered') requireThat(!numbers.includes(1), 'The protected hero still died')
      if (test === 'story-withdraw') {
        const times = evidence.steps.map(s => Number(s.split('@')[1]))
        requireThat(times.length === 4 && times[1] > times[0] && times[2] > times[1] &&
          times[2] < times[3] && times[3] >= 120 * 16, 'Missing escort or return to base')
        requireThat(!numbers.includes(1) && entries.find(t => t.row.record === '3').frame >= times[3],
          'The hero died or the delivery started before withdrawal')
      }
      if (test === 'delivery' && numbers.includes(1)) {
        const first = n => entries.find(t => Number(t.row.record) === n).frame
        requireThat(first(3) < first(1), 'The loss sequence preceded early delivery')
      }
    }
    if (id === 'P10') {
      requireThat(entries.some(t => t.role === 1 && t.row.record === '1' && t.action === 64),
        'Missing second commander spawn')
      bothAt(2, 64)
      bothAt(6, 10)
      const at = (record, action) => [0, 1].map(r =>
        entries.find(t => t.role === r && Number(t.row.record) === record && t.action === action)?.frame)
      const frames = evidence.intro = at(2, 2)
      const finale = evidence.finalCue = at(6, 10)
      requireThat([...frames, ...finale].every(Number.isInteger), 'Missing P10 transmission timing')
      const during = test === 'overlap' || test === 'shared-start'
      requireThat(at(2, 64).every(frame => during ? previous < frame : previous > frame),
        'Target destruction missed the intended P10 intro timing')
      requireThat(String(evidence.workers) === '4,4' && String(evidence.bases) === '1,1',
        'Missing P10 production base')
      if (test === 'overlap') {
        requireThat(frames[0] !== frames[1] && finale[0] !== finale[1] && String(latest.result) === '2,3',
          'Expected the original split verdict during overlapping transmissions')
      }
      if (test.startsWith('shared-')) {
        requireThat(frames[0] === frames[1], 'Introduction started on different frames')
        requireThat(states.some(s => String(s.state.objectives) === '34,34'), 'Missing shared objective')
      }
      if (test !== 'overlap') requireThat(finale[0] === finale[1], 'Out-of-sync final speech')
    }
    if (id === 'BP03') {
      for (const n of [15, 16, 17, 18, 45]) {
        requireThat(entries.some(t => t.role === 0 && Number(t.row.record) === n && t.action === 64),
          'Missing shuttle delivery ' + n)
      }
      // #28 requires switch 2 clear and sets it during the transfer.
      // It must run exactly once. Both commanders then run the extraction.
      const transfers = entries.filter(t => t.row.record === '28' && t.action === 64)
      requireThat(transfers.length === 1 && transfers[0].role === 0,
        'The joint transfer must run once on the first commander’s turn')
      for (const n of [29, 31, 35]) bothAt(n, 64)
      bothAt(36, 10)
    }
  } else if (id === 'T02') {
    if (test === 'loss') bothAt(7, 4)
    if (test === 'win') bothAt(15, 12)
  }
  if (id === 'BZ03' && test !== 'loss') {
    const threshold = states.find(s => s.minerals[0] + s.minerals[1] >= 20000)
    const below = states.find(s => s.minerals[0] + s.minerals[1] === 19999)
    requireThat(below && threshold && below.frame < threshold.frame, 'Mineral threshold was not exercised')
    requireThat(entries.filter(t => t.row.destination).every(t => t.frame >= threshold.frame),
      'Early branch before 20,000 minerals')
    const variant = bridge.get(test)
    if (test === 'story-demolition') {
      bothAt(16, 64)
      requireThat(String(below.state.centers) === '0,0' && String(threshold.state.centers) === '0,0' &&
        String(threshold.minerals) === '10500,10500' &&
        entries.filter(t => t.row.record === '16').every(t => t.frame === threshold.frame),
        'Missing original mineral grant after destroying all five centers')
    } else if (variant && Number(variant.p4_centers) + Number(variant.p8_centers) === 5) {
      bothAt(16, 64)
      requireThat(below.state.centers[0] + below.state.centers[1] === 4 &&
        threshold.state.centers[0] + threshold.state.centers[1] === 5 &&
        String(threshold.minerals) === '10500,10500' &&
        entries.filter(t => t.row.record === '16').every(t => t.frame === threshold.frame),
        'Missing grant from the last enemy Command Center')
    } else {
      requireThat(String(threshold.minerals) === '10000,10000', 'Unexpected grant before the bank check')
    }
    evidence.bank_before = below.minerals
    evidence.bank_at_goal = threshold.minerals
    evidence.centers_before = below.state.centers
    evidence.centers_at_goal = threshold.state.centers
    if (test === 'under-fire' || test === 'contested') {
      requireThat(new Set(entries.filter(t => t.row.destination).map(t => t.row.record)).size > 1,
        'Expected competing ownership branches')
      if (test === 'contested') {
        bothAt(24, 2)
        bothAt(20, 7)
        requireThat(String(evidence.centers_at_goal) === '2,1' && String(latest.centers) === '1,1',
          'Expected loss of one P4 building during the speech')
      }
    }
  }
  if (id === 'BZ09' && expected !== 'RETRY') {
    const finale = expected === 'BZ10'
    bothAt(2, 64)
    bothAt(finale ? 23 : 22, 64)
    requireThat(states[1]?.state.next === 2 && latest.next === (finale ? 2 : 1),
      'Unexpected in-game next scenario')
    requireThat(numbers.includes(21) === finale, 'Timer switch differs from the expected branch')
    if (test.startsWith('story-')) {
      const extraction = triggers.find(t => t.signature === peers[0].proofs.find(s => s[0] === 'extraction')[1])
      const timers = states.filter(s => s.frame >= extraction.frame).map(s => s.timer)
      requireThat(timers.length >= 3 && new Set(timers).size === 1, 'Clock advanced after the cutscene began')
      if (['300', '299'].includes(routeTest)) requireThat(timers[0] === Number(routeTest), 'Missed timer cutoff')
      evidence.paused_at = timers[0]
    }
  }
  if (id === 'BT04' && ['both', 'labs-first', 'silos-first'].includes(test)) {
    bothAt(29)
    bothAt(30)
    const choice = entries.filter(t => t.row.destination)
    requireThat(choice.every(t => t.frame >= 18 * 16), 'Unexpected early decision')
    requireThat(test === 'both' || choice[0].row.record === (test === 'labs-first' ? '29' : '30'),
      'Wrong first target group')
    const firstFrames = ['29', '30'].map(n => choice.find(t => t.row.record === n).frame)
    requireThat((firstFrames[0] === firstFrames[1]) === (test === 'both'), 'Wrong target timing')
  } else if (id === 'BT04' && test !== 'loss') {
    bothAt(routeTest === 'labs' ? 29 : 30, 5)
    for (const n of routeTest === 'labs' ? [21, 23, 25, 27] : [9, 11, 13, 15, 17, 19]) {
      requireThat(numbers.includes(n), 'Missing destruction rule ' + n)
    }
    if (test.startsWith('story-')) {
      const lastInput = triggers.find(t => t.signature === peers[0].proofs.at(-2)[1])
      requireThat(lastInput && entries.filter(t => t.row.destination).every(t => t.frame >= lastInput.frame),
        'A route was chosen before the last target was destroyed')
    }
  }
  return { ...evidence, dialog: peers.map(p => p.dialog), result: latest.result, decision: outcomeCode,
    branch: reports[0].record, reason: decision.reason }
}
