import test from 'node:test'
import assert from 'node:assert/strict'
import { usesBundledLua } from '../runtime/launcher.mjs'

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
