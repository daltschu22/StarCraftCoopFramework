// Link the authoring kit to this exact player without shipping another DLL.
// Reading metadata here never authorizes execution of a mod on either PC.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { scriptClient } from '../custom/scripts.mjs'

const [app, kit, mode] = process.argv.slice(2)
assert.ok(app && kit && (!mode || mode === '--write'))
const name = 'bin/lua/shieldbattery_64.dll'
const manifest = JSON.parse(readFileSync(join(app, 'build.json')))
const link = scriptClient(resolve(app, name))
assert.equal(link.client.sha256, manifest[name], 'The player Lua client has changed')
for (const feature of ['world', 'orders', 'animations', 'targeting', 'commands', 'sound', 'save', 'stun-control', 'partial-animations', 'switches', 'locations', 'nearby']) {
  assert.ok(link.capabilities.includes(feature), 'Missing Lua capability ' + feature)
}
const config = join(kit, 'custom', 'lua.json')
if (mode) writeFileSync(config, JSON.stringify(link, null, 2) + '\n', { flag: 'wx' })
assert.deepEqual(JSON.parse(readFileSync(config)), link, 'The Map Kit and launcher use different Lua clients')
// Keep the reference with the exact checker that implements it. Only the
// optional source-level tests and contributor notes need online links.
const guide = readFileSync(join(import.meta.dirname, '../custom/scripting/README.md'), 'utf8').replaceAll('\r\n', '\n')
const start = guide.indexOf('\n## Write your own behavior\n')
const end = guide.indexOf('\n## Test a solo script\n')
assert.ok(start > 0 && end > start, 'Missing Lua reference sections')
const repo = new URL('https://github.com/daltschu22/StarCraftModFramework/blob/v0.4.1/custom/scripting/')
const api = '# Lua API for the Map Kit\n\nSee [SCRIPTING.md](SCRIPTING.md) to create a pack.\n' +
  guide.slice(start, end).replace(/\]\(((?:tests\/|\.\.\/)[^)]+)\)/g, (_, path) => '](' + new URL(path, repo).href + ')')
for (const [, example] of api.matchAll(/\]\((examples\/[^)]+)\)/g)) {
  assert.ok(readFileSync(join(kit, example)).length, 'Missing example ' + example)
}
const reference = join(kit, 'LUA-API.md')
if (mode) writeFileSync(reference, api, { flag: 'wx' })
assert.equal(readFileSync(reference, 'utf8'), api, 'Different kit Lua documentation')

const tool = join(kit, 'scmod-script.exe')
const bytes = readFileSync(tool)
assert.ok(!/[a-z]:[\\/]users[\\/]/i.test(bytes.toString('latin1')), 'Checker includes a user path')
assert.equal(readFileSync(join(kit, 'custom', 'script.sha256'), 'ascii'),
  createHash('sha256').update(bytes).digest('hex'), 'The script checker has changed')
assert.match(readFileSync(join(kit, 'licenses', 'SCRIPT-NOTICES.txt'), 'utf8'), /mlua/)
if (mode) {
  // Test the exact PowerShell examples in the extracted kit, without a
  // checkout or a separate client. Never execute text from the guide.
  const check = command => {
    const line = '.\\scmod-script.exe check ' + command
    assert.ok(api.split('\n').includes(line), 'Missing Map Kit example ' + line)
    return JSON.parse(execFileSync(resolve(tool), ['check', ...command.split(' ')],
      { cwd: kit, windowsHide: true, encoding: 'utf8' }))
  }
  assert.equal(check(String.raw`.\examples\radio.lua 480 --images .\examples\ui`).overlayFrames, 240)
  const board = check(String.raw`.\examples\outpost.lua 24 --config .\examples\outpost.json --units .\examples\outpost-field.json --width 2048 --height 2048`)
  assert.deepEqual([board.actionsAccepted, board.actionsIgnored], [2, 2])
  assert.deepEqual([board.checkpoint.values.dust1_job, board.checkpoint.values.dust2_job], [1, 2])
  assert.equal(check(String.raw`.\examples\stagger.lua 120 --units .\examples\units.json`).firstUnitWrite, 24)
  const recovery = check(String.raw`.\examples\recovery.lua 13 --config .\examples\recovery.json --units .\examples\units.json`)
  assert.equal(recovery.units['3'].stun_ticks, 0)
  assert.equal(recovery.units['3'].target_x, 512)
  assert.deepEqual(recovery.unitEvents.map(e => [e.frame, e.operation]), [[0, 'edit'], [13, 'edit'], [13, 'order']])
  assert.equal(recovery.instructions.limit, 50000)
  assert.equal(check(String.raw`.\examples\impact.lua 40 --units .\examples\impacts.json`).firstUnitWrite, 34)
  const transfer = check(String.raw`.\examples\transfer.lua 48 --units .\examples\actions.json`)
  assert.deepEqual([transfer.actionsAccepted, transfer.actionsIgnored], [2, 2])
  const beacon = check(String.raw`.\examples\beacon.lua 48 --config .\examples\beacon.json --units .\examples\beacon-field.json`)
  assert.deepEqual([beacon.units['1'].target_x, beacon.units['1'].target_y], [520, 360])
  const reserves = check(String.raw`.\examples\reserves.lua 240 --config .\examples\reserves.json --mission C02 --saved .\examples\reserves-start.json`)
  assert.deepEqual([reserves.counters['Minerals(1)'], reserves.counters['Minerals(2)']], [25, 25])
}
