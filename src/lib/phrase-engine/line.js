/**
 * line.js — pitches for a rhythm.
 *
 * A melody is sampled as a path: every note is weighed by what it means over its chord and how
 * strong its beat is, every move by the family's taste for steps and leaps, and the whole is pulled
 * along a contour. Forward filtering + backward sampling picks a path from the exact joint
 * distribution, so a note early in the line already "knows" where the line has to land — which is
 * what separates a line from a random walk that happens to stay in the scale.
 */
import { mod12 } from '../gen-engine/theory.js'
import { KIND_WEIGHTS } from './harmony.js'

const REACH = 12 // widest move, in semitones
const DIRS = 5 // 0 none/repeat · 1 step up · 2 step down · 3 leap up · 4 leap down

function moveWeight(steps, from, to, dir) {
  const iv = to - from, a = Math.abs(iv)
  let w = a > 12 ? 0 : steps[a]
  if (!w) return 0
  const up = iv > 0
  if (dir === 1 || dir === 2) {
    if (a && (dir === 1) === up) w *= 1.3                      // keep going
  } else if (dir === 3 || dir === 4) {
    const same = (dir === 3) === up
    if (a >= 5) w *= same ? 0.1 : 0.5
    else if (a) w *= same ? 0.55 : 1.9                         // a leap is answered by a step back
    else w *= 0.8
  } else if (a === 0) w *= 0.35                                // a third repetition in a row is rare
  return w
}

const dirOf = iv => (iv === 0 ? 0 : Math.abs(iv) <= 4 ? (iv > 0 ? 1 : 2) : iv > 0 ? 3 : 4)

/**
 * @param {object[]} notes  { strength 0|1|2, kinds: string[12], kinds2?: string[12]|null, target, sigma,
 *                            fixed?: midi, goal?: Record<kind, factor>, gap: ticks since previous onset }
 * @param {{ pitches: number[], bendOnly: Set<number>, family: string, steps: number[], chrom: number,
 *           boost?: (pc:number)=>number, rng: object }} o
 * @returns {number[]|null} midi pitches, or null when no path exists
 */
export function samplePath(notes, { pitches, bendOnly, family, steps, chrom, boost = null, rng }) {
  const P = pitches.length, W = KIND_WEIGHTS[family]
  const emit = notes.map(n => {
    if (n.fixed !== undefined) return pitches.map(p => (p === n.fixed ? 1 : 0))
    return pitches.map(p => {
      const kind = n.kinds[mod12(p)]
      let w = W[kind][n.strength]
      if (kind === 'chrom') w *= chrom
      if (n.kinds2) w = Math.sqrt(w * W[n.kinds2[mod12(p)]][n.strength])
      if (n.goal) w *= n.goal[kind] ?? 0.02
      if (boost) w *= boost(mod12(p))
      if (bendOnly.has(p)) w *= n.canBend ? 0.6 : 0
      return w * Math.exp(-((p - n.target) ** 2) / (2 * n.sigma * n.sigma))
    })
  })
  // Everything trans() needs, looked up instead of recomputed: this is the hot loop of the engine.
  const moves = Array.from({ length: DIRS }, (_, d) => Float64Array.from({ length: 2 * REACH + 1 }, (_, k) => moveWeight(steps, 0, k - REACH, d)))
  const tension = notes.map(n => pitches.map(p => {          // 0 none · 1 chromatic · 2 blue or avoid
    const kind = n.fixed === undefined ? n.kinds[mod12(p)] : ''
    return kind === 'chrom' ? 1 : kind === 'blue' || kind === 'avoid' ? 2 : 0
  }))
  const live = emit.map(row => row.flatMap((e, k) => (e > 0 ? [k] : [])))
  const trans = (i, a, b, dir) => {        // from note i-1 (pitch a) to note i (pitch b)
    const iv = pitches[b] - pitches[a], size = Math.abs(iv)
    let w = size > REACH ? 0 : moves[dir][iv + REACH]
    if (!w && notes[i].fixed !== undefined && notes[i - 1].fixed !== undefined) return 1
    const t = tension[i - 1][a]            // a tension resolves by step
    if (t === 1) w *= size === 1 ? 1.6 : 0.01
    else if (t === 2) w *= size >= 1 && size <= 3 ? 1.1 : 0.25
    if (notes[i].breath) w = Math.sqrt(w) + 0.02   // across a breath the ear forgives a jump
    return w
  }

  const alpha = [new Float64Array(P * DIRS)]
  for (const a of live[0]) alpha[0][a * DIRS] = emit[0][a]
  for (let i = 1; i < notes.length; i++) {
    const cur = new Float64Array(P * DIRS), prev = alpha[i - 1]
    let sum = 0
    for (const a of live[i - 1]) {
      for (let d = 0; d < DIRS; d++) {
        const pa = prev[a * DIRS + d]
        if (!pa) continue
        for (const b of live[i]) {
          const v = pa * trans(i, a, b, d) * emit[i][b]
          cur[b * DIRS + dirOf(pitches[b] - pitches[a])] += v
          sum += v
        }
      }
    }
    if (!(sum > 0)) return null
    for (let k = 0; k < cur.length; k++) cur[k] /= sum
    alpha.push(cur)
  }

  const pickIndex = arr => {
    let total = 0
    for (const v of arr) total += v
    if (!(total > 0)) return -1
    let x = rng.next() * total
    for (let k = 0; k < arr.length; k++) { x -= arr[k]; if (x < 0) return k }
    return arr.length - 1
  }
  const n = notes.length
  let state = pickIndex(alpha[n - 1])
  if (state < 0) return null
  const path = [state]
  for (let i = n - 1; i > 0; i--) {
    const b = Math.floor(state / DIRS), nd = state % DIRS
    const w = new Float64Array(P * DIRS)
    for (let a = 0; a < P; a++) {
      if (dirOf(pitches[b] - pitches[a]) !== nd) continue
      for (let d = 0; d < DIRS; d++) {
        const pa = alpha[i - 1][a * DIRS + d]
        if (pa) w[a * DIRS + d] = pa * trans(i, a, b, d)
      }
    }
    state = pickIndex(w)
    if (state < 0) return null
    path.push(state)
  }
  return path.reverse().map(s => pitches[Math.floor(s / DIRS)])
}
