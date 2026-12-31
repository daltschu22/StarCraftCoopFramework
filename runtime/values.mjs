// This file and custom/scripting/src/values.rs define the same small value
// format. Carry the canonical string intact across the room and SQL boundary.
// Reject duplicates, alternate encodings and lossy numbers before hashing.
import { createHash } from 'node:crypto'

export function validateValues(raw) {
  const invalid = () => { throw Error('Invalid or oversized campaign values. Reopen the saved mission.') }
  if (typeof raw !== 'string' || Buffer.byteLength(raw) > 128 * 1024) invalid()
  let data
  try { data = JSON.parse(raw) } catch { invalid() }
  if (!data || Array.isArray(data) || typeof data !== 'object') invalid()
  const keys = Object.keys(data).sort()
  if (keys.length > 512) invalid()
  const ordered = Object.create(null)
  for (const key of keys) {
    const v = data[key]
    if (!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(key) ||
        !(typeof v === 'boolean' || Number.isSafeInteger(v) ||
          typeof v === 'string' && v.isWellFormed() && Buffer.byteLength(v) <= 512 && !/[\x00-\x1f\x7f-\x9f]/.test(v))) invalid()
    ordered[key] = v
  }
  if (JSON.stringify(ordered) !== raw) invalid()
  return raw
}

export function valuesHash(raw) {
  return createHash('sha256').update(validateValues(raw)).digest('hex')
}

export function proposalsAgree(initial, reports) {
  if (!Array.isArray(reports) || reports.length !== 2) return false
  if (initial === undefined) return reports.every(r => r?.proposal === undefined)
  try {
    const from = valuesHash(initial)
    const expected = validateValues(reports[0].proposal.values)
    return reports.every(({ proposal: p }) => p.from === from && p.values === expected &&
      Object.keys(p).length === 2 && Object.hasOwn(p, 'values') && Object.hasOwn(p, 'from'))
  } catch { return false }
}
