#!/usr/bin/env node
/**
 * verify-core-refactor.mjs — proves that moving the engine into
 * BackingTrackEngineCore.js (injectable I/O) did not change what the 48
 * Yamaha-derived styles play.
 *
 * It takes the engine exactly as it was before the generative work
 * (git show <BASE>:src/lib/style-engine/BackingTrackEngine.js), swaps only its
 * two browser imports for recording stubs, and runs it side by side with the
 * current core on every style in public/styles-native/index.json — same
 * progression, same seeded Math.random, same beat clock — through intro, main
 * parts, fills, part changes and the ending. Every note-on / note-off must
 * match (time ±1µs, channel, pitch, velocity).
 *
 *   node scripts/verify-core-refactor.mjs            # all styles
 *   node scripts/verify-core-refactor.mjs jazz_swing # one style
 */

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { BackingTrackEngineCore } from '../src/lib/style-engine/BackingTrackEngineCore.js'
import { Rng } from '../src/lib/gen-engine/rng.js'
import { parseChart } from './lib/progressions.mjs'

const BASE = '06ca32e'   // last commit before the generative engine
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const ENGINE_DIR = path.join(ROOT, 'src', 'lib', 'style-engine')
const NATIVE = path.join(ROOT, 'public', 'styles-native')
const only = process.argv.slice(2).find(a => !a.startsWith('-'))

// ── the old engine, with its two browser imports replaced by stubs ──
let oldSrc = execFileSync('git', ['show', `${BASE}:src/lib/style-engine/BackingTrackEngine.js`], { cwd: ROOT, encoding: 'utf8' })
oldSrc = oldSrc
  .replace("import * as SFP from '../soundfont/SoundFontPlayer.js'", 'const SFP = globalThis.__refSFP')
  .replace("import { BackingTrackClock } from './BackingTrackClock.js'", 'const BackingTrackClock = function (ctx) { return new globalThis.__refClock(ctx) }')
if (/from '\.\.\/soundfont|from '\.\/BackingTrackClock/.test(oldSrc)) throw new Error('could not stub the old engine imports')
const tmpFile = path.join(ENGINE_DIR, `__ref_engine_${process.pid}.mjs`)
fs.writeFileSync(tmpFile, oldSrc)

class Clock {
  constructor() { this._tempo = 120; this._bpb = 4; this._running = false; this._time = 0; this._beat = 0; this._bar = 0; this.now = 0 }
  get isRunning() { return this._running }
  get beatDuration() { return 60 / this._tempo }
  setTempo(bpm) { this._tempo = Math.max(20, Math.min(300, bpm)) }
  setTimeSignature(n) { this._bpb = Math.max(1, n) }
  start() { this._running = true; this._time = 0.05; this._beat = 0; this._bar = 0 }
  stop() { this._running = false }
  tick() {
    if (!this._running) return false
    const beat = this._beat, bar = this._bar, audioTime = this._time, bd = this.beatDuration
    this.now = audioTime - 0.1   // scheduling happens ahead of the beat, like the real look-ahead clock
    this.onScheduleBeat?.({ beat, bar, audioTime, beatDuration: bd })
    if (!this._running) return false
    this.onBeat?.({ beat, bar })
    this._time += bd
    this._beat = (beat + 1) % this._bpb
    if (this._beat === 0) this._bar++
    return this._running
  }
}

async function run(makeEngine, style, progression, loops, seed) {
  const events = []
  const state = { clock: null }
  const rng = new Rng(seed)
  const realRandom = Math.random, realSetTimeout = globalThis.setTimeout
  Math.random = () => rng.next()
  try {
    const engine = makeEngine(events, state)
    engine.setStyle(JSON.parse(JSON.stringify(style)))
    engine.setChordProgression(progression)
    let count = 0, last = -1, asked = false
    const phases = []
    engine.onPhaseChange = p => phases.push(`${p.phase}:${p.partName}`)
    engine.onBeat = ({ loopBeat }) => {
      if (loopBeat < 0) return
      if (last >= 0 && loopBeat < last && ++count >= loops && !asked) { asked = true; engine.stop(false) }
      last = loopBeat
    }
    await engine.play()
    let guard = 4000
    while (state.clock.tick() && guard-- > 0) { /* run */ }
    return { events, phases }
  } finally {
    Math.random = realRandom
    globalThis.setTimeout = realSetTimeout
  }
}

// reference: the old class schedules with setTimeout → run timers inline and stamp them with their due time
function makeRef(RefEngine) {
  return (events, state) => {
    let due = 0
    globalThis.setTimeout = (fn, delay) => { due = state.clock.now + delay / 1000; fn(); return 0 }
    globalThis.__refSFP.noteOn = (ch, pitch, vel) => events.push({ t: due, on: 1, ch, pitch, vel })
    globalThis.__refSFP.noteOff = (ch, pitch) => events.push({ t: due, on: 0, ch, pitch, vel: 0 })
    globalThis.__refSFP.getAudioContext = () => ({ get currentTime() { return state.clock.now } })
    globalThis.__refClock = class extends Clock { constructor() { super(); state.clock = this } }
    return new RefEngine()
  }
}

function makeCore() {
  return (events, state) => {
    class E extends BackingTrackEngineCore {
      _emitNote(channel, note, onAt, offAt, now) {
        // same clamping the timer path applies
        events.push({ t: now + Math.max(0, onAt - now), on: 1, ch: channel, pitch: note.pitch, vel: note.velocity })
        if (channel !== 9) events.push({ t: now + Math.max(0, offAt - now), on: 0, ch: channel, pitch: note.pitch, vel: 0 })
      }
    }
    return new E({
      init: async () => {}, isReady: () => true, resumeAudio: async () => {},
      now: () => state.clock.now, noteOn() {}, noteOff() {}, allNotesOff() {}, setGain() {}, setChannelVolume() {},
      createClock: () => (state.clock = new Clock()),
    })
  }
}

const PROGRESSIONS = {
  short: parseChart('Dm7 | G7 | Cmaj7 | Am7'),
  long: parseChart('F7 | Bb7 | F7 | Cm7 F7 | Bb7 | Bdim7 | F7 | Am7b5 D7b9 | Gm7 | C7 | F7 D7 | Gm7 C7'),
}

globalThis.__refSFP = { isReady: () => true, resumeAudio: async () => {}, allNotesOff() {}, init: async () => {}, setGain() {}, setChannelVolume() {} }
let failed = 0, total = 0, notes = 0
try {
  const { BackingTrackEngine: RefEngine } = await import(pathToFileURL(tmpFile).href)
  const index = JSON.parse(fs.readFileSync(path.join(NATIVE, 'index.json'), 'utf8'))
  for (const entry of index.styles.filter(s => !only || s.id === only)) {
    const style = JSON.parse(fs.readFileSync(path.join(NATIVE, entry.path), 'utf8'))
    const bpb = parseInt(style.timeSignature) || 4
    let ok = true, detail = ''
    for (const [name, chart] of Object.entries(PROGRESSIONS)) {
      const prog = chart.map(c => ({ symbol: c.symbol, beats: c.beats * bpb / 4 }))
      const loops = name === 'short' ? 5 : 3   // enough to cycle Main parts, fills, mid-progression segments, ending
      const a = await run(makeRef(RefEngine), style, prog, loops, 12345)
      const b = await run(makeCore(), style, prog, loops, 12345)
      total++
      notes += a.events.length
      const key = e => `${e.t.toFixed(6)}|${e.on}|${e.ch}|${e.pitch}|${e.vel}`
      const sa = a.events.map(key).sort(), sb = b.events.map(key).sort()
      let diff = sa.length !== sb.length ? `event count ${sa.length} vs ${sb.length}` : ''
      if (!diff) for (let i = 0; i < sa.length; i++) if (sa[i] !== sb[i]) { diff = `first difference: ${sa[i]} vs ${sb[i]}`; break }
      if (!diff && a.phases.join(',') !== b.phases.join(',')) diff = 'phase sequence differs'
      if (!diff && a.events.length < 100) diff = `suspiciously few events (${a.events.length})`
      if (diff) { ok = false; detail = `${name}: ${diff}`; break }
    }
    if (ok) console.log(`  ✓ ${entry.id}`)
    else { failed++; console.log(`  ✗ ${entry.id}  ${detail}`) }
  }
} finally {
  fs.rmSync(tmpFile, { force: true })
}

console.log(`\n${total} runs, ${notes} reference events compared`)
if (failed) { console.error(`❌ ${failed} style(s) differ from the pre-refactor engine (${BASE}).`); process.exit(1) }
console.log(`✅ The engine core plays all Yamaha-derived styles exactly like the pre-refactor engine (${BASE}).`)
