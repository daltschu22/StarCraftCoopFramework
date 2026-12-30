// Campaign room protocol. Each PC stages its own files and calls its own
// planner. Only the host can write a checkpoint, after the guest agrees.
import { randomInt, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { decide, maps } from '../windows/results.mjs'
import { roles } from './mission.mjs'
import { credential, hostRoom, joinRoom, startRelay } from './room.mjs'
import { problem } from './diagnostics.mjs'

const uuid = v => typeof v === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v)
const validHash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
const validDifficulty = v => v === 'regular' || v === 'easy'
function ensure(ok, why = 'The two launchers disagree on the current mission') {
  if (!ok) throw Error(why)
}

function consensus(id, attempt, reports, planner) {
  const [a, b] = reports
  if (reports.every(r => r.trace === 'unknown' && r.reason === 'draw') && a.frame === b.frame) {
    return { kind: 'HOLD', reason: 'StarCraft recorded a draw. Check which slots receive Victory.' }
  }
  if (!validHash(a.digest) || a.digest !== b.digest || a.frame !== b.frame ||
      a.samples !== b.samples || a.events !== b.events || a.trace !== b.trace) {
    return { kind: 'HOLD', reason: 'The two results or simulation histories differ' }
  }
  return typeof planner === 'function' ? planner(id, attempt, reports) : decide(id, attempt, reports, planner)
}

export class Session {
  constructor({ store, protocol, relay, planner, multiplayer, work, load, launch, emit, capture, views = true }) {
    ensure(validHash(multiplayer), 'Missing multiplayer compatibility information')
    Object.assign(this, { store, protocol, relay, planner, multiplayer, work, load, launch, emit, capture })
    this.catalog = store.catalog ?? maps
    this.wantViews = views === true
    this.phase = 'new'
    this.pending = Promise.resolve()
  }

  async host(ip, selection) {
    ensure(this.phase === 'new')
    const id = selection.campaign ? this.store.current(selection.campaign).mission : selection.mission
    ensure(this.catalog.has(id), 'Choose a mission')
    if (selection.difficulty !== undefined) {
      ensure(this.allows(id, selection.difficulty), 'This mission does not offer the selected difficulty.')
    }
    this.role = 0
    this.ip = ip
    this.phase = 'connecting'
    this.selection = selection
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
    this.emit('connected', {})
    this.handshake = setTimeout(() => this.fail(problem('ROOM_TIMEOUT')), 30000)
    ws.on('message', (data, binary) => this.queue(async () => {
      ensure(!binary, 'Unsupported room message')
      await this.receive(JSON.parse(data))
    }))
    ws.on('close', (code, reason) => {
      if (this.closed) return
      if (this.phase === 'complete') {
        this.emit('departed', {})
        this.close()
      } else {
        const lost = this.phase === 'handshake' ? 'ROOM_LOST' : 'ROOM_CLOSED'
        this.fail(problem(code === 4000 ? reason.toString() : lost), code === 4000)
      }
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
      if (m.version !== this.multiplayer) throw problem('VERSION')
      if (!uuid(m.installation) || m.installation === this.store.identity) throw problem('PROFILE')
      this.guest = m.installation
      ensure(typeof m.views === 'boolean')
      this.views = this.wantViews && m.views
      const { campaign, mission } = this.selection
      this.saved = campaign ? this.store.current(campaign) : this.store.create(mission)
      if (this.saved.guest && this.saved.guest !== this.guest) throw problem('PLAYER_PAIR')
      clearTimeout(this.handshake)
      // A setup choice applies only to the first briefing. The checkpoint
      // changes when both players actually start, just like a briefing edit.
      return this.offer(this.selection.difficulty)
    }
    if (m.type === 'offer' && this.role === 1 && ['handshake', 'complete'].includes(this.phase)) {
      if (m.version !== this.multiplayer) throw problem('VERSION')
      ensure(uuid(m.round) && m.round !== this.round && Number.isSafeInteger(m.attempt) && m.attempt > 0)
      ensure(this.catalog.has(m.id) && this.catalog.get(m.id).map_sha256 === m.digest, 'Different mission or map release')
      ensure(this.allows(m.id, m.difficulty), 'Unsupported difficulty')
      ensure(typeof m.views === 'boolean' && (!m.views || this.wantViews) &&
        (!this.round || m.views === this.views), 'Different camera settings for this room')
      this.views = m.views
      if (this.round) ensure(m.id === this.next && m.attempt === this.attempt + 1)
      clearTimeout(this.handshake)
      return this.prepare(m)
    }
    // A guest can click Ready just as the host changes difficulty.
    // That vote belongs to the previous briefing and must never launch.
    if (m.type === 'ready' && this.role === 0 && this.retired?.has(m.round)) return
    ensure(this.round && m.round === this.round, 'Unexpected message from an earlier mission')
    if (m.type === 'difficulty' && this.role === 1 && this.phase === 'briefing') {
      ensure(uuid(m.replacement) && m.replacement !== this.round && !this.retired.has(m.replacement) &&
        this.allows(this.id, m.difficulty) && m.difficulty !== this.difficulty, 'Invalid difficulty change')
      return this.replaceBriefing(m.replacement, m.difficulty)
    }
    if (m.type === 'ready' && this.phase === 'briefing') {
      if (this.otherReady || m.difficulty !== this.difficulty || m.brief !== this.loaded.briefHash ||
          m.map !== this.loaded.digest || JSON.stringify(m.slots) !== JSON.stringify(roles(this.id, this.catalog))) {
        throw problem('MAP_MISMATCH')
      }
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

  allows(id, level) {
    return validDifficulty(level) && (level === 'regular' || this.catalog.get(id)?.easy !== null)
  }

  offer(initialDifficulty) {
    const { mission: id, digest, attempt } = this.saved
    ensure(validDifficulty(this.saved.difficulty), 'Unsupported saved difficulty')
    const requested = initialDifficulty ?? this.saved.difficulty
    const difficulty = this.allows(id, requested) ? requested : 'regular'
    const data = { id, digest, round: randomUUID(), attempt: attempt + 1, version: this.multiplayer, views: this.views, difficulty }
    this.send('offer', data)
    return this.prepare(data)
  }

  async prepare({ id, round, attempt, difficulty }) {
    Object.assign(this, { id, round, attempt, difficulty, phase: 'loading', otherReady: false,
      isReady: false, decision: undefined, confirmed: false, reports: [null, null], game: null })
    this.retired = new Set()
    this.variants = new Map()
    this.emit('loading', { id, role: this.role })
    this.folder = mkdtempSync(join(this.work, 'mission-'))
    this.loaded = await this.variant(difficulty)
    if (this.closed) return
    this.phase = 'briefing'
    this.emit('briefing', { id, attempt, role: this.role, slots: roles(id, this.catalog), round, difficulty,
      easyAvailable: this.allows(id, 'easy'),
      title: this.catalog.get(id).title, brief: this.loaded.brief, folder: this.loaded.voices, views: this.loaded.views })
  }

  async variant(difficulty) {
    if (!this.variants.has(difficulty)) {
      const loaded = await this.load(this.id, this.folder, this.views, difficulty)
      ensure(loaded.difficulty === difficulty && validHash(loaded.digest) && validHash(loaded.briefHash))
      this.variants.set(difficulty, loaded)
    }
    return this.variants.get(difficulty)
  }

  changeDifficulty(round, difficulty) {
    return this.queue(() => {
      if (this.role || this.phase !== 'briefing' || round !== this.round ||
          !this.allows(this.id, difficulty) || difficulty === this.difficulty) return
      const replacement = randomUUID()
      this.send('difficulty', { replacement, difficulty })
      return this.replaceBriefing(replacement, difficulty)
    })
  }

  async replaceBriefing(replacement, difficulty) {
    // Keep the existing mission, attempt and audio playback. Give the
    // selected map its own ready votes, even if switching back again.
    this.retired.add(this.round)
    Object.assign(this, { round: replacement, difficulty, phase: 'loading', isReady: false, otherReady: false })
    this.emit('changing', { difficulty })
    const loaded = await this.variant(difficulty)
    if (this.closed) return
    ensure(loaded.briefHash === this.loaded.briefHash && loaded.views === this.loaded.views &&
      loaded.digest !== this.loaded.digest, 'Unexpected mission variation')
    this.loaded = loaded
    this.phase = 'briefing'
    this.emit('difficulty', { round: this.round, difficulty })
  }

  ready(round) {
    return this.queue(() => {
      if (this.phase !== 'briefing' || round !== this.round || this.isReady) return
      this.isReady = true
      this.send('ready', { brief: this.loaded.briefHash, map: this.loaded.digest, slots: roles(this.id, this.catalog),
        difficulty: this.difficulty })
      return this.maybeStart()
    })
  }

  async maybeStart() {
    this.emit('ready', { local: this.isReady, peer: this.otherReady })
    if (this.role || !this.isReady || !this.otherReady) return
    this.emit('relay', {})
    const link = await startRelay(this.relay, this.ip)
    if (this.closed) return link.close()
    this.link = link
    link.child.once('exit', () => {
      if (this.link === link && !this.closed) this.fail(problem('RELAY_STOPPED'))
    })
    this.saved = this.store.start(this.saved, this.guest, this.difficulty)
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
    this.emit('starting', { id: this.id, role: this.role, slots: roles(this.id, this.catalog), difficulty: this.difficulty })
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
      nextTitle: this.catalog.get(this.next)?.title, role: this.role, report: this.reports[this.role], round: this.round })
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
      if (this.game) this.capture?.(this.folder)
      rmSync(this.folder, { recursive: true, force: true, maxRetries: 4 })
      this.folder = null
    }
  }

  fail(error, peer = false) {
    if (this.closed) return
    const code = problem(error.code).code
    const message = (peer ? 'Your friend’s launcher reported an error. ' : '') + error.message
    this.emit('failure', { message, code: error.code, peer })
    this.close(peer ? undefined : code)
  }

  close(reason) {
    if (this.closed) return this.shutdown
    this.closed = true
    clearTimeout(this.handshake)
    this.cancelGame?.abort()
    if (reason && this.ws?.readyState === 1) {
      // Give the peer a short chance to receive a fixed diagnostic code.
      const timer = setTimeout(() => this.ws.terminate(), 1000)
      this.ws.once('close', () => { clearTimeout(timer); this.room?.close() })
      this.ws.close(4000, reason)
    } else {
      this.ws?.terminate()
      this.room?.close()
    }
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
