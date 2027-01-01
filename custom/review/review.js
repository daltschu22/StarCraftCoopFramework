// No module imports so the page works in an extracted Map Kit over file://.
const Review = (() => {
  'use strict'
  // First two digits are map slots. Each following digit is a trigger owner
  // mask in original record order. The test checks both source route tables.
  const catalog = {
    T01: '12333331332',
    T02: '123333333333333333',
    T03: '233333303333',
    T04: '16333333333313333333333333333333333333',
    T05: '13333333330303303003',
    T06: '183333333003033300333300003',
    T07: '1831300330032',
    T08: '1833333000102000000300000102',
    T09: '183333333',
    T10: '2833333',
    Z01: '453330333333333',
    Z02: '453333333303',
    Z03: '45303333',
    Z04: '453131103222',
    Z05: '45333333333333333333333333333030333333',
    Z06: '45333313330003',
    Z07: '4533303333',
    Z08: '4533333330000133333000333111111111111110003',
    Z09: '453333100000000000000002321',
    Z10: '453313000002',
    P01: '48333330333333',
    P02: '4833330233021',
    P03: '48333',
    P04: '583333333',
    P05: '6833333333',
    P06: '58333333333333033333300333',
    P07: '7833333030003',
    P08: '7833330030000303',
    P09: '58333333223',
    P10: '272333330003',
    BP01: '37000030000000033330033333333333330000303300000003330000000003333333303330000000003030333030000033300030333333333333333',
    BP02: '16332333300000000001110011100000000333322222',
    BP03: '123333003330000011113333333333333303330000330010011',
    BP04: '25333333331021030033303333300033',
    BP05: '12333330333333333333333330000001111033333333333333333333333333333333333333333333333333333333333333333300322221',
    BP06: '24330000333331333033',
    BP07: '2503330033330030330333333333330033000000003',
    BP08: '283000333333330030333333330003303',
    BT01: '463200333333331',
    BT02: '67333333122233122213300000000000220000000000022220111332213333131111222222000002222233330002000222200222000000000000000001',
    BT03: '78333333000003000000333003033333002',
    BT04: '783300001111111111111111111111333',
    BT05a: '473300003000000311222230300000220000000223333333132022000000011',
    BT05b: '473300003003333333332223030001122211',
    BT06: '17333033223000000033333331113222222223333333332333323300300300003330011111111',
    BT07: '130000033333333333333333333333333333333333333333333333333333333333333333333333333330333333333333333333333333333333333333333333333333333333333333333333333333333333333323333333333333333333333030333333333333033333310000003',
    BT08: '2733300000000000300000000000003333333331323331311111111001000000222220000000333',
    BZ01: '141023130000021300000002130002013000020000130000200133000000213000202000033332330000113',
    BZ02: '14000003330000000003030000033033333303331120303303300000003030333333333333333333033300212',
    BZ03: '4833300000333333333333330333333333333333',
    BZ04a: '483000333333',
    BZ04b: '483000333333',
    BZ04c: '483000333333',
    BZ04d: '483000333333',
    BZ04e: '483000333333',
    BZ04f: '483000333333',
    BZ04g: '483000333333',
    BZ04h: '483000333333',
    BZ04i: '483000333333',
    BZ04j: '483000333333',
    BZ04k: '483000333333',
    BZ04l: '483000333333',
    BZ04m: '483000333333',
    BZ04n: '483000333333',
    BZ04o: '483000333333',
    BZ04p: '483000333333',
    BZ04q: '483000333333',
    BZ04r: '483000333333',
    BZ04s: '483000333333',
    BZ04t: '483000333333',
    BZ04u: '483000333333',
    BZ05: '48333333333330000033000033',
    BZ06: '483330000000000000000000000000000003300000003333333333333333333333333333333',
    BZ07: '4833003311111133222222',
    BZ08: '4633333000033333000003311111110113022222',
    BZ09: '453333332131111011110033300030000012222222',
    BZ10: '45331300000000033300003',
    BZbonus: '24333333333300000000033333300000300133303',
  }
  const header = 'mission frame event slot record cursor seconds timer objective workers bases mobile defenses minerals gas'.split(' ')
  const columns = [...header, 'difficulty', 'attempt', 'first_slot', 'second_slot']
  const metrics = header.slice(6)
  const limit = 16 * 1024 * 1024
  function check(condition, message) {
    if (!condition) throw Error(message)
  }
  function read(text) {
    check(text.length <= limit, 'Use a TSV file up to 16 MiB.')
    const lines = text.replace(/^\uFEFF/, '').replace(/\r?\n$/, '').split(/\r?\n/)
    const size = [15, 16, 19].find(n => lines[0] === columns.slice(0, n).join('\t'))
    check(size && lines.length >= 2 && lines.length <= 150001, 'Choose a Windows match report with 1–150,000 events.')
    const first = lines[1].split('\t')
    const id = first[0], difficulty = size === 15 ? 'regular' : first[15]
    const attempt = size === 19 ? first[16] : undefined
    const custom = size === 19 && /^C(0[1-9]|[1-9]\d)$/.test(id)
    check(custom || Object.hasOwn(catalog, id), 'Unknown mission. Custom missions need a tagged export.')
    const slots = custom ? first.slice(17) : [...catalog[id].slice(0, 2)]
    check(slots.length === 2 && slots[0] !== slots[1] && slots.every(n => /^[1-8]$/.test(n)), 'Invalid player slots.')
    check(size !== 19 || /^[a-f0-9]{16}$/.test(attempt), 'Invalid attempt code.')
    check(['regular', 'easy'].includes(difficulty), 'Invalid difficulty.')
    let sync = -240, result, decision
    const sample = [], trigger = []
    for (let i = 1; i < lines.length; i++) {
      const cells = lines[i].split('\t')
      const [mission, at, kind, slot, record, cursor] = cells
      const bad = 'Invalid match report row ' + (i + 1) + '.'
      const frame = Number(at)
      check(cells.length === size && !decision && mission === id && /^-?\d+$/.test(at) && Number.isSafeInteger(frame) &&
        frame >= -1 && (size === 15 || cells[15] === difficulty) &&
        (size !== 19 || cells[16] === attempt && cells[17] === slots[0] && cells[18] === slots[1]), bad)
      const line = cells.slice(0, 15).join('\t')
      const numeric = value => /^\d+$/.test(value) && Number.isSafeInteger(Number(value))
      if (kind === 'sample') {
        check(frame === 240 * (1 + Math.floor(sample.length / 2)) && slot === slots[sample.length % 2] &&
          !record && !cursor && cells.slice(6, 15).every(numeric), bad)
        const row = { frame, slot, line }
        metrics.forEach((key, j) => { row[key] = Number(cells[6 + j]) })
        sample.push(row)
      } else if (kind === 'trigger') {
        const role = slots.indexOf(slot)
        check(role >= 0 && numeric(record) && Number(record) > 0 && numeric(cursor) && Number(cursor) <= 64 &&
          frame >= (trigger.at(-1)?.frame ?? 0) && !cells.slice(6, 15).some(Boolean) &&
          (custom || String(Number(record)) === record && (Number(catalog[id][Number(record) + 1]) & (1 << role))), bad)
        trigger.push({ frame, slot, record, cursor, line })
      } else {
        check(!cells.slice(3, 15).some(Boolean), bad)
        if (kind === 'synced') {
          check(frame === sync + 240, bad)
          sync = frame
        } else if (['victory', 'defeat', 'unconfirmed'].includes(kind)) {
          check(!result, bad)
          result = { frame, kind }
        } else {
          check(['HOLD', 'RETRY', 'NEXT', 'END'].includes(kind), bad)
          decision = { frame, kind }
        }
      }
    }
    check(sample.length % 2 === 0, 'Incomplete pair of army samples.')
    return { id, difficulty, attempt, slots, sample, trigger, sync, result, decision }
  }

  function compare(a, b) {
    check(a.id === b.id, 'Different missions.')
    check(a.attempt === b.attempt, 'Different attempts or export formats. Choose reports from the same game.')
    check(String(a.slots) === String(b.slots), 'Different player slots.')
    check(a.difficulty === b.difficulty, 'Different difficulties.')
    const result = a.result && b.result && a.result.kind !== 'unconfirmed' &&
      a.result.kind === b.result.kind && a.result.frame === b.result.frame ? a.result : undefined
    const sync = Math.min(a.sync, b.sync)
    const through = result?.frame ?? Math.min(sync, a.sample.at(-1)?.frame ?? 0, b.sample.at(-1)?.frame ?? 0)
    let first
    function mismatch(frame, detail) {
      if (!first || frame < first.frame) first = { frame, detail }
    }
    for (const stream of ['sample', 'trigger']) {
      const x = a[stream], y = b[stream]
      for (let i = 0; i < Math.max(x.length, y.length); i++) {
        const left = x[i], right = y[i]
        const frame = Math.min(left?.frame ?? Infinity, right?.frame ?? Infinity)
        if (frame > through) break
        if (left?.line !== right?.line) {
          const describe = row => !row || row.frame > through ? 'no matching event' :
            'P' + row.slot + ' record ' + row.record + ', cursor ' + row.cursor + ' at frame ' + row.frame
          if (stream === 'trigger') {
            mismatch(frame, 'Trigger — A ' + describe(left) + ' · B ' + describe(right))
          } else {
            const field = metrics.find(name => left?.[name] !== right?.[name])
            mismatch(frame, !left || !right ? 'Missing sample in ' + (left ? 'B' : 'A') : !field ?
              'Sample formatting differs.' : 'P' + left.slot + ' ' + field + ' — A ' + left[field] + ' · B ' + right[field])
          }
          break
        }
      }
    }
    for (const key of ['result', 'decision']) {
      const x = a[key], y = b[key]
      if (x && y && (x.frame !== y.frame || x.kind !== y.kind)) {
        mismatch(Math.min(x.frame, y.frame), 'Different ' + key + ' — A ' + x.kind + ' at ' + x.frame + ' · B ' + y.kind + ' at ' + y.frame)
      }
    }
    const decision = a.decision && b.decision && a.decision
    const enough = through >= 240 && Math.floor(through / 240) * 240 <= sync &&
      [a, b].every(r => r.sample.length >= 2 * Math.floor(through / 240))
    const consistent = decision && result && decision.frame === result.frame &&
      (decision.kind === 'RETRY' ? result.kind === 'defeat' : result.kind === 'victory')
    return { through, first, enough, partial: !enough || !consistent || decision.kind === 'HOLD' }
  }
  return { catalog, columns, metrics, limit, read, compare }
})()
if (typeof module !== 'undefined') module.exports = Review

if (typeof document !== 'undefined') {
  const $ = name => document.getElementById(name)
  const labels = { mobile: 'Mobile units', workers: 'Workers', bases: 'Bases', defenses: 'Defenses',
    minerals: 'Minerals', gas: 'Gas', objective: 'Objective ID', timer: 'Timer' }
  const reports = {}
  let active, comparison
  const slider = $('scrub')
  const canvas = $('chart')
  const format = n => n.toLocaleString('en-US')
  function row(container, tag, values) {
    const tr = document.createElement('tr')
    for (const value of values) {
      const cell = document.createElement(tag)
      cell.textContent = value
      tr.append(cell)
    }
    container.append(tr)
  }
  row($('heading'), 'th', ['Player', ...Object.values(labels)])
  for (const [key, label] of Object.entries(labels).slice(0, 6)) $('metric').add(new Option(label, key))

  function draw() {
    if (!active || !active.sample.length || $('report').hidden) return
    const samples = active.sample
    const index = Number(slider.value)
    const sample = samples[2 * index]
    const time = Math.floor(sample.seconds / 60) + ':' + String(sample.seconds % 60).padStart(2, '0')
    $('stamp').textContent = time + '  ·  Frame ' + format(sample.frame)
    $('counts').replaceChildren()
    for (const point of samples.slice(index * 2, index * 2 + 2)) {
      row($('counts'), 'td', ['P' + point.slot, ...Object.keys(labels).map(k => format(point[k]))])
    }
    const metric = $('metric').value
    const max = samples.reduce((n, s) => Math.max(n, s[metric]), 1)
    const w = canvas.clientWidth, h = canvas.clientHeight
    const ratio = window.devicePixelRatio || 1
    canvas.width = w * ratio
    canvas.height = h * ratio
    const ctx = canvas.getContext('2d')
    ctx.scale(ratio, ratio)
    ctx.font = '12px Consolas, monospace'
    const x = i => 6 + i * (w - 12) / Math.max(1, Number(slider.max))
    const y = value => h - 10 - value * (h - 36) / max
    ctx.fillStyle = '#b1c4da'
    ctx.fillText(format(max), 6, 14)
    ctx.strokeStyle = '#304055'
    for (let i = 0; i <= 4; i++) ctx.strokeRect(0, y(max * i / 4), w, .5)
    ctx.strokeStyle = '#90a4bd'
    ctx.strokeRect(x(index), 22, 1, h - 24)
    for (const [role, color] of ['#71ebd5', '#ffbf75'].entries()) {
      ctx.fillStyle = ctx.strokeStyle = color
      ctx.fillText('P' + active.slots[role] + (role ? '  --' : '  ━'), w - 104 + role * 55, 14)
      ctx.lineWidth = 2
      ctx.setLineDash(role ? [5, 4] : [])
      ctx.beginPath()
      for (let i = role; i < samples.length; i += 2) ctx.lineTo(x(Math.floor(i / 2)), y(samples[i][metric]))
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(x(index), y(samples[2 * index + role][metric]), role ? 3 : 5, 0, Math.PI * 2)
      ctx.fill()
    }
    triggers(index === Number(slider.max) ? Math.max(sample.frame, active.trigger.at(-1)?.frame ?? 0) : sample.frame)
  }

  function triggers(frame) {
    const records = active.trigger
    let i = records.length
    while (i && records[i - 1].frame > frame) i--
    $('events').textContent = 'Recent triggers through frame ' + format(frame) + '  ·  ' + format(i) + ' of ' + format(records.length)
    $('records').textContent = records.slice(Math.max(0, i - 6), i).map(t =>
      'F' + t.frame + '   P' + t.slot + '   Record ' + t.record + '   Cursor ' + t.cursor).join('\n') || 'No trigger rows yet.'
  }
  function display() {
    active = reports[$('view').value]
    $('mission').textContent = active.id + '  ·  ' + active.difficulty + '  ·  P' + active.slots.join(' / P')
    const label = event => event && event.kind + ' at frame ' + format(event.frame)
    $('summary').textContent = [active.attempt ? 'Attempt ' + active.attempt : 'Legacy export without attempt code',
      label(active.result), label(active.decision), active.sample.length / 2 + ' sample pairs',
      active.sync >= 0 ? 'Last reported sync frame ' + format(active.sync) : 'No sync rows'].filter(Boolean).join('  ·  ')
    $('timeline').hidden = !active.sample.length
    slider.max = Math.max(0, active.sample.length / 2 - 1)
    slider.value = comparison?.first ? Math.ceil(comparison.first.frame / 240) - 1 : slider.max
    if (active.sample.length) draw()
    else triggers(active.trigger.at(-1)?.frame ?? 0)
  }
  function refresh() {
    const keys = ['a', 'b'].filter(key => reports[key])
    $('status').className = ''
    $('status').textContent = ''
    $('report').hidden = !keys.length
    comparison = undefined
    if (!keys.length) { active = null; return }
    $('view').replaceChildren(...keys.map(k => new Option('Report ' + k.toUpperCase(), k)))
    if (keys.length === 2) {
      try {
        comparison = Review.compare(reports.a, reports.b)
        const { first, through, enough, partial } = comparison
        $('status').className = first || !enough ? 'warn' : ''
        $('status').textContent = (first ? 'First difference at frame ' + format(first.frame) + '. ' + first.detail
          : !enough ? 'Incomplete reports. Insufficient shared samples or sync rows for a comparison.'
          : 'Matching exported rows through frame ' + format(through) + '.' + (partial ? ' Partial comparison.' : '')) +
          (reports.a.attempt ? '' : ' Legacy files cannot identify a shared attempt.')
      } catch (error) {
        $('status').className = 'warn'
        $('status').textContent = 'Cannot compare. ' + error.message
      }
    }
    display()
  }
  for (const key of ['a', 'b']) {
    const input = $(key)
    input.onchange = async () => {
      const file = input.files[0]
      delete reports[key]
      refresh()
      if (!file) return
      try {
        if (!/\.tsv$/i.test(file.name) || file.size > Review.limit) throw Error('Choose a TSV match report up to 16 MiB.')
        const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
        if (file !== input.files[0]) return
        reports[key] = Review.read(text)
        refresh()
      } catch (error) {
        if (file !== input.files[0]) return
        input.value = ''
        $('status').className = 'warn'
        $('status').textContent = 'Report ' + key.toUpperCase() + ' could not be opened. ' + error.message
      }
    }
  }
  $('clear').onclick = () => {
    for (const k of ['a', 'b']) { delete reports[k]; $(k).value = '' }
    refresh()
  }
  $('view').onchange = display
  $('metric').onchange = slider.oninput = draw
  canvas.onclick = event => {
    slider.value = Math.round(Number(slider.max) * (event.offsetX - 6) / Math.max(1, canvas.clientWidth - 12))
    draw()
  }
  window.addEventListener('resize', draw)
}
