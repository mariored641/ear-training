/**
 * rhythm.js — phrase forms and rhythm.
 *
 * Time is in ticks, 12 per beat (so eighths, triplets and sixteenths are all exact).
 * A rhythm cell is a string over a grid: x = attack, X = accented attack, - = hold, . = rest.
 */
export const TPB = 12

/** 'x-xx' on grid 4 → [{ t, d, acc }]. Exported for the lick vocabulary, which uses the same notation. */
export function readPattern(pattern, grid) {
  const p = pattern.replaceAll(' ', ''), step = TPB / grid
  const out = []
  for (let i = 0; i < p.length; i++) {
    if (p[i] === 'x' || p[i] === 'X') out.push({ t: i * step, d: step, acc: p[i] === 'X' })
    else if (p[i] === '-' && out.length) out[out.length - 1].d += step
  }
  return { notes: out, ticks: p.length * step }
}

// [grid, pattern, families…]  — no family listed = everybody plays it.
const CELLS = [
  // eighths
  [2, 'xx xx'], [2, 'x- xx'], [2, 'xx x-'], [2, '.x xx'], [2, 'xx -x'], [2, 'x- x-'], [2, '.x -x'], [2, 'x- -x'],
  [2, '.x x-'], [2, 'x. .x'], [2, 'xx .x'], [2, 'xx xx xx xx', 'jazz'], [2, '.x xx xx xx', 'jazz'], [2, 'xx xx xx x-', 'jazz'],
  [2, '-x -x', 'latin', 'jazz'], [2, 'x- -x -x x-', 'latin'], [2, '.x -x x- -x', 'latin'], [2, 'x- xx -x x-', 'latin', 'rock'],
  [2, 'x- -- xx', 'rock', 'country'], [2, 'x- -x -- xx', 'rock', 'latin'],
  // triplets
  [3, 'xxx x--', 'jazz', 'blues', 'country'], [3, 'x-x x-x', 'blues'], [3, 'xxx xxx', 'blues', 'rock', 'jazz'], [3, '.xx x--', 'blues'],
  [3, '..x x-x', 'blues'], [3, 'x-x x--', 'blues'], [3, 'x-x -xx', 'blues'], [3, '.xx xxx', 'blues'], [3, 'xxx x-x', 'blues'],
  [3, 'x-- x-- x--', 'blues', 'latin'], [3, '--x xxx', 'blues'], [3, 'x-- .xx', 'blues'], [3, 'xx- x--', 'blues'],
  // sixteenths
  [4, 'x-xx x---', 'rock', 'country', 'funk'], [4, 'xxxx x---', 'rock', 'country', 'funk', 'blues'], [4, 'xxx- x-x-', 'rock', 'funk'],
  [4, 'x-xx x-x-', 'rock', 'country', 'funk'], [4, 'xxxx xxxx', 'rock', 'country', 'funk'], [4, 'x--x --x-', 'rock', 'funk', 'latin'],
  [4, '..xx x-x-', 'rock', 'country', 'funk'], [4, '.xxx x---', 'rock', 'funk'], [4, 'x--x x---', 'rock', 'funk', 'latin'],
  [4, 'xx.x .xx.', 'funk'], [4, 'x..x ..x.', 'funk'], [4, '.x.x x-..', 'funk'], [4, 'x.xx .x..', 'funk'], [4, 'xx-x x-x-', 'funk', 'country'],
  [4, 'x-x- xxxx', 'rock', 'country'], [4, 'x-xx xxx-', 'country', 'rock'], [4, '--xx x-x-', 'rock', 'latin'], [4, 'xxxx x-x-', 'jazz', 'latin', 'blues'],
  [6, 'xxxxxx x-----', 'blues', 'rock'], [6, 'x-xxxx x-----', 'blues', 'rock'], [6, 'x--xxx x--x--', 'blues'],
  // long notes: every player leaves them, students need them
  [2, 'x- --'], [2, 'x- -- --'], [2, '.x --'], [2, 'x- -- x-'], [2, '.x -- -x'], [2, '-- .x'],
].map(([grid, pattern, ...families]) => {
  const { notes, ticks } = readPattern(pattern, grid)
  return { grid, notes, ticks, families, density: notes.length / (ticks / TPB), long: notes.some(n => n.d >= 18) }
})

/** Silence inside a cell, after a note has already sounded. */
const gaps = c => c.notes.some((n, i) => (c.notes[i + 1]?.t ?? c.ticks) > n.t + n.d)

const FEEL_GRIDS = {
  swing:    { 2: 1, 3: 0.4, 4: 0.12, 6: 0.05 },
  triplet:  { 2: 0.12, 3: 1, 4: 0, 6: 0.6 },
  straight: { 2: 1, 3: 0.12, 4: 1, 6: 0.15 },
}

/**
 * Rhythm of one sentence.
 * @param {{ ticks:number, family:string, feel:string, density:number, maxDensity:number, long:number, rng:object, grid?:number }} o
 *        density / maxDensity in notes per beat. long: how much the player likes held notes (1 = normal).
 */
export function sentenceRhythm({ ticks, family, feel, density, maxDensity, long, rng }) {
  const out = []
  let t = 0
  let last = null, lastGrid = null
  const grids = FEEL_GRIDS[feel] ?? FEEL_GRIDS.straight
  const flow = { jazz: 0.2, country: 0.3, funk: 1 }[family] ?? 0.55
  while (t < ticks - 5) {
    const left = ticks - t
    const pool = CELLS.filter(c => c.ticks <= left && (!c.families.length || c.families.includes(family)) && c.density <= maxDensity + 0.01)
    if (!pool.length) break
    const cell = rng.weighted(pool, c => {
      const fit = Math.exp(-((c.density - density) ** 2) / (density * 0.9))
      return fit * (grids[c.grid] ?? 0)
        * (c.families.length ? 1.5 : 1)
        * (c.long ? 0.55 * long : 1)
        * (c === last ? 1.6 : 1)                                  // rhythm that comes back is a motif
        * (lastGrid && c.grid !== lastGrid ? 0.45 : 1)            // do not hop between subdivisions
        * (t === 0 && c.notes[0].t > 0 ? 1.4 : 1)                 // start off the beat …
        * (t > 0 && c.notes[0].t > 0 ? flow : 1)                  // … but do not stutter in mid-sentence
        * (gaps(c) ? 0.4 + flow * 0.6 : 1)
    })
    for (const n of cell.notes) out.push({ t: t + n.t, d: n.d, g: cell.grid })
    t += cell.ticks
    last = cell; lastGrid = cell.grid
  }
  return out
}

/** Another rhythm with the same number of attacks in the same space, for retelling a figure. */
export function sameSizeRhythm(count, ticks, grid, rng) {
  const pool = CELLS.filter(c => c.ticks === ticks && c.grid === grid && c.notes.length === count && !c.long)
  return pool.length ? rng.pick(pool).notes : null
}

/** How the sentence ends: rung out, on the beat, or cut short after it. */
export function closeRhythm(notes, ticks, { rng, long }) {
  if (!notes.length) return notes
  const last = notes[notes.length - 1]
  const room = ticks - last.t
  const ring = rng.weighted([{ d: 6, w: 0.12 }, { d: 12, w: 0.7 }, { d: 18, w: 0.7 * long }, { d: 24, w: 0.6 * long }, { d: 36, w: 0.3 * long }]).d
  last.d = Math.max(3, Math.min(room, ring))
  return notes
}

/**
 * Sentence plan of a turn. rel: 'new' | 'vary' (develops segment `of`) ; lengths in ticks.
 * The last beat or so stays empty, so the student hears where to come in.
 */
export function turnForm({ beats, bpb, family, rng, energy }) {
  const T = beats * TPB, bar = bpb * TPB
  const seg = (start, end, rel = 'new', of = null) => ({ start: Math.round(start), ticks: Math.round(end - start), rel, of })
  const late = rng.weighted([{ v: 0, w: 1 }, { v: 6, w: 1.2 }, { v: 12, w: 0.6 }, { v: 18, w: 0.4 }]).v
  const breath = rng.weighted([{ v: 6, w: 1 }, { v: 12, w: 1.2 }, { v: 18, w: 0.7 - energy * 0.4 }]).v
  if (T <= bar) return { id: 'single', segs: [seg(Math.min(late, 12), T - Math.min(breath, 12))] }
  if (T <= 2 * bar) {
    const id = rng.weighted([
      { id: 'long', w: family === 'jazz' ? 1.7 : 0.9 },
      { id: 'pair', w: family === 'rock' ? 0.8 : 1.1 },
      { id: 'ask', w: 0.9 },
      { id: 'riff', w: { rock: 0.7, funk: 0.8, blues: 0.6 }[family] ?? 0.25 },
    ]).id
    if (id === 'long') return { id, segs: [seg(late, T - breath)] }
    if (id === 'pair') return { id, segs: [seg(Math.min(late, 12), bar - 9), seg(bar + Math.min(late, 12), T - breath, 'vary', 0)] }
    if (id === 'ask') { const cut = bar * 0.5 + rng.int(0, 1) * 12; return { id, segs: [seg(Math.min(late, 6), cut), seg(cut + 12, T - breath)] } }
    const half = Math.max(12, Math.floor(bpb / 2) * TPB)
    return { id, segs: [seg(0, half), seg(half, 2 * half, 'vary', 0), seg(2 * half, 3 * half, 'vary', 0), seg(3 * half, T - breath)] }
  }
  const id = rng.weighted([{ id: 'aab', w: family === 'blues' ? 2 : 1 }, { id: 'aabc', w: 0.9 }, { id: 'two', w: family === 'jazz' ? 1.8 : 0.9 }]).id
  if (id === 'aab') return { id, segs: [seg(Math.min(late, 12), bar - 6), seg(bar + Math.min(late, 12), 2 * bar - 6, 'vary', 0), seg(2 * bar + rng.int(0, 1) * 6, T - breath - 6)] }
  if (id === 'aabc') return { id, segs: [seg(late, bar - 9), seg(bar + late, 2 * bar - 9), seg(2 * bar + late, 3 * bar - 9, 'vary', 0), seg(3 * bar, T - breath)] }
  return { id, segs: [seg(late, 2 * bar - 15), seg(2 * bar + rng.int(0, 2) * 6, T - breath - 6)] }
}
