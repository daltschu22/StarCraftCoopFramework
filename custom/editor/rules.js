// Classic script so an extracted kit works over file://, without a local server.
// The source tests compare every supported table with the packer's readMod().
const Balance = (() => {
  'use strict'

  const limit = 256 * 1024
  const amount = (label, min = 0, max = 65535) => ({ label, min, max })
  const flag = label => ({ label, flag: true })
  const costs = { minerals: amount('Minerals'), gas: amount('Gas') }
  const tables = {
    units: {
      label: 'Units & buildings', kind: 'Unit', maxId: 227, icon: 'cube',
      note: 'For a unit using game defaults, fill in all six fields. On a custom map row, blanks keep the map values.',
      fields: { hitPoints: amount('Hit points', 1, 8388607), shields: amount('Shields'), armor: amount('Armor', 0, 255),
        buildTime: amount('Build time (ticks)', 1), ...costs },
    },
    weapons: {
      label: 'Weapons', kind: 'Weapon', maxId: 129, icon: 'weapon',
      note: 'Several units can share a weapon. Enable custom settings for the units that use it. IDs 100–129 require Brood War.',
      fields: { damage: amount('Base damage'), bonus: amount('Bonus per upgrade') },
    },
    availability: {
      label: 'Unit access', kind: 'Unit', maxId: 227, slot: true, icon: 'unit',
      note: 'Choose whether this map slot can produce the unit or building. Normal prerequisites still apply.',
      fields: { enabled: flag('Available to produce') },
    },
    research: {
      label: 'Research', kind: 'Technology', maxId: 43, slot: true, icon: 'flask',
      note: 'Select a physical map slot, including a computer player if needed. Set both fields.',
      fields: { available: flag('Available to research'), researched: flag('Already researched') },
    },
    upgradeLevels: {
      label: 'Upgrade levels', kind: 'Upgrade', maxId: 60, slot: true, icon: 'up',
      note: 'Set both levels for this map slot. The starting level cannot exceed the maximum.',
      fields: { start: amount('Starting level', 0, 255), max: amount('Maximum level', 0, 255) },
    },
    techCosts: {
      label: 'Research costs', kind: 'Technology', maxId: 43, icon: 'flask',
      note: 'Fill in all four fields when replacing game defaults. Partial changes require custom technology settings on every map.',
      fields: { ...costs, time: amount('Research time (ticks)'), energy: amount('Energy to use') },
    },
    upgradeCosts: {
      label: 'Upgrade costs', kind: 'Upgrade', maxId: 60, icon: 'up',
      note: 'Additional costs apply per level. Fill in every field for a default row. Blank fields keep existing custom values.',
      fields: { minerals: amount('Minerals'), mineralFactor: amount('Extra minerals per level'),
        gas: amount('Gas'), gasFactor: amount('Extra gas per level'), time: amount('Time (ticks)'), timeFactor: amount('Extra ticks per level') },
    },
    resourceBonus: {
      label: 'Starting bonus', icon: 'crystal',
      note: 'Each human receives this bonus once. Map triggers may change the balance afterwards.',
      fields: { minerals: amount('Minerals', 0, 1000000), gas: amount('Gas', 0, 1000000) },
    },
    deposits: {
      label: 'Deposits', icon: 'crystal',
      note: 'Set the starting amount in each mineral field or geyser. A blank keeps that resource unchanged.',
      fields: { minerals: amount('Per mineral field', 1), gas: amount('Per geyser', 1) },
    },
  }

  const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
  const inRange = (n, min, max) => Number.isInteger(n) && n >= min && n <= max
  function rows(rules, key) {
    if (!Object.hasOwn(rules, key)) return []
    return tables[key].kind ? rules[key] : [rules[key]]
  }
  function validateRow(key, row) {
    const { fields, kind, maxId, slot } = tables[key]
    if (!isObject(row)) return 'Expected an object.'
    if (kind && !inRange(row.id, 0, maxId)) return 'Choose an ID between 0 and ' + maxId + '.'
    if (slot && !inRange(row.slot, 1, 8)) return 'Choose a player from P1 to P8.'
    for (const name of Object.keys(row)) {
      if (Object.hasOwn(fields, name) || (name === 'id' && kind) || (name === 'slot' && slot)) continue
      return 'Unsupported field “' + name.slice(0, 50) + '”.'
    }
    for (const [name, field] of Object.entries(fields)) {
      if (!slot && !Object.hasOwn(row, name)) continue
      if (field.flag) {
        if (typeof row[name] !== 'boolean') return 'Choose Yes or No for “' + field.label + '”.'
      } else if (!inRange(row[name], field.min, field.max)) {
        return field.label + ' needs a whole number from ' + field.min + ' to ' + field.max + '.'
      }
    }
    if (key === 'upgradeLevels' && row.start > row.max) return 'Reduce the starting level or raise the maximum.'
    if (key === 'resourceBonus' && !row.minerals && !row.gas) return 'Add a positive amount for at least one resource.'
    if (!Object.keys(fields).some(name => Object.hasOwn(row, name))) return 'Set at least one value or remove this rule.'
    return ''
  }

  function validate(rules) {
    if (!isObject(rules)) throw Error('Expected a rules object.')
    for (const key of Object.keys(rules)) {
      if (!Object.hasOwn(tables, key)) throw Error('Unsupported rule group “' + key.slice(0, 50) + '”.')
      const { label, kind } = tables[key]
      const list = rows(rules, key)
      if (!Array.isArray(list)) throw Error(label + ' needs a list of rules.')
      const seen = new Set()
      for (const [i, row] of list.entries()) {
        const error = validateRow(key, row)
        if (error) throw Error(label + (kind ? ' row ' + (i + 1) : '') + ' — ' + error)
        const uid = [row.slot, row.id].join('/')
        if (seen.has(uid)) throw Error(label + ' contains a duplicate rule for ID ' + row.id + '.')
        seen.add(uid)
      }
    }
  }

  function byteLimit(text) {
    if (new TextEncoder().encode(text).length > limit) throw Error('The Map Kit accepts mod.json files up to 256 KiB.')
  }

  function parse(text) {
    byteLimit(text)
    const mod = JSON.parse(text.replace(/^\uFEFF/, ''), (key, value) => {
      if (typeof value === 'number' && !Number.isSafeInteger(value)) throw Error('Use whole numbers within the safe integer range.')
      return value
    })
    if (!isObject(mod) || mod.format !== 1 || typeof mod.title !== 'string' || !mod.title.trim() ||
        typeof mod.id !== 'string' || typeof mod.version !== 'string' || typeof mod.entry !== 'string' ||
        !['solo', 'coop'].includes(mod.mode) || mod.players !== (mod.mode === 'solo' ? 1 : 2)) {
      throw Error('Open a format 1 mod.json from the Map Kit.')
    }
    if (mod.rules !== undefined) validate(mod.rules)
    return mod
  }

  function serialize(original, rules) {
    validate(rules)
    const result = { ...original }
    if (Object.keys(rules).some(key => rows(rules, key).length)) result.rules = rules
    else delete result.rules
    let text = JSON.stringify(result, null, 2) + '\n'
    if (new TextEncoder().encode(text).length > limit) text = JSON.stringify(result)
    byteLimit(text)
    return text
  }

  return { limit, tables, rows, validateRow, parse, serialize }
})()
if (typeof module !== 'undefined') module.exports = Balance
