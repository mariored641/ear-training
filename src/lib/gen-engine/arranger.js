/**
 * arranger.js — song structure for the generative engine.
 *
 * An arrangement plan is plain JSON that can be saved with a progression,
 * shown, and edited by hand:
 *
 *   {
 *     "version": 1,
 *     "sections": [
 *       { "id": "v1", "type": "verse", "label": "Verse", "startBar": 0, "bars": 8,
 *         "energy": 0.5,            // optional — otherwise the style's default for the type
 *         "transform": "none",      // see TRANSFORMS
 *         "options": { … },         // transform options (see DESIGN.md)
 *         "buildBars": 0,           // last N bars ramp up into the next section
 *         "fill": "auto",           // transition out: auto | none | small | medium | big
 *         "drop": false,            // silence on the last beat before the next section
 *         "push": false }           // the band anticipates the next downbeat by an eighth
 *     ],
 *     "form": ["v1", "c1", "v1",          // optional — default: the sections in order.
 *              { "id": "c1", "transform": "halftime" }],   // an entry may override section fields for that occurrence
 *     "passes": 0,                        // times through the form; 0 = loop until stopped
 *     "ending": "auto",                   // auto | hit | rit | tag | none
 *     "intro": "auto"                     // optional: auto | none | bars | { bars, from, only, stagger, energy }
 *   }                                     //   — a played intro before the form when no section is an intro
 *
 * Sections sit on the progression's bars; `form` lets a short chart become a
 * long song. Intro sections play on the first pass only, outro sections on the
 * last one (or when the player asks to stop).
 */

import { parseChord, estimateKey, pcName } from './theory.js'

export const SECTION_TYPES = [
  'intro', 'verse', 'prechorus', 'chorus', 'bridge', 'solo', 'breakdown', 'interlude', 'outro', 'A', 'B', 'C',
]

export const TRANSFORMS = [
  'none', 'halftime', 'doubletime', 'stoptime', 'breakdown', 'build', 'explode', 'pedal', 'hits',
]

export const TYPE_ENERGY = {
  intro: 0.38, verse: 0.5, prechorus: 0.62, chorus: 0.8, bridge: 0.56, solo: 0.72,
  breakdown: 0.32, interlude: 0.42, outro: 0.5, A: 0.55, B: 0.68, C: 0.62,
}

/**
 * Split a chord list into bars.
 * @param {Array<{symbol: string, beats: number}>} items
 * @returns {Array<{ chords: Array<{ symbol, chord, start }> }>}
 */
export function barsFromProgression(items, bpb) {
  const bars = []
  let cursor = 0
  for (const item of items) {
    const chord = parseChord(item.symbol)
    let remaining = item.beats ?? bpb
    let first = true
    while (remaining > 1e-9) {
      const barIdx = Math.floor(cursor / bpb + 1e-9)
      const start = cursor - barIdx * bpb
      const take = Math.min(remaining, bpb - start)
      while (bars.length <= barIdx) bars.push({ chords: [] })
      bars[barIdx].chords.push({ symbol: item.symbol, chord, start, cont: !first })
      cursor += take
      remaining -= take
      first = false
    }
  }
  if (!bars.length) bars.push({ chords: [{ symbol: 'C', chord: parseChord('C'), start: 0, cont: false }] })
  return bars
}

const barSig = bar => bar.chords.map(c => `${c.chord.key}@${c.start}`).join(' ')

/**
 * Propose sections from the length of the progression and its repetitions
 * (e.g. a 32-bar standard → A A B A).
 */
export function suggestSections(bars, style) {
  const N = bars.length
  const alias = style?.arrange?.letters ?? { A: 'A', B: 'B', C: 'C' }
  const single = type => [{ id: 's1', type, label: type, startBar: 0, bars: N }]
  if (N <= 8 || N === 12) return single(alias.A)

  let L = null
  if (N % 12 === 0 && N % 8 !== 0) L = 12
  else for (const cand of [8, 16, 4]) if (N % cand === 0 && N / cand >= 2) { L = cand; break }

  if (L == null) {
    // irregular length: 8-bar sections, the remainder joins the last one
    const out = []
    for (let s = 0; s < N; s += 8) out.push({ startBar: s, bars: Math.min(8, N - s) })
    if (out.length > 1 && out[out.length - 1].bars < 4) {
      const tail = out.pop()
      out[out.length - 1].bars += tail.bars
    }
    return out.map((s, i) => ({ id: `s${i + 1}`, type: alias.A, label: alias.A, ...s }))
  }

  const chunks = []
  for (let s = 0; s < N; s += L) chunks.push(bars.slice(s, s + L).map(barSig))
  const similar = (a, b) => {
    const n = Math.max(1, L - 2)   // endings/turnarounds differ — ignore the last two bars
    let same = 0
    for (let i = 0; i < n; i++) if (a[i] === b[i]) same++
    return same / n >= 0.7
  }
  const letters = []
  const reps = []
  chunks.forEach(ch => {
    let idx = reps.findIndex(r => similar(r, ch))
    if (idx < 0) { reps.push(ch); idx = reps.length - 1 }
    letters.push('ABC'[Math.min(idx, 2)])
  })
  return chunks.map((_, i) => {
    const type = alias[letters[i]] ?? letters[i]
    return { id: `s${i + 1}`, type, label: letters.every(l => l === 'A') ? type : letters[i], startBar: i * L, bars: L }
  })
}

/**
 * Make any (partial, user-edited or missing) plan safe to play: sections
 * sorted, clipped to the progression, gaps filled, form resolved to indices.
 */
export function normalizePlan(plan, bars, style) {
  const N = bars.length
  const defType = style?.arrange?.letters?.A ?? 'A'
  let sections = Array.isArray(plan?.sections) && plan.sections.length
    ? plan.sections.map(s => ({ ...s }))
    : suggestSections(bars, style)

  sections = sections
    .filter(s => Number.isFinite(s.startBar) && s.bars > 0 && s.startBar < N)
    .sort((a, b) => a.startBar - b.startBar)
  const out = []
  let cursor = 0
  for (const s of sections) {
    const start = Math.max(s.startBar, cursor)
    const end = Math.min(N, s.startBar + s.bars)
    if (end <= start) continue
    if (start > cursor) out.push({ type: defType, label: defType, startBar: cursor, bars: start - cursor, auto: true })
    out.push({ ...s, startBar: start, bars: end - start })
    cursor = end
  }
  if (cursor < N) out.push({ type: defType, label: defType, startBar: cursor, bars: N - cursor, auto: true })
  out.forEach((s, i) => {
    s.id = s.id ?? `s${i + 1}`
    s.type = s.type ?? defType
    s.label = s.label ?? s.type
    s.transform = TRANSFORMS.includes(s.transform) ? s.transform : 'none'
    s.options = s.options ?? {}
  })

  // form entries: "id" or { id, …overrides for this occurrence (transform, energy, options, buildBars, fill, drop, push, label) }
  const identity = () => out.map((_, i) => ({ si: i, over: null }))
  let form = identity()
  if (Array.isArray(plan?.form) && plan.form.length) {
    form = plan.form.map(item => {
      const id = typeof item === 'string' ? item : item?.id
      const si = out.findIndex(s => s.id === id)
      if (si < 0) return null
      if (typeof item === 'string') return { si, over: null }
      const { id: _id, startBar: _s, bars: _b, ...over } = item
      if (over.transform && !TRANSFORMS.includes(over.transform)) delete over.transform
      return { si, over }
    }).filter(Boolean)
    if (!form.length) form = identity()
  }

  return {
    version: 1,
    sections: out,
    form,
    passes: Number.isFinite(plan?.passes) ? Math.max(0, plan.passes) : 0,
    ending: plan?.ending ?? 'auto',
    intro: plan?.intro ?? null,
    customForm: Array.isArray(plan?.form) && plan.form.length > 0,
  }
}

/** Energy offset of a whole pass: songs grow, loops breathe. */
export function passOffset(pass, totalPasses) {
  if (totalPasses && totalPasses > 1) return -0.1 + 0.22 * (pass / (totalPasses - 1))
  if (totalPasses === 1) return 0
  return [-0.08, 0, 0.07, 0.12][pass % 4]
}

/** The key of the chart: { tonic (pitch class), mode }. */
export function chartKey(bars) {
  return estimateKey(bars.flatMap(b => b.chords.map(c => c.chord)))
}

/**
 * The chord a song should end on: the tonic. The chart's own tonic chord when
 * it has one (so a blues ends on its I7, a jazz tune on its Imaj7 / Im6),
 * otherwise a plain tonic triad — never just "the first chord".
 */
export function endingChord(bars) {
  const key = chartKey(bars)
  const want = key.mode === 'minor' ? 'min' : 'maj'
  const all = bars.flatMap(b => b.chords).filter(c => c.chord.root === key.tonic && c.chord.bass === key.tonic)
  const hit = all.find(c => c.chord.quality === want) ?? (want === 'maj' ? all.find(c => c.chord.quality === 'dom') : null)
  return hit ? hit.chord : parseChord(pcName(key.tonic) + (want === 'min' ? 'm' : ''))
}

/**
 * One bar of ii–V into the tonic (jazz tag / turnaround ending).
 * Minor keys get iiø – V7b9.
 */
export function turnaroundBar(bars, bpb) {
  const key = chartKey(bars)
  const minor = key.mode === 'minor'
  const ii = parseChord(pcName(key.tonic + 2) + (minor ? 'm7b5' : 'm7'))
  const V = parseChord(pcName(key.tonic + 7) + (minor ? '7b9' : '7'))
  return { chords: [{ symbol: ii.symbol, chord: ii, start: 0 }, { symbol: V.symbol, chord: V, start: Math.ceil(bpb / 2) }] }
}

/** 16-step hit pattern → beat positions. */
export function hitPositions(pattern, bpb) {
  const steps = pattern.length
  const out = []
  for (let i = 0; i < steps; i++) if (pattern[i] !== '.' && pattern[i] !== '-') out.push((i / steps) * bpb)
  return out
}
