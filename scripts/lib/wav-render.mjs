/**
 * wav-render.mjs — render recorded events to audio with the app's own synth:
 * FluidSynth WASM (public/libfluidsynth-2.4.6-with-libsndfile.js, via
 * js-synthesizer) and the SF3 instrument packs in public/soundfonts/packs-v1.
 * Reverb, gain and channel volumes mirror the app's defaults, so a render
 * sounds like /backing-tracks.
 */

import fs from 'node:fs'
import { MasterBus } from '../../src/lib/soundfont/masterBus.js'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..', '..')
const PACKS = path.join(ROOT, 'public', 'soundfonts', 'packs-v1')
const SAMPLE_RATE = 44100
const DRUM_CHANNEL = 9

let synthLib = null

async function loadSynthLib() {
  if (synthLib) return synthLib
  const require = createRequire(import.meta.url)
  // The Emscripten build is CommonJS but lives in a "type": "module" package — load a .cjs copy.
  const cacheDir = path.join(ROOT, 'node_modules', '.cache', 'gen-render')
  fs.mkdirSync(cacheDir, { recursive: true })
  const src = path.join(ROOT, 'public', 'libfluidsynth-2.4.6-with-libsndfile.js')
  const copy = path.join(cacheDir, 'libfluidsynth.cjs')
  if (!fs.existsSync(copy) || fs.statSync(copy).mtimeMs < fs.statSync(src).mtimeMs) fs.copyFileSync(src, copy)
  const lib = require(copy)
  const JSSynth = require('js-synthesizer')
  JSSynth.Synthesizer.initializeWithFluidSynthModule(lib)
  await JSSynth.Synthesizer.waitForWasmInitialized()
  synthLib = JSSynth
  return JSSynth
}

function wavBuffer(left, right) {
  const n = left.length
  const buf = Buffer.alloc(44 + n * 4)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVE', 8)
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22)
  buf.writeUInt32LE(SAMPLE_RATE, 24); buf.writeUInt32LE(SAMPLE_RATE * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34)
  buf.write('data', 36); buf.writeUInt32LE(n * 4, 40)
  // normalise only if it would clip
  let peak = 0
  for (let i = 0; i < n; i++) { const a = Math.abs(left[i]), b = Math.abs(right[i]); if (a > peak) peak = a; if (b > peak) peak = b }
  const g = peak > 0.98 ? 0.98 / peak : 1
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(left[i] * g * 32767))), 44 + i * 4)
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(right[i] * g * 32767))), 46 + i * 4)
  }
  return buf
}

/**
 * @param {object} perf      result of renderPerformance()
 * @param {object} o
 * @param {boolean} [o.custom] use the app's custom SF3 library
 * @param {number} [o.kit=0] drum kit (constants/drumKits.js)
 * @param {object} o.programs  { [channel]: GM program }  (drums always the bank-128 kit)
 * @param {object} [o.presets]  { [channel]: { bank, program } } — wins over o.programs for that channel
 *                              (e.g. the bank-1 MS Basic guitars of tpl_dreamy_d_mixo)
 * @param {object} [o.volumes] { [channel]: 0..1 }
 * @param {object} [o.controls] { [channel]: { [cc]: value } } extra controllers (pan 10, reverb 91, chorus 93)
 * @param {number} [o.tail=2.5] seconds of release after the last beat
 * @returns {Promise<Buffer>} 16-bit stereo WAV
 */
export async function performanceToWav(perf, o = {}) {
  const JSSynth = await loadSynthLib()
  const packs = o.custom ? path.join(ROOT, 'custom-soundfont-v1', 'packs') : PACKS
  const manifest = JSON.parse(fs.readFileSync(path.join(packs, 'manifest.json'), 'utf8'))
  const synth = new JSSynth.Synthesizer()
  synth.init(SAMPLE_RATE)
  if (o.master) synth.setReverb(0.5, 0.35, 1, 0.3)
  else synth.setReverb(0.4, 0.4, 0.5, 0.3)
  synth.setReverbOn(true)
  synth.setGain(o.gain ?? 1.5)
  synth.midiSetChannelType(DRUM_CHANNEL, true)

  const usedChannels = new Set(perf.events.map(e => e.ch))
  const loaded = new Map()
  const loadPreset = async (bank, program) => {
    const key = `${bank}:${program}`
    if (loaded.has(key)) return loaded.get(key)
    const pack = manifest.packs[key]
    if (!pack) throw new Error(`preset ${key} is not in the SoundFont packs`)
    const bin = fs.readFileSync(path.join(packs, pack.file))
    const id = await synth.loadSFont(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength))
    loaded.set(key, id)
    return id
  }
  for (const ch of usedChannels) {
    if (ch === DRUM_CHANNEL) synth.midiProgramSelect(ch, await loadPreset(128, o.kit ?? 0), 128, o.kit ?? 0)
    else {
      const { bank = 0, program } = o.presets?.[ch] ?? { program: o.programs?.[ch] ?? 0 }
      synth.midiProgramSelect(ch, await loadPreset(bank, program), bank, program)
    }
    synth.midiControl(ch, 7, Math.round((o.volumes?.[ch] ?? 0.85) * 127))
    for (const [cc, v] of Object.entries(o.controls?.[ch] ?? {})) synth.midiControl(ch, Number(cc), v)
  }

  const timeline = []
  for (const ev of perf.events) {
    timeline.push({ t: ev.on, on: true, ev })
    if (ev.ch !== DRUM_CHANNEL) timeline.push({ t: ev.off, on: false, ev })
  }
  // perf.wheel: pitch-bend moves [{ t, ch, semis }] over o.bendRange semitones (phrase engine leads)
  for (const w of perf.wheel ?? []) timeline.push({ t: w.t, wheel: w })
  if (perf.wheel) for (const ch of new Set(perf.wheel.map(w => w.ch))) synth.midiPitchWheelSensitivity(ch, o.bendRange ?? 12)
  const rank = it => (it.wheel ? 1 : it.on ? 2 : 0)
  timeline.sort((a, b) => a.t - b.t || rank(a) - rank(b))

  const total = Math.ceil((perf.duration + (o.tail ?? 2.5)) * SAMPLE_RATE)
  const left = new Float32Array(total), right = new Float32Array(total)
  let cursor = 0
  const renderTo = frame => {
    frame = Math.min(total, frame)
    while (cursor < frame) {
      const n = Math.min(8192, frame - cursor)
      const l = new Float32Array(n), r = new Float32Array(n)
      synth.render([l, r])
      left.set(l, cursor); right.set(r, cursor)
      cursor += n
    }
  }
  for (const item of timeline) {
    renderTo(Math.round(item.t * SAMPLE_RATE))
    if (item.wheel) synth.midiPitchBend(item.wheel.ch, Math.max(0, Math.min(16383, Math.round(8192 + (item.wheel.semis / (o.bendRange ?? 12)) * 8191))))
    else if (item.on) synth.midiNoteOn(item.ev.ch, item.ev.pitch, item.ev.vel)
    else synth.midiNoteOff(item.ev.ch, item.ev.pitch)
  }
  renderTo(total)
  synth.close()
  if (o.master) new MasterBus(SAMPLE_RATE, o.master).render(left, right)
  return wavBuffer(left, right)
}

/** WAV → MP3 next to it (ffmpeg). Returns the mp3 path, or null if ffmpeg is missing. */
export function wavToMp3(wavPath, { bitrate = '160k', keepWav = false } = {}) {
  const mp3 = wavPath.replace(/\.wav$/i, '.mp3')
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', wavPath, '-codec:a', 'libmp3lame', '-b:a', bitrate, mp3], { encoding: 'utf8' })
  if (r.status !== 0) return null
  if (!keepWav) fs.unlinkSync(wavPath)
  return mp3
}
