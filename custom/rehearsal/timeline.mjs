// Draw only facts the checker observed. In particular a Move order sets a
// destination, while a move_to event actually changes position.
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { check } from './files.mjs'

export function timelineModel(field, report, verifiedThrough, inspect) {
  check(report.unitEvents.length === report.unitEventCount,
    'The checker retained only the first 256 unit events. Seek a shorter interval for the timeline.')
  const units = new Map()
  const templates = new Map()
  function marker(id, u) {
    return { id, slot: u.slot, kind: u.kind, x: u.x ?? 0, y: u.y ?? 0,
      hp: u.hp, max: u.max_hp, building: u.building ?? false }
  }
  for (const [i, u] of (field.units ?? []).entries()) {
    units.set(i + 1, marker(i + 1, u))
    if (!templates.has(u.kind)) templates.set(u.kind, u)
  }
  const initial = [...units.values()]
  const events = []
  const last = report.lastFrame
  const add = (frame, kind, text, details) => events.push({ frame, kind, text, ...details })
  for (const a of field.actions ?? []) {
    if (a.frame > last) continue
    const point = a.x == null ? '' : ' at ' + a.x + ', ' + a.y
    add(a.frame, 'input', 'P' + a.slot + ' · Button ' + a.id + point, { x: a.x, y: a.y })
  }
  for (const note of report.notes) {
    const kind = /^(?:Wave |Raid on )/.test(note.text) ? 'wave' : 'note'
    add(note.frame, kind, note.text)
  }
  if (report.checkpoint) add(report.checkpoint.frame, 'save', 'Last checkpoint request')

  // Weapon rules can alter the fixture's raw hits. For those frames ask the
  // same checker for the resulting units instead of estimating damage.
  const changes = (field.changes ?? []).filter(c => c.frame <= last)
  check(changes.length + events.length + report.unitEvents.length <= 8192,
    'Seek a shorter interval with at most 8192 timeline events.')
  const hits = new Set(changes.filter(c => c.weapon != null).map(c => c.frame))
  check(hits.size <= 8, 'Seek an interval with at most eight distinct weapon-hit frames.')
  let sample
  for (const e of [...changes, ...report.unitEvents].sort((a, b) => a.frame - b.frame)) {
    const { frame, operation, id, value } = e
    const item = units.get(id)
    const prefix = '#' + id + ' · '
    let updated = item, text
    if (!operation) {
      if (e.weapon != null) {
        if (sample?.lastFrame !== frame) sample = frame === last ? report : inspect(frame)
        const u = sample.units[id]
        updated = u ? marker(id, u) : undefined
      } else if (e.hp != null) updated = e.hp ? { ...item, hp: e.hp } : undefined
      text = updated ? 'Fixture update' : 'Lost in combat'
    } else if (operation === 'create') {
      const template = templates.get(value.kind)
      const hp = template?.max_hp ?? 1
      updated = marker(id, { ...value, hp, max_hp: hp, building: template?.building })
      text = 'Created for P' + value.slot
    } else if (operation === 'end') {
      updated = undefined
      text = value === 'Remove' ? 'Removed' : 'Killed'
    } else if (operation === 'move') {
      updated = { ...item, x: value[0], y: value[1] }
      text = 'Moved'
    } else if (operation === 'edit') {
      if (value.hp != null) updated = { ...item, hp: value.hp }
      text = value.hp == null ? 'Unit edit' : value.hp + ' HP'
    } else if (operation === 'order') {
      const label = typeof value.order === 'string' ? value.order : 'Attack'
      add(frame, 'order', prefix + label, { id, x: value.x, y: value.y })
      continue
    } else if (operation === 'full') {
      add(frame, 'unit', 'Creation blocked by unit limit')
      continue
    } else throw Error('Unexpected unit event.')
    if (updated) units.set(id, updated)
    else units.delete(id)
    add(frame, 'unit', prefix + text, { id, unit: updated ?? null })
  }
  const final = Object.entries(report.units).map(([id, u]) => marker(Number(id), u))
  check(isDeepStrictEqual([...units.values()], final),
    'Timeline unit markers did not match the final checker state.')
  return { initial, events: events.sort((a, b) => a.frame - b.frame), info: report.info, last,
    verifiedThrough, accepted: report.actionsAccepted, ignored: report.actionsIgnored }
}

// The browser receives inert base64 JSON only, never source, paths or raw
// logs. Use textContent even for authored notes. No external dependencies.
function player() {
  const $ = id => document.getElementById(id)
  const data = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob($('data').textContent), c => c.charCodeAt(0))))
  const { events, info, last } = data
  const canvas = $('board')
  const ctx = canvas.getContext('2d')
  const colors = ['#96a5ac', '#5ce5df', '#ffd187', '#8babff', '#d9acfa', '#a1da77', '#ff7e7f', '#b69869', '#9cd3ff']
  const tones = { input: '#60ded8', wave: '#ff7e7f', save: '#ffd187', order: '#91b6dc', unit: '#819ca1', note: '#a1da77' }
  const labels = { 0: 'Marine', 2: 'Vulture', 3: 'Goliath', 5: 'Tank', 7: 'SCV', 32: 'Firebat', 34: 'Medic',
    106: 'Command Center', 109: 'Supply Depot', 111: 'Barracks', 112: 'Academy', 113: 'Factory' }
  const ratio = 930 / Math.max(info.width, info.height)
  const left = (1000 - info.width * ratio) / 2, top = (1000 - info.height * ratio) / 2
  const x = n => left + n * ratio, y = n => top + n * ratio
  const steps = [...new Set([0, ...events.map(e => e.frame), last])]
  const slots = [...new Set([...info.humans, ...data.initial.map(u => u.slot),
    ...events.flatMap(e => e.unit ? [e.unit.slot] : [])])].sort()
  let frame = 0, lastCount = -1, lastPaint = -1, selected, raf = null, time = 0, cursor = 0
  let units = new Map()
  $('heading').textContent = info.mission + '  /  ' + info.difficulty
  $('score').textContent = 'Verified through frame ' + data.verifiedThrough + '  ·  ' +
    data.accepted + ' inputs accepted  ·  ' + data.ignored + ' ignored'
  $('seek').max = last
  $('end').textContent = last
  const counters = slots.map(slot => {
    const el = document.createElement('span')
    el.style.color = colors[slot]
    $('legend').append(el)
    return el
  })
  function circle(a, b, r) {
    ctx.beginPath()
    ctx.arc(a, b, r, 0, 2 * Math.PI)
  }
  function line(a, b, c, d) {
    ctx.beginPath()
    ctx.moveTo(a, b)
    ctx.lineTo(c, d)
    ctx.stroke()
  }
  function paint(count) {
    const totals = Array(9).fill(0)
    ctx.clearRect(0, 0, 1000, 1000)
    ctx.fillStyle = '#0e2128'
    ctx.fillRect(left, top, info.width * ratio, info.height * ratio)
    ctx.lineWidth = 1.2
    ctx.strokeStyle = '#20363a'
    for (let n = 0; n <= 16; n++) {
      line(x(n * info.width / 16), top, x(n * info.width / 16), y(info.height))
      line(left, y(n * info.height / 16), x(info.width), y(n * info.height / 16))
    }
    for (let i = count - 1; i >= 0 && events[i].frame >= frame - 96; i--) {
      const e = events[i]
      const u = units.get(e.id)
      ctx.strokeStyle = tones[e.kind]
      ctx.lineWidth = 2
      if (e.kind === 'order' && u) {
        ctx.setLineDash([7, 6])
        line(x(u.x), y(u.y), x(e.x), y(e.y))
        ctx.setLineDash([])
      }
      if (e.kind === 'input' && e.x != null) {
        circle(x(e.x), y(e.y), 28)
        ctx.stroke()
      }
    }
    for (const u of units.values()) {
      totals[u.slot]++
      const px = x(u.x), py = y(u.y)
      ctx.fillStyle = colors[u.slot]
      if (u.building) ctx.fillRect(px - 15, py - 15, 30, 30)
      else { circle(px, py, 8); ctx.fill() }
      if (selected === u.id) {
        ctx.strokeStyle = '#fff'
        circle(px, py, 23)
        ctx.stroke()
      }
    }
    counters.forEach((el, i) => { el.textContent = 'P' + slots[i] + '  ·  ' + totals[slots[i]] })
    const u = units.get(selected)
    $('detail').textContent = u ? 'P' + u.slot + '  ·  #' + u.id + '  ·  ' + (labels[u.kind] || 'Type ' + u.kind) +
      '  ·  ' + u.hp + '/' + u.max + ' HP  ·  ' + u.x + ', ' + u.y : 'Select a marker for unit details.'
  }
  function show(n, force = false) {
    frame = Math.max(0, Math.min(last, Math.floor(n)))
    $('seek').value = frame
    $('frame').textContent = frame
    const m = Math.floor(frame / 1440)
    $('time').textContent = m + ':' + String(Math.floor(frame / 24) % 60).padStart(2, '0')
    const count = events.findIndex(e => e.frame > frame)
    const k = count < 0 ? events.length : count
    if (k !== lastCount) {
      units = new Map(data.initial.map(u => [u.id, u]))
      for (let i = 0; i < k; i++) {
        const e = events[i]
        if (e.kind === 'unit' && e.id) {
          if (e.unit) units.set(e.id, e.unit)
          else units.delete(e.id)
        }
      }
      $('events').replaceChildren()
      // Always include the next event and nearby entries when scrubbing.
      const from = Math.max(0, Math.min(k - 6, events.length - 10))
      for (const e of events.slice(from, from + 10)) {
        const button = document.createElement('button')
        const stamp = document.createElement('b')
        stamp.style.color = tones[e.kind]
        stamp.textContent = e.frame
        const label = document.createElement('span')
        label.textContent = e.text
        button.title = e.text
        button.append(stamp, label)
        if (e.frame > frame) button.className = 'future'
        else if (e.frame === events[k - 1].frame) button.className = 'current'
        button.onclick = () => { selected = e.id; seek(e.frame) }
        $('events').append(button)
      }
      lastCount = k
      force = true
    }
    if (force || events.some(e => e.frame + 96 >= lastPaint && e.frame + 96 < frame) || frame < lastPaint) {
      paint(k)
      lastPaint = frame
    }
  }
  function stop() {
    if (raf !== null) cancelAnimationFrame(raf)
    raf = null
    $('play').textContent = frame === last ? 'Replay' : 'Play'
  }
  function seek(n) { stop(); show(n, true); stop() }
  function tick(now) {
    cursor += (now - time) * 24 * Number($('speed').value) / 1000
    time = now
    show(cursor)
    if (frame === last) stop()
    else raf = requestAnimationFrame(tick)
  }
  $('play').onclick = () => {
    if (raf !== null) return stop()
    cursor = frame === last ? 0 : frame
    time = performance.now()
    $('play').textContent = 'Pause'
    raf = requestAnimationFrame(tick)
  }
  $('seek').oninput = () => seek(Number($('seek').value))
  $('prev').onclick = () => seek(steps.findLast(f => f < frame) ?? 0)
  $('next').onclick = () => seek(steps.find(f => f > frame) ?? last)
  canvas.onclick = e => {
    const box = canvas.getBoundingClientRect()
    const px = (e.clientX - box.left) / box.width * 1000, py = (e.clientY - box.top) / box.height * 1000
    let nearest = 32
    selected = undefined
    for (const u of units.values()) {
      const d = Math.hypot(x(u.x) - px, y(u.y) - py)
      if (d < nearest) { selected = u.id; nearest = d }
    }
    show(frame, true)
  }
  const ticks = $('markers').getContext('2d')
  for (const e of events) {
    ticks.fillStyle = tones[e.kind]
    ticks.fillRect(e.frame / Math.max(last, 1) * 1194, ['wave', 'input', 'save'].includes(e.kind) ? 0 : 14, 5, 26)
  }
  if (!events.length) $('events').textContent = 'No events in this interval.'
  show(0, true)
}

export function timeline(model) {
  const data = Buffer.from(JSON.stringify(model)).toString('base64')
  const script = ('(' + player.toString() + ')()').replace(/\r\n?/g, '\n')
  const hash = createHash('sha256').update(script).digest('base64')
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'; script-src 'sha256-${hash}'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mission rehearsal</title>
<style>
*{box-sizing:border-box}body{margin:0;padding:3vh 4vw;background:#081116;color:#d8e5e6;font:15px/1.4 'Segoe UI',sans-serif;font-variant-numeric:tabular-nums}
main{max-width:1150px;margin:auto}header,footer,.controls,#legend{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
header{justify-content:space-between;padding-bottom:16px;border-bottom:1px solid #28383e}h1{font-size:26px;font-weight:570;margin:4px 0 0;text-transform:capitalize}
small,h2{font:600 12px/1.4 'Segoe UI',sans-serif;letter-spacing:2px;text-transform:uppercase;color:#72dfd6}
h2{margin:0 0 12px;color:#b7cace}section{display:grid;grid-template-columns:minmax(0,1fr) minmax(280px,35%);gap:3vw;margin:20px 0}
figure{margin:0}#board{display:block;width:min(100%,60vh);margin:0 auto;cursor:crosshair}aside{display:flex;flex-direction:column}
#events{flex:1;min-height:160px}#legend{justify-content:center;font-weight:600}#detail{text-align:center;min-height:24px;margin:6px 0 0}
#score,p,footer{color:#94adb6}button,select{background:#15282f;color:inherit;font:inherit;padding:8px 14px;border:1px solid #2b414a;border-radius:6px;cursor:pointer}
button:hover,select:hover{border-color:#71cfc8}button:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid #d7f6f4;outline-offset:2px}
#events button{border-radius:0;border-width:0 0 1px;width:100%;display:flex;gap:12px;padding:9px 6px;text-align:left;background:none}
#events .current,#events button:hover{background:#162a33;opacity:1}#events b{min-width:60px}#events span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.future{opacity:.78}#play{background:#70e4d5;color:#10232c;font-weight:700;min-width:96px}#seek,#markers{display:block;margin:0;width:100%}
#seek{accent-color:#6fe1d5;cursor:pointer}#markers{height:17px}#time{margin-left:auto}#frame{color:#fff;font-weight:bold}
.controls{margin-top:12px}footer{font-size:13px;margin-top:14px}p{font-size:13px;line-height:1.6;margin-bottom:0}
@media(max-width:780px){section{display:block}aside{margin-top:16px}#events{min-height:0;max-height:180px;overflow:auto}button,select{font-size:13px;padding:7px}#board{width:min(100%,48vh)}}
</style></head><body><main>
<header><div><small>Script rehearsal</small><h1 id="heading"></h1></div><span id="score"></span></header>
<section><figure><div id="legend"></div><canvas id="board" width="1000" height="1000" aria-label="Unit markers and issued orders"></canvas>
<figcaption id="detail"></figcaption></figure>
<aside><h2>Mission events</h2><div id="events"></div>
<p>Squares mark buildings. Dots mark mobile units. Dashed lines point to order targets. Units stay in place until a position change is recorded.</p></aside></section>
<canvas id="markers" width="1200" height="26" aria-label="Event markers"></canvas>
<input type="range" id="seek" aria-label="Seek to frame" min="0" value="0">
<div class="controls"><button id="play">Play</button><button id="prev">Previous event</button><button id="next">Next event</button>
<select id="speed" aria-label="Playback speed"><option value=".5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option><option value="4">4×</option><option value="8">8×</option></select>
<strong id="time"></strong><span>Frame <b id="frame"></b> / <span id="end"></span></span></div>
<footer><span style="color:#60ded8">● Input</span><span style="color:#ff7e7f">● Wave</span><span style="color:#ffd187">● Checkpoint</span>
<span>Checker events · 24 frames per second · Combat and pathfinding run only in game.</span></footer>
</main><div hidden id="data">${data}</div><script>${script}</script></body></html>\n`
}
