// Assemble only the files needed to play. Never archive a working tree,
// the deployment profile, either StarCraft installation or a campaign ZIP.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync,
  readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { portable } from './portable.mjs'
import { unpackDependency, verifyCheckout } from './probe.mjs'
import { scriptClient } from '../custom/scripts.mjs'
import './dependencies.mjs'

const root = resolve(import.meta.dirname, '..')
const local = join(root, 'local')
const [mode, checkout, ...other] = process.argv.slice(2)
assert.ok(['lab', 'release'].includes(mode) && !other.length,
  'Use package.mjs lab|release [ShieldBattery directory]')
const release = mode === 'release'
const sb = resolve(checkout || join(root, '..', 'ShieldBattery-coop-dev'))
const dist = join(sb, 'game', 'dist')
const run = (app, args, options = {}) => execFileSync(app, args, { windowsHide: true, ...options })
const git = (...args) => run('git', ['-C', sb, ...args], { maxBuffer: 16 * 1024 * 1024 })
verifyCheckout(git)
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
async function hash(file) {
  const state = createHash('sha256')
  for await (const chunk of createReadStream(file)) state.update(chunk)
  return state.digest('hex')
}

const staging = mkdtempSync(join(local, 'build-' + mode + '-'))
const source = join(staging, 'Campaign Co-op')
const files = new Map()
const binaries = JSON.parse(readFileSync(join(root, 'windows/player-binaries.json')))
function include(name, file = join(root, name), expected) {
  assert.ok(!files.has(name) && /^[A-Za-z0-9 @_./-]+$/.test(name) && !name.includes('..'))
  assert.ok(lstatSync(file).isFile(), 'Missing package input ' + name)
  files.set(name, { file, expected })
}
const gameDll = join(dist, 'shieldbattery_64.dll')
const target = join(sb, 'game', 'target', 'x86_64-pc-windows-msvc', release ? 'release' : 'debug', 'shieldbattery.dll')
assert.equal(await hash(gameDll), await hash(target), 'Unexpected game DLL for ' + mode)
assert.ok(readFileSync(gameDll).includes('SC1_COOP_TRIG'), 'Compile the co-op game patch first')
assert.ok(readFileSync(gameDll).includes('SC1_MOD_ASSETS'), 'Compile the scenario asset reader first')
assert.ok(!readFileSync(gameDll).includes('SC1_COOP_VIEW'), 'Local viewport diagnostics cannot ship')
assert.ok(readFileSync(join(dist, 'sb_init_64.dll')).equals(git('show', 'HEAD:tools/sb_init_64.dll')))
for (const [name, original] of [['SB_INIT_BINARY_LICENSE.txt', 'tools/SB_INIT_BINARY_LICENSE.txt'],
  ['ShieldBattery-LICENSE.txt', 'LICENSE']]) {
  const terms = bytes => bytes.toString('utf8').replaceAll('\r\n', '\n')
  assert.equal(terms(readFileSync(join(dist, name))), terms(git('show', 'HEAD:' + original)))
  include('bin/' + name, join(dist, name))
}
include('bin/sb_init_64.dll', join(dist, 'sb_init_64.dll'))
include('bin/shieldbattery_64.dll', gameDll)
for (const font of ['NotoSansKR-Hangul.ttf', 'NotoSansSC-GB2312.ttf']) {
  include('bin/fonts/' + font, join(dist, 'fonts', font), sha256(git('show', 'HEAD:game/files/fonts/dynamic/' + font)))
}
if (release) {
  // Only a locally built, separately consented Lua client belongs here.
  // Keep the stock path unchanged for all reference maps and ordinary mods.
  const lua = join(local, 'lua-release')
  const dll = join(lua, 'shieldbattery_64.dll')
  const { client, capabilities } = scriptClient(dll)
  assert.ok(['world', 'orders', 'save', 'switches', 'locations', 'nearby'].every(s => capabilities.includes(s)), 'Rebuild the Lua client')
  assert.ok(!readFileSync(gameDll).includes('SCMOD_SCRIPT ready'), 'Expected the standard game client')
  assert.ok(!/[a-z]:[\\/]users[\\/]/i.test(readFileSync(dll, 'latin1')), 'Lua client contains a profile path')
  include('bin/lua/shieldbattery_64.dll', dll, client.sha256)
  include('licenses/Lua-NOTICES.txt', join(root, 'custom', 'scripting', 'NOTICES.txt'))
  const terms = join(lua, 'DEPENDENCIES.txt')
  assert.ok(/mlua/i.test(readFileSync(terms, 'utf8')), 'Missing Lua client dependency notices')
  include('licenses/Lua-client-dependencies.txt', terms)
  const notices = join(dist, 'THIRD_PARTY_NOTICES.txt')
  assert.ok(readFileSync(notices, 'utf8').includes('NotoSansKR'), 'Incomplete upstream notices')
  include('bin/THIRD_PARTY_NOTICES.txt', notices)
}
for (const [crate, program] of [['route', 'sc1-coop-route.exe'], ['relay', 'coop-loopback.exe'], ['native', 'coop-desktop.exe']]) {
  include('bin/' + program, join(root, crate, 'target', 'x86_64-pc-windows-msvc', 'release', program))
}
include('Campaign Co-op.exe', join(local, 'runtime', 'Campaign Co-op.exe'))
include('bin/coop-map.exe', join(local, 'runtime', 'bin', 'coop-map.exe'))
include('bin/coop-inspect.exe', join(local, 'runtime', 'bin', 'coop-inspect.exe'))
for (const name of ['pack', 'player', 'scenario', 'mod', 'rules', 'client', 'lua']) include('custom/' + name + '.mjs')
include('bin/StormLib.dll', join(local, 'runtime', 'bin', 'StormLib.dll'))
const node = join(local, 'node-v24.24.0-win-x64')
include('bin/node.exe', join(node, 'node.exe'))
include('licenses/Node.txt', join(node, 'LICENSE'), '64baf6633cdbe45fcb8c0cabcb9c278b325b1ff1f828b51481d4e4e2b4c8c7c6')
for (const notice of ['STORMLIB-NOTICES.txt', 'RELAY-NOTICES.txt', 'DESKTOP-NOTICES.txt']) {
  const file = join(local, notice)
  assert.ok(lstatSync(file).size > 1024)
  include('licenses/' + notice, file)
}
for (const name of ['checkpoint', 'diagnostics', 'game', 'launcher', 'mission', 'native', 'network', 'room', 'session', 'sharing', 'update', 'values']) include('runtime/' + name + '.mjs')
for (const name of ['maps', 'events', 'records', 'bridge', 'views', 'difficulty']) include('route/' + name + '.tsv')
include('windows/results.mjs')
include('evidence/identity.json')
include('START HERE.txt', join(root, 'PLAY.md'))
const releaseTag = release ? (process.env.COOP_RELEASE_TAG || '').trim() : ''
if (releaseTag) {
  assert.match(releaseTag, /^v[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?$/,
    'Invalid COOP_RELEASE_TAG ' + releaseTag)
  const tagFile = join(staging, 'release.txt')
  writeFileSync(tagFile, releaseTag + '\n')
  include('release.txt', tagFile)
}
// Ship the offline Sigstore verifier only with the Windows player. These
// four JS packages have no other dependencies. Never run npm install scripts.
if (release) {
  include('lib/trusted-root.json', join(root, 'windows', 'trusted-root.json'))
  for (const [name, version, integrity] of [
    ['bundle', '5.0.1', '7q8DOObFzN+/eQrvL2O0cylDp95ssgBCAomQxSYfGAMO9+q4xceRbg0L3L0G2/8NyideoYCs7HuVxWKCdn/maQ=='],
    ['core', '4.0.2', 'wf6WUZeztW4jUqCqFoofr9kcIKbDjhgIU1nddbb8H7Iwug36vOJkcvS5/6inmjjlLqgsHiHkfYh0ty0WQNBVTA=='],
    ['protobuf-specs', '0.5.2', 'SQqvFMt4V78fdjcDdYX6HbiVSOR4QK3ZgwCa2KOsopAgPIHy1rU5UDUmzLl02r5oyyaYcYHR1hpwDRk/yUe+Mw=='],
    ['verify', '4.1.5', 'GssxV7495zrTbCud6fGqrhODBndKNpN/pgDzzvJYkPmoBQSpHGID1G3kcqNnXkstV8jlvrU9aPIZ/Ht/6YSM9A=='],
  ]) {
    const dir = await unpackDependency('@sigstore/' + name, version, integrity)
    for (const path of readdirSync(dir, { recursive: true }).sort()) {
      if (path === 'package.json' || path === 'LICENSE' || path.endsWith('.js')) {
        include('lib/node_modules/@sigstore/' + name + '/' + path.replaceAll('\\', '/'), join(dir, path))
      }
    }
  }
}
function library(name, version, paths) {
  for (const path of ['package.json', ...paths]) {
    include('lib/' + name + '/' + path, join(local, name + '-' + version, 'package', path))
  }
}
library('ws', '8.22.0', ['LICENSE', 'index.js',
  ...['buffer-util', 'constants', 'event-target', 'extension', 'limiter', 'permessage-deflate',
    'receiver', 'sender', 'stream', 'subprotocol', 'validation', 'websocket-server', 'websocket']
    .map(part => 'lib/' + part + '.js')])
library('stimpack', '1.2.0', ['LICENSE', 'index.js', 'prebuilds/x64.node'])
library('broodmap', '0.3.0', ['LICENSE-APACHE', 'LICENSE-MIT', 'node-entry.js',
  'pkg/broodmap_wasm.js', 'pkg/broodmap_wasm_bg.wasm'])

const manifest = {}
const names = [...files.keys()].sort()
const approved = Object.keys(binaries).filter(name => release || name !== 'bin/lua/shieldbattery_64.dll')
assert.deepEqual(names.filter(name => /\.(exe|dll|node|wasm)$/i.test(name)), approved.sort(),
  'Review the player binary list before packaging')
for (const name of names) {
  const { file, expected } = files.get(name)
  const output = join(source, name)
  mkdirSync(dirname(output), { recursive: true })
  copyFileSync(file, output)
  const digest = await hash(output)
  if (Object.hasOwn(binaries, name) && binaries[name] !== 'build') {
    assert.equal(digest, binaries[name], 'Unexpected dependency bytes for ' + name)
  }
  assert.equal(digest, expected ?? await hash(file), 'Wrong input for ' + name)
  manifest[name] = digest
}
const bytes = JSON.stringify(manifest, null, 2) + '\n'
writeFileSync(join(source, 'build.json'), bytes)
const version = sha256(bytes)
names.push('build.json')
const summary = { mode, version, files: names.length }
let archive, final
if (release) {
  const filename = 'Campaign-Coop-13515-' + version.slice(0, 10) + '.zip'
  final = join(local, 'releases', filename)
  archive = existsSync(final) ? final : join(staging, filename)
  if (archive !== final) run('tar.exe', ['-a', '-cf', archive, '-C', source, ...names])
  const entries = run('tar.exe', ['-tf', archive]).toString().trimEnd().split(/\r?\n/)
  assert.deepEqual(entries.sort(), names.sort(), 'Unexpected archive entry')
}

// Keep two isolated copies available for the same room checks a fresh
// installation has to pass. Lab builds never produce a distributable ZIP.
for (const role of ['host', 'guest']) {
  const dir = join(staging, role + ' PC')
  mkdirSync(dir)
  if (release) run('tar.exe', ['-xf', archive, '-C', dir])
  else for (const name of names) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    copyFileSync(join(source, name), join(dir, name))
  }
  const entries = readdirSync(dir, { recursive: true, withFileTypes: true }).filter(item => item.isFile())
  assert.equal(entries.length, names.length)
  assert.equal(await hash(join(dir, 'build.json')), version)
  for (const [name, digest] of Object.entries(manifest)) {
    assert.equal(await hash(join(dir, name)), digest, 'Incorrect extracted file ' + name)
  }
  const script = [
    "import {verifyPlayerBuild, localRuntime} from './runtime/launcher.mjs'",
    'const build = await verifyPlayerBuild()', 'const {protocol, client, reader} = localRuntime()',
    'if (!protocol.WebSocket || !client.launch || !reader.summarizeMapJson) throw Error("Runtime is incomplete")',
    ...(release ? ["import { updateVerifier } from './runtime/update.mjs'", 'updateVerifier()'] : []),
    'console.log(JSON.stringify(build))',
  ].join('\n')
  const actual = run(join(dir, 'bin', 'node.exe'), ['--no-warnings', '--input-type=module', '-e', script],
    { cwd: dir, encoding: 'utf8' }).trim()
  const build = JSON.parse(actual)
  assert.equal(build.version, version)
  assert.match(build.multiplayer, /^[a-f0-9]{64}$/)
  if (role === 'host') {
    summary.multiplayer = build.multiplayer
    // Include the packaged Rust store in the campaign compatibility checks.
    run(join(dir, 'bin', 'node.exe'), ['--no-warnings', '--test', join(root, 'windows', 'values.test.mjs')], {
      env: { ...process.env, COOP_TEST_DESKTOP: join(dir, 'bin', 'coop-desktop.exe') },
    })
  } else assert.equal(build.multiplayer, summary.multiplayer)
  summary[role] = dir
}
if (release) {
  mkdirSync(dirname(final), { recursive: true })
  if (archive !== final) renameSync(archive, final)
  Object.assign(summary, { archive: final, sha256: await hash(final), bytes: lstatSync(final).size })
  portable(summary, staging)
}
writeFileSync(join(local, mode + '-package.json'), JSON.stringify(summary, null, 2) + '\n')
console.log(summary)
