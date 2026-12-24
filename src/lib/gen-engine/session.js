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
  barsFromProgression, normalizePlan, passOffset, endingChord, turnaroundBar, TYPE_ENERGY,
} from './arranger.js'
import {
  drumGroove, drumFill, drumCrash, drumBuild, drumHits, drumKeepTime, drumCountIn, drumEnding,
  stepBeat,
} from './drums.js'
import { genBass, bassHits, bassPump, bassEnding, bassHalfTime } from './bass.js'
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

/** Played intro per style family, when the plan asks for one and has no intro section. */
const FAMILY_INTRO = {
  jazz: { bars: 4, from: 'last' },                                   // the last four bars set up the top
  latin: { bars: 4, from: 'first', only: ['guitar', 'bass'] },       // the guitar states the groove alone
  blues: { bars: 4, from: 'vamp', only: ['drums', 'bass', 'guitar'], stagger: true },
  rock: { bars: 4, from: 'first', only: ['keys', 'guitar'] },
  country: { bars: 4, from: 'last' },
}

/**
 * Half-time drums are generated at half tempo on a straight grid and stretched
 * ×2; this puts each stretched hit back on the real feel's eighth-note grid
 * (so a stretched 16th lands on the real swung "and", never between the grid).
 */
export function regridHalfTime(p, swing8) {
  const beat = Math.floor(p + 1e-6)
  const f = p - beat
  let ideal = 0
  for (const x of [0, 1 / 3, 0.5, 2 / 3, 1]) if (Math.abs(f - x) < Math.abs(f - ideal)) ideal = x
  const mapped = ideal === 0 ? 0 : ideal === 1 ? 1 : swing8
  return beat + mapped + (f - ideal)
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
    // a played intro in front of the form (plan.intro / style.intro.auto)
    this._fpOffset = 0
    const intro = this._autoIntro()
    if (intro) { this._formSecs.unshift(intro); this._occ.unshift(0); this._fpOffset = 1 }
    // the peak of the song: the last occurrence of its biggest section
    const baseE = sec => (sec.transform === 'explode' ? 1 : (sec.energy ?? this.style.sections?.[sec.type]?.energy ?? TYPE_ENERGY[sec.type] ?? 0.55))
    this._peakFp = -1
    let peakE = -1
    const body = []
    this._formSecs.forEach((sec, fp) => {
      if (sec.type === 'intro' || sec.type === 'outro') return
      body.push(sec)
      if (['breakdown', 'stoptime', 'hits', 'pedal'].includes(sec.transform)) return
      if (baseE(sec) >= peakE - 1e-9) { peakE = baseE(sec); this._peakFp = fp }
    })
    if (body.length < 2 || body.every(sec => baseE(sec) >= peakE - 1e-9)) this._peakFp = -1
    this.reset()
  }

  reset() {
    this.state = { bass: {}, keys: {}, guitar: {}, pad: {}, carry: new Map(), pushed: false, lastFill: 0, lastChord: null, lastActive: null, lastEnergy: 0.6 }
    this._instCache = new Map()
    this.endRequested = false
    this.t = 0
    this._endIdx = 0
    this._endPlan = null
    this._bar = null                // cursor of the bar that is playing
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
    if (!this._endIdx) this._endPlan = null       // its turnaround belongs to the old chords
    return true
  }

  /** Finish the current pass, then play the ending. */
  requestEnd() {
    this.endRequested = true
    this._follow()
  }

  /** Decide what comes after the bar that is playing: the next one, or the ending. Asked again when the plan changes before the ending. */
  _follow() {
    if (!this._bar || this._endIdx) return          // nothing played yet, or the ending has begun
    this.cursor = this._advance(this._bar)
    this.phase = this.cursor ? 'body' : this._endingType() === 'none' ? 'done' : 'ending'
  }

  /** Another number of passes. The one that is playing is always finished. */
  setPasses(n) {
    this.totalPasses = n
    this._follow()
  }

  /** Number of the round that the next bar opens, or null (first round, middle of a round, ending). */
  nextPass() {
    const c = this.cursor
    return this.phase === 'body' && c && c.pass > (this._lastPass ?? 0) ? c.pass : null
  }

  /** Synthetic intro section, or null. */
  _autoIntro() {
    const want = this.plan.intro
    const cfgStyle = this.style.intro ?? {}
    if (want === 'none' || want === false) return null
    if (want == null && cfgStyle.auto !== true) return null
    if (this._formSecs.some(sec => sec.type === 'intro')) return null
    const N = this.bars.length
    const cfg = {
      ...(FAMILY_INTRO[this.style.category] ?? { bars: 4, from: 'first' }),
      ...cfgStyle,
      ...(typeof want === 'object' ? want : {}),
    }
    if (typeof want === 'number') cfg.bars = want
    const bars = clamp(Math.round(cfg.bars ?? 4), 1, Math.max(1, N))
    const from = cfg.from === 'last' ? 'last' : cfg.from === 'vamp' ? 'vamp' : 'first'
    const srcBars = []
    for (let i = 0; i < bars; i++) srcBars.push(from === 'last' ? N - bars + i : from === 'vamp' ? 0 : i)
    let only = Array.isArray(cfg.only) ? cfg.only.filter(p => !!this.style[p]) : null
    if (only && !only.length) only = null
    return {
      id: 'auto-intro', type: 'intro', label: 'Intro', startBar: srcBars[0], bars, srcBars,
      transform: 'none', options: {}, auto: true, synthetic: true,
      energy: cfg.energy, only, stagger: !!cfg.stagger && !!only,
    }
  }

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
    for (let fp = 0; fp < this._formSecs.length; fp++) if (this._included(fp, pass)) return { pass, fp, barIn: 0 }
    return { pass, fp: 0, barIn: 0 }
  }

  _advance(cur) {
    const sec = this._formSecs[cur.fp]
    if (cur.barIn + 1 < sec.bars) return { ...cur, barIn: cur.barIn + 1 }
    for (let fp = cur.fp + 1; fp < this._formSecs.length; fp++) {
      if (this._included(fp, cur.pass)) return { pass: cur.pass, fp, barIn: 0 }
    }
    if (this._isFinal(cur.pass)) return null
    return this._firstCursor(cur.pass + 1)
  }

  _barOf(cur) {
    const sec = this._formSecs[cur.fp]
    return this.bars[sec.srcBars ? sec.srcBars[cur.barIn] : sec.startBar + cur.barIn]
  }

  _endBar() {
    return { chords: [{ chord: this.endChord, start: 0 }] }
  }

  /**
   * The bars of the ending, in order: [{ kind, bar }].
   *   hit  → the final band hit                      (pop, funk, bossa)
   *   rit  → the last bar slows down, soft fermata   (ballads)
   *   tag  → a ii–V turnaround bar, then the final chord with a cymbal roll (jazz);
   *          the turnaround is skipped when the chart already ends on its dominant
   */
  _ending() {
    if (this._endPlan) return this._endPlan
    const type = this._endingType()
    const out = []
    if (type === 'tag') {
      const lastBar = this.bars[this.bars.length - 1]
      const lastChord = lastBar.chords[lastBar.chords.length - 1].chord
      const turn = turnaroundBar(this.bars, this.bpb)
      if (lastChord.root !== turn.chords[1].chord.root) out.push({ kind: 'turn', bar: turn })
      out.push({ kind: 'roll', bar: this._endBar() })
    } else if (type === 'rit') out.push({ kind: 'soft', bar: this._endBar() })
    else if (type !== 'none') out.push({ kind: 'hit', bar: this._endBar() })
    this._endPlan = out
    return out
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
    // the last time the biggest section comes round is the peak of the song
    const peak = cur.fp === this._peakFp && this._isFinal(cur.pass) && transform !== 'breakdown'
    if (peak && !explicit) energy += 0.08
    if (sec.synthetic && sec.energy == null) energy = conf.energy ?? TYPE_ENERGY.intro
    if (transform === 'explode') energy = Math.max(energy, 0.92)
    if (transform === 'breakdown') energy = Math.min(energy, conf.breakdownEnergy ?? 0.4)
    energy = clamp(energy, 0.05, 1)
    const opt = sec.options ?? {}
    let time = opt.time ?? conf.time ?? null
    if (transform === 'explode') time = opt.time ?? style.arrange?.explodeTime ?? time
    inst = {
      key, sec, conf, energy, transform, opt, peak,
      type: sec.type, bars: sec.bars, pass: cur.pass, fp: cur.fp,
      phraseLen: sec.phraseLen ?? conf.phraseLen ?? style.arrange?.phraseLen ?? defaultPhrase(sec.bars),
      time, groove: opt.groove ?? conf.groove ?? null,
      tacet: new Set(sec.only ? [] : [...(conf.tacet ?? []), ...(opt.tacet ?? [])]),
      only: sec.only ? new Set(sec.only) : transform === 'breakdown'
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
        else if (inst.transform === 'explode' && (cfg.maxE ?? 1) >= 0.9) on = true   // everything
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
        meta: { phase: 'ending', t: this.t++, last: true, tempoScale: new Array(this.bpb).fill(this._ritFloor ?? 1), section: this._endingSection ? { ...this._endingSection, barIn: this._endingSection.bars - 1 } : { id: 'ending', type: 'ending', label: 'Ending', index: -1, barIn: 1, bars: 2, transform: 'none', energy: 0.5 }, srcBar: 0, pass: this._lastPass ?? 0, energy: 0, fill: 0, flags: {} },
      }
    }
    const cur = this.cursor
    const next = this._advance(cur)
    const next2 = next ? this._advance(next) : null
    const out = this._genBar(cur, next, next2)
    this.t++
    this._lastPass = cur.pass
    this._bar = cur
    this._follow()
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
    const endBars = this._ending().map(e => e.bar)
    if (!endBars.length) endBars.push(this._endBar())
    const nextBar = next ? this._barOf(next) : endBars[0]
    const next2Bar = next2 ? this._barOf(next2) : (next ? endBars[0] : (endBars[1] ?? null))
    const T = inst.transform, opt = inst.opt
    const rng = rngFor(this.seed, 'arr', this.t)
    const feel = swingFor(style, this.tempo)
    const arr = style.arrange ?? {}

    const len = inst.phraseLen, bi = barIn % len
    const phrase = { barIn: bi, len, isEnd: bi === len - 1 || isLast, isMid: len >= 4 && bi === len / 2 - 1 && !isLast }

    let active = this._active(inst)
    if (inst.sec.stagger) {
      // the band enters one by one
      const order = inst.sec.only
      order.forEach((part, i) => { if (barIn < Math.floor((i * inst.bars) / order.length)) active = { ...active, [part]: false } })
    }
    const flags = { pushedIn: st.pushed, halftime: T === 'halftime', doubletime: T === 'doubletime', explode: T === 'explode' }
    if (flags.halftime) flags.htBar = barIn % 2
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
    let secEnergy = inst.energy
    if (buildN > 0 && barIn >= inst.bars - buildN) {
      const i = barIn - (inst.bars - buildN)
      flags.build = { i, n: buildN, progress: i / buildN, roll: arr.buildRoll !== false }
      const target = Math.min(1, Math.max(inst.energy + 0.25, nextInst?.energy ?? 0.9))
      energy = lerp(inst.energy, target, (i + 1) / buildN)
      // density ramps with the velocity: the parts climb through their tiers
      secEnergy = lerp(inst.energy, energy, 0.85)
      // a build brings the whole band back, even out of a breakdown
      if (inst.only) active = this._active({ ...inst, only: null })
    }

    // transition out of this bar
    const endingType = this._endingType()
    let fillSize = 0
    const fillPref = inst.sec.fill ?? 'auto'
    if (isLast) {
      if (fillPref !== 'auto') fillSize = { none: 0, small: 1, medium: 2, big: 3 }[fillPref] ?? 0
      else if (!nextInst) fillSize = endingType === 'rit' ? 1 : endingType === 'hit' ? 3 : 2
      else {
        // the size of the fill says how big the change is
        const dE = nextInst.energy - inst.energy
        fillSize = dE >= 0.15 ? 3 : dE >= -0.05 ? 2 : (rng.chance(0.5) ? 1 : 0)
        if (nextInst.transform === 'explode' || nextInst.peak) fillSize = 3
        else if (nextInst.transform !== T && (nextInst.transform === 'halftime' || nextInst.transform === 'doubletime')) fillSize = Math.max(fillSize, 2)
        if (nextInst.transform === 'breakdown' || nextInst.energy < 0.4) fillSize = Math.min(fillSize, 1)
        if (inst.energy < 0.3) fillSize = Math.min(fillSize, 1)
        if (nextInst.sec === inst.sec && inst.bars <= 4 && !nextInst.peak) fillSize = rng.chance(0.45) ? 1 : 0
      }
    } else if (phrase.isEnd && fillPref !== 'none') {
      if (rng.chance(arr.fillChance ?? (0.2 + 0.5 * energy))) fillSize = 1
    }
    if ((T === 'stoptime' || T === 'breakdown' || T === 'hits') && !isLast) fillSize = 0
    // a build is its own transition; without a snare roll (jazz, bossa) its last bar is a big fill
    if (flags.build) fillSize = !flags.build.roll && isLast && fillPref !== 'none' ? 3 : 0
    if (isLast && inst.sec.drop && nextInst) { flags.dropFrom = bpb - 1; fillSize = 0 }
    // push: asked for in the plan, or (style.arrange.autoPush) now and then into a bigger section
    let push = isLast && !!nextInst && inst.sec.push === true
    if (isLast && nextInst && inst.sec.push == null && !inst.sec.drop && !flags.build && arr.autoPush &&
        !['stoptime', 'hits', 'breakdown'].includes(T) && !['stoptime', 'hits', 'breakdown'].includes(nextInst.transform) &&
        nextInst.energy - inst.energy >= 0.1 && nextInst.energy >= 0.6) {
      push = rngFor(this.seed, 'push', inst.key).chance(arr.autoPush)
    }
    if (push) { flags.push = true; fillSize = Math.min(fillSize, 2) }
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
      t: this.t, segs, nextSegs, energy, secEnergy, feel,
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
      if (T === 'hits' && active.drums && (opt.keepTime ?? arr.hitsKeepTime ?? true)) {
        // the drummer keeps the hi-hat going, quietly, between the band's hits
        const quiet = { ...ctx, energy: Math.min(ctx.energy, 0.45) * 0.8, time: null }
        notes.RHYTHM.push(...drumGroove(quiet, { only: ['time'] }).filter(n => !positions.some(p => Math.abs(n.position - p) < 0.06)))
      }
      // no anticipation or tie survives into / out of the hits
      st.keys.anticipated = null; st.guitar.anticipated = null; st.bass.tied = null
      flags.hitPositions = positions
    } else if (flags.halftime) {
      notes = this._halfTime(ctx, active, cur, inst)
    } else if (flags.doubletime) {
      notes = this._doubleTime(ctx, active, bar, nextBar)
    } else {
      notes = this._layers(ctx, active)
    }

    // ── overlays (always in real time) ──
    if (flags.build && active.drums && flags.build.roll) {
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
      // (the pushed bass note is still sounding: nothing under it)
      notes.BASS = notes.BASS.filter(n => n.position > flags.pushedIn + 0.04)
    }
    if (flags.dropFrom != null) {
      this._cutFrom(notes, flags.dropFrom)
      st.keys.anticipated = null; st.guitar.anticipated = null; st.bass.tied = null; st.bass.tiedNext = null
    }
    if (flags.push) {
      const at = bpb - 1 + feel.swing8
      this._cutFrom(notes, at)
      st.keys.anticipated = null; st.guitar.anticipated = null; st.bass.tied = null; st.bass.tiedNext = null
      if (active.drums) notes.RHYTHM.push(...drumCrash(ctx, at, style.drums.crashLevel ?? 1))
      const over = 0.85                // tied over the bar line, released before beat 2
      const bassOver = nextInst?.transform === 'halftime' ? bpb - 1.25 : over   // into half-time: the long note of its first bar
      const hold = (bpb - at) + over
      if (active.bass) notes.BASS.push(...bassHits(ctx, [at], (bpb - at) + bassOver))
      if (active.keys) notes.CHORD1.push(...compHits(ctx, 'keys', [at], hold))
      if (active.guitar) notes.CHORD2.push(...compHits(ctx, 'guitar', [at], hold))
      st.pushed = active.bass ? bassOver : over
    }

    // ── the bar line into a different texture ──
    // Nothing rings or anticipates across a section boundary into a part's silence
    // or into ensemble hits (the push itself is the one deliberate exception).
    if (isLast && nextInst && !flags.push) {
      const nextActive = this._active(nextInst)
      const nextHits = nextInst.transform === 'stoptime' || nextInst.transform === 'hits'
      for (const part of ['bass', 'keys', 'guitar', 'pad']) {
        if (!active[part] || (nextActive[part] && !nextHits)) continue
        const acc = PART_ACC[part]
        notes[acc] = notes[acc].filter(n => !(n.role === 'antic' && n.position > bpb - 1.01))
        for (const n of notes[acc]) if (n.position + n.duration > bpb - 0.02) n.duration = Math.max(0.05, bpb - 0.02 - n.position)
        if (part === 'bass') { st.bass.tied = null; st.bass.tiedNext = null } else if (st[part]) st[part].anticipated = null
      }
    }

    this._tidy(notes)

    st.lastFill = flags.build && isLast ? 3 : fillSize
    st.lastChord = segs[segs.length - 1].chord
    st.lastActive = active
    st.lastEnergy = energy

    return {
      notes,
      meta: {
        phase: fillSize >= 2 ? 'fill' : 'main',
        t: this.t, pass: cur.pass,
        srcBar: inst.sec.srcBars ? inst.sec.srcBars[barIn] : inst.sec.startBar + barIn,
        section: {
          id: inst.sec.id, type: inst.type, label: inst.sec.label, index: cur.fp - this._fpOffset,
          barIn, bars: inst.bars, transform: T, energy: inst.energy, peak: !!inst.peak,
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

  /** Sort, clamp, and keep one stroke per drum / key at a time (of two simultaneous hits, the louder). */
  _tidy(notes) {
    for (const acc of Object.keys(notes)) {
      for (const n of notes[acc]) if (n.position < 0) n.position = 0
      notes[acc].sort((a, b) => a.position - b.position)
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
    return notes
  }

  _cutFrom(notes, at) {
    for (const acc of Object.keys(notes)) {
      notes[acc] = notes[acc].filter(n => n.position < at - 0.12)
      for (const n of notes[acc]) if (n.position + n.duration > at - 0.06) n.duration = Math.max(0.05, at - 0.06 - n.position)
    }
  }

  // ── half-time / double-time ───────────────────────────────────────────────

  /**
   * Half-time feel. Only the drummer's kick / snare / ghost lanes are
   * generated at half tempo (one pattern bar spread over two real bars, so the
   * backbeat lands on beat 3) and put back on the real eighth-note grid; the
   * cymbal / percussion lanes keep running in real time. The other parts are
   * written natively in real time, so chords change — and are anticipated —
   * exactly where the chart says: the bass lays back on long notes
   * (bassHalfTime), keys / guitar comp from a calmer tier.
   *   style.arrange.halftimeTime: 'real' (default) | 'quarter'  — cymbal pulse
   *   style.arrange.halftimeComp: energy offset for the comping tier (default −0.3)
   */
  _halfTime(ctx, active, cur, inst) {
    const bpb = this.bpb, st = this.state
    const arr = this.style.arrange ?? {}
    const out = emptyNotes()
    if (active.drums) {
      let mine = st.carry.get(this.t)
      st.carry.delete(this.t)
      if (!mine) {
        const vLen = Math.max(1, Math.round(ctx.phrase.len / 2))
        const vBarIn = Math.floor(cur.barIn / 2)
        const lastPair = cur.barIn + 2 >= inst.bars
        const v = {
          ...ctx,
          tempo: this.tempo / 2,
          feel: { swing8: 0.5, swing16: 0.5 },
          sec: { ...ctx.sec, barIn: vBarIn, bars: Math.ceil(inst.bars / 2), isLast: lastPair },
          phrase: { barIn: vBarIn % vLen, len: vLen, isEnd: vBarIn % vLen === vLen - 1 || lastPair, isMid: false },
          fill: null,
        }
        mine = []
        const later = []
        for (const n of drumGroove(v, { except: VIRTUAL_DRUM_ROLES })) {
          const p = regridHalfTime(n.position * 2, ctx.feel.swing8)
          if (p >= bpb - 0.06) later.push({ ...n, position: Math.max(0, p - bpb) })
          else mine.push({ ...n, position: p })
        }
        if (cur.barIn + 1 < inst.bars) st.carry.set(this.t + 1, later)
      }
      out.RHYTHM.push(...mine)
      let time = drumGroove(ctx, { only: VIRTUAL_DRUM_ROLES })
      if (arr.halftimeTime === 'quarter') time = time.filter(n => n.role !== 'time' || Math.abs(n.position - Math.round(n.position)) < 0.12)
      out.RHYTHM.push(...time)
    } else st.carry.delete(this.t)

    if (active.bass) out.BASS = bassHalfTime(ctx)
    else { st.bass.tied = null; st.bass.target = null }
    const calm = { ...ctx, secEnergy: clamp(ctx.secEnergy + (arr.halftimeComp ?? -0.3), 0.1, 1) }
    if (active.keys) out.CHORD1 = genKeys(calm)
    else st.keys.anticipated = null
    if (active.guitar) out.CHORD2 = genGuitar(calm)
    else st.guitar.anticipated = null
    if (active.pad) out.PAD = genPad(ctx)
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
    const bpb = this.bpb, st = this.state
    const plan = this._ending()
    const step = plan[this._endIdx] ?? plan[plan.length - 1]
    const isFinal = this._endIdx >= plan.length - 1
    const total = plan.length + 1
    const active = st.lastActive ?? { drums: !!this.style.drums, bass: !!this.style.bass, keys: !!this.style.keys, guitar: !!this.style.guitar, pad: false }
    const last = st.lastEnergy ?? 0.6
    const notes = emptyNotes()
    let energy, tempoScale, fill = 0

    if (step.kind === 'turn') {
      // jazz tag: one more ii–V, broadening into the last chord
      energy = clamp(last, 0.45, 0.95)
      const segs = segsOf(step.bar, bpb)
      const ctx = this._ctx({
        t: this.t, segs, nextSegs: [{ chord: this.endChord, start: bpb, end: bpb * 2 }],
        energy, secEnergy: energy,
        sec: { key: 'ending', type: 'ending', barIn: 0, bars: 1, isLast: true },
        phrase: { barIn: 0, len: 1, isEnd: true, isMid: false },
        flags: {}, fill: { size: 2 }, newChordAtStart: true,
      })
      Object.assign(notes, this._layers(ctx, active))
      if (active.drums) {
        const f = drumFill(ctx, 2)
        notes.RHYTHM = notes.RHYTHM.filter(n => n.position < f.start - 0.02 || (f.keepTime && n.role === 'time'))
        notes.RHYTHM.push(...f.notes)
        fill = 2
      }
      // nothing anticipates the fermata: the last chord is placed together
      for (const acc of ['CHORD1', 'CHORD2']) notes[acc] = notes[acc].filter(n => !(n.role === 'antic' && n.position > bpb - 1.01))
      for (const acc of Object.keys(notes)) for (const n of notes[acc]) if (acc !== 'RHYTHM' && n.position + n.duration > bpb - 0.03) n.duration = Math.max(0.05, bpb - 0.03 - n.position)
      st.keys.anticipated = null; st.guitar.anticipated = null; st.bass.tied = null
      tempoScale = new Array(bpb).fill(1).map((_, b) => lerp(1, 0.84, Math.pow(b / Math.max(1, bpb - 1), 1.5)))
      this._ritFloor = 0.8
      this._tidy(notes)
    } else {
      const soft = step.kind === 'soft'
      energy = soft ? clamp(last, 0.25, 0.8) : Math.max(0.55, last)
      const segs = [{ chord: this.endChord, start: 0, end: bpb }]
      const ctx = this._ctx({
        t: this.t, segs, nextSegs: [{ chord: this.endChord, start: bpb, end: bpb * 2 }],
        energy, secEnergy: energy,
        sec: { key: 'ending', type: 'ending', barIn: 0, bars: 1, isLast: true },
        phrase: { barIn: 0, len: 1, isEnd: true, isMid: false },
        flags: {}, newChordAtStart: true,
      })
      const hold = this.style.ending?.hold ?? (bpb + 3)
      if (this.style.drums) notes.RHYTHM = drumEnding(ctx, step.kind)
      if (this.style.bass) notes.BASS = bassEnding(ctx, hold, soft ? 0.96 : 1.06)
      if (this.style.keys && (active.keys || !active.guitar)) notes.CHORD1 = compEnding(ctx, 'keys', hold)
      if (this.style.guitar && active.guitar) notes.CHORD2 = compEnding(ctx, 'guitar', hold)
      if (this.style.pad && active.pad) notes.PAD = genPad(ctx).map(n => ({ ...n, duration: hold }))
      tempoScale = new Array(bpb).fill(this._ritFloor ?? 1)
    }

    this._endIdx++
    if (isFinal) this.phase = 'ring'
    this._endingSection = { id: 'ending', type: 'ending', label: 'Ending', index: -1, barIn: this._endIdx - 1, bars: total, transform: 'none', energy }
    return {
      notes,
      meta: {
        phase: 'ending', t: this.t++, pass: this._lastPass ?? 0, srcBar: 0,
        section: this._endingSection, endingKind: step.kind,
        energy, fill, tempoScale, flags: {}, active,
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
