/**
 * harmony.js — chord-relative pitch encoding for template styles.
 *
 * A pitch is stored as (slot, alt, base) relative to the chord it sounds over:
 *   slot  0..6  = 1, 9, 3, 11, 5, 13, 7 of the chord scale (generic degrees)
 *   alt         = chromatic offset from that scale degree (usually 0, ±1)
 *   base        = pitch − scale[slot] − alt (an exact pitch, ≡ chord reference mod 12)
 *
 * Decoding under the SAME chord gives back the same pitch, exactly. Under
 * another chord the reference moves by the nearest interval (−6..+5) and the
 * slot takes that chord's scale value, so shapes, contours and registers stay
 * while the notes follow the harmony (a riff on 1-3-4-b7 over D becomes
 * 1-b3-4-b7 over Am).
 */
import { parseChord, estimateKey, mod12 } from '../gen-engine/theory.js'

export const ANTICIPATION = 0.5 // beats: a note this close before a change that rings into it belongs to the new chord
const CROSS_MIN = 0.12           // …it must ring at least this far into the new chord

const MAJOR = [0, 2, 4, 5, 7, 9, 11]

/** Wrap an interval into −6..+5 (nearest move). */
export const wrap6 = n => { const m = mod12(n); return m > 5 ? m - 12 : m }

/**
 * Seven scale values for slots [1, 9, 3, 11, 5, 13, 7] of a chord.
 * Explicit chord tones/tensions win; missing slots come from the key when the
 * chord is diatonic to it, otherwise from conventional chord-scale choices.
 * @param {object} chord  parseChord() result
 * @param {{tonic:number}} key  major-scale tonic (estimateKey's relative major is fine)
 */
export function chordSlots(chord, key) {
  const s = chord.symbol
  const keyMajor = key.mode === 'minor' ? mod12(key.tonic + 3) : key.tonic
  const keySet = new Set(MAJOR.map(i => mod12(keyMajor + i)))
  const r = chord.root
  let dia = null
  if (keySet.has(r)) {
    const d = [...keySet].map(pc => mod12(pc - r)).sort((a, b) => a - b)
    const fits = [chord.i3, chord.i5, chord.i7, chord.i6].every(i => i == null || d.includes(i)) &&
      (chord.quality !== 'sus' || true)
    if (fits && d.length === 7) dia = d
  }
  const alt = /alt/.test(s)
  if (alt) return [0, 1, 4, 6, 7, 8, 10]

  const q = chord.quality
  const third = (chord.i3 === 3 || chord.i3 === 4) ? chord.i3 : (dia ? dia[2] : 4)
  const fifth = chord.i5 ?? 7
  let seventh = chord.i7
  if (seventh == null) seventh = q === 'dim' ? (dia ? dia[6] : 9) : (dia ? dia[6] : (q === 'min' ? 10 : 11))
  let ninth
  if (/b9/.test(s)) ninth = 1
  else if (/#9/.test(s)) ninth = 3
  else if (chord.quality === 'sus' && chord.i3 === 2) ninth = 2
  else ninth = dia ? dia[1] : (q === 'hdim' || q === 'dim' ? 1 : 2)
  let eleventh
  if (/#11|#4/.test(s)) eleventh = 6
  else if (chord.quality === 'sus' && chord.i3 === 5) eleventh = 5
  else eleventh = dia ? dia[3] : 5
  let thirteenth
  if (/b13|b6/.test(s)) thirteenth = 8
  else if (chord.i6 != null) thirteenth = chord.i6
  else thirteenth = dia ? dia[5] : (q === 'hdim' ? 8 : 9)

  const out = [0, ninth, third, eleventh, fifth, thirteenth, seventh]
  // keep them strictly ascending inside the octave (odd spellings: #9 with b3, b13 with #5 …)
  for (let i = 1; i < 7; i++) if (out[i] <= out[i - 1]) out[i] = Math.min(11, out[i - 1] + 1)
  return out
}

/**
 * The reference pitch class a part measures from: the chord root, or for bass
 * parts the slash bass. Slots are rotated so slot 0 is that reference.
 */
export function refAndSlots(chord, key, role) {
  const slots = chordSlots(chord, key)
  if (role !== 'bass' || !chord.hasSlash) return { ref: chord.root, slots }
  const ref = chord.bass
  const pcs = slots.map(v => mod12(v + chord.root - ref))
  if (!pcs.includes(0)) {
    // slash bass outside the scale: replace the nearest scale tone
    let best = 0
    pcs.forEach((v, i) => { if (Math.min(v, 12 - v) < Math.min(pcs[best], 12 - pcs[best])) best = i })
    pcs[best] = 0
  }
  const sorted = [...new Set(pcs)].sort((a, b) => a - b)
  while (sorted.length < 7) sorted.push(Math.min(11, sorted[sorted.length - 1] + 1))
  return { ref, slots: sorted.slice(0, 7) }
}

const CHORD_SLOT = [true, false, true, false, true, false, true]

/** Encode a pitch relative to (ref, slots). Returns { k, alt, base }. */
export function encodePitch(pitch, ref, slots) {
  const i = mod12(pitch - ref)
  let best = null
  for (let k = 0; k < 7; k++) {
    let d = i - slots[k]
    if (d > 6) d -= 12
    if (d < -6) d += 12
    const cost = Math.abs(d) * 10 + (CHORD_SLOT[k] ? 0 : 1) + (d > 0 ? 0.5 : 0)
    if (!best || cost < best.cost) best = { k, alt: d, cost }
  }
  return { k: best.k, alt: best.alt, base: pitch - slots[best.k] - best.alt }
}

/** Decode under a (possibly different) reference + slots. */
export function decodePitch(enc, srcRef, ref, slots) {
  return enc.base + wrap6(ref - srcRef) + slots[enc.k] + enc.alt
}

// ── Charts and timelines ─────────────────────────────────────────────────────

/**
 * Progression → chord spans. Consecutive identical symbols merge into one span
 * (a held chord).
 * @param {Array<{symbol:string, beats:number}>} progression
 */
export function chartSpans(progression) {
  const spans = []
  let t = 0
  for (const item of progression) {
    const beats = Number(item.beats) || 4
    const symbol = String(item.symbol || 'C').trim() || 'C'
    const last = spans[spans.length - 1]
    if (last && last.symbol === symbol) last.end += beats
    else spans.push({ symbol, start: t, end: t + beats })
    t += beats
  }
  for (const sp of spans) sp.chord = parseChord(sp.symbol)
  return { spans, total: t }
}

/** The key a chart is heard in (major-scale tonic + mode), from its chords. */
export const chartKey = spans => estimateKey(spans.map(sp => sp.chord))

/**
 * Chords on an absolute beat axis: a cyclic chart (the loop, pass after pass)
 * optionally followed, from `endStart`, by a one-off ending chart.
 * Both the analyzer and the player use this class, so a note is assigned to the
 * same chord on both sides whenever the charts agree.
 */
export class Timeline {
  /**
   * @param {{spans:Array, total:number}} main  chartSpans() result (cyclic)
   * @param {object} [o] { endStart, end: chartSpans() result for the ending, key }
   */
  constructor(main, o = {}) {
    this.main = main
    this.endStart = o.endStart ?? Infinity
    this.end = o.end ?? null
    this.key = o.key ?? chartKey(main.spans)
  }

  setEnding(endStart, end) { this.endStart = endStart; this.end = end }

  /** Span instance at absolute beat t: { id, symbol, chord, start, end } (absolute). */
  spanAt(t) {
    if (t >= this.endStart - 1e-9 && this.end) {
      const x = t - this.endStart
      const sp = this.end.spans.find(s => x < s.end - 1e-9) ?? this.end.spans[this.end.spans.length - 1]
      const last = sp === this.end.spans[this.end.spans.length - 1]
      return { id: `e${sp.start}`, symbol: sp.symbol, chord: sp.chord, start: this.endStart + sp.start, end: last ? Infinity : this.endStart + sp.end }
    }
    const { spans, total } = this.main
    const cyc = Math.floor((t + 1e-9) / total)
    const x = t - cyc * total
    let lo = 0, hi = spans.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (spans[mid].start <= x + 1e-9) lo = mid
      else hi = mid - 1
    }
    const sp = spans[lo]
    const start = cyc * total + sp.start
    const end = Math.min(cyc * total + sp.end, this.endStart)
    return { id: `${cyc}:${lo}`, symbol: sp.symbol, chord: sp.chord, start, end }
  }

  /** The span after `inst` (or null after the last ending span). */
  next(inst) { return Number.isFinite(inst.end) ? this.spanAt(inst.end) : null }

  /** The chord heard before `inst` started (the previous span with a different symbol). */
  prev(inst, depth = 1) {
    let cur = inst
    for (let d = 0; d < depth; d++) {
      let guard = 64
      let p = this.spanAt(cur.start - 1e-6)
      while (p.symbol === cur.symbol && guard-- > 0 && p.start > -1e6) p = this.spanAt(p.start - 1e-6)
      cur = p
    }
    return cur
  }

  /** True when the chord changes exactly at beat t. */
  changeAt(t) {
    const a = this.spanAt(t - 1e-6), b = this.spanAt(t + 1e-6)
    return a.id !== b.id && a.symbol !== b.symbol
  }

  /** Change times in the open interval (a, b). */
  changesIn(a, b) {
    const out = []
    let sp = this.spanAt(a + 1e-6)
    let guard = 256
    while (Number.isFinite(sp.end) && sp.end < b - 1e-6 && guard-- > 0) {
      const nx = this.spanAt(sp.end + 1e-6)
      if (nx.symbol !== sp.symbol) out.push(sp.end)
      sp = nx
    }
    return out
  }

  /**
   * The chord a note belongs to: the one at its onset, unless the note starts
   * up to ANTICIPATION beats before a change and rings into it (a pushed chord).
   */
  noteSpan(onset, dur) {
    const sp = this.spanAt(onset)
    if (Number.isFinite(sp.end) && sp.end - onset <= ANTICIPATION + 1e-9 && onset + dur > sp.end + CROSS_MIN) {
      const nx = this.spanAt(sp.end + 1e-6)
      if (nx.symbol !== sp.symbol) return nx
    }
    return sp
  }
}

/** Transpose a chord symbol by n semitones (root and slash bass). */
export function transposeSymbol(symbol, n, flats = true) {
  const SH = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
  const FL = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
  const names = flats ? FL : SH
  const m = String(symbol).match(/^([A-G][b#]?)([^/]*)(?:\/([A-G][b#]?))?$/)
  if (!m) return symbol
  const pc = x => parseChord(x).root
  const r = names[mod12(pc(m[1]) + n)]
  const b = m[3] ? '/' + names[mod12(pc(m[3]) + n)] : ''
  return r + m[2] + b
}
