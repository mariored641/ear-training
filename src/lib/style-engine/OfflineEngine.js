/**
 * OfflineEngine.js — run the app's real playback engine without a browser.
 *
 * OfflineEngine extends BackingTrackEngineCore (the exact class the app runs)
 * and replaces only the I/O: a clock that advances as fast as it is ticked and
 * a note sink that records events instead of sounding them. So a render is
 * what the app would play — same state machine, same window generation, same
 * scheduling arithmetic — for both Yamaha-derived and generative styles.
 */

import { BackingTrackEngineCore } from './BackingTrackEngineCore.js'

class OfflineClock {
  constructor() {
    this._tempo = 120
    this._beatsPerBar = 4
    this._running = false
    this._time = 0
    this._beat = 0
    this._bar = 0
    this.now = 0
    this.onBeforeBeat = null
    this.onScheduleBeat = null
    this.onBeat = null
    this.beats = []          // [{ time, dur, bar, beat }]
  }
  get tempo() { return this._tempo }
  get beatsPerBar() { return this._beatsPerBar }
  get isRunning() { return this._running }
  get beatDuration() { return 60 / this._tempo }
  setTempo(bpm) { this._tempo = Math.max(20, Math.min(600, bpm)) }   // same clamp as BackingTrackClock
  setTimeSignature(n) { this._beatsPerBar = Math.max(1, n) }
  start() { this._running = true; this._time = 0; this._beat = 0; this._bar = 0 }
  stop() { this._running = false }

  /** Advance one beat. Returns false once stopped. */
  tick() {
    if (!this._running) return false
    const beat = this._beat, bar = this._bar, audioTime = this._time
    this.now = audioTime
    this.onBeforeBeat?.({ beat, bar, audioTime })
    const bd = this.beatDuration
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

  _moveReleases(move) {
    for (const n of this.events) n.off = move(n.off, n.on)
  }
}
