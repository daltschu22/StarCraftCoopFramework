// Windows desktop only. Never accept a URL, path, digest or installer from a
// room, a map, an invitation or even the UI. Only a version can be selected.
import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'

const repository = 'daltschu22/StarCraftModFramework'
const github = 'https://github.com/' + repository
const stable = /^v(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/
const filename = tag => 'StarCraftCoopLauncher-' + tag + '.exe'
const limit = 256 * 1024 * 1024
const metadataLimit = 256 * 1024

function newer(tag, current) {
  if (typeof tag !== 'string' || !stable.test(tag)) return false
  const a = tag.slice(1).split('.').map(Number)
  const b = current.slice(1).split('.').map(Number)
  return (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0
}

// Use the public Sigstore root shipped with this build, never a root supplied
// by the update. Lazy loading keeps previews and offline play independent.
export function updateVerifier() {
  const require = createRequire(new URL('../lib/update.js', import.meta.url))
  const { bundleFromJSON } = require('@sigstore/bundle')
  const { TrustedRoot } = require('@sigstore/protobuf-specs')
  const { Verifier, toSignedEntity, toTrustMaterial } = require('@sigstore/verify')
  const verifier = new Verifier(toTrustMaterial(TrustedRoot.fromJSON(require('./trusted-root.json'))))
  return (tag, checksums) => {
    const proof = /^# sigstore ([A-Za-z0-9+/]+={0,2})$/m.exec(checksums)
    if (!proof) throw Error('Missing update signature')
    const bundle = bundleFromJSON(JSON.parse(Buffer.from(proof[1], 'base64')))
    const { identity } = verifier.verify(toSignedEntity(bundle), {
      extensions: { issuer: 'https://token.actions.githubusercontent.com' },
      // Bind the certificate to this repository even if the name changes hands.
      oids: [{ oid: { id: [1, 3, 6, 1, 4, 1, 57264, 1, 15] }, value: Buffer.from('1515882486') }],
    })
    const envelope = bundle.content.dsseEnvelope
    if (identity?.subjectAlternativeName !== github + '/.github/workflows/release.yml@refs/heads/main' ||
        envelope?.payloadType !== 'application/vnd.in-toto+json') throw Error('Wrong release signer')
    const statement = JSON.parse(envelope.payload)
    const subject = statement.subject?.[0]
    const sha256 = subject?.digest?.sha256
    if (statement._type !== 'https://in-toto.io/Statement/v1' || statement.predicateType !== 'https://slsa.dev/provenance/v1' ||
        statement.subject?.length !== 1 || subject?.name !== filename(tag) || !/^[0-9a-f]{64}$/.test(sha256) ||
        !checksums.startsWith(sha256 + '  ' + filename(tag) + '\n')) throw Error('Incorrect update signature')
    return sha256
  }
}

async function get(url, signal, asset = false) {
  const options = { signal, redirect: 'manual', headers: { 'User-Agent': 'StarCraftModFramework-Launcher' } }
  let response = await fetch(url, options)
  if (asset && response.status === 302) {
    await response.body?.cancel()
    const next = new URL(response.headers.get('location'))
    if (next.origin !== 'https://release-assets.githubusercontent.com') throw Error('Unexpected release host')
    response = await fetch(next, options)
  }
  if (response.status !== 200) {
    await response.body?.cancel()
    throw Error('Release unavailable')
  }
  return response.body
}

async function metadata(url, signal, asset = false) {
  const chunks = []
  let size = 0
  for await (const chunk of await get(url, signal, asset)) {
    size += chunk.length
    if (size > metadataLimit) throw Error('Oversized release metadata')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function latest(current, signal) {
  const release = JSON.parse(await metadata('https://api.github.com/repos/' + repository + '/releases/latest', signal))
  const tag = release.tag_name
  if (release.draft !== false || release.prerelease !== false || !stable.test(tag)) throw Error('Invalid release')
  if (!newer(tag, current)) return
  const assets = release.assets.filter(a => a.name === filename(tag) && a.state === 'uploaded')
  const { size, digest } = assets[0] ?? {}
  if (assets.length !== 1 || !Number.isSafeInteger(size) || size <= 0 || size > limit ||
      !/^sha256:[0-9a-f]{64}$/.test(digest)) throw Error('Missing launcher')
  // Render as plain text. No active links or UI actions from release notes.
  const notes = String(release.body ?? '').split(/^(?:### Downloads|\[Full changes in #|<!--)/m)[0]
    .replace(/^### What changed\s*/, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*|`/g, '').trim().slice(0, 8000)
  return { tag, size, sha256: digest.slice(7), notes }
}

function localText(path) {
  const entry = lstatSync(path)
  if (!entry.isFile() || entry.size > metadataLimit) throw Error('Invalid update metadata')
  return readFileSync(path, 'utf8')
}

export function desktopUpdates(current, profile, send) {
  if (!stable.test(current) || process.env.COOP_TEST_PROFILE) return
  const dir = join(profile, 'Updates')
  const active = join(dir, 'current.txt')
  const receipt = tag => join(dir, 'Checksums-' + tag + '.txt')
  let offer, checking, download
  return {
    // Only an updated launcher that reached startup can become the default.
    // Reauthenticate the local copy offline on each older shortcut launch.
    startup() {
      try {
        if (!lstatSync(dir).isDirectory()) return
        const tag = localText(active)
        if (newer(tag, current)) {
          const sha256 = updateVerifier()(tag, localText(receipt(tag)))
          send('installedUpdate', { tag, sha256 })
        }
      } catch { /* No usable update. Open the original launcher. */ }
    },
    activated() {
      if (resolve(process.env.CAMPAIGN_COOP_FOLDER || '.') !== dir) return
      const temp = active + '.' + randomUUID()
      try {
        if (!lstatSync(dir).isDirectory()) return
        writeFileSync(temp, current, { flag: 'wx' })
        renameSync(temp, active)
      } catch { /* A read-only profile can still play. */ }
    },
    get busy() { return !!download },
    async check() {
      if (checking || download) return
      checking = new AbortController()
      try {
        offer = await latest(current, AbortSignal.any([checking.signal, AbortSignal.timeout(10000)]))
        send('updateChecked', offer ?? {})
      } catch {
        offer = undefined
        send('updateChecked', { failed: true })
      } finally { checking = undefined }
    },
    async install(tag) {
      if (checking || download || !offer || tag !== offer.tag) return
      download = new AbortController()
      const signal = AbortSignal.any([download.signal, AbortSignal.timeout(300000)])
      const base = github + '/releases/download/' + tag + '/'
      const temp = join(dir, randomUUID() + '.part')
      try {
        const checksums = await metadata(base + 'Checksums-' + tag + '.txt', signal, true)
        const sha256 = updateVerifier()(tag, checksums)
        if (sha256 !== offer.sha256) throw Error('Different release asset')
        mkdirSync(dir, { recursive: true })
        if (!lstatSync(dir).isDirectory()) throw Error('Invalid updates folder')
        const hash = createHash('sha256')
        let bytes = 0, progress = -1
        const body = await get(base + filename(tag), signal, true)
        await pipeline(body, async function * (source) {
          for await (const chunk of source) {
            bytes += chunk.length
            if (bytes > offer.size) throw Error('Oversized launcher')
            hash.update(chunk)
            const percent = Math.floor(100 * bytes / offer.size)
            if (percent !== progress) send('updateProgress', { percent: progress = percent })
            yield chunk
          }
        }, createWriteStream(temp, { flags: 'wx' }), { signal })
        signal.throwIfAborted()
        if (bytes !== offer.size || hash.digest('hex') !== sha256) throw Error('Incomplete or changed launcher')
        // Preserve Windows' Internet zone through the rename and shell launch.
        writeFileSync(temp + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=' + base + filename(tag) + '\r\n')
        writeFileSync(temp + '.txt', checksums, { flag: 'wx' })
        renameSync(temp + '.txt', receipt(tag))
        renameSync(temp, join(dir, filename(tag)))
        send('updateReady', { tag, sha256 })
      } catch {
        for (const path of [temp, temp + '.txt']) {
          try { rmSync(path, { force: true }) } catch { /* Windows may quarantine a download. */ }
        }
        send('updateStopped', { cancelled: download.signal.aborted })
      } finally { download = undefined }
    },
    cancel() { download?.abort() },
    close() { checking?.abort(); download?.abort() },
  }
}
