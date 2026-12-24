/**
 * session.js — plays a template style over any chord chart, bar by bar.
 *
 * Same interface as GenSession (gen-engine/session.js), so the engine core runs
 * both: countIn(), nextBar() → { notes: { ch<N>: [{pitch, velocity, position, duration}] }, meta },
 * requestEnd(), setProgression(), setTempo().
 *
 * How a bar is made:
 *  1. Plan: each pass through the user's chart is matched to bars of the
 *     source performance (Viterbi). Staying in the source order is free;
 *     a bar whose chord changes fall where the user's do is preferred; a jump
 *     costs more the more the texture changes. Pass after pass the plan keeps
 *     walking forward through the source, so a short loop travels through the
 *     song's verse, chorus, bridge…  Fed the source chart itself, the plan IS
 *     the source, bar for bar.
 *  2. Decode: every note is re-measured against the user's chord at its time
 *     (harmony.js). Fed the source chart, every note decodes to itself.
 *  3. Mend: notes that would ring over a chord change the source did not have
 *     are cut and re-struck on the new chord; at a jump between source bars,
 *     sustains stop at the bar line and the pickups of the bar we jump to come along.
 */
import { drumCountIn } from '../gen-engine/drums.js'
import { mod12 } from '../gen-engine/theory.js'
import {
  ANTICIPATION, Timeline, chartSpans, chartKey, refAndSlots, encodePitch, wrap6, transposeSymbol,
} from './harmony.js'
import { DRUM_CHANNEL } from './schema.js'

const EPS = 1e-6
const RETRIGGER_MIN = 0.75 // beats left on a cut note before it is struck again
const RANGE_SLACK = 7 // semitones a part may leave its source range by

const MINORISH = new Set(['min', 'hdim', 'dim'])

export class TemplateSession {
  /**
   * @param {object} o { style, progression: [{symbol, beats}], beatsPerBar, passes, tempo }
   */
  constructor(o) {
    this.style = o.style
    this.bpb = o.beatsPerBar ?? (parseInt(o.style.timeSignature) || 4)
    this.passes = o.passes ?? 0
    this.ended = false
    this._prepareSource()
    this._chartPending = null
    this._setChart(o.progression)
    this.seq = []        // planned bars: { s, absBar, pass, b, ending?, ring? }
    this.cursor = 0
    this.passCount = 0   // passes planned in the current timeline
    this.passIndex = 0   // passes planned overall
    this.endRequested = false
    this.endingQueued = false
    this.t = 0
    this.usage = new Map() // source bar → how recently/often it was planned
  }

  // ── public API (mirrors GenSession) ─────────────────────────────────────────

  setTempo() {}

  /** New chords count from the next bar, over the bars that are planned already. A chart of another length waits for the next pass. */
  setProgression(progression) {
    if (!this._forgetAhead()) return
    if (Math.max(1, Math.round(chartSpans(progression).total / this.bpb)) !== this.M) {
      this._chartPending = progression
      return
    }
    const planned = this.passCount
    this._setChart(progression)
    this.passCount = planned
    this._chartPending = null
  }

  /** Another number of passes. The one that is playing is always finished. */
  setPasses(n) {
    this.passes = n
    this._forgetAhead()
  }

  /** Passes, and the ending, are planned a bar or two ahead. Drop what has not begun. False once the ending plays. */
  _forgetAhead() {
    const cur = this.seq[this.cursor - 1]
    if (!cur) return true
    if (cur.ending) return false
    const ahead = this.seq.findIndex((e, i) => i >= this.cursor && (e.ending || e.pass !== cur.pass))
    if (ahead < 0) return true
    this.seq.length = ahead
    this.passIndex = cur.pass + 1
    this.passCount = Math.floor(cur.absBar / this.M) + 1
    this.endingQueued = false
    this.tl.setEnding(Infinity, null)
    return true
  }

  /** Number of the round that the next bar opens, or null (first round, middle of a round, ending). */
  nextPass() {
    this._ensure(this.cursor + 1)
    const next = this.seq[this.cursor]
    return next && !next.ending && next.b === 0 && next.pass > 0 ? next.pass : null
  }

  requestEnd() {
    this.endRequested = true
    this._forgetAhead()               // the ending takes the place of passes that were planned ahead
  }

  countIn() {
    return {
      notes: { [`ch${DRUM_CHANNEL}`]: drumCountIn(this.bpb).map(n => ({ ...n })) },
      meta: { phase: 'intro', t: -1, tempoScale: new Array(this.bpb).fill(1), section: null, srcBar: -1 },
    }
  }

  nextBar() {
    this._ensure(this.cursor + 2)
    const e = this.seq[this.cursor]
    if (!e) return null
    const i = this.cursor++
    const t = this.t++
    if (e.ring) {
      return { notes: {}, meta: this._meta(e, t, true) }
    }
    const notes = this._renderBar(i)
    const nextE = this.seq[i + 1]
    return { notes, meta: this._meta(e, t, !nextE) }
  }

  /** Render a whole performance offline: `passes` passes of the chart, then the ending. */
  static renderAll(o) {
    const s = new TemplateSession({ ...o, passes: o.passes ?? 1 })
    const bars = []
    for (let guard = 0; guard < 10000; guard++) {
      const bar = s.nextBar()
      if (!bar) break
      bars.push(bar)
      if (bar.meta.last) break
    }
    return bars
  }

  // ── source ─────────────────────────────────────────────────────────────────

  _prepareSource() {
    const st = this.style
    const bpb = this.bpb
    this.N = st.bars
    this.ppq = st.ppq
    this.srcChart = chartSpans(st.chart)
    this.srcKey = st.key ?? chartKey(this.srcChart.spans)
    this.srcTl = new Timeline(this.srcChart, { key: this.srcKey })
    const ppq = st.ppq
    this.tracks = st.tracks.map(tr => {
      const drums = tr.channel === DRUM_CHANNEL
      const byBar = Array.from({ length: this.N }, () => [])
      for (const row of tr.notes) {
        const [bar, tick, dur, vel, pitch] = row
        const n = { bar, start: tick / ppq, dur: dur / ppq, vel, pitch }
        if (!drums) {
          const [, , , , , mode, k, alt, extra] = row
          Object.assign(n, { mode, k, alt })
          const srcX = bar * bpb + n.start
          const inst = this.srcTl.noteSpan(srcX, n.dur)
          const anchor = mode > 0 ? this.srcTl.prev(inst, mode) : inst
          const { ref, slots } = refAndSlots(anchor.chord, this.srcKey, tr.role)
          n.srcRef = ref
          n.base = pitch - slots[k] - alt
          // a pedal is measured from the chord heard just before the change it rides over;
          // on another chart that is whatever chord the chart has at that moment
          if (mode > 0) n.anchorDelta = anchor.end - EPS - srcX
          if (mode === -1 && extra) {
            const [step, gap, nDur, nMode, nK, nAlt] = extra
            const nInst = this.srcTl.noteSpan(srcX + gap, nDur)
            const nAnchor = nMode > 0 ? this.srcTl.prev(nInst, nMode) : nInst
            const r2 = refAndSlots(nAnchor.chord, this.srcKey, tr.role)
            n.ap = { step, gap, dur: nDur, mode: nMode, k: nK, alt: nAlt, srcRef: r2.ref, base: (pitch - step) - r2.slots[nK] - nAlt,
              anchorDelta: nMode > 0 ? nAnchor.end - EPS - (srcX + gap) : null }
          }
        }
        byBar[bar].push(n)
      }
      return { ...tr, drums, byBar }
    })

    // bar features for the planner
    const changes = [], minor = [], tex = []
    for (let s = 0; s < this.N; s++) {
      changes.push(this._barChanges(this.srcTl, s))
      minor.push(MINORISH.has(this.srcTl.spanAt(s * bpb + EPS).chord.quality))
      tex.push(this.tracks.map(tr => Math.log1p(tr.byBar[s].length)))
    }
    this.srcFeat = { changes, minor, tex }
    const maxTex = Math.max(1, ...tex.flat())
    this.texDist = (a, b) => {
      let d = 0
      for (let i = 0; i < tex[a].length; i++) d += Math.abs(tex[a][i] - tex[b][i])
      return d / (tex[a].length * maxTex)
    }
    const endingBars = new Set(st.ending?.bars ?? [])
    const endingSections = (st.sections ?? []).filter(x => x.role === 'ending')
    this.mainBars = []
    for (let s = 0; s < this.N; s++) {
      const inEndingSection = endingSections.some(x => s >= x.startBar && s < x.startBar + x.bars)
      if (!inEndingSection) this.mainBars.push(s)
    }
    if (!this.mainBars.length) this.mainBars = [...Array(this.N).keys()]
    this.endingBars = [...endingBars]
  }

  _barChanges(tl, bar) {
    const a = bar * this.bpb
    const out = []
    if (tl.changeAt(a)) out.push(0)
    for (const c of tl.changesIn(a, a + this.bpb)) out.push(+(c - a).toFixed(4))
    return out
  }

  succ(s) {
    const i = this.mainBars.indexOf(s)
    if (i >= 0) return this.mainBars[(i + 1) % this.mainBars.length]
    return s + 1 < this.N ? s + 1 : this.mainBars[0]
  }

  pred(s) { return s > 0 ? s - 1 : this.N - 1 }

  // ── target chart ───────────────────────────────────────────────────────────

  _setChart(progression) {
    const chart = chartSpans(progression?.length ? progression : this.style.chart)
    this.chart = chart
    this.key = chartKey(chart.spans)
    this.tl = new Timeline(chart, { key: this.key })
    this.M = Math.max(1, Math.round(chart.total / this.bpb))
    this.passCount = 0
    this.homeSymbol = chart.spans[0].symbol
    const changes = [], minor = []
    for (let b = 0; b < this.M; b++) {
      changes.push(this._barChanges(this.tl, b))
      minor.push(MINORISH.has(this.tl.spanAt(b * this.bpb + EPS).chord.quality))
    }
    this.tgtFeat = { changes, minor }
    this._slotCache = new Map()
  }

  _slots(chord, role) {
    const k = `${chord.symbol}|${role === 'bass' ? 'b' : 'u'}`
    let v = this._slotCache.get(k)
    if (!v) { v = refAndSlots(chord, this.key, role); this._slotCache.set(k, v) }
    return v
  }

  // ── planning ───────────────────────────────────────────────────────────────

  _local(b, s) {
    const tc = this.tgtFeat.changes[b], sc = this.srcFeat.changes[s]
    let diff = 0
    for (const p of tc) if (!sc.some(q => Math.abs(q - p) < 1e-3)) diff++
    for (const p of sc) if (!tc.some(q => Math.abs(q - p) < 1e-3)) diff++
    let c = diff * 0.4 + 0.6 * (this.usage.get(s) ?? 0)
    if (this.tgtFeat.minor[b] !== this.srcFeat.minor[s]) c += 0.15
    if (b % 2 !== s % 2) c += 0.3
    if (b % 4 !== s % 4) c += 0.3
    if (b % 8 !== s % 8) c += 0.1
    return c
  }

  _trans(sp, s) {
    const nat = sp == null ? this.mainBars[0] : this.succ(sp)
    if (s === nat) return 0
    // jumping back a little (re-playing what was just heard) costs extra
    const back = sp != null && s <= sp && sp - s < 8 ? 1 : 0
    return 2.5 + 3 * this.texDist(nat, s) + back
  }

  /** Viterbi over one pass of the chart. pred = source bar played just before (or null). */
  _plan(pred) {
    const S = this.mainBars, M = this.M
    let cost = S.map(s => this._trans(pred, s) + this._local(0, s))
    const back = []
    for (let b = 1; b < M; b++) {
      const next = new Array(S.length), arg = new Array(S.length)
      for (let j = 0; j < S.length; j++) {
        let best = Infinity, bi = 0
        for (let i = 0; i < S.length; i++) {
          const v = cost[i] + this._trans(S[i], S[j])
          if (v < best - 1e-9) { best = v; bi = i }
        }
        next[j] = best + this._local(b, S[j])
        arg[j] = bi
      }
      back.push(arg)
      cost = next
    }
    let j = 0
    for (let i = 1; i < S.length; i++) if (cost[i] < cost[j] - 1e-9) j = i
    const path = new Array(M)
    path[M - 1] = S[j]
    for (let b = M - 1; b > 0; b--) { j = back[b - 1][j]; path[b - 1] = S[j] }
    return path
  }

  _ensure(n) {
    let guard = 0
    while (this.seq.length < n && guard++ < 8) {
      const last = this.seq[this.seq.length - 1]
      if (last?.ring) return
      const passesDone = this.passes > 0 && this.passIndex >= this.passes
      if ((this.endRequested || passesDone) && this.passIndex > 0) { this._queueEnding(); continue }
      if (this._chartPending) { this._setChart(this._chartPending); this._chartPending = null }
      const pred = last && !last.ending ? last.s : null
      const path = this._plan(pred)
      // bars heard lately cost more next time, so passes travel on through the song
      for (const [k, v] of this.usage) this.usage.set(k, v * 0.5)
      for (const sb of path) this.usage.set(sb, (this.usage.get(sb) ?? 0) + 1 / Math.max(1, path.filter(x => x === sb).length))
      const c = this.passCount++
      const pass = this.passIndex++
      path.forEach((s, b) => this.seq.push({ s, absBar: c * this.M + b, pass, b }))
    }
  }

  _queueEnding() {
    if (this.endingQueued) return
    this.endingQueued = true
    const last = this.seq[this.seq.length - 1]
    const absBar = last ? last.absBar + 1 : 0
    const bars = this.endingBars
    if (bars.length) {
      // the source's chords over the ending bars, moved to the user's home chord
      const srcHome = this.srcChart.spans[0]
      const shift = mod12(this.tl.spanAt(EPS).chord.root - srcHome.chord.root)
      const prog = []
      for (const s of bars) {
        for (let x = 0; x < this.bpb; x += 0.5) {
          const sp = this.srcTl.spanAt(s * this.bpb + x + EPS)
          const sym = sp.symbol === srcHome.symbol ? this.homeSymbol : transposeSymbol(sp.symbol, shift)
          const prev = prog[prog.length - 1]
          if (prev && prev.symbol === sym) prev.beats += 0.5
          else prog.push({ symbol: sym, beats: 0.5 })
        }
      }
      this.tl.setEnding(absBar * this.bpb, chartSpans(prog))
      bars.forEach((s, i) => this.seq.push({ s, absBar: absBar + i, pass: this.passIndex, b: i, ending: true }))
      this.seq.push({ ring: true, absBar: absBar + bars.length, pass: this.passIndex, ending: true })
    } else {
      this.tl.setEnding(absBar * this.bpb, chartSpans([{ symbol: this.homeSymbol, beats: this.bpb }]))
      this.seq.push({ ring: true, absBar, pass: this.passIndex, ending: true })
    }
  }

  // ── rendering ──────────────────────────────────────────────────────────────

  _renderBar(i) {
    const bpb = this.bpb
    const e = this.seq[i]
    const prevE = i > 0 ? this.seq[i - 1] : null
    const nextE = this.seq[i + 1] ?? null
    const s = e.s
    const T0 = e.absBar * bpb
    const toRing = !nextE || nextE.ring
    const jumpOut = !toRing && nextE.s !== this.succ(s) && !(nextE.s === s + 1)
    const jumpIn = prevE && !prevE.ring && e.s !== this.succ(prevE.s) && !(prevE.s === s - 1)
    const out = {}

    for (const tr of this.tracks) {
      let notes = tr.byBar[s].map(n => ({ ...n }))
      if (tr.drums) {
        if (notes.length) out[`ch${tr.channel}`] = notes.map(n => ({ pitch: n.pitch, velocity: n.vel, position: n.start, duration: n.dur }))
        continue
      }
      const pickup = n => n.start >= bpb - ANTICIPATION - EPS && n.start + n.dur > bpb + 0.02
      if (toRing) {
        notes = notes.filter(n => !pickup(n))
      } else if (jumpOut) {
        notes = notes.filter(n => !pickup(n))
        for (const n of notes) if (n.start + n.dur > bpb) n.dur = Math.max(0.05, bpb - n.start)
        for (const n of tr.byBar[this.pred(nextE.s)]) if (pickup(n)) notes.push({ ...n })
      }
      if (jumpIn) {
        const ps = this.pred(s)
        for (const n of tr.byBar[ps]) {
          if (pickup(n)) continue
          const left = n.start + n.dur - bpb
          if (left < 1) continue
          const inst = this.srcTl.spanAt(s * bpb + EPS)
          const { ref, slots } = refAndSlots(inst.chord, this.srcKey, tr.role)
          const en = encodePitch(n.pitch, ref, slots)
          notes.push({ bar: s, start: 0, dur: left, vel: Math.round(n.vel * 0.85), pitch: n.pitch, mode: 0, k: en.k, alt: en.alt, srcRef: ref, base: en.base })
        }
      }
      const decoded = this._decodeTrack(tr, notes, T0)
      if (decoded.length) out[`ch${tr.channel}`] = decoded
    }
    return out
  }

  /**
   * Octave placement for one chord's worth of a part. `w` is the nearest move of
   * the reference (−6..+5); the part may go an octave up or down from there.
   * Preference: stay close to the previous chord's displacement (the part moves
   * in parallel, like the source) and close to the source register; never far
   * outside the part's range.
   */
  _chooseShift(tr, pitches, w, prevD) {
    const [lo, hi] = tr.range
    const floor = tr.role === 'bass' ? Math.max(lo - RANGE_SLACK, 23) : lo - RANGE_SLACK
    const ceil = hi + RANGE_SLACK
    const mn = Math.min(...pitches), mx = Math.max(...pitches)
    let best = null
    for (const shift of [0, -12, 12]) {
      const over = Math.max(0, floor - (mn + shift)) + Math.max(0, (mx + shift) - ceil)
      const d = w + shift
      const cost = over * 100 + 0.5 * Math.abs(d - prevD) + 0.5 * Math.abs(d)
      if (!best || cost < best.cost - 1e-9) best = { shift, cost }
    }
    return best.shift
  }

  /** The octave of `pitch` closest to `from`, inside the part's range (with slack). */
  _nearestInRange(tr, pitch, from) {
    const [lo, hi] = tr.range
    const floor = tr.role === 'bass' ? Math.max(lo - RANGE_SLACK, 23) : lo - RANGE_SLACK
    const c0 = from + wrap6(pitch - from)
    let best = null
    for (const c of [c0, c0 - 12, c0 + 12]) {
      const cost = Math.abs(c - from) + 100 * (Math.max(0, floor - c) + Math.max(0, c - (hi + RANGE_SLACK)))
      if (!best || cost < best.cost) best = { c, cost }
    }
    return best.c
  }

  _decodeTrack(tr, notes, T0) {
    const bpb = this.bpb
    this._disp ??= new Map()
    const prevD = () => this._disp.get(tr.channel) ?? 0
    const items = notes.map(n => {
      const x = T0 + n.start
      if (n.mode === -1 && n.ap) {
        const a = n.ap
        const nInst = this.tl.noteSpan(x + a.gap, a.dur)
        const anchor = a.mode > 0 ? this.tl.spanAt(x + a.gap + a.anchorDelta) : nInst
        const { ref, slots } = this._slots(anchor.chord, tr.role)
        const w = wrap6(ref - a.srcRef)
        const p2 = a.base + w + slots[a.k] + a.alt
        return { n, x, inst: nInst, group: null, pitch: p2 + a.step, apNext: p2, w }
      }
      const inst = this.tl.noteSpan(x, n.dur)
      const anchor = n.mode > 0 ? this.tl.spanAt(x + n.anchorDelta) : inst
      const { ref, slots } = this._slots(anchor.chord, tr.role)
      const w = wrap6(ref - n.srcRef)
      return { n, x, inst, anchor, w, group: `${anchor.id}|${n.mode}|${n.srcRef}`, pitch: n.base + w + slots[n.k] + n.alt }
    })

    // octave per chord (not per note), in time order, so the part moves as one
    const groups = new Map()
    for (const it of items) if (it.group) (groups.get(it.group) ?? groups.set(it.group, []).get(it.group)).push(it)
    const ordered = [...groups.values()].sort((a, b) => Math.min(...a.map(i => i.x)) - Math.min(...b.map(i => i.x)))
    for (const g of ordered) {
      const shift = this._chooseShift(tr, g.map(it => it.pitch), g[0].w, prevD())
      for (const it of g) { it.pitch += shift; it.shift = shift }
      this._disp.set(tr.channel, g[0].w + shift)
    }
    for (const it of items) {
      if (it.apNext == null) continue
      const shift = this._chooseShift(tr, [it.apNext], it.w, prevD())
      it.pitch += shift
    }

    const out = []
    const push = (pitch, x, dur, vel) => {
      if (dur <= 0.01) return
      out.push({ pitch: Math.max(0, Math.min(127, pitch)), velocity: Math.max(1, Math.min(127, Math.round(vel))), position: +(x - T0).toFixed(6), duration: +dur.toFixed(6) })
    }
    for (const it of items) {
      const { n } = it
      let x = it.x, dur = n.dur, pitch = it.pitch, vel = n.vel
      if (n.mode !== 0 || !it.inst) { push(pitch, x, dur, vel); continue }
      // chord changes the note rings over, after the chord it belongs to
      const changes = this.tl.changesIn(Math.max(x, it.inst.start), x + dur - 0.12)
      let usedSource = true
      for (const c of changes) {
        const newInst = this.tl.spanAt(c + EPS)
        const { ref, slots } = this._slots(newInst.chord, tr.role)
        let next
        const srcT = n.bar * bpb + n.start + (c - it.x)
        if (usedSource && this.srcTl.changeAt(srcT)) {
          // the source also changed chord here: the note is a common tone only if it still is
          const srcAfter = this.srcTl.spanAt(srcT + EPS)
          const r = refAndSlots(srcAfter.chord, this.srcKey, tr.role)
          const en = encodePitch(n.pitch, r.ref, r.slots)
          next = en.base + wrap6(ref - r.ref) + slots[en.k] + en.alt + (it.shift ?? 0)
        } else {
          next = n.base + wrap6(ref - n.srcRef) + slots[n.k] + n.alt + (it.shift ?? 0)
          usedSource = false
        }
        next = this._nearestInRange(tr, next, pitch) // re-struck notes move by the smallest step that stays in range
        if (next === pitch) continue
        const left = x + dur - c
        push(pitch, x, c - x, vel)
        if (left < RETRIGGER_MIN) { dur = 0; break }
        x = c; dur = left; pitch = next; vel = vel * 0.85
      }
      push(pitch, x, dur, vel)
    }
    return out
  }

  _meta(e, t, last) {
    const ones = new Array(this.bpb).fill(1)
    if (e.ending) {
      return { phase: 'ending', t, last, tempoScale: ones, srcBar: 0, pass: e.pass, sourceBar: e.s ?? null,
        section: { id: 'ending', type: 'ending', label: 'Ending', index: -1, barIn: e.b ?? 0, bars: this.endingBars.length + 1 } }
    }
    const secs = this.style.sections ?? []
    const si = secs.findIndex(x => e.s >= x.startBar && e.s < x.startBar + x.bars)
    const sec = secs[si]
    return {
      phase: 'main', t, last, tempoScale: ones, srcBar: e.b, pass: e.pass, sourceBar: e.s,
      section: sec ? { id: sec.name, type: (sec.type ?? sec.name).toLowerCase(), label: sec.name, index: si, barIn: e.s - sec.startBar, bars: sec.bars } : null,
    }
  }
}
