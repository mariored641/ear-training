/**
 * PhraseTrader.js — keeps the improviser in time with the running backing track.
 *
 * It only reads the transport (getTransportPosition) and plays on its own free channels, so the
 * band engine does not know it exists. Turns are counted in beats from the start of the tune:
 * the improviser takes `bars` bars, the student the next `bars`, and so on across the form.
 *
 * io: { now, noteOn(ch,midi,vel), noteOff(ch,midi), bend(ch,semis,range), bendRange(ch,semis) }
 */
import { PhraseSession } from './session.js'
import { perform, BEND_RANGE, VOICES } from './perform.js'

export const LEAD_CHANNELS = [13, 14, 15].slice(0, VOICES)
const TICK_MS = 12
const LOOKAHEAD_SEC = 0.1

export class PhraseTrader {
  constructor({ getTransportPosition, io, onChange = () => {}, compose = null }) {
    this.getPos = getTransportPosition
    this.io = io
    this.onChange = onChange
    this.makeSession = compose ?? ((settings, seed) => new PhraseSession(settings, seed))
    this.settings = null
    this.session = null
    this.timer = null
    this.timeouts = new Set()
    this.sounding = new Set()
    this.reset()
  }

  reset() {
    this.abs = null            // beats since the tune started (null = not in the tune yet)
    this.lastLoopBeat = null
    this.prepared = null       // { start, phrase, events, next }
    this.writing = null        // { start, steps }: the next phrase, one draft per tick
    this.current = null        // what the screen shows: { start, phrase }
  }

  /** settings: PhraseSession input + { bars, swing, mode: 'trade' | 'echo' }. Safe to call at any time. */
  set(settings) {
    this.settings = settings
    const input = { ...settings, echo: settings.mode === 'echo' }
    if (this.session) this.session.set(input)
    else this.session = this.makeSession(input, (Date.now() % 2147483647) || 1)
    if (this.prepared && !this.prepared.started) this.prepared = null      // write it again for the new settings
    this.writing = null
  }

  start() {
    if (this.timer) return
    for (const ch of LEAD_CHANNELS) this.io.bendRange(ch, BEND_RANGE)
    this.timer = setInterval(() => this.tick(), TICK_MS)
  }

  stop() {
    clearInterval(this.timer)
    this.timer = null
    this.silence()
    this.reset()
    this.onChange(null)
  }

  silence() {
    for (const id of this.timeouts) clearTimeout(id)
    this.timeouts.clear()
    for (const key of this.sounding) { const [ch, midi] = key.split(':').map(Number); this.io.noteOff(ch, midi) }
    this.sounding.clear()
    for (const ch of LEAD_CHANNELS) this.io.bend(ch, 0, BEND_RANGE)
  }

  get formBeats() { return this.settings.chords.reduce((a, c) => a + c.beats, 0) }
  get turnBeats() { return this.settings.bars * this.settings.beatsPerBar }

  /** Where we are, for the screen. null when the tune is not running. */
  view() {
    if (this.abs === null || !this.settings) return null
    const turn = this.turnBeats, period = turn * 2
    const inPeriod = ((this.abs % period) + period) % period
    const who = inPeriod < turn ? 'app' : 'you'
    const beat = this.current ? this.abs - this.current.start : 0
    let active = -1
    if (who === 'app') this.current?.phrase.notes.forEach((n, i) => { if (beat >= this.current.at[i] - 0.02 && beat < this.current.at[i] + n.d / 12) active = i })
    return { who, beat: inPeriod % turn, turnBeats: turn, left: turn - (inPeriod % turn), phrase: this.current?.phrase ?? null, active }
  }

  tick() {
    const pos = this.getPos()
    if (!pos?.playing || !pos.inProgression || pos.phase === 'ending') {
      if (this.abs !== null) { this.silence(); this.reset(); this.onChange(null) }
      else if (pos?.playing && !this.prepared) this.write(0, false)           // count-in: have the first line ready
      return
    }
    const total = this.formBeats
    if (this.abs === null) this.abs = pos.loopBeat
    else {
      let step = (((pos.loopBeat - this.lastLoopBeat) % total) + total) % total
      if (step > total - 1) step -= total                                      // the clock may step back a hair
      if (step > 2) { this.abs = Math.round(this.abs) ; step = 0 }             // the arrangement jumped in the chart
      this.abs = Math.max(this.abs, this.abs + step)
    }
    this.lastLoopBeat = pos.loopBeat

    const period = this.turnBeats * 2
    const spb = pos.secondsPerBeat
    if (!this.prepared) {
      const k = Math.ceil((this.abs - 0.25) / period)
      const start = Math.max(0, k) * period
      this.write(start, this.abs > start - 0.4 / spb)                          // almost time: finish it now
    }
    const p = this.prepared
    if (!p) return
    const ahead = LOOKAHEAD_SEC / spb
    if (!p.started && this.abs >= p.start - 0.02) {
      p.started = true
      this.current = { start: p.start, phrase: p.phrase, at: p.at }
      this.onChange(p.phrase)
    }
    while (p.next < p.events.length && p.start + p.events[p.next].at <= this.abs + ahead) {
      this.emit(p.events[p.next], Math.max(0, (p.start + p.events[p.next].at - this.abs) * spb * 1000))
      p.next++
    }
    // The student's turn is when the next line gets written.
    if (p.next >= p.events.length && this.abs >= p.start + this.turnBeats + 0.5) this.prepared = null
  }

  /** One more draft of the phrase that starts at `start` (all of them when `finish`). */
  write(start, finish) {
    if (this.writing?.start !== start) this.writing = { start, steps: this.session.nextSteps({ fromBeat: start % this.formBeats, beats: this.turnBeats }) }
    let step
    do step = this.writing.steps.next(); while (finish && !step.done)
    if (!step.done) return
    this.writing = null
    if (step.value) this.ready(start, step.value)
  }

  ready(start, phrase) {
    const { tempo, swing } = this.settings
    const events = perform(phrase.notes, { tempo, swing, seed: phrase.turn + 1 })
    this.prepared = { start, phrase, events, at: phrase.notes.map(n => n.t / 12), next: 0, started: false }
  }

  emit(e, delay) {
    const id = setTimeout(() => {
      this.timeouts.delete(id)
      const ch = LEAD_CHANNELS[e.voice]
      if (e.type === 'bend') this.io.bend(ch, e.semis, BEND_RANGE)
      else if (e.type === 'on') { this.sounding.add(`${ch}:${e.midi}`); this.io.noteOn(ch, e.midi, e.vel) }
      else { this.sounding.delete(`${ch}:${e.midi}`); this.io.noteOff(ch, e.midi) }
    }, delay)
    this.timeouts.add(id)
  }
}
