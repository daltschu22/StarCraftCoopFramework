import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { readMod } from './mod.mjs'
import { readRules } from './rules.mjs'
import { createRequire } from 'node:module'

const { parse, serialize, tables, limit } = createRequire(import.meta.url)('./editor/rules.js')
const original = {
  format: 1, id: 'example', version: '1.1.2', title: '例 · Test', gameBuild: 13515, mode: 'coop', players: 2,
  entry: 'campaign.json', assets: true, hd: false, campaignValues: 1, client: { api: 'snapshot-v1', sha256: '1'.repeat(64) },
  rules: { units: [{ id: 0, hitPoints: 120, gas: 0 }] },
}

test('balance editor changes a copy and preserves every other manifest field', () => {
  const loaded = parse('\uFEFF' + JSON.stringify(original))
  const draft = structuredClone(loaded.rules)
  delete draft.units[0].hitPoints
  draft.units[0].shields = 9
  draft.weapons = [{ id: 0, damage: 7 }]
  const updated = parse(serialize(loaded, draft))
  assert.deepEqual(updated, { ...original, rules: { units: [{ id: 0, gas: 0, shields: 9 }], weapons: draft.weapons } })
  assert.deepEqual(readMod(updated).client, original.client)
  assert.deepEqual(loaded, original)
  const cleared = parse(serialize(loaded, {}))
  assert.ok(!Object.hasOwn(cleared, 'rules'))
  assert.equal(readMod(cleared).rules, undefined)
  assert.deepEqual(parse(serialize(cleared, draft)), updated)
})

test('every editor column agrees with Map Kit values, upper and lower bounds, player slots and duplicates', () => {
  for (const [key, schema] of Object.entries(tables)) {
    const makeRules = row => ({ [key]: schema.kind ? [row] : row })
    const row = schema.kind ? { id: schema.maxId } : {}
    if (schema.slot) row.slot = 8
    for (const [name, field] of Object.entries(schema.fields)) row[name] = field.flag ? false : field.max
    const accept = rules => {
      const checked = readRules(rules)
      const output = parse(serialize(original, rules))
      assert.deepEqual(readMod(output).rules, checked)
    }
    const reject = rules => {
      assert.throws(() => serialize(original, rules), key)
      assert.throws(() => parse(JSON.stringify({ ...original, rules })), key)
      assert.throws(() => readRules(rules), key)
    }
    accept(makeRules(row))
    reject(makeRules({ ...row, extra: 1 }))
    if (schema.kind) {
      reject(makeRules({ ...row, id: schema.maxId + 1 }))
      reject({ [key]: [row, row] })
    }
    if (schema.slot) {
      accept({ [key]: [row, { ...row, slot: 1 }] })
      reject(makeRules({ ...row, slot: 9 }))
      reject(makeRules({ ...row, slot: 0 }))
    }
    for (const [name, field] of Object.entries(schema.fields)) {
      const low = { ...row, [name]: field.flag ? true : field.min }
      if (key === 'upgradeLevels') low.start = 0
      accept(makeRules(low))
      for (const value of field.flag ? [1, null, 'true'] : [field.min - 1, field.max + 1, 0.5, null, '0']) {
        reject(makeRules({ ...row, [name]: value }))
      }
      if (schema.slot) {
        const missing = { ...row }
        delete missing[name]
        reject(makeRules(missing))
      }
    }
  }
})

test('balance editor refuses malformed input and incomplete drafts', () => {
  for (const text of ['{', 'null', '{"format":1,"missions":[]}', ' '.repeat(limit + 1)]) assert.throws(() => parse(text))
  for (const rules of [{ newGroup: [] }, null, { resourceBonus: { gas: 0 } }, { units: {} },
    { weapons: [{ id: 12 }] }, { upgradeLevels: [{ slot: 1, id: 2, start: 3, max: 1 }] }]) {
    assert.throws(() => serialize(original, rules))
    assert.throws(() => parse(JSON.stringify({ ...original, rules })))
  }
  assert.throws(() => serialize({ ...original, title: '例'.repeat(limit / 2) }, original.rules), /256 KiB/)
})

test('offline editor uses only adjacent styles and classic scripts', () => {
  const entry = readFileSync(new URL('editor/index.html', import.meta.url), 'utf8')
  assert.match(entry, /default-src 'none'/)
  assert.doesNotMatch(entry, /type="module"|(?:src|href)="(?:https?:|\/\/)/)
  for (const [, path] of entry.matchAll(/(?:src|href)="([^#"][^"]*)"/g)) {
    assert.match(path, /^[a-z]+\.(css|js)$/)
    assert.ok(readFileSync(new URL('editor/' + path, import.meta.url)).length)
  }
})
