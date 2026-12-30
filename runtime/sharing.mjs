// An authenticated campaign room can offer one custom data pack before
// the hello exchange completes. Never accept a filename or a URL from a peer.
import { createHash } from 'node:crypto'
import { closeSync, createReadStream, existsSync, fstatSync, lstatSync, mkdirSync, mkdtempSync,
  openSync, readSync, renameSync, rmSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { exportPack, openPack } from '../custom/pack.mjs'

// Allow for base64 and the envelope inside the existing 16 KiB room limit.
// A bounded window avoids making a round trip for each small chunk.
export const partBytes = 9 * 1024
const windowBytes = 32 * partBytes
const maxBytes = 1100000000 // Same as openPack.
const hash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
const displayTitle = title => title.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim().slice(0, 96)
function requirePack(ok) {
  if (!ok) throw Error('Invalid room download. Reopen the room with the same verified pack.')
}

function describe(pack) {
  requirePack(pack.mod?.mode !== 'solo' && hash(pack.digest))
  return { digest: pack.digest, title: displayTitle(pack.title),
    client: pack.mod?.client?.sha256 ?? null,
    script: !!pack.assets?.files.some(f => f.key === 'scmod/script.json') }
}

export function validateOffer(m) {
  requirePack(hash(m.digest) && hash(m.archive) && (m.client === null || hash(m.client)) &&
    typeof m.script === 'boolean' && typeof m.title === 'string' &&
    m.title.length > 0 && m.title === displayTitle(m.title) &&
    Number.isSafeInteger(m.size) && m.size > 0 && m.size <= maxBytes)
  return { digest: m.digest, title: m.title, archive: m.archive, client: m.client, script: m.script, size: m.size }
}

class FileTransfer {
  constructor(work) {
    this.dir = mkdtempSync(join(work, 'transfer-'))
    this.file = join(this.dir, 'campaign.zip')
    this.position = 0
  }

  closeFile() {
    if (this.fd !== undefined) {
      closeSync(this.fd)
      this.fd = undefined
    }
  }

  close() {
    this.closeFile()
    if (this.dir) rmSync(this.dir, { force: true, recursive: true, maxRetries: 3 })
    this.dir = undefined
  }
}

export class Upload extends FileTransfer {
  async prepare(pack, runtime) {
    const info = describe(pack)
    // Re-export only the manifest, maps and declared assets. Never send the
    // original folder, arbitrary ZIP members, runtime files, clients or saves.
    exportPack(pack, this.file, runtime.reader, runtime.inspector)
    const digest = createHash('sha256')
    for await (const part of createReadStream(this.file)) digest.update(part)
    this.fd = openSync(this.file, 'r')
    this.size = fstatSync(this.fd).size
    this.acknowledged = 0
    return validateOffer({ ...info, size: this.size, archive: digest.digest('hex') })
  }

  sendWindow(offset, send) {
    requirePack(offset === this.position && (!offset || offset > this.acknowledged) && offset < this.size)
    this.acknowledged = offset
    const end = Math.min(this.size, this.position + windowBytes)
    while (this.position < end) {
      const data = Buffer.alloc(Math.min(end - this.position, partBytes))
      requirePack(readSync(this.fd, data) === data.length)
      send({ offset: this.position, data: data.toString('base64') })
      this.position += data.length
    }
    if (this.position === this.size) this.closeFile()
  }
}

export class Download extends FileTransfer {
  constructor(work, offer) {
    super(work)
    try {
      this.offer = validateOffer(offer)
      this.size = offer.size
      this.fd = openSync(this.file, 'wx')
      this.digest = createHash('sha256')
    } catch (error) {
      this.close()
      throw error
    }
  }

  write({ offset, data }) {
    const expected = Math.min(this.size - this.position, partBytes)
    requirePack(offset === this.position && expected > 0 && typeof data === 'string' &&
      data.length === 4 * Math.ceil(expected / 3))
    const bytes = Buffer.from(data, 'base64')
    requirePack(bytes.length === expected && bytes.toString('base64') === data)
    requirePack(writeSync(this.fd, bytes) === expected)
    this.digest.update(bytes)
    this.position += expected
    return this.position % windowBytes === 0
  }

  finish(profile, runtime) {
    requirePack(this.position === this.size && this.digest.digest('hex') === this.offer.archive)
    this.closeFile()
    const pack = openPack(this.file, runtime.reader, runtime.inspector)
    try {
      for (const [key, value] of Object.entries(describe(pack))) requirePack(this.offer[key] === value)
    } finally { pack.dispose() }
    // A fresh directory avoids overwrites even when an older file is damaged.
    const downloads = join(profile, 'Downloads')
    if (!existsSync(downloads)) mkdirSync(downloads)
    requirePack(lstatSync(downloads).isDirectory())
    const target = mkdtempSync(join(downloads, this.offer.digest.slice(0, 10) + '-'))
    const file = join(target, 'campaign.zip')
    try { renameSync(this.file, file) }
    catch (error) { rmSync(target, { recursive: true, force: true }); throw error }
    return file
  }
}
