/**
 * Play exported parts (.work/stems/<style>.json, see stems.mjs) with any set of packs through the app's synth.
 *
 *   node tools/play-stems.mjs jobs.json
 *   jobs: [{ stem: "jazz_cool", packs: ["packs", ".work/next"], kit: "128:32", solo: [9], mute: [], seconds: 12,
 *            dry: false, reverb: [room,damp,width,level], gain: 1.5, out: "x.wav" }]
 * packs: folders searched last to first for <bank>-<program>.sf3, so ".work/next" overrides "packs".
 * master: true (or an options object) runs the app's master bus (src/lib/soundfont/masterBus.js).
 * Output: float32 stereo WAV at 48 kHz (what most browsers run at).
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadSynthLib } from './render.mjs'

const REPO = path.resolve(process.env.CSF_REPO_ROOT ?? '..')
const { MasterBus } = await import(pathToFileURL(path.join(REPO, 'src/lib/soundfont/masterBus.js')).href).catch(() => ({}))

const { joinPowerChords, STRUM_SECONDS } = await import(pathToFileURL(path.join(REPO, 'src/lib/style-engine/powerChords.js')).href)

const RATE = 48000
const jobs = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const files = new Map()
const read = f => { if (!files.has(f)) files.set(f, fs.readFileSync(f)); return files.get(f) }
const name = key => key.split(':').map(n => n.padStart(3, '0')).join('-') + '.sf3'

export function wavFloat(left, right, rate = RATE) {
  const n = left.length, b = Buffer.alloc(44 + n * 8)
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16)
  b.writeUInt16LE(3, 20); b.writeUInt16LE(2, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 8, 28)
  b.writeUInt16LE(8, 32); b.writeUInt16LE(32, 34); b.write('data', 36); b.writeUInt32LE(n * 8, 40)
  const f = new Float32Array(b.buffer, b.byteOffset + 44, n * 2)
  for (let i = 0; i < n; i++) { f[2 * i] = left[i]; f[2 * i + 1] = right[i] }
  return b
}

/** The app's own joinPowerChords(), on events in seconds. */
export function powerChords(events) {
  return joinPowerChords(events.map(e => ({ ...e, position: e.on, duration: e.off - e.on, velocity: e.vel, pitch: e.pitch })), STRUM_SECONDS)
    .map(n => ({ on: n.position, off: n.position + n.duration, pitch: n.pitch, vel: n.velocity }))
}

const lib = await loadSynthLib()
for (const j of jobs) {
  const stem = JSON.parse(fs.readFileSync(`.work/stems/${j.stem}.json`, 'utf8'))
  const dirs = [].concat(j.packs ?? 'packs')
  const find = key => { for (const d of [...dirs].reverse()) { const f = d.endsWith('.sf3') ? (path.basename(d) === name(key) ? d : null) : path.join(d, name(key)); if (f && fs.existsSync(f)) return f } throw new Error(`no pack ${key} in ${dirs}`) }
  const synth = new lib.Synthesizer()
  synth.init(RATE)
  synth.setReverb(...(j.reverb ?? [0.4, 0.4, 0.5, 0.3]))
  synth.setReverbOn(!j.dry)
  synth.setGain(j.gain ?? 1.5)
  synth.midiSetChannelType(9, true)
  const ids = new Map(), line = []
  const end = Math.min(j.seconds ?? 1e9, stem.duration)
  for (const [ch, c] of Object.entries(stem.channels)) {
    const n = Number(ch)
    if (j.solo && !j.solo.includes(n)) continue
    if (j.mute?.includes(n)) continue
    const key = n === 9 ? j.kit ?? '128:0' : `0:${j.programs?.[ch] ?? c.program}`
    const f = find(key)
    if (!ids.has(f)) { const b = read(f); ids.set(f, await synth.loadSFont(b.buffer.slice(b.byteOffset, b.byteOffset + b.length))) }
    const [bank, prog] = key.split(':').map(Number)
    synth.midiProgramSelect(n, ids.get(f), bank, prog)
    for (const [cc, v] of Object.entries({ ...c.cc, ...(j.cc?.[ch] ?? {}) })) synth.midiControl(n, Number(cc), v)
    const events = j.power?.includes(c.program) ? powerChords(c.events) : c.events
    for (const e of events) {
      if (e.on >= end) continue
      line.push([e.on, 1, n, e.pitch, e.vel])
      if (e.off != null) line.push([e.off, 0, n, e.pitch, 0])
    }
  }
  line.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const total = Math.ceil((end + (j.tail ?? 1.5)) * RATE), L = new Float32Array(total), R = new Float32Array(total)
  let at = 0
  const upto = frame => { while (at < frame) { const n = Math.min(4096, frame - at); synth.render([L.subarray(at, at + n), R.subarray(at, at + n)]); at += n } }
  for (const [t, on, ch, k, v] of line) {
    upto(Math.min(total, Math.round(t * RATE)))
    if (on) synth.midiNoteOn(ch, k, v); else synth.midiNoteOff(ch, k)
  }
  upto(total)
  synth.close()
  if (j.master) new MasterBus(RATE, j.master === true ? {} : j.master).render(L, R)
  fs.mkdirSync(path.dirname(j.out), { recursive: true })
  fs.writeFileSync(j.out, wavFloat(L, R))
}
