// A portable bundle of inputs to the exact, locally verified checker. The
// recorded digest covers the full checker report, not just selected events.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { archive, check, digest, fresh, local, MiB, object, read, sha } from './files.mjs'
import { capture, materialize, recover } from './inputs.mjs'
import { timeline, timelineModel } from './timeline.mjs'

const format = 'scmod-rehearsal-1'
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const maxBytes = 80 * MiB
const context = {
  mission: 'C01', difficulty: 'regular', humans: '1,2', width: '8192', height: '8192', resumed: 'false',
}

function frames(value) {
  check(/^(?:0|[1-9]\d{0,5})$/.test(String(value)) && Number(value) <= 518400, 'Use 0 to 518400 for --frames.')
  return Number(value)
}

function checker(kit) {
  const tool = join(kit, 'scmod-script.exe')
  const expected = read(join(kit, 'custom', 'script.sha256'), 1024).toString().trim()
  check(hex(expected) && sha(read(tool, 128 * MiB)) === expected,
    'The rehearsal tool does not match the Map Kit. Extract the complete kit.')
  return { tool, hash: expected }
}

function load(path, tool) {
  const envelope = JSON.parse(read(local(path, '.json'), maxBytes))
  check(object(envelope) && object(envelope.record) && hex(envelope.sha256) &&
    digest(envelope.record) === envelope.sha256, 'Invalid or changed rehearsal recording.')
  const r = envelope.record
  check(r.format === format && object(r.settings) && hex(r.reportSha256) &&
    Number.isInteger(r.frames) && frames(r.frames) === r.frames &&
    Number.isSafeInteger(r.imported) && r.imported >= 0 && r.imported <= 65536,
  'Unsupported rehearsal format.')
  check(r.checkerSha256 === tool.hash, 'Use the same Map Kit that made the recording.')
  return envelope
}

function run(tool, record, stop, options = {}) {
  const work = mkdtempSync(join(tmpdir(), 'scmod-rehearsal-'))
  try {
    const args = ['check', join(work, 'main.lua'), String(stop), ...materialize(work, record.files)]
    for (const name of Object.keys(context)) {
      const value = record.settings[name]
      check(typeof value === 'string' && /^[A-Za-z0-9,]{1,16}$/.test(value), 'Invalid rehearsal context.')
      args.push('--' + name, value)
    }
    const drawing = options['--draw']
    const png = join(work, 'overlay.png')
    if (drawing) args.push('--draw', png)
    for (const flag of ['--view', '--camera', '--slot']) {
      if (options[flag] !== undefined) {
        check(drawing && /^[0-9x,]{1,32}$/.test(options[flag]), 'Use ' + flag + ' with --draw NEW.png.')
        args.push(flag, options[flag])
      }
    }
    const child = spawnSync(tool.tool, args, { cwd: work, windowsHide: true, encoding: 'utf8',
      timeout: stop > 14400 ? 1800000 : 120000, maxBuffer: 16 * MiB })
    if (child.error || child.status !== 0) {
      const detail = (child.stderr ?? '').trim().slice(0, 2048)
      throw Error('Script rehearsal failed. ' + (detail || 'Check the kit, output size and frame limit.'))
    }
    const report = JSON.parse(child.stdout)
    check(report.api === 1 && report.lastFrame === stop, 'Unexpected script rehearsal result.')
    // Only the ephemeral preview filename varies between playbacks.
    report.draw = null
    if (record.imported && stop === record.frames) {
      check(report.actionsAccepted === record.imported && report.actionsIgnored === 0,
        'The fixture did not reproduce all logged actions. Check the map state, selected units and final frame.')
    }
    return { report, image: drawing && read(png, 48 * MiB) }
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 3 })
  }
}

function save(tool, target, record) {
  const { report } = run(tool, record, record.frames)
  record.reportSha256 = digest(report)
  const sha256 = digest(record)
  const bytes = Buffer.from(JSON.stringify({ sha256, record }) + '\n')
  check(bytes.length <= maxBytes, 'The recording exceeds 80 MiB. Use a smaller fixture or fewer assets.')
  writeFileSync(target, bytes, { flag: 'wx' })
  return { ok: true, kind: 'lua-rehearsal', output: target, sha256,
    reportSha256: record.reportSha256, imported: record.imported, recoveredFrom: record.recoveredFrom, report }
}

export function rehearsal(cmd, input, output, options = {}, kit = resolve(import.meta.dirname, '../..')) {
  if (cmd === 'archive-replay') return archive(input, output, options)
  check(['record', 'replay', 'resume'].includes(cmd), 'Unknown rehearsal command.')
  const tool = checker(kit)
  const target = cmd === 'replay' ? undefined : fresh(output, '.json')
  if (cmd === 'record') {
    const settings = { ...context }
    for (const name of Object.keys(settings)) settings[name] = options['--' + name] ?? settings[name]
    const stop = frames(options['--frames'] ?? 480)
    return save(tool, target, { format, checkerSha256: tool.hash, frames: stop, settings, ...capture(input, options) })
  }

  const { sha256, record } = load(input, tool)
  const stop = frames(options['--frames'] ?? record.frames)
  if (cmd === 'replay') check(stop <= record.frames, 'Choose a frame within the recording.')
  const page = options['--timeline'] && fresh(options['--timeline'], '.html')
  const preview = options['--draw'] && fresh(options['--draw'], '.png')
  // Always verify the complete recorded run, even when seeking an earlier
  // frame. Resume also obtains the checkpoint from this fresh execution.
  const whole = run(tool, record, record.frames, stop === record.frames ? options : {})
  check(digest(whole.report) === record.reportSha256, 'Playback differs from the recorded checker report.')
  if (cmd === 'resume') {
    const checkpoint = whole.report.checkpoint
    const files = recover(record.files, checkpoint, options['--units'])
    return save(tool, target, { format, checkerSha256: tool.hash, frames: stop,
      settings: { ...record.settings, resumed: 'true' }, files, imported: 0,
      recoveredFrom: { sha256, frame: checkpoint.frame } })
  }

  const result = stop === record.frames ? whole : run(tool, record, stop, options)
  if (page) {
    const field = JSON.parse(record.files['field.json'] ?? '{}')
    const model = timelineModel(field, result.report, record.frames, frame => run(tool, record, frame).report)
    writeFileSync(page, timeline(model), { flag: 'wx' })
  }
  if (preview) writeFileSync(preview, result.image, { flag: 'wx' })
  return { ok: true, kind: 'lua-rehearsal', sha256, verifiedThrough: record.frames,
    reportSha256: record.reportSha256, imported: record.imported, preview, timeline: page, report: result.report }
}

// The demo exporter must use the same verified bytes for both the original
// execution and the adapter rehearsal. Never reopen source paths from a tape.
export function verifiedRecording(input, kit = resolve(import.meta.dirname, '../..')) {
  const tool = checker(kit)
  const { record, sha256 } = load(input, tool)
  const { report } = run(tool, record, record.frames)
  check(digest(report) === record.reportSha256, 'Playback differs from the recorded checker report.')
  const rehearse = files => run(tool, { ...record, files, imported: 0 }, record.frames).report
  return { record, sha256, report, rehearse }
}
