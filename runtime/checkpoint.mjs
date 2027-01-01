// Only the host owns advancement. A launch is durable before the game starts,
// and each decision is conditional on the exact still-open attempt.
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { maps, table } from '../windows/results.mjs'
import { proposalsAgree, validateValues, valuesHash } from './values.mjs'

const branches = table('events')

export class CampaignStore {
  constructor(dir, catalog = maps, values = false) {
    if (values && catalog === maps) throw Error('Campaign values require a custom pack.')
    this.values = values
    this.catalog = catalog
    this.hubs = [...catalog.values()].some(m => m.hub)
    mkdirSync(dir, { recursive: true })
    const db = this.db = new DatabaseSync(join(dir, 'campaigns.sqlite3'))
    db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;')
    db.exec('CREATE TABLE IF NOT EXISTS installation (id TEXT PRIMARY KEY);' +
      'CREATE TABLE IF NOT EXISTS campaigns (' +
      'id TEXT PRIMARY KEY, guest TEXT, mission TEXT NOT NULL, digest TEXT NOT NULL, ' +
      'attempt INTEGER NOT NULL DEFAULT 0, active TEXT, completed INTEGER NOT NULL DEFAULT 0, ' +
      'updated INTEGER NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS history (' +
      'game TEXT PRIMARY KEY, campaign TEXT NOT NULL REFERENCES campaigns(id), ' +
      'attempt INTEGER NOT NULL, mission TEXT NOT NULL, decision TEXT, destination TEXT, ' +
      'frames INTEGER, branch INTEGER, UNIQUE(campaign,attempt));' +
      'CREATE TABLE IF NOT EXISTS campaign_wins (campaign TEXT NOT NULL REFERENCES campaigns(id),' +
      'mission TEXT NOT NULL,PRIMARY KEY(campaign,mission));' +
      'CREATE TABLE IF NOT EXISTS mission_autosaves (' +
      'campaign TEXT PRIMARY KEY REFERENCES campaigns(id),mission TEXT NOT NULL,digest TEXT NOT NULL,' +
      'difficulty TEXT NOT NULL,opening TEXT NOT NULL,game TEXT NOT NULL,frame INTEGER NOT NULL,snapshot TEXT NOT NULL);' +
      'CREATE TABLE IF NOT EXISTS campaign_values (' +
      'campaign TEXT PRIMARY KEY REFERENCES campaigns(id), snapshot TEXT NOT NULL);')
    this.identity = this.transaction(() => {
      // Old campaigns and every attempt played before the selector existed
      // used the regular map. Upgrade them without changing the checkpoint.
      for (const table of ['campaigns', 'history']) {
        if (!db.prepare('PRAGMA table_info(' + table + ')').all().some(col => col.name === 'difficulty')) {
          db.exec('ALTER TABLE ' + table + " ADD COLUMN difficulty TEXT NOT NULL DEFAULT 'regular' " +
            "CHECK(difficulty IN ('regular','easy'))")
        }
      }
      const known = db.prepare('SELECT id FROM installation').get()
      if (known) return known.id
      const id = randomUUID()
      db.prepare('INSERT INTO installation(id) VALUES(?)').run(id)
      return id
    })
  }

  transaction(work) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const answer = work()
      this.db.exec('COMMIT')
      return answer
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  list() {
    return this.db.prepare('SELECT id,mission,attempt,updated,completed,difficulty FROM campaigns ORDER BY updated DESC').all()
  }

  create(mission) {
    const map = this.catalog.get(mission)
    if (!map) throw Error('Unknown mission')
    if (this.hubs && mission !== 'C01') throw Error('Start a hub campaign on its first mission')
    const id = randomUUID()
    this.db.prepare('INSERT INTO campaigns(id,mission,digest,updated) VALUES (?,?,?,?)')
      .run(id, mission, map.map_sha256, Date.now())
    return this.current(id)
  }

  current(id) {
    const saved = this.db.prepare('SELECT * FROM campaigns WHERE id=?').get(id)
    if (!saved || this.catalog.get(saved.mission)?.map_sha256 !== saved.digest) throw Error('Invalid campaign checkpoint')
    if (saved.completed) throw Error('This episode is already complete')
    if (this.hubs) saved.won = this.db.prepare('SELECT mission FROM campaign_wins WHERE campaign=? ORDER BY mission')
      .all(id).map(row => row.mission)
    if (this.values) {
      const row = this.db.prepare('SELECT snapshot FROM campaign_values WHERE campaign=?').get(id)
      saved.values = validateValues(row?.snapshot ?? '{}')
    }
    return saved
  }

  recovery(saved) {
    if (!this.values) return null
    const row = this.current(saved.id)
    const found = this.db.prepare('SELECT frame,snapshot FROM mission_autosaves WHERE ' +
      'campaign=? AND mission=? AND digest=? AND difficulty=? AND opening=?')
      .get(row.id, row.mission, row.digest, row.difficulty, valuesHash(row.values))
    return found ? { frame: found.frame, values: validateValues(found.snapshot) } : null
  }

  checkpoint(saved, { frame, values }, peer) {
    this.transaction(() => {
      const row = this.current(saved.id)
      if (!this.values || !row.active || row.active !== saved.active || row.values !== saved.values ||
          row.attempt !== saved.attempt || row.difficulty !== saved.difficulty || row.mission !== saved.mission ||
          !Number.isInteger(frame) || frame < 0 || frame > 0xffffffff || valuesHash(values) !== peer)
        throw Error('Invalid or expired autosave')
      const update = this.db.prepare('INSERT INTO mission_autosaves(campaign,mission,digest,difficulty,opening,game,frame,snapshot) ' +
        'VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(campaign) DO UPDATE SET game=excluded.game,frame=excluded.frame,' +
        'snapshot=excluded.snapshot WHERE game<>excluded.game OR excluded.frame>=frame+720')
        .run(row.id, row.mission, row.digest, row.difficulty, valuesHash(row.values), row.active, frame, values)
      if (!update.changes) throw Error('Out-of-order autosave')
    })
  }

  start(saved, guest, difficulty = saved.difficulty, resume) {
    return this.transaction(() => {
      const row = this.current(saved.id)
      if (row.attempt !== saved.attempt || row.mission !== saved.mission || row.active !== saved.active ||
          row.values !== saved.values) {
        throw Error('The checkpoint changed. Reopen this campaign.')
      }
      if (!guest || guest === this.identity || (row.guest && row.guest !== guest)) {
        throw Error('This save belongs to a different pair of players')
      }
      if (resume) {
        const previous = this.recovery(row)
        if (!previous || previous.values !== resume.values || previous.frame !== resume.frame || row.difficulty !== difficulty)
          throw Error('The autosave changed. Reopen this campaign.')
      } else if (this.values) this.db.prepare('DELETE FROM mission_autosaves WHERE campaign=?').run(row.id)
      if (row.active) {
        // Resumption after an interrupted host process. Never infer a win.
        this.db.prepare("UPDATE history SET decision='HOLD' WHERE game=? AND decision IS NULL").run(row.active)
      }
      const game = randomUUID()
      const attempt = row.attempt + 1
      this.db.prepare('UPDATE campaigns SET active=?, guest=?, attempt=?, difficulty=?, updated=? WHERE id=?')
        .run(game, guest, attempt, difficulty, Date.now(), row.id)
      this.db.prepare('INSERT INTO history(game,campaign,attempt,mission,difficulty) VALUES (?,?,?,?,?)')
        .run(game, row.id, attempt, row.mission, difficulty)
      return this.current(row.id)
    })
  }

  settle(active, decision, report = {}, reports) {
    return this.transaction(() => {
      const row = this.current(active.id)
      if (!row.active || row.active !== active.active || row.mission !== active.mission || row.attempt !== active.attempt ||
          row.values !== active.values) {
        throw Error('Expired or duplicate campaign decision')
      }
      if (!['NEXT', 'END', 'HOLD', 'RETRY'].includes(decision.kind)) throw Error('Unknown outcome')
      const mission = this.catalog.get(row.mission)
      const expected = mission.next
      if (decision.kind === 'NEXT' || decision.kind === 'END') {
        let destination = expected !== 'branch' ? expected : mission.targets ?
          mission.targets.get(report.record) : branches.find(b =>
            b.from === row.mission && Number(b.trigger_record) === report.record)?.to
        const hub = this.catalog.get(destination)?.hub
        if (hub && hub.requires.every(required => required === row.mission || row.won.includes(required))) destination = hub.then
        if (decision.kind === 'END' ? destination !== 'end' : decision.next !== destination) throw Error('Unexpected campaign destination')
        if (this.hubs) this.db.prepare('INSERT OR IGNORE INTO campaign_wins VALUES(?,?)').run(row.id, row.mission)
      }
      const next = decision.kind === 'NEXT' ? this.catalog.get(decision.next) : mission
      if (!next) throw Error('Missing next mission')
      const finished = Number(decision.kind === 'END')
      if (this.values && (decision.kind === 'NEXT' || finished)) {
        if (!proposalsAgree(row.values, reports) || !proposalsAgree(row.values, [reports[0], report]) ||
            !Number.isSafeInteger(report.frame) || report.frame < 0 || report.samples !== Math.floor(report.frame / 240) + 1 ||
            !Number.isSafeInteger(report.events) || report.events < 0 || !/^[a-f0-9]{64}$/.test(report.digest) ||
            (expected === 'branch' ? report.destination !== decision.next : report.record != null || report.destination != null) ||
            !reports.every(r => r.trace === (expected === 'branch' ? 'win,record:' + report.record : 'win') && r.trace === report.trace &&
              r.frame === report.frame && r.digest === report.digest && r.record === report.record &&
              r.destination === report.destination && r.samples === report.samples && r.events === report.events)) {
          throw Error('Missing or different campaign values or game results.')
        }
        this.db.prepare('DELETE FROM mission_autosaves WHERE campaign=?').run(row.id)
        this.db.prepare('INSERT INTO campaign_values(campaign,snapshot) VALUES(?,?) ' +
          'ON CONFLICT(campaign) DO UPDATE SET snapshot=excluded.snapshot').run(row.id, report.proposal.values)
      }
      this.db.prepare('UPDATE campaigns SET active=NULL, mission=?, digest=?, completed=?, updated=?, difficulty=? WHERE id=?')
        .run(next.id, next.map_sha256, finished, Date.now(), next.easy === null ? 'regular' : row.difficulty, row.id)
      const updated = this.db.prepare('UPDATE history SET decision=?, destination=?, frames=?, branch=? ' +
        'WHERE game=? AND decision IS NULL').run(decision.kind, next.id, report.frame ?? null,
        report.record ?? null, row.active)
      if (updated.changes !== 1) throw Error('Missing active match')
      return finished ? null : this.current(row.id)
    })
  }

  close() { this.db.close() }
}
