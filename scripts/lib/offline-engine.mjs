/**
 * offline-engine.mjs — run the app's real playback engine without a browser.
 *
 * OfflineEngine extends BackingTrackEngineCore (the exact class the app runs)
 * and replaces only the I/O: a clock that advances as fast as it is ticked and
 * a note sink that records events instead of sounding them. So a render is
 * what the app would play — same state machine, same window generation, same
 * scheduling arithmetic — for both Yamaha-derived and generative styles.
 */

import { BackingTrackEngineCore } from '../../src/lib/style-engine/BackingTrackEngineCore.js'
import { Rng, hashKey } from '../../src/lib/gen-engine/rng.js'

class OfflineClock {
  constructor() {
    this._tempo = 120
    this._beatsPerBar = 4
    this._running = false
    this._time = 0
    this._beat = 0
    this._bar = 0
    this.now = 0
    this.onScheduleBeat = null
    this.onBeat = null
    this.beats = []          // [{ time, dur, bar, beat }]
  }
  get tempo() { return this._tempo }
  get beatsPerBar() { return this._beatsPerBar }
  get isRunning() { return this._running }
  get beatDuration() { return 60 / this._tempo }
  setTempo(bpm) { this._tempo = Math.max(20, Math.min(300, bpm)) }   // same clamp as BackingTrackClock
  setTimeSignature(n) { this._beatsPerBar = Math.max(1, n) }
  start() { this._running = true; this._time = 0; this._beat = 0; this._bar = 0 }
  stop() { this._running = false }

  /** Advance one beat. Returns false once stopped. */
  tick() {
    if (!this._running) return false
    const beat = this._beat, bar = this._bar, audioTime = this._time
    const bd = this.beatDuration
    this.now = audioTime
    this.onScheduleBeat?.({ beat, bar, audioTime, beatDuration: bd })
    if (!this._running) return false
    this.beats.push({ time: audioTime, dur: bd, bar, beat })
    this.onBeat?.({ beat, bar })
    this._time += bd
    this._beat = (beat + 1) % this._beatsPerBar
    if (this._beat === 0) this._bar++
    return this._running
  }
}

export class OfflineEngine extends BackingTrackEngineCore {
  constructor() {
    const self = {}
    super({
      init: async () => {},
      isReady: () => true,
      resumeAudio: async () => {},
      now: () => self.engine?.clock?.now ?? 0,
      noteOn: () => {}, noteOff: () => {}, allNotesOff: () => {},
      setGain: () => {}, setChannelVolume: () => {},
      createClock: () => (self.engine.clock = new OfflineClock()),
    })
    self.engine = this
    this.clock = null
    this.events = []         // [{ on, off, ch, pitch, vel, role }]  times in seconds
  }

  _emitNote(channel, note, noteOnAt, noteOffAt) {
    this.events.push({ on: noteOnAt, off: noteOffAt, ch: channel, pitch: note.pitch, vel: note.velocity, role: note.role ?? null, fill: !!note.fill })
  }
}

/**
 * Render a performance.
 *
 * @param {object} o
 * @param {object} o.style         native style JSON (either kind)
 * @param {Array}  o.progression   [{ symbol, beats }]
 * @param {number} [o.tempo]
 * @param {number} [o.seed=1]
 * @param {object} [o.plan]        arrangement plan (generative)
 * @param {number} [o.passes=1]    times through the progression/form
 * @param {boolean}[o.countIn=true]
 * @param {number} [o.maxBars=2000]
 * @returns {{ events, beats, bars, sections, tempo, beatsPerBar, duration }}
 */
export async function renderPerformance(o) {
  const style = JSON.parse(JSON.stringify(o.style))   // the engine mutates style.tempo
  if (o.tempo) style.tempo = o.tempo
  const seed = o.seed ?? 1
  const passes = o.passes ?? 1
  const engine = new OfflineEngine()
  const generative = style.kind === 'generative'

  // Yamaha-style path uses Math.random (Humanizer, VariationSelector) — seed it for repeatable renders
  const realRandom = Math.random
  const rng = new Rng(hashKey('offline', seed))
  Math.random = () => rng.next()

  const bars = []          // [{ bar, time, loopBeat, section, phase }]
  const sections = []      // [{ time, bar, label, type, transform, pass, energy }]
  let phase = 'stopped', partName = null
  try {
    engine.setStyle(style)
    engine.setChordProgression(o.progression)
    engine.setSkipIntro(o.countIn === false)
    if (generative) {
      engine.setArrangement(o.plan ?? null)
      engine.setSeed(seed)
      engine.setPlannedPasses(passes)
    }
    let loops = 0, lastLoopBeat = -1, stopRequested = false
    engine.onPhaseChange = p => { phase = p.phase; partName = p.partName }
    engine.onSectionChange = ({ section, pass }) => {
      const time = engine.clock.now
      sections.push({ time, bar: engine.clock._bar, label: section.label, type: section.type, transform: section.transform, pass, energy: section.energy, id: section.id })
    }
    engine.onBeat = ({ beat, bar, loopBeat, section, ending }) => {
      if (beat === 0) bars.push({ bar, time: engine.clock.now, loopBeat, phase, partName, section: section?.label ?? null, ending: !!ending })
      if (generative || loopBeat < 0) return
      if (lastLoopBeat >= 0 && loopBeat < lastLoopBeat) {
        loops++
        if (loops >= passes && !stopRequested) { stopRequested = true; engine.stop(false) }
      }
      lastLoopBeat = loopBeat
    }

    await engine.play()
    let guard = (o.maxBars ?? 2000) * engine._beatsPerBar
    while (engine.clock.tick() && guard-- > 0) { /* run */ }
    if (guard <= 0) engine.stop(true)
  } finally {
    Math.random = realRandom
  }

  const beats = engine.clock.beats
  const last = beats[beats.length - 1]
  const end = last ? last.time + last.dur : 0
  // a pending note-off must not cut a newer attack of the same pitch (mirrors the engine's guard)
  const events = engine.events.slice().sort((a, b) => a.on - b.on)
  const lastOn = new Map()
  for (const ev of events) {
    const key = ev.ch * 128 + ev.pitch
    const prev = lastOn.get(key)
    if (prev && prev.off > ev.on - 0.002) prev.off = Math.max(prev.on + 0.01, ev.on - 0.002)
    lastOn.set(key, ev)
  }
  for (const ev of events) if (ev.off > end + 2.5) ev.off = end + 2.5

  return {
    events, beats, bars, sections,
    tempo: style.tempo, beatsPerBar: engine._beatsPerBar, duration: end, generative,
  }
}
