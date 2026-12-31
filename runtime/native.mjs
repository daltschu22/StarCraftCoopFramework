// The desktop and the map kit share the same manifest reader. Rust owns
// transactions, the room transport and the final check of the staged bytes.
// Local requests and room secrets travel over anonymous pipes only.
import { spawn, spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { maps } from '../windows/results.mjs'
import { problem } from './diagnostics.mjs'

export function request(program, cmd, fields = {}) {
  const out = spawnSync(program, [], { windowsHide: true, timeout: 120000, maxBuffer: 32 * 1024 * 1024,
    encoding: 'utf8', input: JSON.stringify({ cmd, ...fields }) })
  if (out.status !== 0) throw Error('The Rust launcher could not complete ' + cmd + '. Check the player installation.')
  const response = JSON.parse(out.stdout)
  if (!response.ok) throw Error(response.error)
  return response.value
}

function mission(m) {
  return { id: m.id, title: m.title, slots: m.regular.slots, races: m.regular.races,
    digest: m.map_sha256, easy: !!m.easy, next: m.next, hub: m.hub, targets: [...m.targets] }
}

export class NativeStore {
  constructor(program, dir, catalog = maps, values = false) {
    this.program = program
    this.values = values
    this.dir = dir
    this.catalog = catalog
    if (catalog !== maps) this.missions = [...catalog.values()].map(mission)
    this.identity = this.call('identity')
  }
  call(op, fields) {
    return request(this.program, 'campaign', { dir: this.dir, missions: this.missions,
      values: this.values || undefined, action: { op, ...fields } })
  }
  bind(policy) {
    this.call('bind', { family: policy.family })
    this.sources = policy.from
  }
  previews() {
    return (this.sources ?? []).flatMap(source => {
      if (!existsSync(join(this.dir, '..', source, 'campaigns.sqlite3'))) return []
      try { return this.call('preview', { source }).map(item => ({ ...item, source })) }
      catch (error) { return [{ source, error: error.message }] }
    })
  }
  importSave(source, id, revision) {
    if (!this.sources?.includes(source)) throw Error('This update does not accept that save.')
    return this.call('importSave', { source, id, revision })
  }
  list() { return this.call('list') }
  current(id) { return this.call('current', { id }) }
  create(mission) { return this.call('create', { mission }) }
  start(saved, guest, level, resume) { return this.call('start', { saved, guest, level, resume }) }
  recovery(saved) { return this.call('recovery', { saved }) }
  checkpoint(saved, snapshot, peer) { this.call('checkpoint', { saved, snapshot, peer }) }
  agree(id, attempt, reports, won) {
    const decision = this.call('agree', { id, attempt, reports, won })
    if (decision.kind === 'RETRY') decision.next = id
    if (decision.kind === 'HOLD') decision.reason = 'The game evidence did not confirm a shared outcome.'
    return decision
  }
  soloResult(saved, result) { return this.call('soloResult', { saved, result }) }
  settle(saved, { kind, next }, report, reports) {
    const decision = kind === 'NEXT' ? { kind, next } : { kind }
    return this.call('settle', { saved, decision, reports: kind === 'HOLD' ? undefined : reports })
  }
  close() {} // Each request releases its own SQLite connection.
}

export function setup(program, id, loaded, game, seed, map, solo = false) {
  const custom = map && { id, title: map.title, slots: map.regular.slots, races: map.regular.races }
  return request(program, 'setup', { id, file: loaded.file, digest: loaded.digest, game, seed, custom, solo })
}

export function summary(program, id, rows, samples, result, custom, compact = false, teamRole) {
  const records = custom && Object.fromEntries([...custom.records].map(([key, row]) => [key, {
    roles: row.roles, record: Number(row.record), target: row.destination && [row.destination, row.position],
  }]))
  return request(program, 'summary', { id, compact, trace: { rows, samples, result, teamRole },
    records, mission: custom && mission(custom.catalog.get(id)) })
}

// Each side owns a dedicated Rust process for the life of its private room.
// Untrusted peer messages only reach the message handler, never a command.
export class NativeRoom {
  constructor(program, receive) {
    const child = this.child = spawn(program, ['--room'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
    const ready = Promise.withResolvers()
    this.ready = ready.promise
    this.closed = new Promise(resolve => child.once('close', resolve))
    const fail = (code, peer = false) => {
      if (this.closing) return
      this.closing = true
      if (this.opened) receive({ event: 'failure', code, peer })
      else ready.reject(problem(code))
      child.stdin.end()
    }
    child.on('error', () => fail('ROOM_UNAVAILABLE'))
    child.stdin.on('error', () => fail('ROOM_CLOSED'))
    const lines = createInterface({ input: child.stdout })
    lines.on('line', line => {
      if (this.closing) return
      try {
        const data = JSON.parse(line)
        if (data.event === 'failure') return fail(data.code, data.peer)
        if (!this.opened && ['hosting', 'connected'].includes(data.event)) {
          this.opened = true
          ready.resolve()
        }
        receive(data)
      } catch { fail('ROOM_CLOSED') }
    })
    child.once('close', () => fail('ROOM_CLOSED'))
  }
  post(op, fields) {
    if (this.closing) throw problem('ROOM_CLOSED')
    this.child.stdin.write(JSON.stringify({ op, ...fields }) + '\n')
  }
  close(code = '') {
    if (!this.closing) {
      this.closing = true
      this.child.stdin.end(JSON.stringify({ op: 'close', code }) + '\n')
      const timer = setTimeout(() => this.child.kill(), 5000)
      this.closed.then(() => clearTimeout(timer))
    }
    return this.closed
  }
}
