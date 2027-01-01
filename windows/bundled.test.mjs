import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { clientFile, usesBundledLua } from '../runtime/launcher.mjs'

test('only a scripted pack pinned to the included snapshot client offers script permission', () => {
  const sha256 = 'a'.repeat(64)
  const name = 'bin/lua/shieldbattery_64.dll'
  const manifest = { [name]: sha256 }
  const client = { api: 'snapshot-v1', sha256 }
  const mod = { client }
  const assets = { files: [{ key: 'scmod/script.json' }] }
  const pack = { mod, assets }
  assert.equal(usesBundledLua(pack, manifest), true)
  for (const other of [{}, { [name]: 'b'.repeat(64) }, { 'bin/shieldbattery_64.dll': sha256 }]) {
    assert.equal(usesBundledLua(pack, other), false)
  }
  for (const other of [undefined, {}, { mod }, { assets }, { mod, assets: { files: [{ key: 'script.json' }] } },
    { assets, mod: { client: { ...client, api: 'directory-v1' } } }]) {
    assert.equal(usesBundledLua(other, manifest), false)
  }
  const invalid = { ...client, sha256: 'short' }
  assert.equal(usesBundledLua({ assets, mod: { client: invalid } }, { [name]: invalid.sha256 }), false)
})

test('only the local script grant can select the bundled client without a developer pin', () => {
  const name = 'bin/lua/shieldbattery_64.dll'
  const sha256 = 'a'.repeat(64)
  const manifest = { [name]: sha256 }
  const digest = 'b'.repeat(64)
  const mod = { client: { api: 'snapshot-v1', sha256 } }
  const assets = { files: [{ key: 'scmod/script.json' }] }
  const source = { digest, mod, assets }
  for (const action of ['client', 'downloadClient']) {
    const request = { action, pack: digest, bundledLua: true }
    const grant = (change = {}, pack = source) => clientFile({ ...request, ...change }, pack, manifest)
    assert.equal(grant(), join(import.meta.dirname, '..', name))
    for (const change of [{ pack: sha256 }, { file: 'alternate.dll' }, { trustSha256: sha256 },
      { bundledLua: 'true' }, { bundledLua: false }]) assert.throws(() => grant(change))
    assert.throws(() => grant({}, { digest, mod }), /included Lua client/)
    assert.throws(() => grant({}, { digest, assets }), /Reopen/)
    assert.throws(() => clientFile(request, source, { [name]: digest }), /included Lua client/)
  }
})

test('native file selection requires a separate full SHA-256 for the current local or downloaded pack', () => {
  const sha256 = 'a'.repeat(64)
  const digest = 'b'.repeat(64)
  const file = 'local developer choice'
  for (const action of ['client', 'downloadClient']) {
    for (const api of ['snapshot-v1', 'directory-v1']) {
      const source = { digest, mod: { client: { api, sha256 } }, trustSha256: sha256 }
      const grant = change => clientFile({ action, file, pack: digest, ...change }, source, {})
      for (const trustSha256 of [undefined, true, null, sha256.slice(0, 10), digest, [sha256]]) {
        assert.throws(() => grant({ trustSha256 }), /Developer options/)
      }
      for (const change of [{ file: '' }, { file: undefined }, { pack: sha256 }, { bundledLua: true }]) {
        assert.throws(() => grant({ trustSha256: sha256, ...change }))
      }
      assert.equal(grant({ trustSha256: sha256 }), file)
    }
  }
})

test('the packaged desktop accepts one Windows UTF-8 preamble only at the start of its command stream',
  { skip: !['preview', 'release'].includes(process.env.COOP_PACKAGE), timeout: 30000 }, async t => {
    const preview = process.env.COOP_PACKAGE === 'preview'
    const build = JSON.parse(readFileSync(join(import.meta.dirname, '../local', preview ? 'custom.json' : 'release-package.json')))
    const host = preview ? build.app : build.host
    const profile = mkdtempSync(join(tmpdir(), 'coop-commands-'))
    const worker = spawn(join(host, 'bin/node.exe'), ['--no-warnings', 'runtime/launcher.mjs', '--home'], {
      cwd: host, windowsHide: true, env: { ...process.env, COOP_TEST_PROFILE: profile }, signal: t.signal,
    })
    const closed = once(worker, 'close')
    t.after(async () => {
      worker.stdin.end()
      await closed
      rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
    })
    const lines = createInterface({ input: worker.stdout })[Symbol.asyncIterator]()
    const next = async () => JSON.parse((await lines.next()).value)
    assert.equal((await next()).type, 'home')
    const select = JSON.stringify({ action: 'select', file: '' }) + '\r\n'
    // .NET can flush the preamble as soon as it creates the stream.
    worker.stdin.write(Buffer.from([0xef, 0xbb, 0xbf]))
    for (let i = 0; i < 2; ++i) {
      worker.stdin.write(select)
      assert.equal((await next()).type, 'checking')
      assert.equal((await next()).type, 'home')
    }
    worker.stdin.write('\ufeff' + select)
    assert.equal((await next()).type, 'failure')
  })
