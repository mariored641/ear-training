/**
 * neck.js — the playable space: which cells of the neck the phrase may use.
 * The student practises inside a position / fret range; the phrase never leaves it.
 */

/** Open-string MIDI pitches, string 1 (high E) … 6 (low E). */
export const OPEN = [64, 59, 55, 50, 45, 40]
export const midiAt = (string, fret) => OPEN[string - 1] + fret
export const MAX_FRET = 15

/**
 * @param {{ cells?: Iterable<string>|null, fretFrom?: number|null, fretTo?: number|null,
 *           strings?: Iterable<number>|null, maxFret?: number }} area
 *        cells: "string-fret" keys (a position on the live neck).
 * @returns {{ s:number, f:number, m:number }[]}
 */
export function areaCells({ cells = null, fretFrom = null, fretTo = null, strings = null, maxFret = MAX_FRET } = {}) {
  const only = strings ? new Set(strings) : null
  const mask = cells ? new Set(cells) : null
  const lo = fretFrom === null || fretTo === null ? 0 : Math.min(fretFrom, fretTo)
  const hi = fretFrom === null || fretTo === null ? maxFret : Math.max(fretFrom, fretTo)
  const out = []
  for (let s = 1; s <= 6; s++) {
    if (only && !only.has(s)) continue
    for (let f = lo; f <= Math.min(hi, maxFret); f++) if (!mask || mask.has(`${s}-${f}`)) out.push({ s, f, m: midiAt(s, f) })
  }
  return out
}

const SPAN = 5 // frets a hand covers without moving

/** One hand position for this phrase. A small area is already one; a whole neck is not. */
export function handArea(cells, rng, near = null) {
  const frets = cells.map(c => c.f)
  const lo = Math.min(...frets), hi = Math.max(...frets)
  if (hi - lo <= SPAN + 1) return cells
  // Diagonal shapes (octave / 3-per-string) are wide on the neck but one hand position per string.
  const perString = [1, 2, 3, 4, 5, 6].map(s => cells.filter(c => c.s === s).map(c => c.f)).filter(f => f.length)
  if (hi - lo <= 9 && perString.every(f => Math.max(...f) - Math.min(...f) <= SPAN)) return cells
  const starts = []
  for (let f = lo; f + SPAN <= hi; f++) {
    const comfort = f >= 4 && f <= 10 ? 1.6 : f >= 2 ? 0.5 : 0.12   // lead lines live up the neck
    const move = near === null ? 1 : Math.exp(-((f - near) ** 2) / 30) + (f === near ? 0 : 0.12)
    starts.push({ f, w: comfort * move })
  }
  const { f } = rng.weighted(starts)
  return cells.filter(c => c.f >= f && c.f <= f + SPAN)
}

/**
 * Sounding pitches of an area. A guitarist also owns the notes just above the position: they are
 * bent into from inside it (`bend` = the cells and amounts that reach the pitch).
 * @returns {Map<number, { cells: object[], bend: {cell:object, semis:number}[] }>}
 */
export function pitchMap(cells, { bends = true } = {}) {
  const map = new Map()
  const at = m => { if (!map.has(m)) map.set(m, { cells: [], bend: [] }); return map.get(m) }
  for (const c of cells) at(c.m).cells.push(c)
  if (bends) {
    for (const c of cells) {
      if (c.s > 4 || c.f < 3) continue
      for (const semis of c.s === 4 ? [1] : [1, 2]) at(c.m + semis).bend.push({ cell: c, semis })
    }
  }
  return new Map([...map.entries()].sort((a, b) => a[0] - b[0]))
}

/**
 * Cheapest fingering for a line. `options[i]` = candidate cells of note i (already the fretted cell
 * for bends). Prefers staying put, neighbouring strings, and one string for close notes.
 */
export function fingering(options, times) {
  if (!options.length) return []
  const frets = options.flat().map(c => c.f)
  const home = (Math.min(...frets) + Math.max(...frets)) / 2
  let prev = options[0].map(c => ({ c, cost: Math.abs(c.f - home) * 0.1, from: null }))
  const trail = [prev]
  for (let i = 1; i < options.length; i++) {
    const quick = times[i] - times[i - 1] < 9
    prev = options[i].map(c => {
      let best = null
      for (const p of trail[i - 1]) {
        const ds = Math.abs(p.c.s - c.s), df = Math.abs(p.c.f - c.f)
        const move = ds === 0 ? Math.max(0, df - 4) * 1.5 + (df > 0 && df <= 3 ? -0.4 : 0)
          : ds * 0.5 + Math.max(0, df - 3) * 1.2 + (ds > 1 ? (ds - 1) * 0.6 : 0)
        const cost = p.cost + move * (quick ? 1.5 : 1) + Math.abs(c.f - home) * 0.05
        if (!best || cost < best.cost) best = { c, cost, from: p }
      }
      return best
    })
    trail.push(prev)
  }
  let node = prev.reduce((a, b) => (b.cost < a.cost ? b : a))
  const out = []
  while (node) { out.push(node.c); node = node.from }
  return out.reverse()
}

