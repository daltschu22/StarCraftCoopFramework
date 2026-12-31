// Produce the single-file Windows launcher from the already checked player ZIP.
// Only the per-user unpacker and two embedded resources are compiled here.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex')

export function portable(summary, staging) {
  const { archive, version, sha256 } = summary
  assert.equal(summary.mode, 'release')
  const manifest = join(summary.host, 'build.json')
  assert.equal(hash(archive), sha256)
  assert.equal(hash(manifest), version)
  const compiler = join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
  const flags = ['/nologo', '/platform:x64', '/optimize+', '/codepage:65001', '/warnaserror+']
  const run = (cmd, args) => execFileSync(cmd, args, { windowsHide: true, stdio: 'inherit' })
  const name = basename(archive, '.zip')
  const src = join(root, 'runtime', 'Portable.cs')
  const revision = hash(src).slice(0, 8)
  const filename = name + '-' + revision + '.exe'
  const final = join(dirname(archive), filename)
  assert.notEqual(dirname(archive), staging, 'Prepare the single-file executable outside the release folder')
  const exe = existsSync(final) ? final : join(staging, filename)
  if (exe !== final) {
    const sources = [src]
    const tag = (process.env.COOP_RELEASE_TAG || '').trim()
    if (tag) {
      const match = /^v([0-9]+\.[0-9]+\.[0-9]+)(?:-[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)?$/.exec(tag)
      assert.ok(match, 'Invalid COOP_RELEASE_TAG ' + tag)
      const numeric = match[1] + '.0'
      const versionFile = join(staging, 'ReleaseVersion.cs')
      writeFileSync(versionFile,
        `using System.Reflection;\n[assembly: AssemblyVersion("${numeric}")]\n[assembly: AssemblyFileVersion("${numeric}")]\n[assembly: AssemblyInformationalVersion("${tag}")]\n`)
      sources.push(versionFile)
    }
    run(compiler, [...flags, '/target:winexe', '/out:' + exe,
      '/reference:System.IO.Compression.dll,System.Windows.Forms.dll,System.Web.Extensions.dll',
      '/win32icon:' + join(root, 'local', 'runtime', 'campaign.ico'),
      '/resource:' + archive + ',campaign.zip', '/resource:' + manifest + ',build.json', ...sources])
  }
  const audit = join(staging, 'portable-audit.exe')
  run(compiler, [...flags, '/target:exe', '/out:' + audit, join(root, 'windows', 'PortableAudit.cs')])
  const cache = join(staging, 'First launch é', 'Builds')
  run(audit, [exe, sha256, version, cache])
  const installed = join(cache, version.slice(0, 16) + '-2')
  for (const [file, digest] of Object.entries(JSON.parse(readFileSync(manifest)))) {
    assert.equal(hash(join(installed, file)), digest, 'Single-file extraction differs for ' + file)
  }
  assert.equal(hash(join(installed, 'build.json')), version)
  if (exe !== final) renameSync(exe, final)
  const checksums = join(dirname(archive), name + '-SHA256.txt')
  const portableSha256 = hash(final)
  const list = [[filename, portableSha256], [basename(archive), sha256]]
  writeFileSync(checksums, list.map(([file, sum]) => sum + '  ' + file + '\n').join(''))
  Object.assign(summary, { portable: final, portableSha256, portableBytes: lstatSync(final).size, checksums, installed })
  console.log('PASS portable first run, reuse, repairs and exact ZIP contents')
}
