/**
 * chordEstimate.js — suggest a chord chart from a multi-track MIDI performance.
 *
 * Used when a template style is built from a MIDI that came without a chart
 * (or to check the chart someone wrote). It is a helper, not ground truth:
 * the chart that goes into a template should be read and corrected by a human
 * (or by the model that wrote the MIDI).
 *
 * Grid: `slotBeats` (default 2 = half bars, the finest grid the app's editor
 * has). A note that starts up to `anticipation` beats before a slot and rings
 * into it counts for that slot (pushed chords).
 */
import { mod12 } from '../gen-engine/theory.js'

const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

// [suffix, intervals, prior] — prior favours simple chords
const TEMPLATES = [
  ['', [0, 4, 7], 0.25],
  ['m', [0, 3, 7], 0.2],
  ['7', [0, 4, 7, 10], 0.1],
  ['maj7', [0, 4, 7, 11], 0.08],
  ['m7', [0, 3, 7, 10], 0.1],
  ['sus4', [0, 5, 7], 0.05],
  ['sus2', [0, 2, 7], 0.02],
  ['add9', [0, 4, 7, 2], 0.04],
  ['m9', [0, 3, 7, 10, 2], 0.03],
  ['m7b5', [0, 3, 6, 10], 0.03],
  ['dim7', [0, 3, 6, 9], 0.02],
  ['5', [0, 7], 0.0],
]

/**
 * @param {Array<{start:number, dur:number, pitch:number, vel?:number, bass?:boolean}>} notes
 *        times in beats; drums must be left out
 * @param {object} o { totalBeats, beatsPerBar=4, slotBeats=2, anticipation=0.5, sharps=false }
 * @returns {Array<{ bar:number, beat:number, symbol:string|null, score:number }>} one entry per slot
 */
export function estimateChords(notes, o = {}) {
  const bpb = o.beatsPerBar ?? 4
  const slot = o.slotBeats ?? 2
  const ant = o.anticipation ?? 0.5
  const total = o.totalBeats ?? Math.max(0, ...notes.map(n => n.start + n.dur))
  const names = o.sharps ? SHARP_NAMES : NAMES
  const out = []
  for (let s = 0; s * slot < total; s++) {
    const a = s * slot, b = a + slot
    const w = new Array(12).fill(0), bassW = new Array(12).fill(0)
    for (const n of notes) {
      let start = n.start
      if (start < a && start >= a - ant && start + n.dur > a + 0.25) start = a // pushed into this slot
      const end = n.start + n.dur
      const lo = Math.max(start, a), hi = Math.min(end, b)
      if (hi <= lo) continue
      // attacks inside the slot count fully, notes ringing in from before count less
      const weight = (hi - lo) * (start >= a ? 1 : 0.5) * ((n.vel ?? 90) / 100)
      w[mod12(n.pitch)] += weight
      if (n.bass) bassW[mod12(n.pitch)] += weight
    }
    const sum = w.reduce((x, y) => x + y, 0)
    if (sum < 0.05) { out.push({ bar: Math.floor(a / bpb), beat: a % bpb, symbol: null, score: 0 }); continue }
    const norm = w.map(x => x / sum)
    let best = null
    for (let root = 0; root < 12; root++) {
      for (const [suffix, iv, prior] of TEMPLATES) {
        const set = new Set(iv.map(i => mod12(root + i)))
        let inS = 0
        for (let pc = 0; pc < 12; pc++) if (set.has(pc)) inS += norm[pc]
        // every chord tone should actually be there
        const missing = iv.reduce((m, i) => m + (norm[mod12(root + i)] < 0.03 ? 1 : 0), 0)
        const score = inS - (1 - inS) * 1.2 - missing * 0.35 + prior * 0.2 + norm[root] * 0.3
        if (!best || score > best.score) best = { root, suffix, score }
      }
    }
    // slash bass: the strongest bass pitch class when it is not the root
    const bassSum = bassW.reduce((x, y) => x + y, 0)
    let symbol = names[best.root] + best.suffix
    if (bassSum > 0) {
      const bpc = bassW.indexOf(Math.max(...bassW))
      if (bpc !== best.root && bassW[bpc] / bassSum > 0.5) symbol += '/' + names[bpc]
    }
    out.push({ bar: Math.floor(a / bpb), beat: a % bpb, symbol, score: +best.score.toFixed(3) })
  }
  return out
}

/** Collapse slots into a chart string "D C/D | C/D | D | % …" (empty slots repeat the chord before). */
export function slotsToChart(slots, o = {}) {
  const bpb = o.beatsPerBar ?? 4
  const slot = o.slotBeats ?? 2
  const perBar = bpb / slot
  const bars = []
  let prev = null
  for (let i = 0; i < slots.length; i += perBar) {
    const syms = slots.slice(i, i + perBar).map(x => {
      const s = x.symbol ?? prev ?? 'C'
      prev = s
      return s
    })
    bars.push(syms.every(s => s === syms[0]) ? syms[0] : syms.join(' '))
  }
  return bars.join(' | ')
}
