// Keep the loaded manifest separate. Only draft.rules is editable and exported.
(() => {
  'use strict'
  const { tables, rows, parse, validateRow, serialize } = Balance
  const $ = id => document.getElementById(id)
  const examples = {
    format: 1, id: 'frontier', version: '1.0.0', title: 'Frontier skirmish', gameBuild: 13515,
    mode: 'coop', players: 2, entry: 'Frontier.scx',
    rules: {
      units: [
        { id: 0, hitPoints: 65, shields: 0, armor: 1, buildTime: 360, minerals: 60, gas: 0 },
        { id: 7, hitPoints: 70, shields: 0, armor: 0, buildTime: 280, minerals: 50, gas: 0 },
        { id: 111, hitPoints: 1100, shields: 0, armor: 1, buildTime: 1200, minerals: 150, gas: 0 },
      ],
      weapons: [{ id: 0, damage: 9, bonus: 2 }],
      resourceBonus: { minerals: 250, gas: 75 },
    },
  }

  // Shortcuts for common stock IDs. Projects can replace art, names and behavior.
  // ID references: https://github.com/bwapi/bwapi/tree/main/bwapi/include/BWAPI
  // UnitType.h, WeaponType.h, TechType.h and UpgradeType.h.
  const names = {
    Unit: {
      0: 'Marine', 1: 'Ghost', 2: 'Vulture', 3: 'Goliath', 5: 'Siege Tank', 7: 'SCV',
      8: 'Wraith', 9: 'Science Vessel', 11: 'Dropship', 12: 'Battlecruiser', 13: 'Spider Mine',
      30: 'Siege Tank (sieged)', 32: 'Firebat', 34: 'Medic', 35: 'Larva', 36: 'Egg',
      37: 'Zergling', 38: 'Hydralisk', 39: 'Ultralisk', 40: 'Broodling', 41: 'Drone',
      42: 'Overlord', 43: 'Mutalisk', 44: 'Guardian', 45: 'Queen', 46: 'Defiler', 47: 'Scourge',
      50: 'Infested Terran', 58: 'Valkyrie', 60: 'Corsair', 61: 'Dark Templar', 62: 'Devourer',
      63: 'Dark Archon', 64: 'Probe', 65: 'Zealot', 66: 'Dragoon', 67: 'High Templar', 68: 'Archon',
      69: 'Shuttle', 70: 'Scout', 71: 'Arbiter', 72: 'Carrier', 73: 'Interceptor', 83: 'Reaver',
      84: 'Observer', 85: 'Scarab', 103: 'Lurker', 106: 'Command Center', 107: 'Comsat Station',
      108: 'Nuclear Silo', 109: 'Supply Depot', 110: 'Refinery', 111: 'Barracks', 112: 'Academy',
      113: 'Factory', 114: 'Starport', 115: 'Control Tower', 116: 'Science Facility',
      117: 'Covert Ops', 118: 'Physics Lab', 120: 'Machine Shop', 122: 'Engineering Bay',
      123: 'Armory', 124: 'Missile Turret', 125: 'Bunker', 130: 'Infested Command Center',
      131: 'Hatchery', 132: 'Lair', 133: 'Hive', 134: 'Nydus Canal', 135: 'Hydralisk Den',
      136: 'Defiler Mound', 137: 'Greater Spire', 138: 'Queen’s Nest', 139: 'Evolution Chamber',
      140: 'Ultralisk Cavern', 141: 'Spire', 142: 'Spawning Pool', 143: 'Creep Colony',
      144: 'Spore Colony', 146: 'Sunken Colony', 149: 'Extractor', 154: 'Nexus',
      155: 'Robotics Facility', 156: 'Pylon', 157: 'Assimilator', 159: 'Observatory',
      160: 'Gateway', 162: 'Photon Cannon', 163: 'Citadel of Adun', 164: 'Cybernetics Core',
      165: 'Templar Archives', 166: 'Forge', 167: 'Stargate', 169: 'Fleet Beacon',
      170: 'Arbiter Tribunal', 171: 'Robotics Support Bay', 172: 'Shield Battery',
    },
    Weapon: { 0: 'Gauss Rifle', 2: 'C-10 Canister Rifle', 4: 'Fragmentation Grenade',
      6: 'Spider Mines', 7: 'Twin Autocannons', 8: 'Hellfire Missile Pack',
      11: 'Arclite Cannon', 13: 'Fusion Cutter', 25: 'Flame Thrower', 27: 'Arclite Shock Cannon' },
    Technology: { 0: 'Stim Packs', 1: 'Lockdown', 2: 'EMP Shockwave', 3: 'Spider Mines', 4: 'Scanner Sweep',
      5: 'Tank Siege Mode', 6: 'Defensive Matrix', 7: 'Irradiate', 8: 'Yamato Gun', 9: 'Cloaking Field',
      10: 'Personnel Cloaking', 11: 'Burrowing', 12: 'Infestation', 13: 'Spawn Broodlings', 14: 'Dark Swarm',
      15: 'Plague', 16: 'Consume', 17: 'Ensnare', 18: 'Parasite', 19: 'Psionic Storm', 20: 'Hallucination',
      21: 'Recall', 22: 'Stasis Field', 23: 'Archon Warp' },
    Upgrade: { 0: 'Infantry Armor', 1: 'Vehicle Plating', 2: 'Ship Plating', 3: 'Carapace', 4: 'Flyer Carapace',
      5: 'Ground Armor', 6: 'Air Armor', 7: 'Infantry Weapons', 8: 'Vehicle Weapons', 9: 'Ship Weapons',
      10: 'Melee Attacks', 11: 'Missile Attacks', 12: 'Flyer Attacks', 13: 'Ground Weapons', 14: 'Air Weapons',
      15: 'Plasma Shields' },
  }
  const title = (kind, id) => names[kind]?.[id] ?? kind + ' ' + id
  const rowName = (group, row) => group.kind ? title(group.kind, row.id) : group.label
  const identifier = row => (row.slot ? 'P' + row.slot + '  ·  ' : '') + 'ID ' + String(row.id).padStart(3, '0')
  const groups = {
    'Combat': ['units', 'weapons'],
    'Player settings': ['availability', 'research', 'upgradeLevels'],
    'Economy': ['techCosts', 'upgradeCosts', 'resourceBonus', 'deposits'],
  }
  let original, draft, key, current, lastDownload
  const dirty = () => JSON.stringify(draft) !== JSON.stringify(original.rules ?? {})
  const unsaved = () => JSON.stringify(draft) !== lastDownload
  function node(tag, text, cls) {
    const item = document.createElement(tag)
    if (text !== undefined) item.textContent = text
    if (cls) item.className = cls
    return item
  }
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('aria-hidden', 'true')
    const use = document.createElementNS(svg.namespaceURI, 'use')
    use.setAttribute('href', '#' + name)
    svg.append(use)
    return svg
  }
  function message(text = '', error = false) {
    $('message').classList.toggle('error', error)
    $('message').textContent = text
  }

  const nav = new Map()
  for (const [heading, keys] of Object.entries(groups)) {
    $('nav').append(node('h2', heading))
    for (const name of keys) {
      const group = tables[name]
      const button = node('button')
      button.append(icon(group.icon), group.label, node('small'))
      button.onclick = () => select(name)
      $('nav').append(button)
      $('groups').add(new Option(group.label, name))
      nav.set(name, button)
    }
  }
  $('groups').onchange = () => select($('groups').value)
  $('rows').onchange = () => select(key, $('rows').selectedIndex)
  for (let i = 1; i <= 8; i++) $('slot').add(new Option('P' + i, i))

  function select(name, index = 0) {
    key = name
    current = index
    const list = rows(draft, key)
    const group = tables[key]
    for (const [id, btn] of nav) {
      btn.setAttribute('aria-current', id === key)
      btn.lastChild.textContent = rows(draft, id).length
    }
    $('groupName').textContent = group.label
    $('groups').value = key
    $('panes').classList.toggle('single', !group.kind || !list.length)
    $('add').hidden = !list.length || !group.kind
    $('roster').replaceChildren()
    $('rows').replaceChildren()
    if (group.kind) list.forEach((row, i) => {
      const button = node('button')
      const id = identifier(row)
      button.append(node('small', id), rowName(group, row))
      button.setAttribute('aria-current', i === current)
      button.classList.toggle('invalid', !!validateRow(key, row))
      button.onclick = () => {
        select(key, i)
        $('roster').children[i].focus()
      }
      $('roster').append(button)
      $('rows').add(new Option(id + ' · ' + rowName(group, row), i))
    })
    $('rows').selectedIndex = current
    const detail = $('detail')
    detail.replaceChildren()
    if (!list.length) {
      const empty = node('div', undefined, 'empty')
      const add = node('button', 'Add rule', 'outline')
      add.prepend(icon('plus'))
      add.onclick = startAdding
      empty.append(node('h3', 'No changes yet'), node('p', group.note), add)
      detail.append(empty)
    } else {
      showRow(detail, group, list[current])
    }
    update()
  }

  function showRow(panel, group, row) {
    const head = node('div', undefined, 'rowHead')
    const section = node('div')
    const scope = group.kind ? identifier(row) : key === 'resourceBonus' ? 'All human slots' : 'Entire map'
    section.append(node('div', scope, 'eyebrow'), node('h3', rowName(group, row)))
    const remove = node('button', 'Remove', 'plain')
    remove.prepend(icon('trash'))
    remove.onclick = () => {
      if (!confirm('Remove this rule for ' + rowName(group, row) + '?')) return
      if (group.kind) draft[key].splice(current, 1)
      if (!group.kind || !draft[key].length) delete draft[key]
      message()
      select(key, Math.max(0, current - 1))
      focusDetail()
    }
    head.append(section, remove)
    const form = node('div', undefined, 'grid')
    const before = rows(original.rules ?? {}, key).find(r => r.id === row.id && r.slot === row.slot)
    for (const [field, schema] of Object.entries(group.fields)) {
      const label = node('label', schema.label)
      const input = node(schema.flag ? 'select' : 'input')
      input.name = field
      if (schema.flag) {
        input.add(new Option('Choose…', ''))
        input.add(new Option('Yes', 'true'))
        input.add(new Option('No', 'false'))
      } else {
        Object.assign(input, { type: 'number', min: schema.min, max: schema.max, step: 1, required: !!group.slot,
          placeholder: group.slot ? 'Required' : key === 'resourceBonus' ? '0' : 'Keep map value' })
        input.title = 'Whole number from ' + schema.min + ' to ' + schema.max
      }
      input.value = row[field] ?? ''
      label.classList.toggle('changed', row[field] !== before?.[field])
      input.oninput = () => {
        if (input.validity.badInput) row[field] = null
        else if (input.value === '') delete row[field]
        else row[field] = schema.flag ? input.value === 'true' : input.valueAsNumber
        label.classList.toggle('changed', row[field] !== before?.[field])
        message()
        update()
      }
      label.append(input)
      form.append(label)
    }
    const error = node('p', '', 'error')
    error.id = 'problem'
    error.setAttribute('role', 'alert')
    const note = node('p', undefined, 'note')
    note.append(icon('info'), group.note)
    panel.append(head, form, error, note)
  }

  function update() {
    let count = 0
    let first
    for (const [id, button] of nav) {
      const records = rows(draft, id)
      count += records.length
      const invalid = records.find(r => validateRow(id, r))
      if (invalid && !first) first = tables[id].label + (invalid.id === undefined ? '' : ' · ' + identifier(invalid))
      button.lastChild.textContent = invalid ? '!' : records.length
      button.lastChild.classList.toggle('error', !!invalid)
    }
    const row = rows(draft, key)[current]
    if (row) {
      const problem = validateRow(key, row)
      $('problem').textContent = problem
      $('roster').children[current]?.classList.toggle('invalid', !!problem)
    }
    $('status').textContent = first ? 'Check ' + first
      : count + (count === 1 ? ' rule' : ' rules') + '  ·  ' + (!dirty() ? 'Original values' : unsaved() ? 'Unsaved changes' : 'Copy downloaded')
    $('status').classList.toggle('error', !!first)
    $('reset').disabled = !dirty()
    $('preview').disabled = $('export').disabled = !!first
  }

  function focusDetail() {
    $('detail').querySelector('input, select, .outline')?.focus()
  }
  function addRule(row) {
    let index = 0
    if (tables[key].kind) {
      const list = draft[key] ??= []
      list.push(row)
      list.sort((a, b) => (a.slot - b.slot || a.id - b.id))
      index = list.indexOf(row)
    } else draft[key] = row
    message()
    select(key, index)
    $('roster').children[index]?.scrollIntoView({ block: 'nearest' })
    focusDetail()
  }
  function choices() {
    const group = tables[key]
    const slot = group.slot ? Number($('slot').value) : undefined
    const taken = new Set(rows(draft, key).filter(item => item.slot === slot).map(item => item.id))
    const filter = $('search').value.trim().toLowerCase()
    const options = []
    for (let id = 0; id <= group.maxId; id++) {
      const label = title(group.kind, id)
      if (taken.has(id) || (filter && (/^\d+$/.test(filter) ? id !== Number(filter) : !label.toLowerCase().includes(filter)))) continue
      options.push(new Option(String(id).padStart(3, '0') + '   ·   ' + label, id))
    }
    $('ids').replaceChildren(...options)
    $('ids').selectedIndex = 0
    $('insert').disabled = options.length === 0
    $('insert').textContent = options.length ? 'Add rule' : 'No unused matches'
  }
  function startAdding() {
    const group = tables[key]
    if (!group.kind) return addRule({})
    $('pickerTitle').textContent = 'Add rule · ' + group.label
    $('slotLabel').hidden = !group.slot
    $('slot').value = rows(draft, key)[current]?.slot ?? 1
    $('search').value = ''
    choices()
    $('picker').showModal()
  }
  $('add').onclick = startAdding
  $('slot').onchange = $('search').oninput = choices
  $('cancel').onclick = () => $('picker').close()
  $('pick').onsubmit = e => {
    e.preventDefault()
    if (!$('ids').value) return
    const row = { id: Number($('ids').value) }
    if (tables[key].slot) row.slot = Number($('slot').value)
    $('picker').close()
    addRule(row)
  }

  function load(mod) {
    original = mod
    draft = structuredClone(original.rules ?? {})
    lastDownload = JSON.stringify(draft)
    $('title').textContent = mod.title
    $('projectKind').textContent = mod === examples ? 'Example project' : 'Local project'
    $('intro').hidden = mod !== examples
    $('meta').textContent = [mod.mode === 'coop' ? 'Co-op' : 'Solo', 'v' + mod.version, mod.entry].join('  ·  ')
    select(Object.keys(tables).find(name => rows(draft, name).length) ?? 'units')
  }
  async function openFile(file) {
    if (!file) return
    try {
      if (file.size > Balance.limit) throw Error('Select a mod.json file up to 256 KiB.')
      const mod = parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()))
      if (unsaved() && !confirm('Discard your unsaved changes and open ' + mod.title + '?')) return
      load(mod)
      message()
    } catch (error) {
      message('Could not open the manifest. ' + (error instanceof SyntaxError ? 'Check the JSON syntax.' : error.message), true)
    }
  }
  $('choose').onclick = () => $('file').click()
  $('file').onchange = () => {
    openFile($('file').files[0])
    $('file').value = ''
  }
  $('reset').onclick = () => {
    if (!confirm('Restore all rules to the values you opened?')) return
    draft = structuredClone(original.rules ?? {})
    select(key)
    message()
  }
  $('preview').onclick = () => {
    try {
      $('json').textContent = serialize(original, draft)
      $('output').showModal()
    } catch (error) { message(error.message, true) }
  }
  function download() {
    try {
      const text = serialize(original, draft)
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
      const link = node('a')
      link.download = 'mod.edited.json'
      link.href = url
      document.body.append(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 30000)
      lastDownload = JSON.stringify(draft)
      update()
      message('Requested mod.edited.json. Check the copy in Downloads before closing.')
    } catch (error) { message(error.message, true) }
  }
  $('export').onclick = download
  $('save').onclick = () => { $('output').close(); download() }
  $('close').onclick = () => $('output').close()

  document.addEventListener('dragover', e => {
    e.preventDefault()
    if (!document.querySelector('dialog[open]')) document.body.classList.add('drop')
  })
  document.addEventListener('dragleave', e => {
    if (!e.relatedTarget) document.body.classList.remove('drop')
  })
  document.addEventListener('drop', e => {
    e.preventDefault()
    document.body.classList.remove('drop')
    if (document.querySelector('dialog[open]')) return
    if (e.dataTransfer.files.length !== 1) message('Drop a single mod.json file.', true)
    else openFile(e.dataTransfer.files[0])
  })
  window.addEventListener('beforeunload', e => {
    if (unsaved()) { e.preventDefault(); e.returnValue = true }
  })
  load(examples)
})()
