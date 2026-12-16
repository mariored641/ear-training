#!/usr/bin/env node
/**
 * tools/render.mjs — offline FluidSynth WASM renderer for custom-soundfont-v1.
 *
 * Uses the app's exact synth (public/libfluidsynth-2.4.6-with-libsndfile.js via
 * js-synthesizer) with the same gain, reverb, and channel volumes as
 * scripts/lib/wav-render.mjs.
 *
 * Modes:
 *   Single preset:
 *     node tools/render.mjs --lib ours|ref|<dir> --preset 0:33 --job job.json --out x.wav [--raw]
 *     node tools/render.mjs --sf3 path/to/patch.sf3 --preset 0:33 --job job.json --out x.wav [--raw]
 *
 *   Backing-track style:
 *     node tools/render.mjs --lib ours|ref --style blues_slow [--progression P] [--bars 16]
 *       [--solo 1,9] [--mute 0] [--kit 0] [--tempo T] [--seed 1] [--no-countin] [--raw] --out x.wav
 *
 *   Batch (one WASM startup for many renders):
 *     node tools/render.mjs --batch jobs.json [--raw]
 *     jobs.json: [ { lib, preset, sf3?, job, out, raw?, kit? }, ... ]
 *       (where `job` can be an inline object or a path to a JSON file)
 */

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const CSF_ROOT = path.resolve(__dirname, '..')
// CSF_REPO_ROOT: a read-only mirror of the repo parts we need (tools/make-mirror.sh), for sandboxed agents
const REPO_ROOT = process.env.CSF_REPO_ROOT ? path.resolve(CSF_ROOT, process.env.CSF_REPO_ROOT) : path.resolve(CSF_ROOT, '..')
const OURS_PACKS = path.join(CSF_ROOT, 'packs')
const REF_PACKS = path.join(REPO_ROOT, 'public', 'soundfonts', 'packs-v1')
const CACHE_DIR = path.join(CSF_ROOT, '.cache', 'wasm')

const SAMPLE_RATE = 44100
const DRUM_CHANNEL = 9
const DEFAULT_GAIN = 1.5
const DEFAULT_VOL = 0.85

const CHANNEL_NAMES = {
  piano: 0, keys: 0,
  bass: 1,
  guitar: 2, gtr: 2,
  pad: 3, strings: 3,
  melody: 4, lead: 4,
  drums: 9, drum: 9, kit: 9,
}

let _synthLib = null
const _manifestCache = new Map()
const _fileCache = new Map()

export async function loadSynthLib() {
  if (_synthLib) return _synthLib
  // Resolve js-synthesizer from repo root's node_modules
  const require = createRequire(path.join(REPO_ROOT, 'package.json'))
  fs.mkdirSync(CACHE_DIR, { recursive: true })
  const src = path.join(REPO_ROOT, 'public', 'libfluidsynth-2.4.6-with-libsndfile.js')
  const copy = path.join(CACHE_DIR, 'libfluidsynth.cjs')
  if (!fs.existsSync(copy) || fs.statSync(copy).mtimeMs < fs.statSync(src).mtimeMs) {
    const tmp = `${copy}.${process.pid}.tmp`
    fs.copyFileSync(src, tmp)
    try { fs.renameSync(tmp, copy) } catch { try { fs.unlinkSync(tmp) } catch {} }
  }
  const lib = require(copy)
  const JSSynth = require('js-synthesizer')
  JSSynth.Synthesizer.initializeWithFluidSynthModule(lib)
  await JSSynth.Synthesizer.waitForWasmInitialized()
  _synthLib = JSSynth
  return JSSynth
}

function resolvePacksDir(libArg) {
  if (!libArg || libArg === 'ours') return OURS_PACKS
  if (libArg === 'ref') return REF_PACKS
  return path.resolve(libArg)
}

function readManifest(packsDir) {
  if (_manifestCache.has(packsDir)) return _manifestCache.get(packsDir)
  const mpath = path.join(packsDir, 'manifest.json')
  if (!fs.existsSync(mpath)) {
    throw new Error(`SoundFont manifest not found: ${mpath}`)
  }
  const m = JSON.parse(fs.readFileSync(mpath, 'utf8'))
  _manifestCache.set(packsDir, m)
  return m
}

function readFileCached(filePath) {
  if (_fileCache.has(filePath)) return _fileCache.get(filePath)
  const bin = fs.readFileSync(filePath)
  _fileCache.set(filePath, bin)
  return bin
}

function parsePresetKey(str) {
  const parts = String(str).split(':')
  if (parts.length !== 2) throw new Error(`Invalid preset "${str}", expected bank:program`)
  return { bank: Number(parts[0]), program: Number(parts[1]) }
}

function parseChannelList(str) {
  if (!str) return null
  const out = new Set()
  for (const tok of String(str).split(',').map(s => s.trim().toLowerCase()).filter(Boolean)) {
    if (tok in CHANNEL_NAMES) out.add(CHANNEL_NAMES[tok])
    else if (/^\d+$/.test(tok)) out.add(Number(tok))
    else throw new Error(`Unknown channel "${tok}"`)
  }
  return out
}

function encodeWav16(left, right) {
  const n = left.length
  const buf = Buffer.alloc(44 + n * 4)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVE', 8)
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22)
  buf.writeUInt32LE(SAMPLE_RATE, 24); buf.writeUInt32LE(SAMPLE_RATE * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34)
  buf.write('data', 36); buf.writeUInt32LE(n * 4, 40)
  // Normalise only if it would clip (matches scripts/lib/wav-render.mjs)
  let peak = 0
  for (let i = 0; i < n; i++) {
    const a = Math.abs(left[i]), b = Math.abs(right[i])
    if (a > peak) peak = a
    if (b > peak) peak = b
  }
  const g = peak > 0.98 ? 0.98 / peak : 1
  for (let i = 0; i < n; i++) {
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(left[i] * g * 32767))), 44 + i * 4)
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(right[i] * g * 32767))), 46 + i * 4)
  }
  return buf
}

function encodeWavFloat32(left, right) {
  const n = left.length
  const dataBytes = n * 8
  const buf = Buffer.alloc(44 + dataBytes)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + dataBytes, 4); buf.write('WAVE', 8)
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(3, 20)                  // IEEE float
  buf.writeUInt16LE(2, 22)                  // stereo
  buf.writeUInt32LE(SAMPLE_RATE, 24)
  buf.writeUInt32LE(SAMPLE_RATE * 8, 28)
  buf.writeUInt16LE(8, 32)                  // block align
  buf.writeUInt16LE(32, 34)                 // bits per sample
  buf.write('data', 36); buf.writeUInt32LE(dataBytes, 40)
  for (let i = 0; i < n; i++) {
    buf.writeFloatLE(left[i], 44 + i * 8)
    buf.writeFloatLE(right[i], 48 + i * 8)
  }
  return buf
}

function writeAudioFile(outPath, left, right, raw = false) {
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true })
  const buf = raw ? encodeWavFloat32(left, right) : encodeWav16(left, right)
  fs.writeFileSync(outPath, buf)
}

function renderTimeline(synth, events, durationSec, { skipDrumNoteOff = true } = {}) {
  const timeline = []
  for (const ev of events) {
    const ch = ev.ch ?? 0
    timeline.push({ t: ev.on, on: true, ch, pitch: ev.pitch, vel: ev.vel })
    if (ev.off != null && (ch !== DRUM_CHANNEL || !skipDrumNoteOff)) {
      timeline.push({ t: ev.off, on: false, ch, pitch: ev.pitch, vel: 0 })
    }
  }
  timeline.sort((a, b) => a.t - b.t || (a.on ? 1 : 0) - (b.on ? 1 : 0))

  const total = Math.max(1, Math.ceil(durationSec * SAMPLE_RATE))
  const left = new Float32Array(total)
  const right = new Float32Array(total)
  let cursor = 0
  const renderTo = (frame) => {
    frame = Math.min(total, Math.max(cursor, frame))
    while (cursor < frame) {
      const n = Math.min(8192, frame - cursor)
      const l = new Float32Array(n)
      const r = new Float32Array(n)
      synth.render([l, r])
      left.set(l, cursor)
      right.set(r, cursor)
      cursor += n
    }
  }
  for (const item of timeline) {
    renderTo(Math.round(item.t * SAMPLE_RATE))
    if (item.on) synth.midiNoteOn(item.ch, item.pitch, item.vel)
    else synth.midiNoteOff(item.ch, item.pitch)
  }
  renderTo(total)
  return { left, right }
}

/**
 * Load a preset into FluidSynth from a packs directory (with bank 1 -> bank 0 fallback for ours)
 * or from an explicit standalone SF3 file path.
 */
async function loadPresetIntoSynth(synth, loadedMap, { packsDir, isOurs, sf3Path, bank, program }) {
  if (sf3Path) {
    const abs = path.resolve(sf3Path)
    const cacheKey = `file:${abs}`
    if (!loadedMap.has(cacheKey)) {
      const bin = readFileCached(abs)
      const id = await synth.loadSFont(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength))
      loadedMap.set(cacheKey, id)
    }
    return { id: loadedMap.get(cacheKey), bank, program }
  }

  const manifest = readManifest(packsDir)
  let effBank = bank
  let key = `${effBank}:${program}`
  let pack = manifest.packs[key]
  if (!pack && isOurs && effBank === 1) {
    // Our 0:26-0:30 replace the bank-1 MS Basic guitar packs
    effBank = 0
    key = `0:${program}`
    pack = manifest.packs[key]
  }
  if (!pack) {
    throw new Error(`Preset ${bank}:${program} is not in ${packsDir}/manifest.json`)
  }
  if (!loadedMap.has(key)) {
    const bin = readFileCached(path.join(packsDir, pack.file))
    const id = await synth.loadSFont(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength))
    loadedMap.set(key, id)
  }
  return { id: loadedMap.get(key), bank: effBank, program }
}

export async function renderJob({ lib = 'ours', preset, sf3 = null, job, out, raw = false, synthPool = null }) {
  const JSSynth = await loadSynthLib()
  const jobObj = typeof job === 'string' ? JSON.parse(fs.readFileSync(job, 'utf8')) : job
  const { bank, program } = parsePresetKey(preset)
  const isDrum = bank === 128
  const defaultCh = isDrum ? DRUM_CHANNEL : 0
  const packsDir = sf3 ? null : resolvePacksDir(lib)
  const isOurs = !sf3 && (!lib || lib === 'ours')

  const poolKey = `${sf3 ? path.resolve(sf3) : packsDir}|${bank}:${program}`
  let synth, loaded, sel
  if (synthPool && synthPool.has(poolKey)) {
    ;({ synth, loaded, sel } = synthPool.get(poolKey))
    for (let c = 0; c < 16; c++) synth.midiAllSoundsOff(c)
    synth.midiSystemReset()
    // Flush FluidSynth's voice-kill ramp so no tail bleeds into the next job
    const z = new Float32Array(2048)
    synth.render([z, new Float32Array(2048)])
  } else {
    synth = new JSSynth.Synthesizer()
    synth.init(SAMPLE_RATE)
    loaded = new Map()
    sel = await loadPresetIntoSynth(synth, loaded, { packsDir, isOurs, sf3Path: sf3, bank, program })
    if (synthPool) synthPool.set(poolKey, { synth, loaded, sel })
  }

  const dry = Boolean(jobObj.dry)
  synth.setReverb(0.4, 0.4, 0.5, 0.3)
  synth.setReverbOn(!dry)
  synth.setGain(jobObj.gain ?? DEFAULT_GAIN)
  if (isDrum) synth.midiSetChannelType(DRUM_CHANNEL, true)

  const events = (jobObj.events ?? []).map(ev => ({
    on: Number(ev.on ?? 0),
    off: ev.off != null ? Number(ev.off) : null,
    ch: ev.ch != null ? Number(ev.ch) : defaultCh,
    pitch: Number(ev.pitch),
    vel: Number(ev.vel ?? 90),
  }))

  const usedChannels = new Set(events.map(e => e.ch))
  if (usedChannels.size === 0) usedChannels.add(defaultCh)
  const vol = jobObj.volume ?? DEFAULT_VOL
  for (const ch of usedChannels) {
    if (isDrum && ch === DRUM_CHANNEL) synth.midiSetChannelType(ch, true)
    synth.midiProgramSelect(ch, sel.id, sel.bank, sel.program)
    synth.midiControl(ch, 7, Math.round(vol * 127))
    if (dry) {
      synth.midiControl(ch, 91, 0)
      synth.midiControl(ch, 93, 0)
    }
    if (jobObj.controls) {
      for (const [cc, val] of Object.entries(jobObj.controls)) {
        synth.midiControl(ch, Number(cc), Number(val))
      }
    }
  }

  let maxTime = 0
  for (const ev of events) {
    if (ev.on > maxTime) maxTime = ev.on
    if (ev.off != null && ev.off > maxTime) maxTime = ev.off
  }
  const tail = jobObj.tail != null ? Number(jobObj.tail) : 2.0
  const skipDrumNoteOff = jobObj.sendDrumNoteOff ? false : true
  const { left, right } = renderTimeline(synth, events, maxTime + tail, { skipDrumNoteOff })
  if (!synthPool) synth.close()

  if (out) writeAudioFile(out, left, right, raw)
  return { left, right, sampleRate: SAMPLE_RATE }
}

function loadAnyStyle(styleRef, loadStyleFn) {
  if (fs.existsSync(styleRef)) return JSON.parse(fs.readFileSync(styleRef, 'utf8'))
  const tplPath = path.join(REPO_ROOT, 'public', 'styles-native', 'tpl', `${styleRef}.json`)
  if (fs.existsSync(tplPath)) return JSON.parse(fs.readFileSync(tplPath, 'utf8'))
  return loadStyleFn(styleRef)
}

export async function renderStyle({
  lib = 'ours',
  style: styleRef,
  progression: progRef,
  bars = 16,
  solo = null,
  mute = null,
  kit = 0,
  tempo = null,
  seed = 1,
  countIn = true,
  dry = false,
  tail = 2.5,
  out,
  raw = false,
}) {
  const { loadStyle, programsFor } = await import(pathToFileURL(path.join(REPO_ROOT, 'scripts/render-style.mjs')).href)
  const { renderPerformance } = await import(pathToFileURL(path.join(REPO_ROOT, 'scripts/lib/offline-engine.mjs')).href)
  const { loadProgression } = await import(pathToFileURL(path.join(REPO_ROOT, 'scripts/lib/progressions.mjs')).href)
  const { templatePrograms } = await import(pathToFileURL(path.join(REPO_ROOT, 'src/lib/template-engine/schema.js')).href)
  const { templatePresetsByChannel } = await import(pathToFileURL(path.join(REPO_ROOT, 'src/lib/template-engine/templatePresets.js')).href)

  const style = loadAnyStyle(styleRef, loadStyle)
  const id = style.id ?? path.basename(String(styleRef), '.json')
  const bpb = parseInt(style.timeSignature) || 4

  let chords
  let progTempo = null
  let plan = null
  if (progRef) {
    const p = loadProgression(progRef, bpb)
    chords = p.chords
    progTempo = p.tempo ?? null
    plan = p.plan ?? null
  } else if (style.kind === 'template' && Array.isArray(style.chart)) {
    chords = style.chart
  } else {
    const p = loadProgression('ii_v_i_keys', bpb)
    chords = p.chords
    progTempo = p.tempo ?? null
    plan = p.plan ?? null
  }

  const progBars = Math.max(1, Math.round(chords.reduce((s, c) => s + (c.beats || bpb), 0) / bpb))
  const targetBars = Math.max(1, Number(bars) || 16)
  const passes = Math.max(1, Math.ceil(targetBars / progBars))

  const perf = await renderPerformance({
    style,
    progression: chords,
    plan,
    tempo: tempo ?? progTempo ?? style.tempo,
    seed: Number(seed ?? 1),
    passes,
    countIn: countIn !== false,
    maxBars: targetBars,
  })

  // Filter channels by --solo / --mute
  const soloSet = solo instanceof Set ? solo : parseChannelList(solo)
  const muteSet = mute instanceof Set ? mute : parseChannelList(mute)
  const events = perf.events.filter(ev => {
    if (soloSet && !soloSet.has(ev.ch)) return false
    if (muteSet && muteSet.has(ev.ch)) return false
    return true
  })

  // Determine presets, volumes, controls matching app / wav-render.mjs
  let programs = {}
  let presets = {}
  const volumes = {}
  const controls = {}
  if (style.kind === 'template') {
    programs = templatePrograms(style)
    presets = templatePresetsByChannel(style, true)
    for (const t of style.tracks ?? []) {
      volumes[t.channel] = (t.volume ?? 100) / 127
      controls[t.channel] = { 10: t.pan ?? 64, 91: dry ? 0 : (t.reverb ?? 40), 93: dry ? 0 : (t.chorus ?? 0) }
    }
  } else {
    programs = programsFor(style, id)
  }

  const JSSynth = await loadSynthLib()
  const packsDir = resolvePacksDir(lib)
  const isOurs = !lib || lib === 'ours'
  const synth = new JSSynth.Synthesizer()
  synth.init(SAMPLE_RATE)
  synth.setReverb(0.4, 0.4, 0.5, 0.3)
  synth.setReverbOn(!dry)
  synth.setGain(DEFAULT_GAIN)
  synth.midiSetChannelType(DRUM_CHANNEL, true)

  const usedChannels = new Set(events.map(e => e.ch))
  const loaded = new Map()
  for (const ch of usedChannels) {
    if (ch === DRUM_CHANNEL) {
      const sel = await loadPresetIntoSynth(synth, loaded, {
        packsDir, isOurs, sf3Path: null, bank: 128, program: Number(kit ?? 0),
      })
      synth.midiProgramSelect(ch, sel.id, sel.bank, sel.program)
    } else {
      const { bank = 0, program = 0 } = presets[ch] ?? { bank: 0, program: programs[ch] ?? 0 }
      const sel = await loadPresetIntoSynth(synth, loaded, {
        packsDir, isOurs, sf3Path: null, bank, program,
      })
      synth.midiProgramSelect(ch, sel.id, sel.bank, sel.program)
    }
    synth.midiControl(ch, 7, Math.round((volumes[ch] ?? DEFAULT_VOL) * 127))
    if (dry) {
      synth.midiControl(ch, 91, 0)
      synth.midiControl(ch, 93, 0)
    }
    for (const [cc, v] of Object.entries(controls[ch] ?? {})) {
      synth.midiControl(ch, Number(cc), Number(v))
    }
  }

  const { left, right } = renderTimeline(synth, events, perf.duration + Number(tail ?? 2.5), {
    skipDrumNoteOff: true,
  })
  synth.close()

  if (out) writeAudioFile(out, left, right, raw)
  return {
    left, right, sampleRate: SAMPLE_RATE,
    bars: perf.bars.length, notes: events.length, duration: perf.duration,
  }
}

// ── CLI ──────────────────────────────────────────────────────────────────────

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const flag = name => args.includes(`--${name}`)
  const val = name => {
    const i = args.indexOf(`--${name}`)
    return i >= 0 && i + 1 < args.length ? args[i + 1] : undefined
  }

  if (flag('help') || args.length === 0) {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0])
    process.exit(args.length === 0 ? 1 : 0)
  }

  const t0 = Date.now()
  const rawGlobal = flag('raw')

  if (val('batch')) {
    const batchPath = val('batch')
    const items = JSON.parse(fs.readFileSync(batchPath, 'utf8'))
    if (!Array.isArray(items)) throw new Error('--batch file must contain a JSON array')
    await loadSynthLib()
    const synthPool = new Map()
    try {
      for (const item of items) {
        const raw = item.raw ?? rawGlobal
        if (item.style) {
          await renderStyle({ ...item, raw })
        } else {
          await renderJob({ ...item, raw, synthPool })
        }
      }
    } finally {
      for (const { synth } of synthPool.values()) synth.close()
    }
    console.log(`Rendered ${items.length} batch jobs in ${Date.now() - t0} ms`)
  } else if (val('style')) {
    const out = val('out')
    if (!out) throw new Error('--out <file.wav> is required')
    const res = await renderStyle({
      lib: val('lib') ?? 'ours',
      style: val('style'),
      progression: val('progression'),
      bars: val('bars') ? Number(val('bars')) : 16,
      solo: val('solo'),
      mute: val('mute'),
      kit: val('kit') != null ? Number(val('kit')) : 0,
      tempo: val('tempo') != null ? Number(val('tempo')) : null,
      seed: val('seed') != null ? Number(val('seed')) : 1,
      countIn: !flag('no-countin'),
      dry: flag('dry'),
      out,
      raw: rawGlobal,
    })
    console.log(
      `Rendered style "${val('style')}" (${res.bars} bars, ${res.notes} notes, ${res.duration.toFixed(1)}s) -> ${out} (${Date.now() - t0} ms)`
    )
  } else {
    const preset = val('preset')
    const job = val('job')
    const out = val('out')
    if (!preset || !job || !out) {
      throw new Error('Preset mode requires --preset <bank:prog> --job <job.json> --out <file.wav>')
    }
    await renderJob({
      lib: val('lib') ?? 'ours',
      preset,
      sf3: val('sf3') ?? null,
      job,
      out,
      raw: rawGlobal,
    })
    console.log(`Rendered ${preset} (${val('sf3') || val('lib') || 'ours'}) -> ${out} (${Date.now() - t0} ms)`)
  }
}
