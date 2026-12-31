// Private, startup-only check for the two known build 13515 images. Node 24 x64.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const sb = resolve(root, '..', 'ShieldBattery-coop-dev')
const local = join(root, 'local')
export const install = process.env.COOP_TEST_INSTALL || String.raw`C:\Program Files (x86)\StarCraft`
const pin = 'a8fc361d18ae3c10fad631b82c830fbba11fc7b6'
const identity = JSON.parse(readFileSync(join(root, 'evidence', 'identity.json')))
const names = readFileSync(join(root, 'evidence', 'locators.tsv'), 'utf8')
  .trimEnd().split(/\r?\n/).slice(1).map(line => line.split('\t')[0])
const loaded = new Map()

export function waitForPlayer(sibling = 0) {
  if (sibling) {
    check(Number.isSafeInteger(sibling) && sibling > 0 && process.connected, 'Invalid audit worker')
    try {
      execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', join(root, 'windows', 'wait-room.ps1'),
        '-SiblingId', String(sibling), '-SupervisorId', String(process.ppid)],
      { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] })
    } catch {
      throw Error('Close StarCraft before the paired check or verify access to the process list')
    }
    return
  }
  const task = name => execFileSync('tasklist.exe', ['/FI', 'IMAGENAME eq ' + name, '/NH'],
    { encoding: 'utf8', windowsHide: true }).toLowerCase().includes(name.toLowerCase())
  if (task('Campaign Co-op.exe')) {
    const supervisor = process.connected && process.env.COOP_CAPTURE === '1' ? process.ppid : 0
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', join(root, 'windows', 'wait-room.ps1'),
      '-SupervisorId', String(supervisor)],
      { windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] })
  }
  if (task('StarCraft.exe')) throw Error('Close StarCraft before the paired check')
}

function check(ok, message) {
  if (!ok) throw new Error(message)
}

function git(...args) {
  return execFileSync('git', ['-C', sb, ...args], { windowsHide: true })
}

// The startup check and packager can target different ShieldBattery worktrees.
export function verifyCheckout(runGit) {
  check(runGit('rev-parse', 'HEAD').toString().trim() === pin, 'Wrong ShieldBattery revision')
  for (const patch of ['coop-locators.patch', 'coop-session.patch', 'coop-large-maps.patch']) {
    runGit('apply', '--reverse', '--check', join(import.meta.dirname, 'patches', patch))
  }
}

// Use the same native dependency as app/game/native/process, without starting the
// public client, requesting a Battle.net launch, or making a match connection.
export async function dependency(name, version) {
  const entry = name + '@' + version
  if (loaded.has(entry)) return loaded.get(entry)
  const lock = git('show', name === '@shieldbattery/stimpack' ? 'HEAD:app/pnpm-lock.yaml' : 'HEAD:pnpm-lock.yaml').toString()
  const lines = lock.split(/\r?\n/)
  const index = lines.findIndex(line => line === '  ' + entry + ':' || line === "  '" + entry + "':")
  const integrity = lines[index + 1]?.match(/resolution: \{integrity: sha512-([^}]+)\}/)?.[1]
  check(index >= 0 && integrity, 'Missing pinned integrity for ' + entry)
  const folder = await unpackDependency(name, version, integrity)
  const mod = createRequire(import.meta.url)(folder)
  loaded.set(entry, mod)
  return mod
}

export async function unpackDependency(name, version, integrity) {
  const entry = name + '@' + version
  const base = name.split('/').at(-1) + '-' + version
  const archive = join(local, base + '.tgz')
  let bytes
  if (existsSync(archive)) {
    bytes = readFileSync(archive)
  } else {
    const res = await fetch('https://registry.npmjs.org/' + name + '/-/' + base + '.tgz')
    check(res.ok, 'Could not download ' + entry)
    bytes = Buffer.from(await res.arrayBuffer())
  }
  check(createHash('sha512').update(bytes).digest('base64') === integrity, 'Launcher integrity mismatch')
  if (!existsSync(archive)) writeFileSync(archive, bytes, { flag: 'wx' })
  const folder = join(local, base)
  const scratch = mkdtempSync(join(local, 'unpack-'))
  try {
    execFileSync('tar.exe', ['-xf', archive, '-C', scratch], { windowsHide: true })
    // Windows locks native modules while a paired client is using them.
    // Verify an existing copy against the pinned archive without rewriting it.
    if (!existsSync(folder)) renameSync(scratch, folder)
    else {
      const files = dir => readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter(f => f.isFile()).map(f => join(f.parentPath, f.name).slice(dir.length + 1)).sort()
      const expected = files(scratch)
      check(JSON.stringify(expected) === JSON.stringify(files(folder)) && expected.every(f =>
        readFileSync(join(scratch, f)).equals(readFileSync(join(folder, f)))),
      'Unpacked dependency differs from the pinned archive: ' + entry)
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
  return join(folder, 'package')
}

export function verifyBuild(arch, viewAudit = false) {
  check(arch === 'x86' || arch === 'x86_64', 'Unknown architecture')
  const appPath = join(install, arch, 'StarCraft.exe')
  const hash = createHash('sha256').update(readFileSync(appPath)).digest('hex')
  check(hash === identity[arch].pe_sha, 'StarCraft changed. Recheck compatibility before probing.')
  const suffix = arch === 'x86' ? '' : '_64'
  const checkout = viewAudit ? join(local, 'sb-view') : sb
  const dist = join(checkout, 'game', 'dist')
  const helper = 'sb_init' + suffix + '.dll'
  check(readFileSync(join(dist, helper)).equals(git('show', 'HEAD:tools/' + helper)), 'Different startup helper')
  const dllPath = join(dist, 'shieldbattery' + suffix + '.dll')
  const dll = readFileSync(dllPath)
  const built = join(checkout, 'game', 'target', arch === 'x86' ? 'i686-pc-windows-msvc' : 'x86_64-pc-windows-msvc',
    'debug', 'shieldbattery.dll')
  check(dll.includes('SB_COOP_PROBE_ONLY') && dll.includes('SC1_COOP_LOCATOR') &&
    dll.includes('SC1_COOP_VIEW') === viewAudit &&
    dll.includes('SC1_COOP_TRIG') && dll.includes('SC1_COOP_DIALOG') &&
    dll.equals(readFileSync(built)), 'Rebuild the patched debug DLL with game/build.bat')
  return { appPath, dllPath }
}

function extract(log, bits) {
  check(log.split('[SESSION_START]').length === 2, 'Expected a single game startup')
  const hits = new Map()
  for (const line of log.split(/\r?\n/)) {
    if (!line.includes('SC1_COOP_LOCATOR')) continue
    const match = line.match(/SC1_COOP_LOCATOR build=13515 bits=(32|64) name=(\w+) found=(true|false)$/)
    check(match && match[1] === bits && names.includes(match[2]) && !hits.has(match[2]),
      'Unexpected, duplicate or mismatched locator record')
    hits.set(match[2], match[3])
  }
  check(hits.size === 32, 'Incomplete startup trace (' + hits.size + '/32). No evidence written.')
  return hits
}

async function probe(arch, client) {
  const { appPath, dllPath } = verifyBuild(arch)
  const bits = arch === 'x86' ? '32' : '64'
  const dir = mkdtempSync(join(local, 'startup-'))
  mkdirSync(join(dir, 'logs'))
  const log = join(dir, 'logs', 'coop.0.log')
  try {
    const game = await client.launch({
      appPath, dllPath, currentDir: install, dllFunc: 'OnInject',
      args: '"' + appPath + '" coop-probe 0 "' + dir + '" -launch -log-name=coop',
      logCallback: () => {},
    })
    const deadline = setTimeout(() => client.terminate(game), 90000)
    let code
    try {
      code = await client.waitForExit(game)
    } finally {
      clearTimeout(deadline)
    }
    check(existsSync(log), 'Startup stopped before the ShieldBattery log opened')
    const raw = readFileSync(log, 'utf8')
    const failed = raw.match(/StarCraft version not supported: Couldn't find '([\w .-]+)'/)
    if (failed) throw new Error('ShieldBattery initialization failed at ' + failed[1])
    check(code === 0, 'Startup exited with code ' + code + ' before a clean probe shutdown')
    const hits = extract(raw, bits)
    const rows = ['build\tbits\tname\tfound', ...names.map(n => ['13515', bits, n, hits.get(n)].join('\t'))]
    const out = 'loaded-13515-' + arch + '.tsv'
    writeFileSync(join(dir, out), rows.join('\n') + '\n')
    renameSync(join(dir, out), join(root, 'evidence', out))
    const unresolved = names.filter(n => hits.get(n) === 'false')
    console.log(arch, (32 - unresolved.length) + '/32 resolved', out)
    if (unresolved.length) console.log('Unresolved', unresolved.join(', '))
  } finally {
    // Only the fresh private directory created by this invocation is removed.
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}

export async function launcher() {
  check(process.platform === 'win32' && process.arch === 'x64', 'Use x64 Node on Windows')
  check(names.length === 32 && new Set(names).size === 32, 'Unexpected locator catalog')
  verifyCheckout(git)
  mkdirSync(local, { recursive: true })
  return dependency('@shieldbattery/stimpack', '1.2.0')
}

async function main() {
  const targets = process.argv.slice(2)
  check(targets.length && targets.every(a => a === 'x86' || a === 'x86_64'),
    'Usage: node windows/probe.mjs x86_64 x86')
  const client = await launcher()
  process.env.SB_COOP_PROBE = '1'
  process.env.SB_COOP_PROBE_ONLY = '1'
  for (const arch of targets) await probe(arch, client)
}

if (import.meta.main) main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
