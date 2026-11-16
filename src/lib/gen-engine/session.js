/**
 * session.js — plays a generative style through an arrangement, bar by bar.
 *
 *   const s = new GenSession({ style, progression, plan, seed, passes, tempo })
 *   s.countIn()   → one bar of stick clicks
 *   s.nextBar()   → { notes: { RHYTHM, BASS, CHORD1, CHORD2, PAD }, meta } … null when the song is over
 *   s.requestEnd()→ finish the current pass, then play the ending
 *
 * Notes are { pitch, velocity, position, duration } with position in beats
 * from the bar line — the same shape ChordEngine produces, so the playback
 * engine schedules them exactly like a Yamaha-style window.
 *
 * The session is the "arranger at work": for every bar it knows the section,
 * the phrase position, what comes next, and which transformation applies
 * (half-time, double-time, stop-time, breakdown, build, explode, pedal, hits,
 * drop, push, ending). Same seed + same inputs → identical output.
 */

import { rngFor, clamp, lerp } from './rng.js'
import { sameChord } from './theory.js'
import {
  barsFromProgression, normalizePlan, passOffset, endingChord, TYPE_ENERGY,
} from './arranger.js'
import {
  drumGroove, drumFill, drumCrash, drumBuild, drumHits, drumKeepTime, drumCountIn, drumEnding,
  stepBeat,
} from './drums.js'
import { genBass, bassHits, bassPump, bassEnding } from './bass.js'
import { genKeys, genGuitar, genPad, compHits, compEnding } from './comp.js'

export const PARTS = ['drums', 'bass', 'keys', 'guitar', 'pad']
export const PART_ACC = { drums: 'RHYTHM', bass: 'BASS', keys: 'CHORD1', guitar: 'CHORD2', pad: 'PAD' }
const VIRTUAL_DRUM_ROLES = ['time', 'perc']

const emptyNotes = () => ({ RHYTHM: [], BASS: [], CHORD1: [], CHORD2: [], PAD: [] })

/** Swing fractions for a style at a tempo. 'auto' relaxes toward even eighths as the tempo rises. */
export function swingFor(style, tempo) {
  const f = style.feel ?? {}
  let swing8 = 0.5
  if (f.swing === 'auto') swing8 = clamp(0.67 - Math.max(0, tempo - 120) * 0.0007, 0.57, 0.68)
  else if (typeof f.swing === 'number') swing8 = f.swing
  return { swing8, swing16: f.swing16 ?? 0.5 }
}

function segsOf(bar, bpb, offset = 0, scale = 1) {
  const out = []
  bar.chords.forEach((c, i) => {
    const start = c.start * scale + offset
    const end = (i + 1 < bar.chords.length ? bar.chords[i + 1].start : bpb) * scale + offset
    const last = out[out.length - 1]
    if (last && sameChord(last.chord, c.chord)) last.end = end
    else out.push({ chord: c.chord, start, end })
  })
  return out
}

function mergeSegs(segs) {
  const out = []
  for (const s of segs) {
    const last = out[out.length - 1]
    if (last && sameChord(last.chord, s.chord) && Math.abs(last.end - s.start) < 1e-6) last.end = s.end
    else out.push({ ...s })
  }
  return out
}

const defaultPhrase = bars => (bars % 4 === 0 ? 4 : bars % 3 === 0 && bars > 3 ? 3 : bars <= 4 ? bars : 4)

function parseBreakdown(spec) {
  if (spec instanceof Set) return spec
  if (Array.isArray(spec)) return new Set(spec)
  if (spec === 'no-drums') return new Set(['bass', 'keys', 'guitar', 'pad'])
  return new Set(String(spec).split('+').map(s => s.trim()).filter(Boolean))
}

export class GenSession {
  /**
   * @param {object} o
   * @param {object} o.style        generative style (kind: 'generative')
   * @param {Array}  o.progression  [{ symbol, beats }]
   * @param {object} [o.plan]       arrangement plan (see arranger.js); auto-suggested when missing
   * @param {number} [o.seed]
   * @param {number} [o.passes]     times through the form (0 = until requestEnd)
   * @param {number} [o.tempo]
   */
  constructor(o) {
    this.style = o.style
    this.bpb = o.beatsPerBar ?? (parseInt(o.style.timeSignature) || 4)
    this.seed = o.seed ?? 1
    this.tempo = o.tempo ?? o.style.tempo ?? 120
    this.bars = barsFromProgression(o.progression, this.bpb)
    this.plan = normalizePlan(o.plan, this.bars, this.style)
    this.totalPasses = o.passes ?? this.plan.passes ?? 0
    this.endChord = endingChord(this.bars)
    // occurrence index of each form position (2nd chorus, 3rd chorus…)
    const seen = new Map()
    this._occ = this.plan.form.map(({ si }) => { const n = seen.get(si) ?? 0; seen.set(si, n + 1); return n })
    // the section of each form position, with that occurrence's overrides applied
    this._formSecs = this.plan.form.map(({ si, over }) => {
      const base = this.plan.sections[si]
      return over ? { ...base, ...over, options: { ...base.options, ...(over.options ?? {}) }, id: base.id, startBar: base.startBar, bars: base.bars } : base
    })
    this.reset()
  }

  reset() {
    this.state = { bass: {}, keys: {}, guitar: {}, pad: {}, carry: new Map(), pushed: false, lastFill: 0, lastChord: null, lastActive: null, lastEnergy: 0.6 }
    this._instCache = new Map()
    this.endRequested = false
    this.t = 0
    this.phase = 'body'
    this.cursor = this._firstCursor(0)
  }

  setTempo(bpm) { this.tempo = bpm }

  /** Swap the chords while playing (same bar count) — practice-mode transposition. */
  setProgression(progression) {
    const bars = barsFromProgression(progression, this.bpb)
    if (bars.length !== this.bars.length) return false
    this.bars = bars
    this.endChord = endingChord(bars)
    return true
  }

  /** Finish the current pass, then play the ending. */
  requestEnd() { this.endRequested = true }

  get barsPerPass() {
    return this._formSecs.reduce((n, sec) => n + sec.bars, 0)
  }

  // ── cursor ────────────────────────────────────────────────────────────────

  _isFinal(pass) {
    return this.endRequested || (this.totalPasses > 0 && pass >= this.totalPasses - 1)
  }

  _included(fp, pass) {
    const type = this._formSecs[fp].type
    if (type === 'intro') return pass === 0
    if (type === 'outro') return this._isFinal(pass)
    return true
  }

  _firstCursor(pass) {
    for (let fp = 0; fp < this.plan.form.length; fp++) if (this._included(fp, pass)) return { pass, fp, barIn: 0 }
    return { pass, fp: 0, barIn: 0 }
  }

  _advance(cur) {
    const sec = this._formSecs[cur.fp]
    if (cur.barIn + 1 < sec.bars) return { ...cur, barIn: cur.barIn + 1 }
    for (let fp = cur.fp + 1; fp < this.plan.form.length; fp++) {
      if (this._included(fp, cur.pass)) return { pass: cur.pass, fp, barIn: 0 }
    }
    if (this._isFinal(cur.pass)) return null
    return this._firstCursor(cur.pass + 1)
  }

  _barOf(cur) {
    const sec = this._formSecs[cur.fp]
    return this.bars[sec.startBar + cur.barIn]
  }

  _endBar() {
    return { chords: [{ chord: this.endChord, start: 0 }] }
  }

  /** Resolved section instance (a section on a specific pass). */
  _inst(cur) {
    const key = `${cur.pass}:${cur.fp}`
    let inst = this._instCache.get(key)
    if (inst) return inst
    const style = this.style
    const sec = this._formSecs[cur.fp]
    const conf = style.sections?.[sec.type] ?? {}
    const allowed = style.arrange?.transforms
    let transform = sec.transform && sec.transform !== 'none' ? sec.transform : (conf.transform ?? 'none')
    if (allowed && transform !== 'none' && !allowed.includes(transform)) transform = 'none'
    const explicit = sec.energy != null
    let energy = sec.energy ?? conf.energy ?? TYPE_ENERGY[sec.type] ?? 0.55
    energy += passOffset(cur.pass, this.totalPasses) * (explicit ? 0.5 : 1)
    if (!explicit) energy += Math.min(0.12, this._occ[cur.fp] * 0.05)
    if (transform === 'explode') energy = Math.max(energy, 0.92)
    if (transform === 'breakdown') energy = Math.min(energy, conf.breakdownEnergy ?? 0.4)
    energy = clamp(energy, 0.05, 1)
    const opt = sec.options ?? {}
    let time = opt.time ?? conf.time ?? null
    if (transform === 'explode') time = opt.time ?? style.arrange?.explodeTime ?? time
    inst = {
      key, sec, conf, energy, transform, opt,
      type: sec.type, bars: sec.bars, pass: cur.pass, fp: cur.fp,
      phraseLen: sec.phraseLen ?? conf.phraseLen ?? style.arrange?.phraseLen ?? defaultPhrase(sec.bars),
      time, groove: opt.groove ?? conf.groove ?? null,
      tacet: new Set([...(conf.tacet ?? []), ...(opt.tacet ?? [])]),
      only: transform === 'breakdown'
        ? parseBreakdown(opt.breakdown ?? conf.breakdown ?? style.arrange?.breakdown ?? 'bass+drums')
        : null,
    }
    this._instCache.set(key, inst)
    return inst
  }

  _active(inst) {
    const active = {}
    for (const part of PARTS) {
      const cfg = this.style[part]
      let on = !!cfg && !inst.tacet.has(part)
      if (on && inst.opt.add?.includes(part)) { active[part] = true; continue }
      if (on && inst.only) on = inst.only.has(part)
      else if (on && part !== 'drums' && part !== 'bass') {
        const lay = inst.conf.layers?.[part]
        if (lay === false) on = false
        else if (lay !== true) on = inst.energy >= (cfg.minE ?? 0) && inst.energy <= (cfg.maxE ?? 1)
      }
      active[part] = on
    }
    return active
  }

  // ── context ───────────────────────────────────────────────────────────────

  _ctx(o) {
    const segs = o.segs, nextSegs = o.nextSegs, bpb = this.bpb
    const chordAt = pos => {
      if (pos < bpb) {
        for (let i = segs.length - 1; i >= 0; i--) if (pos >= segs[i].start - 1e-9) return segs[i].chord
        return segs[0].chord
      }
      for (let i = nextSegs.length - 1; i >= 0; i--) if (pos >= nextSegs[i].start - 1e-9) return nextSegs[i].chord
      return nextSegs[0]?.chord ?? segs[segs.length - 1].chord
    }
    return {
      style: this.style, seed: this.seed, bpb, state: this.state,
      t: o.t, tempo: o.tempo ?? this.tempo, feel: o.feel ?? swingFor(this.style, this.tempo),
      energy: o.energy, secEnergy: o.secEnergy,
      sec: o.sec, phrase: o.phrase, flags: o.flags, fill: o.fill ?? null,
      time: o.time, grooveName: o.grooveName,
      segs, nextSegs, chordAt,
      newChordAtStart: o.newChordAtStart, chordSpanBars: o.chordSpanBars ?? 1,
    }
  }

  _layers(ctx, active, drumOpts) {
    const out = emptyNotes()
    const st = this.state
    if (active.drums) out.RHYTHM = drumGroove(ctx, drumOpts)
    if (active.bass) out.BASS = genBass(ctx)
    else { st.bass.tied = null; st.bass.target = null }
    if (active.keys) out.CHORD1 = genKeys(ctx)
    else st.keys.anticipated = null
    if (active.guitar) out.CHORD2 = genGuitar(ctx)
    else st.guitar.anticipated = null
    if (active.pad) out.PAD = genPad(ctx)
    return out
  }

  // ── public: bars ──────────────────────────────────────────────────────────

  countIn() {
    return {
      notes: { ...emptyNotes(), RHYTHM: drumCountIn(this.bpb) },
      meta: { phase: 'intro', t: -1, tempoScale: new Array(this.bpb).fill(1), section: null, srcBar: -1 },
    }
  }

  nextBar() {
    if (this.phase === 'done') return null
    if (this.phase === 'ending') return this._endingBar()
    if (this.phase === 'ring') {
      this.phase = 'done'
      return {
        notes: emptyNotes(),
        meta: { phase: 'ending', t: this.t++, last: true, tempoScale: new Array(this.bpb).fill(this._ritFloor ?? 1), section: this._endingSection ?? { id: 'ending', type: 'ending', label: 'Ending', index: -1, barIn: 1, bars: 2, transform: 'none', energy: 0.5 }, srcBar: 0, pass: this._lastPass ?? 0, energy: 0, fill: 0, flags: {} },
      }
    }
    const cur = this.cursor
    const next = this._advance(cur)
    const next2 = next ? this._advance(next) : null
    const out = this._genBar(cur, next, next2)
    this.cursor = next
    this.t++
    this._lastPass = cur.pass
    if (!next) this.phase = this._endingType() === 'none' ? 'done' : 'ending'
    if (this.phase === 'done') out.meta.last = true
    return out
  }

  _endingType() {
    const e = this.plan.ending
    if (e && e !== 'auto') return e
    return this.style.ending?.type ?? 'hit'
  }

  // ── one bar ───────────────────────────────────────────────────────────────

  _genBar(cur, next, next2) {
    const style = this.style, bpb = this.bpb, st = this.state
    const inst = this._inst(cur)
    const nextInst = next ? this._inst(next) : null
    const barIn = cur.barIn
    const isLast = barIn === inst.bars - 1
    const bar = this._barOf(cur)
    const nextBar = next ? this._barOf(next) : this._endBar()
    const next2Bar = next2 ? this._barOf(next2) : (next ? this._endBar() : null)
    const T = inst.transform, opt = inst.opt
    const rng = rngFor(this.seed, 'arr', this.t)
    const feel = swingFor(style, this.tempo)
    const arr = style.arrange ?? {}

    const len = inst.phraseLen, bi = barIn % len
    const phrase = { barIn: bi, len, isEnd: bi === len - 1 || isLast, isMid: len >= 4 && bi === len / 2 - 1 && !isLast }

    let active = this._active(inst)
    const flags = { pushedIn: st.pushed, halftime: T === 'halftime', doubletime: T === 'doubletime', explode: T === 'explode' }
    st.pushed = false
    let energy = inst.energy

    // pedal point
    if (T === 'pedal') {
      const first = this.bars[inst.sec.startBar].chords[0].chord
      const p = opt.pedal
      flags.pedal = typeof p === 'number' ? ((p % 12) + 12) % 12 : p === 'V' ? (first.root + 7) % 12 : first.root
    }

    // build: the whole section, or its last N bars
    const buildN = T === 'build' ? inst.bars : Math.min(inst.bars, inst.sec.buildBars ?? inst.conf.buildBars ?? 0)
    if (buildN > 0 && barIn >= inst.bars - buildN) {
      const i = barIn - (inst.bars - buildN)
      flags.build = { i, n: buildN, progress: i / buildN }
      const target = Math.min(1, Math.max(inst.energy + 0.25, nextInst?.energy ?? 0.9))
      energy = lerp(inst.energy, target, (i + 1) / buildN)
      // a build brings the whole band back, even out of a breakdown
      if (inst.only) active = this._active({ ...inst, only: null })
    }

    // transition out of this bar
    const endingType = this._endingType()
    let fillSize = 0
    const fillPref = inst.sec.fill ?? 'auto'
    if (isLast) {
      if (fillPref !== 'auto') fillSize = { none: 0, small: 1, medium: 2, big: 3 }[fillPref] ?? 0
      else if (!nextInst) fillSize = endingType === 'rit' ? 1 : endingType === 'none' ? 2 : 3
      else {
        const dE = nextInst.energy - inst.energy
        fillSize = dE >= 0.15 ? 3 : dE >= -0.05 ? 2 : (rng.chance(0.5) ? 1 : 0)
        if (nextInst.transform === 'breakdown' || nextInst.energy < 0.4) fillSize = Math.min(fillSize, 1)
        if (inst.energy < 0.3) fillSize = Math.min(fillSize, 1)
        if (nextInst.sec === inst.sec && inst.bars <= 4) fillSize = rng.chance(0.45) ? 1 : 0
      }
    } else if (phrase.isEnd && fillPref !== 'none') {
      if (rng.chance(arr.fillChance ?? (0.2 + 0.5 * energy))) fillSize = 1
    }
    if ((T === 'stoptime' || T === 'breakdown' || T === 'hits') && !isLast) fillSize = 0
    if (flags.build) fillSize = 0
    if (isLast && inst.sec.drop && nextInst) { flags.dropFrom = bpb - 1; fillSize = 0 }
    if (isLast && inst.sec.push && nextInst) { flags.push = true; fillSize = Math.min(fillSize, 2) }
    if (!active.drums) fillSize = 0

    const crashMinE = arr.crashMinE ?? 0.6
    let crash = false
    if (active.drums && !flags.pushedIn && T !== 'breakdown' && T !== 'stoptime' && T !== 'hits') {
      if (barIn === 0) crash = st.lastFill >= 2 || energy >= crashMinE || T === 'explode'
      else if (bi === 0) crash = T === 'explode' || (st.lastFill >= 1 && energy >= crashMinE && rng.chance(0.5))
    }

    const tempoScale = new Array(bpb).fill(1)
    if (!next && endingType === 'rit') {
      for (let b = 0; b < bpb; b++) tempoScale[b] = lerp(1, 0.72, Math.pow(b / Math.max(1, bpb - 1), 1.3))
      this._ritFloor = 0.7
    } else if (!next) this._ritFloor = 1

    const segs = segsOf(bar, bpb)
    const nextSegs = segsOf(nextBar, bpb, bpb)
    const single = segs.length === 1
    const ctx = this._ctx({
      t: this.t, segs, nextSegs, energy, secEnergy: inst.energy, feel,
      sec: { key: inst.key, type: inst.type, barIn, bars: inst.bars, isLast },
      phrase, flags, fill: fillSize ? { size: fillSize } : null,
      time: inst.time, grooveName: inst.groove,
      newChordAtStart: this.t === 0 || barIn === 0 || !sameChord(st.lastChord, segs[0].chord),
      chordSpanBars: single && ((nextSegs.length === 1 && sameChord(nextSegs[0].chord, segs[0].chord)) || sameChord(st.lastChord, segs[0].chord)) ? 2 : 1,
    })

    // ── base layers ──
    let notes
    const isHits = T === 'stoptime' || T === 'hits'
    if (isHits) {
      notes = emptyNotes()
      let positions
      if (T === 'stoptime') positions = opt.hitBeats ?? arr.stopHits ?? [0]
      else {
        const pat = opt.hitPattern ?? arr.hits?.[0] ?? 'x..x..x.'
        positions = []
        for (let i = 0; i < pat.length; i++) if (pat[i] !== '.' && pat[i] !== '-') positions.push(stepBeat(i, pat.length, bpb, feel))
      }
      const every = T === 'stoptime' ? (opt.every ?? arr.stopEvery ?? 1) : 1
      if (barIn % every === 0) {
        const dur = T === 'stoptime' ? 0.3 : 0.24
        if (active.drums) notes.RHYTHM = drumHits(ctx, positions, { crashFirst: barIn === 0 })
        if (active.bass) notes.BASS = bassHits(ctx, positions, dur)
        if (active.keys) notes.CHORD1 = compHits(ctx, 'keys', positions, dur)
        if (active.guitar) notes.CHORD2 = compHits(ctx, 'guitar', positions, dur)
      }
      if (T === 'stoptime' && active.drums && (opt.keepTime ?? arr.stopKeepTime ?? true)) {
        notes.RHYTHM.push(...drumKeepTime(ctx))
      }
      flags.hitPositions = positions
    } else if (flags.halftime) {
      notes = this._halfTime(ctx, active, cur, inst, bar, nextBar, next2Bar)
    } else if (flags.doubletime) {
      notes = this._doubleTime(ctx, active, bar, nextBar)
    } else {
      notes = this._layers(ctx, active)
    }

    // ── overlays (always in real time) ──
    if (flags.build && active.drums && arr.buildRoll !== false) {
      notes.RHYTHM = notes.RHYTHM.filter(n => !['kick', 'backbeat', 'ghost'].includes(n.role))
      notes.RHYTHM.push(...drumBuild(ctx, flags.build.i, flags.build.n))
      if (active.bass && style.bass.buildPump) notes.BASS = bassPump(ctx, flags.build.progress)
    }
    if (fillSize) {
      const f = drumFill(ctx, fillSize)
      notes.RHYTHM = notes.RHYTHM.filter(n => n.position < f.start - 0.02 || (f.keepTime && n.role === 'time'))
      notes.RHYTHM.push(...f.notes)
    }
    if (crash) {
      notes.RHYTHM = notes.RHYTHM.filter(n => !(n.role === 'time' && n.position < 0.08))
      notes.RHYTHM.push(...drumCrash(ctx, 0, style.drums.crashLevel ?? 1))
    }
    if (flags.pushedIn) {
      // the band already landed an eighth early
      notes.BASS = notes.BASS.filter(n => n.position > 0.3)
    }
    if (flags.dropFrom != null) this._cutFrom(notes, flags.dropFrom)
    if (flags.push) {
      const at = bpb - 1 + feel.swing8
      this._cutFrom(notes, at)
      if (active.drums) notes.RHYTHM.push(...drumCrash(ctx, at, style.drums.crashLevel ?? 1))
      const hold = (bpb - at) + 0.85   // tied over the bar line, released before beat 2
      if (active.bass) notes.BASS.push(...bassHits(ctx, [at], hold))
      if (active.keys) notes.CHORD1.push(...compHits(ctx, 'keys', [at], hold))
      if (active.guitar) notes.CHORD2.push(...compHits(ctx, 'guitar', [at], hold))
      st.pushed = true
    }

    for (const acc of Object.keys(notes)) {
      for (const n of notes[acc]) if (n.position < 0) n.position = 0
      notes[acc].sort((a, b) => a.position - b.position)
      // one stroke per drum / key at a time: of two simultaneous hits keep the louder
      const kept = []
      const lastAt = new Map()
      for (const n of notes[acc]) {
        const prev = lastAt.get(n.pitch)
        if (prev && n.position - prev.position < 0.04) {
          if (n.velocity > prev.velocity) { prev.velocity = n.velocity; if (n.fill) prev.fill = true }
          prev.duration = Math.max(prev.duration, n.duration)
          continue
        }
        lastAt.set(n.pitch, n)
        kept.push(n)
      }
      notes[acc] = kept
    }

    st.lastFill = flags.build && isLast ? 3 : fillSize
    st.lastChord = segs[segs.length - 1].chord
    st.lastActive = active
    st.lastEnergy = energy

    return {
      notes,
      meta: {
        phase: fillSize >= 2 ? 'fill' : 'main',
        t: this.t, pass: cur.pass,
        srcBar: inst.sec.startBar + barIn,
        section: {
          id: inst.sec.id, type: inst.type, label: inst.sec.label, index: cur.fp,
          barIn, bars: inst.bars, transform: T, energy: inst.energy,
        },
        phrase, energy, fill: fillSize, crash, tempoScale,
        flags: {
          halftime: flags.halftime, doubletime: flags.doubletime, build: flags.build ?? null,
          drop: flags.dropFrom ?? null, push: !!flags.push, pedal: flags.pedal ?? null,
          hitPositions: flags.hitPositions ?? null,
        },
        active,
      },
    }
  }

  _cutFrom(notes, at) {
    for (const acc of Object.keys(notes)) {
      notes[acc] = notes[acc].filter(n => n.position < at - 0.03)
      for (const n of notes[acc]) if (n.position + n.duration > at) n.duration = Math.max(0.05, at - n.position)
    }
  }

  // ── virtual-tempo frames ──────────────────────────────────────────────────

  /**
   * Half-time: two real bars are generated as one bar at half tempo (so the
   * backbeat lands on beat 3 and everything breathes), then stretched ×2.
   * Chords still change at their real times. Cymbal/percussion lanes keep
   * running in real time.
   */
  _halfTime(ctx, active, cur, inst, bar, nextBar, next2Bar) {
    const bpb = this.bpb, st = this.state
    let out
    const carried = st.carry.get(this.t)
    if (carried) {
      st.carry.delete(this.t)
      out = carried
    } else if (cur.barIn + 1 < inst.bars) {
      const segs = mergeSegs([...segsOf(bar, bpb, 0, 0.5), ...segsOf(nextBar, bpb, bpb / 2, 0.5)])
      const nextSegs = next2Bar ? segsOf(next2Bar, bpb, bpb, 0.5) : [{ chord: segs[segs.length - 1].chord, start: bpb, end: bpb * 1.5 }]
      const vLen = Math.max(1, Math.round(ctx.phrase.len / 2))
      const vBarIn = Math.floor(cur.barIn / 2)
      const v = this._ctx({
        t: ctx.t, segs, nextSegs, energy: ctx.energy, secEnergy: ctx.secEnergy, feel: ctx.feel,
        tempo: this.tempo / 2,
        sec: { ...ctx.sec, barIn: vBarIn, bars: Math.ceil(inst.bars / 2), isLast: cur.barIn + 2 >= inst.bars },
        phrase: { barIn: vBarIn % vLen, len: vLen, isEnd: vBarIn % vLen === vLen - 1 || cur.barIn + 2 >= inst.bars, isMid: false },
        flags: ctx.flags, fill: null, time: ctx.time, grooveName: ctx.grooveName,
        newChordAtStart: ctx.newChordAtStart, chordSpanBars: ctx.chordSpanBars,
      })
      const all = this._layers(v, active, { except: VIRTUAL_DRUM_ROLES })
      out = emptyNotes()
      const later = emptyNotes()
      for (const acc of Object.keys(all)) {
        for (const n of all[acc]) {
          const p = n.position * 2
          const late = p >= bpb - 0.06
          const nn = { ...n, position: late ? Math.max(0, p - bpb) : p, duration: acc === "RHYTHM" ? n.duration : n.duration * 2 }
          ;(late ? later : out)[acc].push(nn)
        }
      }
      st.carry.set(this.t + 1, later)
    } else {
      out = this._layers(ctx, active, { except: VIRTUAL_DRUM_ROLES })
    }
    if (active.drums) out.RHYTHM.push(...drumGroove(ctx, { only: VIRTUAL_DRUM_ROLES }))
    return out
  }

  /**
   * Double-time feel: each real bar is generated as two bars at double tempo
   * and compressed ×½ — the rhythm section runs twice as fast under the same
   * harmonic rhythm.
   */
  _doubleTime(ctx, active, bar, nextBar) {
    const bpb = this.bpb, h = bpb / 2
    const out = emptyNotes()
    const real = segsOf(bar, bpb)
    const nextReal = segsOf(nextBar, bpb, bpb)
    const slice = (segs, from, to) => segs
      .filter(s => s.end > from + 1e-9 && s.start < to - 1e-9)
      .map(s => ({ chord: s.chord, start: (Math.max(s.start, from) - from) * 2, end: (Math.min(s.end, to) - from) * 2 }))
    const feel = swingFor(this.style, this.tempo * 2)
    for (let k = 0; k < 2; k++) {
      const segs = slice(real, k * h, (k + 1) * h)
      const nextSegs = (k === 0 ? slice(real, h, bpb) : slice(nextReal, bpb, bpb + h))
        .map(s => ({ ...s, start: s.start + bpb, end: s.end + bpb }))
      const vBarIn = ctx.sec.barIn * 2 + k
      const vLen = ctx.phrase.len * 2
      const v = this._ctx({
        t: `${ctx.t}.${k}`, segs, nextSegs, energy: ctx.energy, secEnergy: ctx.secEnergy, feel,
        tempo: this.tempo * 2,
        sec: { ...ctx.sec, barIn: vBarIn, bars: ctx.sec.bars * 2, isLast: ctx.sec.isLast && k === 1 },
        phrase: { barIn: vBarIn % vLen, len: vLen, isEnd: ctx.phrase.isEnd && k === 1, isMid: false },
        flags: ctx.flags, fill: null, time: ctx.time, grooveName: ctx.grooveName,
        newChordAtStart: k === 0 ? ctx.newChordAtStart : !sameChord(real[0].chord, segs[0].chord),
        chordSpanBars: 2,
      })
      const part = this._layers(v, active)
      for (const acc of Object.keys(part)) {
        for (const n of part[acc]) {
          out[acc].push({ ...n, position: n.position * 0.5 + k * h, duration: acc === 'RHYTHM' ? n.duration : n.duration * 0.5 })
        }
      }
    }
    return out
  }

  // ── ending ────────────────────────────────────────────────────────────────

  _endingBar() {
    this.phase = 'ring'
    const bpb = this.bpb, st = this.state
    const segs = [{ chord: this.endChord, start: 0, end: bpb }]
    const energy = Math.max(0.55, st.lastEnergy ?? 0.6)
    const ctx = this._ctx({
      t: this.t, segs, nextSegs: [{ chord: this.endChord, start: bpb, end: bpb * 2 }],
      energy, secEnergy: energy,
      sec: { key: 'ending', type: 'ending', barIn: 0, bars: 1, isLast: true },
      phrase: { barIn: 0, len: 1, isEnd: true, isMid: false },
      flags: {}, newChordAtStart: true,
    })
    const active = st.lastActive ?? { drums: !!this.style.drums, bass: !!this.style.bass, keys: !!this.style.keys, guitar: !!this.style.guitar, pad: false }
    const hold = bpb + 3
    const notes = emptyNotes()
    if (this.style.drums) notes.RHYTHM = drumEnding(ctx)
    if (this.style.bass) notes.BASS = bassEnding(ctx, hold)
    if (this.style.keys && (active.keys || !active.guitar)) notes.CHORD1 = compEnding(ctx, 'keys', hold)
    if (this.style.guitar && active.guitar) notes.CHORD2 = compEnding(ctx, 'guitar', hold)
    if (this.style.pad && active.pad) notes.PAD = genPad(ctx).map(n => ({ ...n, duration: hold }))
    const scale = this._ritFloor ?? 1
    this._endingSection = { id: 'ending', type: 'ending', label: 'Ending', index: -1, barIn: 0, bars: 2, transform: 'none', energy }
    return {
      notes,
      meta: {
        phase: 'ending', t: this.t++, pass: this._lastPass ?? 0, srcBar: 0,
        section: this._endingSection,
        energy, fill: 0, tempoScale: new Array(bpb).fill(scale), flags: {}, active,
      },
    }
  }

  // ── description (UI, listening index) ─────────────────────────────────────

  /** Section instances in playing order for `passes` passes (no notes generated). */
  timeline(passes = Math.max(1, this.totalPasses || 1)) {
    const saved = { total: this.totalPasses, end: this.endRequested }
    this.totalPasses = passes
    this.endRequested = false
    const out = []
    let cur = this._firstCursor(0)
    let t = 0
    while (cur) {
      const inst = this._inst(cur)
      out.push({ startBar: t, bars: inst.bars, pass: cur.pass, type: inst.type, label: inst.sec.label, transform: inst.transform, energy: inst.energy, srcStart: inst.sec.startBar })
      t += inst.bars
      cur = this._advance({ ...cur, barIn: inst.bars - 1 })
    }
    this.totalPasses = saved.total
    this.endRequested = saved.end
    this._instCache.clear()
    return out
  }
}

/** AccTypes a generative style can produce (drives the mixer and preset loading). */
export function usedAccTypes(style) {
  return PARTS.filter(p => !!style[p]).map(p => PART_ACC[p])
}
