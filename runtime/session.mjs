// Campaign room protocol. Each PC stages its own files and calls its own
// planner. Only the host can write a checkpoint, after the guest agrees.
import { randomInt, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { decide, maps } from '../windows/results.mjs'
import { hubObjectives, roles, sha256 } from './mission.mjs'
import { credential, hostRoom, invitation, joinRoom, relayAddress, startRelay } from './room.mjs'
import { NativeRoom } from './native.mjs'
import { probeRelay, roomRoute } from './network.mjs'
import { problem } from './diagnostics.mjs'
import { Download, Upload, validateOffer } from './sharing.mjs'
import { proposalsAgree, validateValues, valuesHash } from './values.mjs'

const uuid = v => typeof v === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v)
const validHash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
const validDifficulty = v => v === 'regular' || v === 'easy'
function ensure(ok, why = 'The two launchers disagree on the current mission') {
  if (!ok) throw Error(why)
}

function consensus(id, attempt, reports, planner, values, won) {
  const [a, b] = reports
  if (reports.every(r => r.trace === 'unknown' && r.reason === 'draw') && a.frame === b.frame) {
    return { kind: 'HOLD', reason: 'StarCraft recorded a draw. Check which slots receive Victory.' }
  }
  if (!validHash(a.digest) || a.digest !== b.digest || a.frame !== b.frame ||
      a.samples !== b.samples || a.events !== b.events || a.trace !== b.trace) {
    return { kind: 'HOLD', reason: 'The two results or simulation histories differ' }
  }
  if (!proposalsAgree(values, reports)) {
    return { kind: 'HOLD', reason: 'Campaign values are missing or different. Retry the mission.' }
  }
  return typeof planner === 'function' ? planner(id, attempt, reports, won) : decide(id, attempt, reports, planner)
}

export class Session {
  constructor({ store, protocol, relay, planner, multiplayer, work, load, launch, emit, capture, verify,
    probe = probeRelay, views = true, sharing }) {
    this.sharing = sharing
    ensure(validHash(multiplayer), 'Missing multiplayer compatibility information')
    Object.assign(this, { store, protocol, relay, planner, multiplayer, work, load, launch, emit, capture, verify, probe })
    this.cancelProbe = new AbortController()
    this.catalog = store.catalog ?? maps
    this.desktop = store.program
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
    if (this.desktop) return this.openNative({ op: 'host', ip })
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
    if (this.desktop) {
      invitation(invite)
      return this.openNative({ op: 'join', invite })
    }
    const { ip, ws } = await joinRoom(this.protocol, invite)
    if (this.closed) return ws.terminate()
    this.ip = ip
    this.bind(ws)
    this.hello()
  }

  openNative({ op, ...fields }) {
    this.channel = new NativeRoom(this.desktop, data => {
      if (this.closed) return
      if (data.event === 'hosting') this.emit('hosting', { invite: data.invite })
      else if (data.event === 'connected') {
        this.connected()
        if (this.role) this.hello()
      } else if (data.event === 'failure') {
        if (this.phase === 'complete') {
          this.emit('departed', {})
          this.close()
        } else this.fail(problem(data.code), data.peer)
      } else this.queue(() => this.receiveNative(data))
    })
    this.channel.post(op, fields)
    return this.channel.ready
  }

  async receiveNative(data) {
    const { event, start, check, room, slot } = data
    if (event === 'message') return this.receive(data.message)
    if (event === 'network' && this.role) {
      ensure(start ? this.phase === 'briefing' && this.isReady && this.otherReady :
        this.phase === 'handshake' || this.phase === 'complete')
      return this.checking(null, start, this.useRoom ?? false)
    }
    ensure(event === 'verified' && this.phase === 'network' && start === this.test.start && uuid(check))
    this.test = { check, start, room, ok: true, slot }
    this.useRoom = room
    this.emit('verified', { start, room })
    if (!this.role) return this.verifiedHost(check, start)
  }

  connected() {
    this.phase = 'handshake'
    this.emit('connected', {})
    this.handshake = setTimeout(() => this.fail(problem('ROOM_TIMEOUT')), 30000)
  }

  bind(ws) {
    this.ws = ws
    this.connected()
    ws.on('message', (data, binary) => {
      // Relay checks depend on these packets. They must not queue behind
      // the control message waiting for the test to finish.
      if (binary) return this.route?.deliver(data)
      this.queue(() => this.receive(JSON.parse(data)))
    })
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

  // Keep the 16 KiB transport limit. Only the two existing, validated
  // messages carrying snapshots can be split, and only in their own phases.
  sendSnapshot(type, fields) {
    const bytes = Buffer.from(JSON.stringify(fields))
    if (bytes.length <= 12000) return this.send(type, fields)
    ensure(this.store.values && bytes.length <= 600 * 1024, 'Oversized campaign payload')
    for (let offset = 0; offset < bytes.length; offset += 9000) {
      const part = bytes.subarray(offset, offset + 9000)
      this.send('snapshotPart', { kind: type, offset, size: bytes.length, data: part.toString('base64') })
    }
  }

  snapshotPart(m) {
    const kind = this.phase === 'files' && this.role ? 'offer' : this.phase === 'match' ? 'report' : null
    ensure(this.store.values && kind && kind === m.kind && this.round === m.round &&
      Number.isInteger(m.size) && m.size > 12000 && m.size <= 600 * 1024 &&
      typeof m.data === 'string' && m.data.length <= 12000, 'Unexpected campaign payload')
    const buffer = this.incoming ??= { bytes: Buffer.alloc(m.size), offset: 0 }
    const part = Buffer.from(m.data, 'base64')
    ensure(m.offset === buffer.offset && buffer.bytes.length === m.size &&
      part.length === Math.min(9000, m.size - m.offset) && part.toString('base64') === m.data,
      'Invalid campaign payload sequence')
    part.copy(buffer.bytes, buffer.offset)
    buffer.offset += part.length
    if (buffer.offset !== m.size) return
    this.incoming = undefined
    const fields = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.bytes))
    ensure(fields && !Object.hasOwn(fields, 'type') && (kind === 'offer' || !Object.hasOwn(fields, 'round')))
    return this.receive({ round: this.round, ...fields, type: kind })
  }

  send(type, fields = {}) {
    if (this.channel) return this.channel.post('send', { message: { type, round: this.round, ...fields } })
    ensure(this.ws?.readyState === 1, 'Room disconnected')
    this.ws.send(JSON.stringify({ type, round: this.round, ...fields }))
  }

  hello() {
    this.send('hello', { installation: this.store.identity, version: this.multiplayer,
      views: this.wantViews, platform: this.sharing?.base })
  }

  transferPhase(phase) {
    clearTimeout(this.handshake)
    this.phase = phase
    this.handshake = setTimeout(() => this.fail(problem('ROOM_TIMEOUT')), 300000)
  }

  progress() {
    const { position, size } = this.transfer
    const percent = Math.floor(position * 100 / size)
    if (percent === this.percent) return
    this.percent = percent
    this.emit('packProgress', { guest: !!this.role, percent, position, size })
  }

  download(digest) {
    return this.queue(() => {
      ensure(this.role === 1 && this.phase === 'downloadOffer' && this.offered.digest === digest)
      this.transferPhase('downloading')
      this.transfer = new Download(this.work, this.offered)
      this.progress()
      this.send('packRequest', { digest, offset: 0 })
    })
  }

  useDownload(digest, file) {
    return this.queue(() => {
      ensure(this.phase === 'downloadClient' && this.role === 1 && this.offered.digest === digest)
      this.resumeWithPack(file)
    })
  }

  resumeWithPack(file) {
    const opts = this.sharing.activate(this.offered, file)
    ensure(opts.store.program === this.desktop && validHash(opts.multiplayer))
    this.store = opts.store
    this.catalog = opts.store.catalog
    this.multiplayer = opts.multiplayer
    this.planner = opts.planner
    this.load = opts.load
    this.launch = opts.launch
    this.capture = opts.capture
    this.emit = opts.emit
    this.wantViews = false
    this.transferPhase('handshake')
    this.hello()
  }

  async receive(m) {
    if (m.type === 'snapshotPart') return this.snapshotPart(m)
    ensure(!this.incoming, 'Incomplete campaign payload')
    if (this.role === 1 && m.type === 'packPreparing' && this.phase === 'handshake') {
      ensure(!this.offered && this.sharing && m.platform === this.sharing.base)
      this.transferPhase('downloadPreparing')
      return this.emit('packPreparing', { guest: true })
    }
    if (this.role === 1 && m.type === 'packOffer' && this.phase === 'downloadPreparing') {
      this.offered = validateOffer(m)
      this.transferPhase('downloadOffer')
      return this.emit('packOffer', this.offered)
    }
    if (!this.role && m.type === 'packRequest' && this.phase === 'uploading') {
      ensure(m.digest === this.offered.digest)
      this.transferPhase('uploading')
      this.transfer.sendWindow(m.offset, chunk => this.send('packChunk', chunk))
      this.progress()
      if (this.transfer.position === this.transfer.size) {
        this.transfer.close()
        this.transfer = undefined
        this.transferPhase('handshake')
      }
      return
    }
    if (this.role === 1 && m.type === 'packChunk' && this.phase === 'downloading') {
      const request = this.transfer.write(m)
      this.progress()
      if (this.transfer.position === this.transfer.size) {
        const path = this.transfer.finish(this.sharing.profile, this.sharing.runtime)
        this.transfer.close()
        this.transfer = undefined
        this.sharing.select(path, this.offered)
        if (!this.offered.client) return this.resumeWithPack()
        this.transferPhase('downloadClient')
        return this.emit('packClient', { digest: this.offered.digest, client: this.offered.client })
      }
      if (request) {
        this.transferPhase('downloading')
        this.send('packRequest', { digest: this.offered.digest, offset: this.transfer.position })
      }
      return
    }
    if (m.type === 'hello' && this.role === 0 && this.phase === 'handshake') {
      if (m.version !== this.multiplayer && this.sharing?.pack && !this.offered &&
          validHash(m.version) && this.sharing.base === m.platform && uuid(m.installation)) {
        this.transferPhase('preparing')
        this.emit('packPreparing', { guest: false })
        this.send('packPreparing', { platform: this.sharing.base })
        this.transfer = new Upload(this.work)
        this.offered = await this.transfer.prepare(this.sharing.pack, this.sharing.runtime)
        if (this.closed) return
        this.transferPhase('uploading')
        this.emit('packWaiting', { size: this.offered.size })
        return this.send('packOffer', this.offered)
      }
      if (m.version !== this.multiplayer) throw problem('VERSION')
      if (!uuid(m.installation) || m.installation === this.store.identity) throw problem('PROFILE')
      this.guest = m.installation
      ensure(typeof m.views === 'boolean')
      this.views = this.wantViews && m.views
      if (this.selection.campaign) this.saved = this.store.current(this.selection.campaign)
      if (this.saved?.guest && this.saved.guest !== this.guest) throw problem('PLAYER_PAIR')
      return this.checkNetwork(false)
    }
    if (m.type === 'probe' && this.role === 1) return this.checkGuest(m)
    if (m.type === 'probed' && this.role === 0 && this.phase === 'network') {
      const { check, start, room } = this.test
      ensure(m.check === check && m.round === this.round && typeof m.ok === 'boolean')
      if (!m.ok) {
        if (room) throw problem('ROOM_RELAY')
        return this.checkNetwork(start, true)
      }
      this.useRoom = room
      this.emit('verified', { start, room })
      return this.verifiedHost(check, start)
    }
    if (m.type === 'verifyFiles' && this.role === 1 && this.phase === 'network') {
      ensure(this.test.ok && !this.test.start && m.check === this.test.check && m.round === this.round)
      clearTimeout(this.handshake)
      this.phase = 'files'
      await this.checkFiles()
      if (!this.closed) this.send('filesVerified', { check: m.check })
      return
    }
    if (m.type === 'filesVerified' && this.role === 0 && this.phase === 'files') {
      ensure(m.check === this.test.check && m.round === this.round)
      if (this.closed) return
      this.saved ??= this.store.create(this.selection.mission)
      const recovery = this.store.values && this.store.recovery(this.saved)
      if (recovery) {
        this.phase = 'recovery'
        this.recovery = recovery
        this.send('recovery', { check: this.test.check })
        return this.emit('recovery', { id: this.saved.mission, frame: recovery.frame,
          difficulty: this.saved.difficulty, check: this.test.check })
      }
      return this.offer(this.round ? undefined : this.selection.difficulty)
    }
    if (m.type === 'recovery' && this.role === 1 && this.phase === 'files') {
      ensure(this.store.values && m.check === this.test.check && m.round === this.round)
      return this.emit('recovery', { guest: true })
    }
    if (m.type === 'offer' && this.role === 1 && this.phase === 'files') {
      ensure(this.test.ok && !this.test.start && m.check === this.test.check)
      if (m.version !== this.multiplayer) throw problem('VERSION')
      ensure(uuid(m.round) && m.round !== this.round && Number.isSafeInteger(m.attempt) && m.attempt > 0)
      ensure(this.catalog.has(m.id) && this.catalog.get(m.id).map_sha256 === m.digest, 'Different mission or map release')
      ensure(this.allows(m.id, m.difficulty), 'Unsupported difficulty')
      ensure(typeof m.views === 'boolean' && (!m.views || this.wantViews) &&
        (!this.round || m.views === this.views), 'Different camera settings for this room')
      this.views = m.views
      if (this.round) ensure(m.id === this.next && m.attempt === this.attempt + 1)
      return this.prepare(m)
    }
    // A guest can click Ready just as the host changes difficulty.
    // That vote belongs to the previous briefing and must never launch.
    if (m.type === 'ready' && this.role === 0 && this.retired?.has(m.round)) return
    ensure(this.round && m.round === this.round, 'Unexpected message from an earlier mission')
    if (m.type === 'difficulty' && this.role === 1 && this.phase === 'briefing') {
      ensure(!this.resume && uuid(m.replacement) && m.replacement !== this.round && !this.retired.has(m.replacement) &&
        this.allows(this.id, m.difficulty) && m.difficulty !== this.difficulty, 'Invalid difficulty change')
      return this.replaceBriefing(m.replacement, m.difficulty)
    }
    if (m.type === 'ready' && this.phase === 'briefing') {
      ensure(m.progress === this.hubProgress, 'The completed missions differ.')
      ensure(m.valuesHash === this.valuesHash && m.resumeHash === this.resumeHash, 'The campaign values differ. Rejoin the room.')
      if (this.otherReady || m.difficulty !== this.difficulty || m.brief !== this.loaded.briefHash ||
          m.map !== this.loaded.digest || JSON.stringify(m.slots) !== JSON.stringify(roles(this.id, this.catalog))) {
        throw problem('MAP_MISMATCH')
      }
      this.otherReady = true
      return this.maybeStart()
    }
    if (m.type === 'start' && this.role === 1 && this.phase === 'network') {
      ensure(this.test.ok && this.test.start && m.check === this.test.check &&
        this.isReady && this.otherReady && uuid(m.game) && Number.isInteger(m.seed) && m.seed >= 0 &&
        m.seed < 2147483647, 'Invalid start request')
      clearTimeout(this.handshake)
      if (this.channel) return this.run(m.game, m.seed, m.slot)
      const slot = credential(m.slot, 1, this.ip)
      const target = relayAddress(slot.homeRelay, this.ip)
      ensure(target.port === this.test.port && target.cert === this.test.cert, 'The game relay changed after verification')
      if (this.route) {
        this.route.releaseProbe()
        slot.homeRelay.addrs = ['127.0.0.1:' + this.route.port]
      }
      return this.run(m.game, m.seed, slot)
    }
    ensure(this.phase === 'match' && m.game === this.game, 'Unexpected game or wrong session state')
    if (m.type === 'checkpoint' && !this.role) {
      ensure(this.store.values && validHash(m.digest) && !this.reports[1])
      return this.candidate(1, m.frame, m.digest)
    }
    if (m.type === 'sample') return this.compare(1 - this.role, m)
    if (m.type === 'report') {
      ensure(!this.reports[1 - this.role] && m.report && typeof m.report.trace === 'string')
      this.reports[1 - this.role] = m.report
      return this.reconcile()
    }
    if (m.type === 'confirm') {
      ensure(this.decision && this.decision.kind === m.kind && this.decision.next === m.next,
        'The two route planners disagree')
      ensure(this.confirmHash === m.valuesHash, 'The two players confirmed different campaign values.')
      if (this.role === 0) {
        this.saved = this.store.settle(this.saved, this.decision, this.reports[0], this.reports)
        this.active = false
        this.send('saved', { game: this.game, kind: m.kind, next: m.next, valuesHash: this.confirmHash })
        this.complete()
      } else this.confirmed = true
      return
    }
    if (m.type === 'saved' && this.role === 1 && this.confirmed) {
      ensure(m.kind === this.decision.kind && m.next === this.decision.next && m.valuesHash === this.confirmHash)
      return this.complete()
    }
    throw Error('Unexpected campaign message')
  }

  allows(id, level) {
    return validDifficulty(level) && (level === 'regular' || this.catalog.get(id)?.easy !== null)
  }

  recover(check, resume) {
    return this.queue(() => {
      if (this.role || this.phase !== 'recovery' || this.test.check !== check || typeof resume !== 'boolean') return
      const snapshot = resume ? this.recovery : undefined
      this.recovery = undefined
      return this.offer(resume || this.round ? undefined : this.selection.difficulty, snapshot)
    })
  }

  offer(initialDifficulty, resume) {
    const { mission: id, digest, attempt } = this.saved
    ensure(validDifficulty(this.saved.difficulty), 'Unsupported saved difficulty')
    const requested = initialDifficulty ?? this.saved.difficulty
    const difficulty = this.allows(id, requested) ? requested : 'regular'
    const data = { id, digest, round: randomUUID(), attempt: attempt + 1, version: this.multiplayer, views: this.views, difficulty }
    if ([...this.catalog.values()].some(m => m.hub)) data.won = this.saved.won ?? []
    if (this.store.values) data.values = validateValues(this.saved.values)
    if (resume) data.resume = resume
    this.sendSnapshot('offer', { ...data, check: this.test.check })
    return this.prepare(data)
  }

  async prepare({ id, round, attempt, difficulty, values, resume, won }) {
    if ([...this.catalog.values()].some(m => m.hub)) {
      ensure(Array.isArray(won) && won.length <= this.catalog.size &&
        won.every((v, i) => this.catalog.has(v) && (!i || won[i - 1] < v)), 'Invalid hub progress')
      if (this.round) ensure(won.join() === this.hubProgress, 'The completed missions changed between rounds.')
      this.won = won
      this.hubProgress = won.join()
    } else ensure(won === undefined, 'Unexpected hub progress')
    if (resume !== undefined) {
      ensure(this.store.values && resume && Number.isInteger(resume.frame) && resume.frame >= 0 &&
        resume.frame <= 0xffffffff && Object.keys(resume).length === 2, 'Invalid autosave')
    }
    this.resume = resume
    this.resumeHash = resume && valuesHash(resume.values)
    // The store changes when a guest accepts a download. Always use the
    // selected pack's contract, never a flag supplied by the other PC.
    if (this.store.values) {
      this.valuesHash = valuesHash(values)
      if (this.round) ensure(this.confirmHash === this.valuesHash, 'Campaign values changed between missions.')
    } else {
      ensure(values === undefined, 'Unexpected campaign values.')
      this.valuesHash = undefined
    }
    this.values = values
    this.confirmHash = undefined
    Object.assign(this, { id, round, attempt, difficulty, phase: 'loading', otherReady: false,
      isReady: false, decision: undefined, confirmed: false, reports: [null, null], game: null })
    this.retired = new Set()
    this.variants = new Map()
    this.emit('loading', { id, role: this.role })
    this.folder = mkdtempSync(join(this.work, 'mission-'))
    this.loaded = await this.variant(difficulty)
    if (this.closed) return
    this.phase = 'briefing'
    const mission = this.catalog.get(id)
    const brief = mission.hub ? { ...this.loaded.brief, objectives: hubObjectives(this.catalog, id, this.won) } : this.loaded.brief
    this.emit('briefing', { id, attempt, role: this.role, slots: roles(id, this.catalog), round, difficulty,
      resumed: !!resume, easyAvailable: this.allows(id, 'easy'),
      title: mission.title, brief, folder: this.loaded.voices, views: this.loaded.views })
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
      if (this.role || this.resume || this.phase !== 'briefing' || round !== this.round ||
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
        difficulty: this.difficulty, valuesHash: this.valuesHash, resumeHash: this.resumeHash, progress: this.hubProgress })
      return this.maybeStart()
    })
  }

  maybeStart() {
    this.emit('ready', { local: this.isReady, peer: this.otherReady })
    if (this.role || !this.isReady || !this.otherReady) return
    return this.checkNetwork(true)
  }

  async checkFiles() {
    if (!this.verify) return
    try { await this.verify() } catch (error) { throw Object.assign(error, { code: 'LOCAL_FILES' }) }
    this.verify = null
  }

  async verifiedHost(check, start) {
    clearTimeout(this.handshake)
    if (start) return this.start(check)
    this.phase = 'files'
    this.send('verifyFiles', { check })
    await this.checkFiles()
  }

  checking(check, start, room) {
    this.phase = 'network'
    this.route?.close()
    this.route = null
    this.test = { check, start, room }
    clearTimeout(this.handshake)
    this.handshake = setTimeout(() => this.fail(problem('NETWORK_TIMEOUT')), 30000)
    this.emit('network', { start, room })
  }

  async checkNetwork(start, room = this.useRoom ?? false) {
    if (this.channel) {
      this.checking(null, start, room)
      if (!start) this.emit('relay', {})
      return this.channel.post('check', { start })
    }
    const check = randomUUID()
    this.checking(check, start, room)
    // Credentials expire after ten minutes. Renew and recheck the new
    // port if either player took a long break during the briefing.
    if (!this.link || performance.now() - this.link.created > 7 * 60 * 1000) {
      this.link?.close()
      this.link = null
      this.emit('relay', {})
      const link = await startRelay(this.relay, this.ip).catch(() => { throw problem('HOST_RELAY') })
      if (this.closed) return link.close()
      this.link = link
      link.child.once('exit', () => {
        if (this.link === link && !this.closed) this.fail(problem('RELAY_STOPPED'))
      })
    }
    const relay = this.link.credentials[1].homeRelay
    const target = relayAddress(relay, this.ip)
    if (room) this.route = await roomRoute(this.ws, check, target, e => this.fail(e))
    if (this.closed) return
    this.send('probe', { check, start, room, relay })
    if (!await this.probe(this.relay, target, this.cancelProbe.signal)) throw problem('HOST_RELAY')
  }

  async checkGuest({ round, check, start, room, relay }) {
    ensure(round === this.round && uuid(check) && typeof room === 'boolean' && typeof start === 'boolean')
    const retry = this.phase === 'network' && this.test.ok === false && !this.test.room &&
      room && start === this.test.start && check !== this.test.check
    ensure(retry || (start ? this.phase === 'briefing' && this.isReady && this.otherReady :
      this.phase === 'handshake' || this.phase === 'complete'))
    const target = relayAddress(relay, this.ip)
    this.checking(check, start, room)
    Object.assign(this.test, target)
    if (room) this.route = await roomRoute(this.ws, check, null, e => this.fail(e))
    if (this.closed) return
    const path = room ? { ...target, ip: '127.0.0.1', port: this.route.port } : target
    const ok = await this.probe(this.relay, path, this.cancelProbe.signal)
    if (this.closed) return
    this.test.ok = ok
    if (ok) this.emit('verified', { start, room })
    this.send('probed', { check, ok })
  }

  start(check) {
    const link = this.link
    this.saved = this.store.start(this.saved, this.guest, this.difficulty, this.resume)
    this.active = true
    ensure(this.saved.values === this.values, 'Campaign values changed after the briefing.')
    const game = this.saved.active
    const seed = randomInt(2147483647)
    this.send('start', { game, seed, slot: link?.credentials[1], check })
    this.run(game, seed, this.channel ? this.test.slot : link.credentials[0])
  }

  run(game, seed, credentials) {
    this.phase = 'match'
    this.game = game
    this.samples = [[], []]
    this.candidates = [[], []]
    this.lastCandidate = [-720, -720]
    this.cancelGame = new AbortController()
    this.exitGame = new AbortController()
    // Short, per-attempt correlation only. Do not export the game UUID,
    // player IDs, invitation, or the room's persistent identity.
    const reportKey = sha256(JSON.stringify(['match-report-1', game, this.loaded.digest])).slice(0, 16)
    this.emit('starting', { id: this.id, role: this.role, slots: roles(this.id, this.catalog),
      difficulty: this.difficulty, reportKey })
    const notify = (type, data) => {
      if (this.closed) return
      if (type === 'checkpoint') {
        ensure(this.store.values && this.phase === 'match' && game === this.game)
        const digest = valuesHash(data.values)
        if (this.role) this.send('checkpoint', { game, frame: data.frame, digest })
        else this.candidate(0, data.frame, digest, data.values)
      } else if (type === 'sample') {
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
      game, seed, credentials, values: this.values, resume: this.resume, notify, signal: this.cancelGame.signal, returnSignal: this.exitGame.signal })
    this.job = job
    job.then(report => this.queue(() => {
      this.reports[this.role] = report
      this.sendSnapshot('report', { report, game })
      this.emit('verifying', {})
      this.reconcile()
    })).catch(error => this.fail(error))
  }

  candidate(index, frame, digest, values) {
    ensure(Number.isInteger(frame) && frame <= 0xffffffff && frame >= this.lastCandidate[index] + 720,
      'Invalid autosave frame')
    this.lastCandidate[index] = frame
    const pending = this.candidates[index]
    // At most 12 outstanding samples, one checkpoint per three intervals.
    if (pending.length === 5) pending.shift()
    pending.push({ frame, digest, values })
    this.flushCheckpoints()
  }

  flushCheckpoints() {
    if (this.role || !this.store.values || !this.active) return
    const [host, guest] = this.candidates
    while (host.length && guest.length) {
      const a = host[0], b = guest[0]
      if (a.frame !== b.frame) {
        if (a.frame < b.frame) host.shift()
        else guest.shift()
        continue
      }
      // Never commit ahead of shared simulation evidence. The snapshot
      // may arrive before the sync sample from that same frame.
      if (Math.min(...this.samples.map(s => s.length)) <= Math.floor(a.frame / 240)) return
      host.shift()
      guest.shift()
      if (a.digest !== b.digest) {
        this.emit('checkpointSkipped', { frame: a.frame })
        continue
      }
      try {
        this.store.checkpoint(this.saved, { frame: a.frame, values: a.values }, b.digest)
      } catch {
        // A failed transaction leaves the previous recovery point intact.
        // Keep the match running and still verify its final result normally.
        this.emit('checkpointSkipped', { frame: a.frame, reason: 'storage' })
        continue
      }
      this.emit('checkpointSaved', { frame: a.frame })
    }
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
      this.flushCheckpoints()
    }
  }

  returnToRoom() {
    if (this.phase === 'match') this.exitGame.abort()
  }

  reconcile() {
    if (!this.reports.every(Boolean)) return
    this.decision = consensus(this.id, this.attempt, this.reports,
      this.desktop ? this.store.agree.bind(this.store) : this.planner, this.values, this.won)
    const { kind, next } = this.decision
    this.confirmHash = this.store.values && (kind === 'NEXT' || kind === 'END')
      ? valuesHash(this.reports[0].proposal.values) : this.valuesHash
    this.send('confirm', { game: this.game, kind, next, valuesHash: this.confirmHash })
  }

  complete() {
    this.phase = 'complete'
    if (this.won && this.decision.kind === 'NEXT') {
      this.hubProgress = [...new Set([...this.won, this.id])].sort().join()
    }
    this.release()
    this.next = this.decision.kind === 'END' ? undefined : this.decision.next ?? this.id
    const { proposal, ...report } = this.reports[this.role]
    this.emit('complete', { ...this.decision, next: this.next, id: this.id,
      nextTitle: this.catalog.get(this.next)?.title, role: this.role, report, round: this.round })
  }

  advance(round) {
    return this.queue(() => {
      if (this.phase === 'complete' && !this.role && this.next && round === this.round) return this.checkNetwork(false)
    })
  }

  release() {
    this.transfer?.close()
    if (this.channel && !this.closed) this.channel.post('release', { check: this.test.check })
    this.route?.close()
    this.route = null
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
    this.cancelProbe.abort()
    clearTimeout(this.handshake)
    this.cancelGame?.abort()
    const shutdown = this.channel?.close(reason)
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
        await shutdown
        if (this.active) this.store.settle(this.saved, { kind: 'HOLD' })
      } finally {
        this.release()
      }
    })()
    return this.shutdown
  }
}
