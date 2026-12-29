// Campaign room protocol. Each PC stages its own files and calls its own
// planner. Only the host can write a checkpoint, after the guest agrees.
import { randomInt, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { decide, maps } from '../windows/results.mjs'
import { roles } from './mission.mjs'
import { credential, hostRoom, joinRoom, startRelay } from './room.mjs'

const uuid = v => typeof v === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v)
const validHash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
function ensure(ok, why = 'The two launchers disagree on the current mission') {
  if (!ok) throw Error(why)
}

function consensus(id, attempt, reports, planner) {
  const [a, b] = reports
  if (!validHash(a.digest) || a.digest !== b.digest || a.frame !== b.frame ||
      a.samples !== b.samples || a.events !== b.events || a.trace !== b.trace) {
    return { kind: 'HOLD', reason: 'The two results or simulation histories differ' }
  }
  return decide(id, attempt, reports, planner)
}

export class Session {
  constructor({ store, protocol, relay, planner, multiplayer, work, load, launch, emit, views = true }) {
    ensure(validHash(multiplayer), 'Missing multiplayer compatibility information')
    Object.assign(this, { store, protocol, relay, planner, multiplayer, work, load, launch, emit })
    this.wantViews = views === true
    this.phase = 'new'
    this.pending = Promise.resolve()
  }

  async host(ip, selection) {
    ensure(this.phase === 'new')
    this.role = 0
    this.ip = ip
    this.phase = 'connecting'
    this.selection = selection
    if (selection.campaign) this.store.current(selection.campaign)
    else ensure(maps.has(selection.mission), 'Choose a mission')
    const room = await hostRoom({ protocol: this.protocol, relay: this.relay, ip })
    if (this.closed) return room.close()
    this.room = room
    room.wss.on('connection', ws => {
      if (this.ws || this.closed) return ws.terminate()
      this.bind(ws)
    })
    this.emit('hosting', { invite: room.invite })
  }

  async join(invite) {
    ensure(this.phase === 'new')
    this.role = 1
    this.phase = 'connecting'
    const { ip, ws } = await joinRoom(this.protocol, invite)
    if (this.closed) return ws.terminate()
    this.ip = ip
    this.bind(ws)
    this.send('hello', { installation: this.store.identity, version: this.multiplayer, views: this.wantViews })
  }

  bind(ws) {
    this.ws = ws
    this.phase = 'handshake'
    this.handshake = setTimeout(() => this.fail(Error('The other launcher did not reply')), 30000)
    ws.on('message', (data, binary) => this.queue(async () => {
      ensure(!binary, 'Unsupported room message')
      await this.receive(JSON.parse(data))
    }))
    ws.on('close', () => {
      if (this.closed) return
      if (this.phase === 'complete') {
        this.emit('departed', {})
        this.close()
      } else this.fail(Error('Room closed. Resume the latest host checkpoint to continue.'))
    })
  }

  queue(fn) {
    this.pending = this.pending.then(() => { if (!this.closed) return fn() }).catch(e => this.fail(e))
    return this.pending
  }

  send(type, fields = {}) {
    ensure(this.ws?.readyState === 1, 'Room disconnected')
    this.ws.send(JSON.stringify({ type, round: this.round, ...fields }))
  }

  async receive(m) {
    if (m.type === 'hello' && this.role === 0 && this.phase === 'handshake') {
      ensure(m.version === this.multiplayer, 'Different co-op versions. Compare the CO-OP codes and update to compatible downloads.')
      ensure(uuid(m.installation) && m.installation !== this.store.identity, 'Use two separate player profiles')
      this.guest = m.installation
      ensure(typeof m.views === 'boolean')
      this.views = this.wantViews && m.views
      const { campaign, mission } = this.selection
      this.saved = campaign ? this.store.current(campaign) : this.store.create(mission)
      ensure(!this.saved.guest || this.saved.guest === this.guest, 'This save belongs to another pair of players')
      clearTimeout(this.handshake)
      return this.offer()
    }
    if (m.type === 'offer' && this.role === 1 && ['handshake', 'complete'].includes(this.phase)) {
      ensure(m.version === this.multiplayer, 'Different co-op versions. Compare the CO-OP codes and update to compatible downloads.')
      ensure(uuid(m.round) && m.round !== this.round && Number.isSafeInteger(m.attempt) && m.attempt > 0)
      ensure(maps.has(m.id) && maps.get(m.id).map_sha256 === m.digest, 'Different mission or map release')
      ensure(typeof m.views === 'boolean' && (!m.views || this.wantViews) &&
        (!this.round || m.views === this.views), 'Different camera settings for this room')
      this.views = m.views
      if (this.round) ensure(m.id === this.next && m.attempt === this.attempt + 1)
      clearTimeout(this.handshake)
      return this.prepare(m)
    }
    ensure(this.round && m.round === this.round, 'Unexpected message from an earlier mission')
    if (m.type === 'ready' && this.phase === 'briefing') {
      ensure(!this.otherReady && m.brief === this.loaded.briefHash && m.map === this.loaded.digest &&
        JSON.stringify(m.slots) === JSON.stringify(roles(this.id)), 'Different maps, briefings or player slots')
      this.otherReady = true
      return this.maybeStart()
    }
    if (m.type === 'start' && this.role === 1 && this.phase === 'briefing') {
      ensure(this.isReady && this.otherReady && uuid(m.game) && Number.isInteger(m.seed) && m.seed >= 0 &&
        m.seed < 2147483647, 'Invalid start request')
      return this.run(m.game, m.seed, credential(m.slot, 1, this.ip))
    }
    ensure(this.phase === 'match' && m.game === this.game, 'Unexpected game or wrong session state')
    if (m.type === 'sample') return this.compare(1 - this.role, m)
    if (m.type === 'report') {
      ensure(!this.reports[1 - this.role] && m.report && typeof m.report.trace === 'string')
      this.reports[1 - this.role] = m.report
      return this.reconcile()
    }
    if (m.type === 'confirm') {
      ensure(this.decision && this.decision.kind === m.kind && this.decision.next === m.next,
        'The two route planners disagree')
      if (this.role === 0) {
        this.saved = this.store.settle(this.saved, this.decision, this.reports[0])
        this.active = false
        this.send('saved', { game: this.game, kind: m.kind, next: m.next })
        this.complete()
      } else this.confirmed = true
      return
    }
    if (m.type === 'saved' && this.role === 1 && this.confirmed) {
      ensure(m.kind === this.decision.kind && m.next === this.decision.next)
      return this.complete()
    }
    throw Error('Unexpected campaign message')
  }

  offer() {
    const { mission: id, digest, attempt } = this.saved
    const data = { id, digest, round: randomUUID(), attempt: attempt + 1, version: this.multiplayer, views: this.views }
    this.send('offer', data)
    return this.prepare(data)
  }

  async prepare({ id, round, attempt }) {
    Object.assign(this, { id, round, attempt, phase: 'loading', otherReady: false,
      isReady: false, decision: undefined, confirmed: false, reports: [null, null], game: null })
    this.emit('loading', { id, role: this.role })
    this.folder = mkdtempSync(join(this.work, 'mission-'))
    this.loaded = await this.load(id, this.folder, this.views)
    if (this.closed) return
    ensure(validHash(this.loaded.digest) && validHash(this.loaded.briefHash))
    this.phase = 'briefing'
    this.emit('briefing', { id, attempt, role: this.role, slots: roles(id), round,
      title: maps.get(id).title, brief: this.loaded.brief, folder: this.loaded.voices, views: this.loaded.views })
  }

  ready(round) {
    return this.queue(() => {
      if (this.phase !== 'briefing' || round !== this.round || this.isReady) return
      this.isReady = true
      this.send('ready', { brief: this.loaded.briefHash, map: this.loaded.digest, slots: roles(this.id) })
      return this.maybeStart()
    })
  }

  async maybeStart() {
    this.emit('ready', { local: this.isReady, peer: this.otherReady })
    if (this.role || !this.isReady || !this.otherReady) return
    const link = await startRelay(this.relay, this.ip)
    if (this.closed) return link.close()
    this.link = link
    link.child.once('exit', () => {
      if (this.link === link && !this.closed) this.fail(Error('The private game relay stopped'))
    })
    this.saved = this.store.start(this.saved, this.guest)
    this.active = true
    const game = this.saved.active
    const seed = randomInt(2147483647)
    this.send('start', { game, seed, slot: link.credentials[1] })
    this.run(game, seed, link.credentials[0])
  }

  run(game, seed, credentials) {
    this.phase = 'match'
    this.game = game
    this.samples = [[], []]
    this.cancelGame = new AbortController()
    this.exitGame = new AbortController()
    this.emit('starting', { id: this.id, role: this.role, slots: roles(this.id) })
    const notify = (type, data) => {
      if (this.closed) return
      if (type === 'sample') {
        this.compare(this.role, data)
        this.send('sample', { game, ...data })
      } else if (type === 'objectives') {
        const brief = this.loaded.brief
        const own = brief.updates[data[this.role]]
        const partner = brief.updates[data[1 - this.role]]
        this.emit('objectives', { text: own || partner || brief.objectives,
          partner: own && partner !== own ? partner : undefined })
      } else this.emit(type, data)
    }
    const job = this.launch({ role: this.role, folder: this.folder, id: this.id, loaded: this.loaded,
      game, seed, credentials, notify, signal: this.cancelGame.signal, returnSignal: this.exitGame.signal })
    this.job = job
    job.then(report => this.queue(() => {
      this.reports[this.role] = report
      this.send('report', { report, game })
      this.emit('verifying', {})
      this.reconcile()
    })).catch(error => this.fail(error))
  }

  compare(index, { frame, stamp }) {
    const own = this.samples[index]
    const other = this.samples[1 - index]
    ensure(frame === 240 * own.length && /^\d+\/[0-9a-f]{16}$/.test(stamp), 'Missing game state sample')
    ensure(own.length - other.length < 12, 'Lost the other player’s game state')
    own.push(stamp)
    if (other.length >= own.length) {
      ensure(other[own.length - 1] === stamp, 'The two simulations diverged at frame ' + frame)
      this.emit('synced', { frame })
    }
  }

  returnToRoom() {
    if (this.phase === 'match') this.exitGame.abort()
  }

  reconcile() {
    if (!this.reports.every(Boolean)) return
    this.decision = consensus(this.id, this.attempt, this.reports, this.planner)
    const { kind, next } = this.decision
    this.send('confirm', { game: this.game, kind, next })
  }

  complete() {
    this.phase = 'complete'
    this.release()
    this.next = this.decision.kind === 'END' ? undefined : this.decision.next ?? this.id
    this.emit('complete', { ...this.decision, next: this.next, id: this.id,
      nextTitle: maps.get(this.next)?.title, role: this.role, report: this.reports[this.role], round: this.round })
  }

  advance(round) {
    return this.queue(() => {
      if (this.phase === 'complete' && !this.role && this.next && round === this.round) return this.offer()
    })
  }

  release() {
    const link = this.link
    this.link = null
    link?.close()
    if (this.folder) {
      rmSync(this.folder, { recursive: true, force: true, maxRetries: 4 })
      this.folder = null
    }
  }

  fail(error) {
    if (this.closed) return
    this.emit('failure', { message: error.message })
    this.close()
  }

  close() {
    if (this.closed) return this.shutdown
    this.closed = true
    clearTimeout(this.handshake)
    this.cancelGame?.abort()
    this.ws?.terminate()
    this.room?.close()
    this.shutdown = (async () => {
      try {
        await this.job?.catch(() => {})
        await this.pending.catch(() => {})
        if (this.active) this.store.settle(this.saved, { kind: 'HOLD' })
      } finally {
        this.release()
      }
    })()
    return this.shutdown
  }
}
