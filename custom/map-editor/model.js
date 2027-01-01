// Shared by the local file:// editor and the kit. Only the kit reads map bytes.
const MapModel = (() => {
  'use strict'
  const limit = 16 * 1024 * 1024
  const range = (n, count) => Array.from({ length: count }, (_, i) => n + i)
  const options = values => Object.fromEntries(values.map(n => [n, 'P' + n]))
  const owners = { ...options(range(1, 8)), 18: 'All players', 19: 'Force 1', 20: 'Force 2', 21: 'Force 3', 22: 'Force 4' }
  const player = Object.fromEntries(Object.entries(owners).map(([n, label]) => [n - 1, label]))
  Object.assign(player, { 11: 'P12 · Neutral', 13: 'Current player', 14: 'Enemies', 15: 'Allies' })
  const choices = {
    player, compare: { 0: 'At least', 1: 'At most', 10: 'Exactly' }, resource: { 0: 'Minerals', 1: 'Gas', 2: 'Both' },
    modify: { 7: 'Set to', 8: 'Add', 9: 'Subtract' }, state: { 2: 'Set', 3: 'Cleared' },
    change: { 4: 'Set', 5: 'Clear', 6: 'Toggle' }, order: { 0: 'Move', 1: 'Patrol', 2: 'Attack' },
  }
  const labels = { player: 'Player', compare: 'Test', resource: 'Resource', modify: 'Operation',
    amount: 'Amount', seconds: 'Seconds', switch: 'Switch', state: 'State', change: 'Operation', order: 'Order',
    location: 'Location', destination: 'Destination', unit: 'Unit ID', create: 'Unit ID', count: 'Count (0 = all)',
    quantity: 'Count', string: 'Map text', ms: 'Wait (ms)' }
  const bounds = { switch: [1, 256], amount: [0, 4294967295], seconds: [0, 4294967295], ms: [0, 4294967295],
    unit: [0, 232], create: [0, 227], count: [0, 255], quantity: [1, 255] }
  const definitions = {
    conditions: {
      22: ['Always'], 23: ['Never'], 1: ['Countdown', 'compare', 'seconds'],
      2: ['Command units', 'player', 'compare', 'amount', 'unit'],
      3: ['Bring units', 'player', 'compare', 'amount', 'unit', 'location'],
      4: ['Accumulate resources', 'player', 'compare', 'amount', 'resource'],
      5: ['Kills', 'player', 'compare', 'amount', 'unit'],
      11: ['Switch', 'switch', 'state'], 12: ['Elapsed time', 'compare', 'seconds'],
      14: ['Opponents', 'player', 'compare', 'amount'],
    },
    actions: {
      1: ['Victory'], 2: ['Defeat'], 3: ['Preserve trigger'], 4: ['Wait', 'ms'],
      9: ['Display text', 'string'], 10: ['Center view', 'location'], 12: ['Set objectives', 'string'],
      13: ['Set switch', 'switch', 'change'], 14: ['Set countdown', 'modify', 'seconds'],
      22: ['Kill unit', 'player', 'unit'], 23: ['Kill unit at', 'count', 'player', 'unit', 'location'],
      24: ['Remove unit', 'player', 'unit'], 25: ['Remove unit at', 'count', 'player', 'unit', 'location'],
      26: ['Set resources', 'player', 'modify', 'amount', 'resource'],
      28: ['Minimap ping', 'location'], 39: ['Move units', 'count', 'player', 'unit', 'location', 'destination'],
      44: ['Create units', 'quantity', 'player', 'create', 'location'],
      46: ['Order units', 'player', 'unit', 'location', 'order', 'destination'], 47: ['Comment', 'string'],
      54: ['Pause timer'], 55: ['Resume timer'], 56: ['Draw'],
    },
  }
  function check(ok, message) { if (!ok) throw Error(message) }
  const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi
  function fields(obj, allowed) {
    check(obj && typeof obj === 'object' && !Array.isArray(obj) &&
      Object.keys(obj).every(k => allowed.includes(k)), 'Unknown or invalid edit field.')
  }
  function list(items, max, label, min = 0) {
    check(Array.isArray(items) && int(items.length, min, max), 'Expected ' + min + '–' + max + ' ' + label + '.')
  }
  const placed = r => r.left !== r.right && r.top !== r.bottom
  function menu(key, project) {
    if (key === 'string') return Object.fromEntries(project.strings.map(([n, text]) => [n, n + ' · ' + text]))
    if (key === 'location' || key === 'destination') return Object.fromEntries(project.locations
      .filter(placed).map(r => [r.id, r.id + ' · ' + r.name]))
    return choices[key]
  }
  function validateRow(row, group, project) {
    const def = definitions[group][row?.kind]
    check(Number.isInteger(row?.kind) && Array.isArray(def), 'Unsupported trigger operation.')
    fields(row, ['kind', ...def.slice(1)])
    for (const key of def.slice(1)) {
      const value = row[key]
      const ok = key === 'string' ? project.strings.some(([id]) => id === value)
        : ['location', 'destination'].includes(key) ? int(value, 1, project.locations.length) && placed(project.locations[value - 1])
        : choices[key] ? Number.isInteger(value) && Object.hasOwn(choices[key], value)
        : int(value, ...bounds[key]) && !(key === 'unit' && value === 228)
      check(ok, 'Check ' + labels[key] + ' for ' + def[0] + '.')
    }
  }
  function validateTrigger(trigger, project) {
    fields(trigger, ['record', 'owners', 'disabled', 'conditions', 'actions'])
    check(int(trigger.record, 1, 8192) && typeof trigger.disabled === 'boolean', 'Invalid trigger number or state.')
    list(trigger.owners, 13, 'trigger owners', 1)
    check(new Set(trigger.owners).size === trigger.owners.length &&
      trigger.owners.every(n => Number.isInteger(n) && Object.hasOwn(owners, n)), 'Invalid trigger owners.')
    for (const group of ['conditions', 'actions']) {
      list(trigger[group], group === 'conditions' ? 16 : 64, group, 1)
      for (const row of trigger[group]) validateRow(row, group, project)
    }
  }
  function validateProject(p) {
    check(p?.format === 'map-project-1' && typeof p.sourceSha256 === 'string' && /^[0-9a-f]{64}$/.test(p.sourceSha256) &&
      typeof p.name === 'string' && typeof p.tileset === 'string' && typeof p.melee === 'boolean' &&
      int(p.width, 1, 512) && int(p.height, 1, 512), 'Open a Map Kit map project JSON.')
    const size = p.width * p.height
    list(p.tiles, size, 'tiles', size)
    check(p.tiles.every(n => int(n, 0, 65535)), 'Invalid terrain tile.')
    list(p.units, 8192, 'placements')
    for (const u of p.units) check(u && int(u.x, 0, 65535) && int(u.y, 0, 65535) &&
      int(u.type, 0, 65535) && int(u.slot, 1, 256), 'Invalid unit marker.')
    list(p.locations, 255, 'locations')
    for (const [i, r] of p.locations.entries()) check(r?.id === i + 1 && typeof r.name === 'string' &&
      ['left', 'top', 'right', 'bottom'].every(k => int(r[k], -2147483648, 2147483647)), 'Invalid location.')
    list(p.strings, 1024, 'map strings')
    for (const entry of p.strings) check(Array.isArray(entry) && int(entry[0], 1, 1024) && typeof entry[1] === 'string', 'Invalid map text.')
    list(p.triggers, 8192, 'triggers')
    for (const [i, t] of p.triggers.entries()) {
      check(t?.record === i + 1, 'Invalid trigger order.')
      if (typeof t.locked !== 'string' || !t.locked) validateTrigger(t, p)
    }
    return p
  }
  function validateEdits(recipe, project) {
    fields(recipe, ['format', 'sourceSha256', 'tiles', 'triggers', 'locations'])
    check(recipe.format === 'map-edits-1' && recipe.sourceSha256 === project.sourceSha256, 'Map changed. Open the original map project.')
    list(recipe.tiles, project.tiles.length, 'tile edits')
    list(recipe.locations, project.locations.length, 'location edits')
    list(recipe.triggers, 8192, 'trigger edits')
    check(recipe.tiles.length || recipe.triggers.length || recipe.locations.length, 'Make an edit first.')
    const palette = new Set(project.tiles)
    const seen = new Set()
    for (const cell of recipe.tiles) {
      check(Array.isArray(cell) && cell.length === 2 && int(cell[0], 0, project.tiles.length - 1) &&
        palette.has(cell[1]) && !seen.has(cell[0]), 'Use distinct cells and tiles sampled from this map.')
      seen.add(cell[0])
    }
    const locations = project.locations.slice()
    seen.clear()
    for (const r of recipe.locations) {
      fields(r, ['id', 'left', 'top', 'right', 'bottom'])
      check(int(r.id, 1, locations.length) && r.id !== 64 && !seen.has(r.id) &&
        int(r.left, 0, project.width * 32 - 1) && int(r.right, r.left + 1, project.width * 32) &&
        int(r.top, 0, project.height * 32 - 1) && int(r.bottom, r.top + 1, project.height * 32),
      'Draw a location inside the map. Keep Anywhere unchanged.')
      seen.add(r.id)
      locations[r.id - 1] = { ...locations[r.id - 1], ...r }
    }
    check(!project.melee || !recipe.triggers.length, 'Melee maps cannot contain scenario triggers.')
    let last = 0, count = project.triggers.length
    const resolved = { ...project, locations }
    for (const t of recipe.triggers) {
      validateTrigger(t, resolved)
      check(t.record > last && t.record <= count + 1 && !project.triggers[t.record - 1]?.locked,
        'Use ordered records. Preserve read-only triggers and append new records without gaps.')
      count = Math.max(count, t.record)
      last = t.record
    }
    return recipe
  }

  // Four-connected flood fill, never across a row boundary.
  function flood(tiles, width, start, tile) {
    const before = tiles[start]
    if (before === tile) return
    const pending = [start]
    while (pending.length) {
      const i = pending.pop()
      if (tiles[i] !== before) continue
      tiles[i] = tile
      if (i % width) pending.push(i - 1)
      if (i % width < width - 1) pending.push(i + 1)
      if (i >= width) pending.push(i - width)
      if (i + width < tiles.length) pending.push(i + width)
    }
  }
  // Copy from the current draft. A stamp can overlap its original source.
  function takeStamp(tiles, width, r) {
    const w = r.right - r.left, h = r.bottom - r.top
    const pixels = new Uint16Array(w * h)
    for (let y = 0; y < h; y++) {
      const start = (r.top + y) * width + r.left
      pixels.set(tiles.subarray(start, start + w), y * w)
    }
    return { width: w, height: h, pixels }
  }
  function putStamp(tiles, width, stamp, x, y) {
    const count = Math.min(stamp.width, width - x)
    for (let i = 0; i < stamp.height && i + y < tiles.length / width; i++) {
      const start = i * stamp.width
      tiles.set(stamp.pixels.subarray(start, start + count), (i + y) * width + x)
    }
  }

  // Optional Classic terrain preview. Components come from a local file
  // selection and never enter the project, edits, or map archive.
  const artLimits = { cv5: 2048 * 52, vx4: 65536 * 32, vx4ex: 65536 * 64, vr4: 16 * 1024 * 1024, wpe: 1024 }
  function makeRenderer(files) {
    const format = files.vx4ex ? 'vx4ex' : 'vx4'
    const size = format === 'vx4' ? 2 : 4
    check(!(files.vx4 && files.vx4ex), 'Choose one VX4 or VX4EX file.')
    function records(key, width) {
      const data = files[key]
      check(data instanceof Uint8Array && int(data.length, width, artLimits[key]) && data.length % width === 0,
        'Missing or incomplete ' + key.toUpperCase() + ' data.')
      return new DataView(data.buffer, data.byteOffset, data.byteLength)
    }
    const cv5 = records('cv5', 52), refs = records(format, size * 16)
    const pixels = records('vr4', 64), colors = records('wpe', 1024)
    return id => {
      const offset = ((id & 0x7ff0) >> 4) * 52 + 20 + (id & 15) * 2
      check(offset + 2 <= cv5.byteLength, 'No CV5 group for tile ' + id + '.')
      const row = cv5.getUint16(offset, true) * 16 * size
      check(row + 16 * size <= refs.byteLength, 'Missing megatile for tile ' + id + '.')
      const out = new Uint8ClampedArray(4096)
      for (let i = 0; i < 16; i++) {
        const p = row + i * size
        const ref = size === 2 ? refs.getUint16(p, true) : refs.getUint32(p, true)
        const start = (ref >>> 1) * 64
        check(start + 64 <= pixels.byteLength, 'Missing minitile for tile ' + id + '.')
        for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
          const color = pixels.getUint8(start + 8 * y + (ref & 1 ? 7 - x : x)) * 4
          const index = ((8 * Math.floor(i / 4) + y) * 32 + 8 * (i % 4) + x) * 4
          for (let c = 0; c < 3; c++) out[index + c] = colors.getUint8(color + c)
          out[index + 3] = 255
        }
      }
      return out
    }
  }
  return { limit, owners, definitions, menu, labels, bounds, check, int, placed, validateProject, validateEdits,
    validateTrigger, flood, takeStamp, putStamp, artLimits, makeRenderer }
})()
if (typeof module !== 'undefined') module.exports = MapModel
