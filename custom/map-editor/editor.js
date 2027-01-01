// Plain script for an extracted kit. All map content is drawn or rendered as text.
(() => {
  'use strict'
  const { owners, definitions, labels, bounds, menu, check, placed, validateProject, validateEdits, flood } = MapModel
  const $ = id => document.getElementById(id)
  const canvas = $('canvas'), view = $('viewport'), ctx = canvas.getContext('2d')
  const surface = document.createElement('canvas')
  const terrain = surface.getContext('2d')
  const tabs = ['terrain', 'locations', 'triggers']
  // Stock names are hints. The ID is authoritative on a modded map.
  const units = {
    0: 'Marine', 1: 'Ghost', 2: 'Vulture', 3: 'Goliath', 5: 'Siege Tank', 7: 'SCV',
    8: 'Wraith', 9: 'Science Vessel', 11: 'Dropship', 12: 'Battlecruiser', 13: 'Spider Mine',
    30: 'Tank (sieged)', 32: 'Firebat', 34: 'Medic', 35: 'Larva', 36: 'Egg', 37: 'Zergling',
    38: 'Hydralisk', 39: 'Ultralisk', 40: 'Broodling', 41: 'Drone', 42: 'Overlord', 43: 'Mutalisk',
    44: 'Guardian', 45: 'Queen', 46: 'Defiler', 47: 'Scourge', 50: 'Infested Terran', 58: 'Valkyrie',
    60: 'Corsair', 61: 'Dark Templar', 62: 'Devourer', 63: 'Dark Archon', 64: 'Probe', 65: 'Zealot',
    66: 'Dragoon', 67: 'High Templar', 68: 'Archon', 69: 'Shuttle', 70: 'Scout', 71: 'Arbiter',
    72: 'Carrier', 73: 'Interceptor', 83: 'Reaver', 84: 'Observer', 85: 'Scarab', 103: 'Lurker',
    106: 'Command Center', 109: 'Supply Depot', 110: 'Refinery', 111: 'Barracks', 112: 'Academy',
    113: 'Factory', 114: 'Starport', 116: 'Science Facility', 120: 'Machine Shop', 122: 'Engineering Bay',
    123: 'Armory', 124: 'Missile Turret', 125: 'Bunker', 131: 'Hatchery', 132: 'Lair', 133: 'Hive',
    135: 'Hydralisk Den', 140: 'Ultralisk Cavern', 141: 'Spire', 142: 'Spawning Pool', 149: 'Extractor',
    154: 'Nexus', 156: 'Pylon', 157: 'Assimilator', 160: 'Gateway', 162: 'Photon Cannon', 166: 'Forge',
    167: 'Stargate', 176: 'Mineral field', 177: 'Mineral field', 178: 'Mineral field', 188: 'Geyser',
    214: 'Start location', 229: 'Any unit', 230: 'Men', 231: 'Buildings', 232: 'Factories',
  }
  const unitOptions = Object.fromEntries(Array.from({ length: 233 }, (_, i) =>
    [i, units[i] ? i + ' · ' + units[i] : 'ID ' + i]).filter(([i]) => i !== 228))
  const tools = {
    brush: 'Drag to paint. Shift-click or right-click any tile to sample it.',
    box: 'Drag across opposite corners to paint a filled rectangle.',
    fill: 'Replace adjacent tiles sharing this exact tile ID. Diagonals stay separate.',
    pick: 'Choose a tile on the map to use as your brush.',
    restore: 'Drag to restore the original tiles under the brush.',
    pan: 'Drag to scroll a zoomed map. The middle mouse button also pans.',
    stamp: 'Drag a rectangle to copy its tiles without changing the map.',
    paste: 'Click to stamp the copied terrain from this corner. At map edges the pattern is clipped.',
  }
  const amount = n => n.toLocaleString('en-US')
  const clamp = (n, max) => Math.min(max, Math.max(0, n))
  const node = (tag, text) => {
    const el = document.createElement(tag)
    if (text !== undefined) el.textContent = text
    return el
  }
  const make = name => { const div = node('div'); div.className = name; return div }
  const button = (label, fn, disabled = false) => {
    const el = node('button', label)
    el.onclick = fn
    el.disabled = disabled
    return el
  }
  function message(text = '', error = false) {
    $('message').textContent = text
    $('message').className = error ? 'error' : ''
  }
  const demo = (() => {
    const tiles = [], width = 80, height = 56, units = []
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const river = Math.abs(x - (40 + 7 * Math.sin(y / 9)))
        const path = Math.abs(y - (x < 40 ? 14 + x / 5 : 22 + (x - 40) / 2)) < 1.8
        const lake = (x - 15) ** 2 + (y - 44) ** 2 < 70 || (x - 67) ** 2 + (y - 10) ** 2 < 38
        const ridge = Math.cos(x / 4 + y / 5) + Math.sin(y / 3) > 1.4
        tiles.push(path || (river < 8 && y >= 40 && y <= 42) ? 64 : river < 3 || lake ? 96 :
          river < 4 ? 65 : ridge ? 144 : 32 + (x * 31 + y * 13 + y * x) % 3)
      }
    }
    for (const [x, y, slot] of [[12, 11, 1], [20, 30, 2], [65, 36, 6]]) {
      units.push({ x: x * 32, y: y * 32, slot, type: 214 })
      for (let i = 0; i < 6; i++) {
        units.push({ x: x * 32 + 90, y: (y - 3 + i) * 32, slot: 12, type: 176 })
        units.push({ x: (x - 3 + i) * 32, y: y * 32 + 110, slot, type: 0 })
      }
    }
    const locations = Array.from({ length: 64 }, (_, i) => ({
      id: i + 1, name: 'Location ' + (i + 1), left: 0, top: 0, right: 0, bottom: 0,
    }))
    Object.assign(locations[0], { name: 'Bridge', left: 960, top: 1216, right: 1216, bottom: 1408 })
    Object.assign(locations[63], { name: 'Anywhere', right: width * 32, bottom: height * 32 })
    const triggers = [{ record: 1, owners: [1, 2], disabled: false, conditions: [{ kind: 22 }],
      actions: [{ kind: 26, player: 13, modify: 8, amount: 100, resource: 0 }] }]
    return { format: 'map-project-1', name: 'River crossing', width, height, sourceSha256: '0'.repeat(64),
      tileset: 'Practice terrain', melee: false, tiles, units, locations, strings: [], triggers }
  })()

  let original, draft, frequencies, palette, tile, page, area, record, cursor
  let atlas, stamp, paintedTiles, paintedAtlas, resolution = 1
  let tool = 'brush', tab = 'terrain', drag, scale = 1, fit = true
  let undo = [], redo = [], saved, changed = false
  function recipe() {
    const tiles = []
    draft.tiles.forEach((v, i) => { if (v !== original.tiles[i]) tiles.push([i, v]) })
    const triggers = draft.triggers.filter((t, i) => t !== original.triggers[i] &&
      JSON.stringify(t) !== JSON.stringify(original.triggers[i]))
    const locations = draft.locations.filter((r, i) => r !== original.locations[i] &&
      JSON.stringify(r) !== JSON.stringify(original.locations[i])).map(({ id, left, top, right, bottom }) =>
      ({ id, left, top, right, bottom }))
    return { format: 'map-edits-1', sourceSha256: original.sourceSha256, tiles, locations, triggers }
  }
  function status() {
    const edits = recipe()
    const n = edits.tiles.length, a = edits.locations.length, t = edits.triggers.length
    $('changes').textContent = amount(n) + ' tiles  ·  ' + a + ' locations  ·  ' + t + ' triggers edited'
    $('undo').disabled = !undo.length
    $('redo').disabled = !redo.length
    $('reset').disabled = !undo.length && !redo.length
    $('save').disabled = !(n + a + t)
    if (t || a) {
      try { validateEdits(edits, original) } catch (e) {
        $('save').disabled = true
        message(e.message, true)
      }
    }
    changed = JSON.stringify(edits) !== saved
    $('summary').textContent = draft.width + ' × ' + draft.height + ' tiles  ·  ' + draft.tileset +
      '  ·  ' + amount(draft.units.length) + '\u00a0placements  ·  ' + amount(draft.triggers.length) +
      (draft.triggers.length === 1 ? '\u00a0trigger' : '\u00a0triggers')
  }
  // Snapshots share unchanged arrays and records. A brush drag is one undo step.
  function commit(next, refresh = true) {
    undo.push(draft)
    if (undo.length > 48) undo.shift()
    draft = next
    redo = []
    message()
    status()
    if (refresh) render()
    else draw()
  }
  function step(from, to) {
    if (drag || !from.length) return
    to.push(draft)
    draft = from.pop()
    record = Math.min(record, draft.triggers.length) || 1
    message()
    status()
    render()
  }
  $('undo').onclick = () => step(undo, redo)
  $('redo').onclick = () => step(redo, undo)
  $('reset').onclick = () => {
    if (!drag && confirm('Discard all edits and undo history?')) load(original)
  }
  function load(project) {
    original = project
    setArt(null)
    stamp = null
    document.querySelector('[data-tool=paste]').disabled = true
    draft = { ...project, tiles: Uint16Array.from(project.tiles) }
    drag = null
    area = draft.locations.find(r => r.id !== 64 && placed(r))?.id ?? 1
    record = 1
    cursor = { x: Math.floor(project.width / 2), y: Math.floor(project.height / 2) }
    frequencies = new Map()
    for (const n of project.tiles) frequencies.set(n, (frequencies.get(n) ?? 0) + 1)
    palette = [...frequencies.keys()].sort((a, b) => frequencies.get(b) - frequencies.get(a) || a - b)
    tile = palette[0]
    page = 0
    $('filter').value = ''
    undo = []; redo = []
    saved = JSON.stringify(recipe())
    $('name').textContent = original.name
    $('mode').textContent = original === demo ? 'Practice map' : 'Local map  /  ' + original.sourceSha256.slice(0, 12)
    message(original === demo ? 'Try the tools here or open a project JSON from coop-pack. See How to use for commands.' : '')
    selectTool('brush')
    status()
    selectTab('terrain')
    fitMap()
  }
  $('open').onclick = () => $('file').click()
  $('file').onchange = async () => {
    const file = $('file').files[0]
    $('file').value = ''
    if (!file) return
    try {
      check(file.size <= MapModel.limit, 'Use a project or edits JSON file up to 16 MiB.')
      const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()))
      if (data.format === 'map-edits-1') {
        validateEdits(data, original)
        if (changed && !confirm('Replace unsaved edits with this file?')) return
        const next = { ...original, tiles: Uint16Array.from(original.tiles),
          triggers: original.triggers.slice(), locations: original.locations.slice() }
        for (const [i, value] of data.tiles) next.tiles[i] = value
        for (const t of data.triggers) next.triggers[t.record - 1] = t
        for (const r of data.locations) next.locations[r.id - 1] = { ...next.locations[r.id - 1], ...r }
        record = area = 1
        commit(next)
        saved = JSON.stringify(recipe())
        status()
        message('Restored edits from ' + file.name)
      } else {
        validateProject(data)
        if (!changed || confirm('Discard unsaved edits and open the selected map?')) load(data)
      }
    } catch (e) { message(e instanceof SyntaxError ? 'Open project JSON generated with coop-pack map-editor.' : e.message, true) }
  }
  $('save').onclick = () => {
    try {
      const text = JSON.stringify(validateEdits(recipe(), original)) + '\n'
      const blob = new Blob([text], { type: 'application/json' })
      check(blob.size <= MapModel.limit, 'Edit file exceeds 16 MiB. Split the changes across two map copies.')
      const a = node('a')
      a.download = original === demo ? 'practice-edits.json' : 'map-edits.json'
      a.href = URL.createObjectURL(blob)
      document.body.append(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(a.href), 30000)
      saved = text.trimEnd()
      status()
      message(original === demo ? 'Practice edits can be reopened on this sample only.' :
        'Check Downloads for map-edits.json. Use How to use to preview and save the new map.')
    } catch (e) { message(e.message, true) }
  }
  $('help').onclick = () => $('guide').showModal()
  $('close').onclick = () => $('guide').close()
  window.addEventListener('beforeunload', e => { if (changed) { e.preventDefault(); e.returnValue = '' } })
  document.addEventListener('keydown', e => {
    if (drag || $('guide').open || !e.ctrlKey && !e.metaKey || e.target.matches('input,select')) return
    const key = e.key.toLowerCase()
    if (key === 'z' || key === 'y') {
      e.preventDefault()
      if (key === 'y' || e.shiftKey) step(redo, undo)
      else step(undo, redo)
    }
  })

  function selectTab(key) {
    if (drag) canvas.onpointercancel()
    tab = key
    for (const name of tabs) {
      $(name).hidden = name !== key
      $(name + 'Tab').setAttribute('aria-pressed', name === key)
    }
    document.querySelector('.inspector').scrollTop = 0
    render()
  }
  for (const name of tabs) $(name + 'Tab').onclick = () => selectTab(name)
  function render() {
    if (tab === 'terrain') swatches()
    if (tab === 'locations') locationInfo()
    if (tab === 'triggers') triggerInfo()
    canvas.classList.toggle('pan', tab === 'triggers' || tab === 'terrain' && tool === 'pan')
    raster()
    draw()
  }
  function selectTool(name) {
    tool = name
    for (const b of $('tools').children) b.setAttribute('aria-pressed', b.dataset.tool === name)
    $('size').disabled = !['brush', 'restore'].includes(name)
    $('toolHelp').textContent = (name === 'paste' ? stamp.width + ' × ' + stamp.height + ' tiles. ' : '') + tools[name]
    canvas.classList.toggle('pan', name === 'pan')
    draw()
  }
  for (const b of $('tools').children) b.onclick = () => selectTool(b.dataset.tool)
  $('size').onchange = () => draw()

  function color(id) {
    const sample = { 32: '#416354', 33: '#486e5e', 34: '#446856', 64: '#b89c6f', 65: '#826f4c', 96: '#296584', 144: '#284447' }
    if (original === demo) return sample[id]
    const group = id >> 4
    return 'hsl(' + ((group * 137 + 224) % 360) + ' 33% ' + (29 + ((id & 15) * 7 % 22)) + '%)'
  }
  function chooseTile(id) {
    tile = id
    if (!['brush', 'box', 'fill'].includes(tool)) selectTool('brush')
    swatches()
    draw()
  }
  function swatches() {
    const tiles = palette.filter(id => String(id).includes($('filter').value.trim()))
    const pages = Math.max(1, Math.ceil(tiles.length / 18))
    page = clamp(page, pages - 1)
    $('pages').hidden = pages === 1
    $('page').textContent = (page + 1) + ' / ' + pages
    $('prev').disabled = !page
    $('next').disabled = page + 1 === pages
    $('paletteCount').textContent = 'Tile ' + tile + ' · ' + amount(palette.length) + ' IDs'
    const list = $('swatches')
    list.replaceChildren()
    for (const id of tiles.slice(page * 18, page * 18 + 18)) {
      const b = button('', () => chooseTile(id))
      const icon = node('canvas')
      icon.width = icon.height = 30
      const c = icon.getContext('2d')
      if (atlas) artTile(c, id, 0, 0, 30)
      else { c.fillStyle = color(id); c.fillRect(0, 0, 30, 30) }
      const label = node('div', '#' + id)
      label.append(node('span', amount(frequencies.get(id)) + ' cells'))
      b.title = 'Original group ' + (id >> 4) + ' · variation ' + (id & 15)
      b.setAttribute('aria-pressed', id === tile)
      b.append(icon, label)
      list.append(b)
    }
    if (!tiles.length) list.append(node('p', 'No matching IDs.'))
  }
  $('filter').oninput = () => { page = 0; swatches() }
  $('next').onclick = () => { page++; swatches() }
  $('prev').onclick = () => { page--; swatches() }

  function setArt(data) {
    atlas = data
    $('artMode').textContent = atlas ? 'Local tileset' : 'Schematic view'
    $('loadArt').textContent = atlas ? 'Clear tileset' : 'Load tileset'
    $('colorHint').hidden = !!atlas
  }
  $('loadArt').onclick = () => {
    if (!atlas) return $('artFiles').click()
    setArt(null)
    message()
    render()
  }
  $('artFiles').onchange = async () => {
    const source = original
    const list = Array.from($('artFiles').files)
    $('artFiles').value = ''
    if (!list.length) return
    try {
      check(list.length === 4, 'Select a CV5, VX4 or VX4EX, VR4 and WPE together.')
      check(palette.length <= 8192, 'Local art preview supports up to 8,192 distinct tile IDs.')
      const files = {}
      for (const file of list) {
        const key = file.name.split('.').pop().toLowerCase()
        check(Object.hasOwn(MapModel.artLimits, key) && !files[key] && file.size <= MapModel.artLimits[key],
          'Choose a single matching set of terrain files within the size limits.')
        files[key] = new Uint8Array(await file.arrayBuffer())
      }
      if (source !== original) return
      const tilePixels = MapModel.makeRenderer(files)
      const image = node('canvas'), lookup = new Map()
      image.width = 2048
      image.height = Math.ceil(palette.length / 64) * 32
      const brush = image.getContext('2d')
      for (const [i, id] of palette.entries()) {
        const x = i % 64 * 32, y = Math.floor(i / 64) * 32
        brush.putImageData(new ImageData(tilePixels(id), 32, 32), x, y)
        lookup.set(id, [x, y])
      }
      setArt({ image, lookup })
      render()
      message('Local terrain preview loaded. Confirm that the files match the map’s tileset.')
    } catch (e) { message(e.message, true) }
  }
  function artTile(context, id, x, y, size) {
    const [u, v] = atlas.lookup.get(id)
    context.drawImage(atlas.image, u, v, 32, 32, x * size, y * size, size, size)
  }
  function raster() {
    // Owner and trigger form changes do not invalidate the terrain layer.
    if (draft.tiles === paintedTiles && atlas === paintedAtlas) return
    paintedTiles = draft.tiles
    paintedAtlas = atlas
    resolution = atlas ? Math.min(32, Math.floor(4096 / Math.max(draft.width, draft.height))) : 1
    surface.width = draft.width * resolution
    surface.height = draft.height * resolution
    const colors = new Map()
    draft.tiles.forEach((v, i) => {
      if (atlas) return artTile(terrain, v, i % draft.width, Math.floor(i / draft.width), resolution)
      if (!colors.has(v)) colors.set(v, color(v))
      terrain.fillStyle = colors.get(v)
      terrain.fillRect(i % draft.width, Math.floor(i / draft.width), 1, 1)
    })
  }
  const index = p => p.x + p.y * draft.width
  const boundsOf = (a, b) => ({ left: Math.min(a.x, b.x), top: Math.min(a.y, b.y),
    right: Math.max(a.x, b.x) + 1, bottom: Math.max(a.y, b.y) + 1 })
  function draw() {
    if (!draft) return
    const w = canvas.width, h = canvas.height, dx = w / draft.width, dy = h / draft.height
    ctx.imageSmoothingEnabled = !!atlas && scale < resolution
    ctx.drawImage(surface, 0, 0, w, h)
    if ($('grid').checked && dx >= 5) {
      ctx.beginPath()
      for (let x = 0; x < draft.width; x++) {
        const X = Math.round(x * dx) + .5
        ctx.moveTo(X, 0); ctx.lineTo(X, h)
      }
      for (let y = 0; y < draft.height; y++) {
        const Y = Math.round(y * dy) + .5
        ctx.moveTo(0, Y); ctx.lineTo(w, Y)
      }
      ctx.strokeStyle = '#08121a55'
      ctx.stroke()
    }
    const badge = (text, x, y, color) => {
      ctx.font = 'bold 12px Consolas,monospace'
      const width = ctx.measureText(text).width + 12
      x = clamp(x, w - width); y = clamp(y, h - 19)
      ctx.fillStyle = '#061420ee'; ctx.fillRect(x, y, width, 19)
      ctx.fillStyle = color; ctx.fillText(text, x + 6, y + 13)
    }
    const box = (r, color) => {
      const x = r.left * dx, y = r.top * dy, a = (r.right - r.left) * dx, b = (r.bottom - r.top) * dy
      ctx.fillStyle = color + '26'; ctx.fillRect(x, y, a, b)
      ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.strokeRect(x + .5, y + .5, a - 1, b - 1)
      ctx.lineWidth = 1
    }
    let hovered = ''
    if ($('areas').checked) {
      const refs = new Set()
      const active = draft.triggers[record - 1]
      if (tab === 'triggers' && active && !active.locked) {
        for (const row of [...active.conditions, ...active.actions]) {
          refs.add(row.location)
          refs.add(row.destination)
        }
      }
      for (const r of draft.locations) {
        if (!placed(r) || r.id === 64) continue
        const selected = tab === 'locations' && r.id === area || refs.has(r.id)
        const tint = selected ? '#ffc576' : '#e7f4ff'
        box({ left: r.left / 32, top: r.top / 32, right: r.right / 32, bottom: r.bottom / 32 }, tint)
        if (selected || draft.locations.length < 12 || r.left <= cursor.x * 32 && r.right > cursor.x * 32 &&
          r.top <= cursor.y * 32 && r.bottom > cursor.y * 32) {
          badge(r.id + ' · ' + r.name.slice(0, 24), r.left * dx / 32, r.top * dy / 32 - 19, tint)
        }
      }
    }
    if ($('units').checked) {
      for (const u of draft.units) {
        const x = u.x / 32 * dx, y = u.y / 32 * dy
        const mineral = u.type >= 176 && u.type <= 178
        const tint = mineral ? '#80d7ff' : u.type === 188 ? '#c4ec6e' :
          ['#fff', '#76f2cd', '#ffcb77', '#b3b4ff', '#e68fee', '#a0e5ff', '#ff8474', '#d1ec80', '#ff94b3'][u.slot] ?? '#ddd'
        if (cursor.x === Math.floor(u.x / 32) && cursor.y === Math.floor(u.y / 32)) {
          hovered = u.type === 214 ? 'P' + u.slot + ' start' :
            mineral ? 'Minerals' : u.type === 188 ? 'Geyser' : 'P' + u.slot + ' · ' + (unitOptions[u.type] ?? u.type)
        }
        const size = Math.min(12, Math.max(3, dx * (u.type >= 106 ? 1 : .65)))
        ctx.fillStyle = tint; ctx.strokeStyle = '#091520'
        if (u.type === 214) badge('P' + u.slot, x - 14, y - 9, tint)
        else if (u.type < 106) {
          ctx.beginPath(); ctx.arc(x, y, size / 2, 0, 2 * Math.PI)
          ctx.fill(); ctx.stroke()
        } else {
          ctx.fillRect(x - size / 2, y - size / 2, size, size)
          ctx.strokeRect(x - size / 2, y - size / 2, size, size)
        }
      }
    }
    if (drag && ['box', 'region', 'stamp'].includes(drag.tool)) box(boundsOf(drag.start, cursor), '#ffcc84')
    else if (tab === 'terrain' && tool === 'paste') {
      box({ left: cursor.x, top: cursor.y, right: cursor.x + stamp.width, bottom: cursor.y + stamp.height }, '#ffcc84')
    }
    else if (tab !== 'triggers' && !(tab === 'terrain' && tool === 'pan')) {
      const n = tab === 'terrain' && ['brush', 'restore'].includes(tool) ? (Number($('size').value) - 1) / 2 : 0
      box({ left: cursor.x - n, top: cursor.y - n, right: cursor.x + n + 1, bottom: cursor.y + n + 1 }, '#ffffff')
    }
    $('coords').textContent = 'X ' + cursor.x + '   Y ' + cursor.y + '   ·   #' +
      (drag?.tiles ?? draft.tiles)[index(cursor)] + (hovered ? '   ·   ' + hovered : '')
    $('details').textContent = amount(w) + ' × ' + amount(h) + ' px'
  }
  for (const key of ['grid', 'areas', 'units']) $(key).onchange = draw
  function zoom(next, fitting = false) {
    const cx = (view.scrollLeft + view.clientWidth / 2) / Math.max(view.clientWidth, canvas.width)
    const cy = (view.scrollTop + view.clientHeight / 2) / Math.max(view.clientHeight, canvas.height)
    fit = fitting
    scale = Math.max(.1, Math.min(48, 4096 / Math.max(draft.width, draft.height), next))
    canvas.width = Math.max(1, Math.floor(draft.width * scale))
    canvas.height = Math.max(1, Math.floor(draft.height * scale))
    view.scrollLeft = cx * canvas.width - view.clientWidth / 2
    view.scrollTop = cy * canvas.height - view.clientHeight / 2
    $('plus').disabled = scale >= Math.min(48, 4096 / Math.max(draft.width, draft.height))
    $('minus').disabled = scale <= 1
    draw()
  }
  function fitMap() { zoom(Math.min((view.clientWidth - 20) / draft.width, (view.clientHeight - 20) / draft.height), true) }
  $('fit').onclick = fitMap
  $('plus').onclick = () => zoom(scale * 1.5)
  $('minus').onclick = () => zoom(Math.max(1, scale / 1.5))
  new ResizeObserver(() => { if (fit && draft) fitMap() }).observe(view)

  function point(e) {
    const rect = canvas.getBoundingClientRect()
    return { x: clamp(Math.floor((e.clientX - rect.left) * draft.width / rect.width), draft.width - 1),
      y: clamp(Math.floor((e.clientY - rect.top) * draft.height / rect.height), draft.height - 1) }
  }
  function paint(r) {
    for (let y = Math.max(0, r.top); y < Math.min(draft.height, r.bottom); y++) {
      for (let x = Math.max(0, r.left); x < Math.min(draft.width, r.right); x++) {
        const i = y * draft.width + x
        const value = drag.tool === 'restore' ? original.tiles[i] : tile
        if (drag.tiles[i] === value) continue
        drag.tiles[i] = value
        if (atlas) artTile(terrain, value, x, y, resolution)
        else { terrain.fillStyle = color(value); terrain.fillRect(x, y, 1, 1) }
      }
    }
  }
  function stroke(from) {
    const dx = cursor.x - from.x, dy = cursor.y - from.y
    const steps = Math.max(1, Math.abs(dx), Math.abs(dy))
    const radius = (Number($('size').value) - 1) / 2
    for (let i = 0; i <= steps; i++) {
      const x = Math.round(from.x + dx * i / steps), y = Math.round(from.y + dy * i / steps)
      paint({ left: x - radius, top: y - radius, right: x + radius + 1, bottom: y + radius + 1 })
    }
  }
  function begin(mode, e) {
    if (mode === 'stamp') {
      drag = { tool: mode, start: cursor }
      return
    }
    if (mode === 'paste') {
      const tiles = draft.tiles.slice()
      MapModel.putStamp(tiles, draft.width, stamp, cursor.x, cursor.y)
      if (tiles.some((v, i) => v !== draft.tiles[i])) commit({ ...draft, tiles })
      return
    }
    if (mode === 'pan') {
      if (e) drag = { tool: 'pan', x: e.clientX + view.scrollLeft, y: e.clientY + view.scrollTop }
      return
    }
    if (mode === 'pick') {
      const id = draft.tiles[index(cursor)]
      $('filter').value = ''
      page = Math.floor(palette.indexOf(id) / 18)
      chooseTile(id)
      return
    }
    if (mode === 'region') {
      if (!draft.locations.length || area === 64) return message('Select a location other than Anywhere.', true)
      drag = { tool: mode, start: cursor }
      return
    }
    if (mode === 'fill') {
      if (draft.tiles[index(cursor)] === tile) return
      const tiles = draft.tiles.slice()
      flood(tiles, draft.width, index(cursor), tile)
      return commit({ ...draft, tiles })
    }
    drag = { tool: mode, start: cursor, tiles: draft.tiles.slice() }
    if (mode !== 'box') stroke(cursor)
    draw()
  }
  function finish() {
    if (!drag) return
    const action = drag
    if (action.tool === 'box') paint(boundsOf(action.start, cursor))
    drag = null
    if (action.tool === 'stamp') {
      stamp = MapModel.takeStamp(draft.tiles, draft.width, boundsOf(action.start, cursor))
      document.querySelector('[data-tool=paste]').disabled = false
      selectTool('paste')
    } else if (action.tool === 'region') {
      const r = boundsOf(action.start, cursor)
      const locations = draft.locations.slice()
      locations[area - 1] = { ...locations[area - 1], left: r.left * 32, top: r.top * 32,
        right: r.right * 32, bottom: r.bottom * 32 }
      $('areas').checked = true
      commit({ ...draft, locations })
    } else if (action.tiles && action.tiles.some((v, i) => v !== draft.tiles[i])) {
      paintedTiles = action.tiles
      commit({ ...draft, tiles: action.tiles }, false)
    } else draw()
  }
  canvas.oncontextmenu = e => e.preventDefault()
  canvas.onpointerdown = e => {
    if (!e.isPrimary || drag) return
    cursor = point(e)
    canvas.focus({ preventScroll: true })
    canvas.setPointerCapture(e.pointerId)
    begin(e.button === 1 || tab === 'triggers' ? 'pan' : tab === 'locations' ? 'region' :
      e.button === 2 || e.shiftKey ? 'pick' : tool, e)
  }
  canvas.onpointermove = e => {
    if (!e.isPrimary) return
    if (drag?.tool === 'pan') {
      view.scrollLeft = drag.x - e.clientX
      view.scrollTop = drag.y - e.clientY
      return
    }
    const before = cursor
    cursor = point(e)
    if (index(cursor) === index(before)) return
    if (drag && ['brush', 'restore'].includes(drag.tool)) stroke(before)
    draw()
  }
  canvas.onpointerup = e => {
    if (!e.isPrimary || !drag) return
    canvas.onpointermove(e)
    finish()
  }
  canvas.onpointercancel = () => { drag = null; paintedTiles = null; raster(); draw() }
  canvas.onblur = () => { if (drag) canvas.onpointercancel() }
  canvas.onkeydown = e => {
    if (e.key === 'Escape') { canvas.onpointercancel(); return }
    if (e.key === ' ') {
      e.preventDefault()
      if (drag) return finish()
      if (tab === 'triggers') return
      begin(tab === 'locations' ? 'region' : e.shiftKey ? 'pick' : tool)
      if (drag && !['box', 'region', 'stamp'].includes(drag.tool)) finish()
      draw()
      return
    }
    if (!e.key.startsWith('Arrow')) return
    e.preventDefault()
    cursor = { x: clamp(cursor.x + (e.key === 'ArrowRight') - (e.key === 'ArrowLeft'), draft.width - 1),
      y: clamp(cursor.y + (e.key === 'ArrowDown') - (e.key === 'ArrowUp'), draft.height - 1) }
    const target = canvas.getBoundingClientRect(), frame = view.getBoundingClientRect()
    const x = target.left + scale * cursor.x, y = target.top + scale * cursor.y
    if (x < frame.left || x + scale > frame.right) view.scrollLeft += x - frame.left - frame.width / 2
    if (y < frame.top || y + scale > frame.bottom) view.scrollTop += y - frame.top - frame.height / 2
    draw()
  }

  function locationInfo() {
    $('region').replaceChildren(...draft.locations.map(r =>
      new Option(r.id + ' · ' + r.name + (placed(r) ? '' : '  (empty)'), r.id)))
    const r = draft.locations[area - 1]
    $('region').value = area
    $('region').disabled = !r
    $('restoreRegion').disabled = !r || r === original.locations[area - 1]
    $('regionInfo').textContent = !r ? 'No location table in this map.' : !placed(r) ?
      'Empty slot. Drag on the map to define it.' : 'Pixels (' + r.left + ', ' + r.top + ') to (' + r.right + ', ' + r.bottom + ')'
  }
  $('region').onchange = () => { area = Number($('region').value); $('areas').checked = true; draw(); locationInfo() }
  $('restoreRegion').onclick = () => {
    const locations = draft.locations.slice()
    locations[area - 1] = original.locations[area - 1]
    commit({ ...draft, locations })
  }

  function summary(t) {
    return '#' + t.record + '  ·  ' + (t.locked ? 'Read-only' :
      (t.disabled ? 'Off  ·  ' : '') + definitions.conditions[t.conditions[0].kind][0] + '  →  ' +
      definitions.actions[t.actions[0].kind][0])
  }
  function updateTrigger(mutate, refresh = true) {
    const triggers = draft.triggers.slice()
    const current = structuredClone(triggers[record - 1])
    mutate(current)
    triggers[record - 1] = current
    commit({ ...draft, triggers }, refresh)
  }
  $('records').onchange = () => { record = Number($('records').value); triggerInfo(); draw() }
  $('addTrigger').onclick = () => {
    record = draft.triggers.length + 1
    const item = { record, owners: [1], disabled: false, conditions: [{ kind: 22 }],
      actions: [{ kind: 26, player: 13, modify: 8, amount: 50, resource: 0 }] }
    commit({ ...draft, triggers: [...draft.triggers, item] })
    document.querySelector('.inspector').scrollTop = 0
  }
  function triggerInfo() {
    const root = $('trigger')
    root.replaceChildren()
    $('addTrigger').disabled = draft.melee || draft.triggers.length >= 8192
    $('records').replaceChildren(...draft.triggers.map(t => new Option(summary(t), t.record)))
    $('records').value = record
    $('records').disabled = !draft.triggers.length
    const t = draft.triggers[record - 1]
    if (!t) {
      root.append(node('p', draft.melee ? 'Native melee uses its own endings. Triggers are disabled.' :
        'No triggers yet. Add a record to define its owners, conditions and actions.'))
      return
    }
    if (t.locked) {
      root.append(node('p', t.locked + '. This record will be preserved byte for byte.'))
      return
    }
    const checkbox = (text, checked, fn) => {
      const label = node('label'), box = node('input')
      box.type = 'checkbox'; box.checked = checked
      box.onchange = () => fn(box.checked)
      label.append(box, text)
      return label
    }
    const bar = make('split')
    bar.append(checkbox('Enabled', !t.disabled, value => updateTrigger(item => { item.disabled = !value })))
    if (record <= original.triggers.length) {
      bar.append(button('Restore record', () => {
        const triggers = draft.triggers.slice()
        triggers[record - 1] = original.triggers[record - 1]
        commit({ ...draft, triggers })
      }, t === original.triggers[record - 1]))
    } else {
      bar.append(button('Remove new record', () => {
        const triggers = draft.triggers.slice()
        triggers.splice(record - 1, 1)
        for (let i = record - 1; i < triggers.length; i++) triggers[i] = { ...triggers[i], record: i + 1 }
        record = Math.min(record, triggers.length) || 1
        commit({ ...draft, triggers })
      }))
    }
    const group = make('owners')
    for (const [id, name] of Object.entries(owners)) {
      const key = Number(id)
      group.append(checkbox(name, t.owners.includes(key), value => updateTrigger(current => {
        current.owners = value ? [...current.owners, key].sort((a, b) => a - b) : current.owners.filter(n => n !== key)
      })))
    }
    const ownersTitle = make('split')
    ownersTitle.append(node('h3', 'Run for'), button('Duplicate', () => {
      const copy = structuredClone(draft.triggers[record - 1])
      copy.record = record = draft.triggers.length + 1
      copy.disabled = true
      commit({ ...draft, triggers: [...draft.triggers, copy] })
      message('Copied to #' + record + '. Enable it after changing its conditions, actions or owners.')
    }, draft.triggers.length >= 8192))
    root.append(bar, ownersTitle, group)
    for (const type of ['conditions', 'actions']) {
      const conditions = type === 'conditions'
      const list = t[type]
      const title = make('split')
      title.append(node('h3', (conditions ? 'When all' : 'Then in order') + ' · ' + list.length),
        button(conditions ? '+ Condition' : '+ Action', () => updateTrigger(current => {
          current[type].push(conditions ? { kind: 22 } : { kind: 3 })
        }), list.length >= (conditions ? 16 : 64)))
      root.append(title)
      for (const [i, row] of list.entries()) root.append(operation(type, row, i, list.length))
    }
    root.append(node('p', 'Unit names are stock hints. Triggers run once for each owner unless preserved. Keep both commanders’ victory and defeat paths.'))
  }

  function operation(type, row, i, length) {
    const ctrl = make('operation')
    const head = make('split')
    const selector = node('select')
    const group = type === 'conditions' ? 'Condition ' : 'Action '
    selector.setAttribute('aria-label', group + (i + 1))
    for (const [id, [name, ...keys]] of Object.entries(definitions[type])) {
      const option = new Option(name, id)
      option.disabled = keys.some(key => {
        const values = menu(key, draft)
        return values && !Object.keys(values).length
      })
      selector.add(option)
    }
    selector.value = row.kind
    selector.onchange = () => {
      const kind = Number(selector.value)
      const next = { kind }
      for (const key of definitions[type][kind].slice(1)) {
        const options = menu(key, draft)
        next[key] = key === 'player' ? 13 : options ? Number(Object.keys(options)[0]) : bounds[key][0]
      }
      updateTrigger(t => { t[type][i] = next })
    }
    const earlier = button('↑', () => updateTrigger(t => {
      const list = t[type]
      const prior = list[i - 1]; list[i - 1] = list[i]; list[i] = prior
    }), i === 0)
    const remove = button('×', () => updateTrigger(t => t[type].splice(i, 1)), length <= 1)
    earlier.setAttribute('aria-label', 'Move ' + group + (i + 1) + ' up')
    remove.setAttribute('aria-label', 'Remove ' + group + (i + 1))
    head.append(node('span', i + 1), selector, earlier, remove)
    ctrl.append(head)
    const fields = make('fields')
    for (const key of definitions[type][row.kind].slice(1)) {
      const label = node('label', labels[key])
      const values = key === 'unit' || key === 'create' ? unitOptions : menu(key, draft)
      const field = node(values ? 'select' : 'input')
      if (values) {
        for (const [code, name] of Object.entries(values)) {
          if (key === 'create' && Number(code) > 227) continue
          field.add(new Option(name, code))
        }
        field.onchange = () => updateTrigger(t => { t[type][i][key] = Number(field.value) }, false)
      } else {
        field.type = 'number'; field.required = true
        field.min = bounds[key][0]; field.max = bounds[key][1]
        field.oninput = () => updateTrigger(t => {
          t[type][i][key] = field.value === '' ? null : Number(field.value)
        }, false)
      }
      field.name = key
      field.value = row[key] ?? ''
      label.append(field); fields.append(label)
    }
    if (fields.children.length) ctrl.append(fields)
    return ctrl
  }
  load(demo)
})()
