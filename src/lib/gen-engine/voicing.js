/**
 * voicing.js — chord voicings with voice leading (keys + guitar).
 *
 * Keys: candidate interval stacks per voicing type (rootless A/B, shell,
 * triad/pop inversions, quartal), placed in a register and chosen by minimal
 * movement from the previous voicing.
 *
 * Guitar: a small fretboard search — every returned voicing is a real shape
 * (one fret per string, ≤ 4-fret span), so it is physically playable.
 */

import { mod12 } from './theory.js'

// ─── Keys ─────────────────────────────────────────────────────────────────────

/** Interval stacks (semitones above the root, ascending) for a voicing type. */
export function keyStacks(chord, type, size = 4) {
  const { quality: q, i3, i5, i7, i6, t9, t13 } = chord
  const seventh = i7 ?? i6
  const stacks = []

  if (type === 'rootless') {
    if (q === 'dim') {
      stacks.push([3, 6, 9, 12], [9, 12, 15, 18], [6, 9, 12, 15])
    } else if (q === 'hdim') {
      stacks.push([3, 6, 10, 12], [10, 12, 15, 18])
    } else if (q === 'dom' || (q === 'sus' && i7 === 10)) {
      const third = q === 'sus' ? 5 : 4
      const nine = t9 ?? 2
      const thirteen = t13 ?? (i5 === 8 ? 8 : 9)
      stacks.push([third, thirteen, 10, 12 + nine], [10, 12 + nine, 12 + third, 12 + thirteen])
    } else if (q === 'min') {
      const sev = i7 ?? (i6 ?? 10)
      stacks.push([3, 7, sev, 14], [sev, 14, 15, 19])
    } else if (q === 'aug') {
      stacks.push([4, 8, seventh ?? 12, 14], [seventh ?? 12, 14, 16, 20])
    } else if (q === 'sus') {
      stacks.push([i3, 7, 12, 14], [7, 12, 12 + i3, 19])
    } else if (q === 'pow') {
      stacks.push([0, 7, 12], [7, 12, 19])
    } else { // maj
      const sev = i7 ?? 9 // plain major triads comp as 6/9 — no clash with a tonic melody note
      const fifth = chord.t11 === 6 ? 6 : i5
      stacks.push([4, fifth, sev, 14], [sev, 14, 16, 12 + fifth])
    }
    if (size <= 3) {
      if (q === 'hdim') return [[3, 6, 10], [10, 15, 18]]   // the b5 is the chord
      return stacks.map(s => dropInner(s))
    }
    return stacks
  }

  if (type === 'shell') {
    if (q === 'pow') return [[0, 7], [7, 12]]
    const third = i3 ?? 7
    const sev = seventh ?? i5
    stacks.push([third, sev], [sev, 12 + third])
    if (size >= 3) {
      const color = (q === 'hdim' || q === 'dim') ? 12 : 12 + (t9 ?? 2)
      stacks.push([third, sev, color], [sev, 12 + third, 12 + i5])
    }
    return size >= 3 ? stacks.slice(2).concat(stacks.slice(0, 2)) : stacks
  }

  if (type === 'quartal' && (q === 'min' || q === 'sus')) {
    // "So What"-type: stacked fourths + a third on top, plus plain quartal stacks
    return [[5, 10, 15, 19], [2, 7, 12, 17], [7, 12, 17, 22].map(x => x - 12 + 12)]
  }

  // 'triad' — close-position chord tones in every inversion
  const tones = [0]
  if (i3 != null) tones.push(i3)
  tones.push(i5)
  if (seventh != null && size >= 4) tones.push(seventh)
  else if (chord.explicit9 && size >= 4 && t9 != null) tones.push(t9)
  const base = [...new Set(tones)].sort((a, b) => a - b)
  for (let inv = 0; inv < base.length; inv++) {
    stacks.push(base.map((t, i) => (i < inv ? t + 12 : t)).sort((a, b) => a - b))
  }
  return stacks
}

function dropInner(stack) {
  // keep bottom, top and the most characteristic inner note
  if (stack.length <= 3) return stack
  return [stack[0], stack[2], stack[3]]
}

/** Total movement between two pitch sets (each new note to its nearest old note). */
export function voiceDistance(a, b) {
  if (!a || !a.length) return 0
  let d = 0
  for (const p of b) {
    let best = 99
    for (const q of a) { const x = Math.abs(p - q); if (x < best) best = x }
    d += best
  }
  return d + Math.abs(a[a.length - 1] - b[b.length - 1]) * 1.5
}

/**
 * Choose and place a keys voicing.
 * @param {object} chord
 * @param {object} o  { type, size, lo, hi, center, prev, rng }
 * @returns {number[]} ascending MIDI pitches
 */
export function chooseKeysVoicing(chord, o) {
  const { type = 'rootless', size = 4, lo = 50, hi = 72, prev = null, rng } = o
  const center = o.center ?? (lo + hi) / 2
  let stacks = keyStacks(chord, type, size)
  if (!stacks.length) stacks = keyStacks(chord, 'triad', size)
  let best = null
  for (const stack of stacks) {
    for (let oct = 2; oct <= 6; oct++) {
      const base = oct * 12 + chord.root
      const pitches = stack.map(i => base + i)
      if (pitches[0] < lo || pitches[pitches.length - 1] > hi) continue
      const mean = pitches.reduce((s, p) => s + p, 0) / pitches.length
      let score = Math.abs(mean - center) * (prev ? 0.35 : 1)
      if (prev) score += voiceDistance(prev, pitches)
      if (pitches[0] < 52 && pitches.length > 2 && pitches[1] - pitches[0] < 3) score += 6 // mud
      if (rng) score += rng.next() * 0.8
      if (!best || score < best.score) best = { score, pitches }
    }
  }
  if (best) return best.pitches
  // Range too tight for any stack — fall back to a plain shell near the centre
  const third = chord.i3 ?? 7
  const b = Math.round((center - 6 - chord.root) / 12) * 12 + chord.root
  return [b + third, b + (chord.i7 ?? chord.i6 ?? chord.i5)].sort((x, y) => x - y)
}

// ─── Guitar ───────────────────────────────────────────────────────────────────

export const GUITAR_TUNING = [40, 45, 50, 55, 59, 64] // E A D G B E

const guitarCache = new Map()

/**
 * All playable shapes for a chord in a given style.
 *   'strum' — open/barre chords, root (or slash bass) in the bass, 4–6 strings
 *   'jazz'  — 3–4 adjacent inner strings, 3rd + 7th required, root optional
 *   'funk'  — 3 top strings, 3rd + 7th (or 5th for triads)
 *   'power' — root-fifth-octave on the low strings
 * A shape is { frets: (number|null)[6], pitches: number[] (low→high), pos }.
 */
export function guitarShapes(chord, style) {
  const key = `${chord.key}|${style}`
  const hit = guitarCache.get(key)
  if (hit) return hit
  const shapes = buildGuitarShapes(chord, style)
  guitarCache.set(key, shapes)
  return shapes
}

function buildGuitarShapes(chord, style) {
  const { root, bass, i3, i5, i7, i6, t9, t13, quality: q } = chord
  const out = []

  if (style === 'power') {
    for (const s of [0, 1]) {
      const fret = mod12(root - GUITAR_TUNING[s])
      for (const f of [fret, fret + 12]) {
        if (f > 10) continue
        const frets = [null, null, null, null, null, null]
        frets[s] = f; frets[s + 1] = f + 2; frets[s + 2] = f + 2
        out.push(mkShape(frets))
      }
    }
    return out
  }

  const seventh = i7 ?? i6
  const required = new Set()
  if (i3 != null) required.add(mod12(root + i3))
  if (seventh != null) required.add(mod12(root + seventh))
  else required.add(mod12(root + i5))
  if (i5 !== 7 && style !== 'strum') required.add(mod12(root + i5))   // b5 / #5 define the chord
  const allowed = new Set([root, mod12(root + i5), ...required])
  if (style !== 'strum') {
    if (t9 != null && q !== 'hdim') allowed.add(mod12(root + t9))
    if (t13 != null && q === 'dom') allowed.add(mod12(root + t13))
  } else if (chord.explicit9 && t9 != null) allowed.add(mod12(root + t9))

  const stringSets = style === 'strum'
    ? [[0, 1, 2, 3, 4, 5], [1, 2, 3, 4, 5], [2, 3, 4, 5]]
    : style === 'funk'
      ? [[3, 4, 5], [2, 3, 4]]
      : [[1, 2, 3, 4], [2, 3, 4, 5], [1, 2, 3], [2, 3, 4]]
  const maxPos = style === 'strum' ? 8 : 10
  const minPos = style === 'strum' ? 0 : (style === 'funk' ? 3 : 2)

  for (const set of stringSets) {
    for (let pos = minPos; pos <= maxPos; pos++) {
      // per string: frets in the window that give an allowed pitch class
      const options = set.map(s => {
        const opts = []
        if (style === 'strum' && pos <= 2 && allowed.has(mod12(GUITAR_TUNING[s]))) opts.push(0)
        for (let f = Math.max(1, pos); f <= pos + 3; f++) {
          if (allowed.has(mod12(GUITAR_TUNING[s] + f))) opts.push(f)
        }
        return opts
      })
      if (options.some(o => o.length === 0)) continue
      const idx = new Array(set.length).fill(0)
      for (;;) {
        const frets = [null, null, null, null, null, null]
        set.forEach((s, i) => { frets[s] = options[i][idx[i]] })
        const shape = mkShape(frets)
        const pcs = shape.pitches.map(mod12)
        const pcSet = new Set(pcs)
        let ok = [...required].every(pc => pcSet.has(pc))
        if (ok && style === 'strum') ok = pcs[0] === bass
        if (ok && style !== 'strum') ok = pcSet.size >= Math.min(set.length, 3) // no doublings in small shapes
        // real grips rise string by string: no unisons, no crossings, no semitone rubs
        for (let k = 1; ok && k < shape.pitches.length; k++) {
          const step = shape.pitches[k] - shape.pitches[k - 1]
          if (step <= 0) ok = false
          else if (step === 1) ok = false
          else if (style !== 'strum' && step > 9) ok = false
        }
        if (ok) {
          const fretted = shape.frets.filter(f => f != null && f > 0)
          const span = fretted.length ? Math.max(...fretted) - Math.min(...fretted) : 0
          ok = span <= 3
          // a full-barre grip can hold at most 3 extra fingers (ignoring open strings)
          if (ok && fretted.length) {
            const lowest = Math.min(...fretted)
            const extra = fretted.filter(f => f > lowest).length
            if (extra > 3) ok = false
          }
        }
        if (ok) { shape.pos = pos; out.push(shape) }
        // odometer
        let k = 0
        while (k < idx.length && ++idx[k] >= options[k].length) { idx[k] = 0; k++ }
        if (k >= idx.length) break
      }
    }
  }
  // de-duplicate identical fret maps found from neighbouring windows
  const seen = new Set()
  return out.filter(s => { const k = s.frets.join(','); if (seen.has(k)) return false; seen.add(k); return true })
}

function mkShape(frets) {
  const pitches = []
  frets.forEach((f, s) => { if (f != null) pitches.push(GUITAR_TUNING[s] + f) })
  const fretted = frets.filter(f => f != null && f > 0)
  return { frets, pitches, pos: fretted.length ? Math.min(...fretted) : 0 }
}

/**
 * Pick a guitar shape: playable, close to the previous one, in a sweet spot.
 * @param {object} chord
 * @param {object} o { style, prev (shape), rng, center (fret) }
 */
export function chooseGuitarShape(chord, o) {
  const { style = 'strum', prev = null, rng } = o
  let shapes = guitarShapes(chord, style)
  if (!shapes.length && style !== 'strum') shapes = guitarShapes(chord, 'jazz')
  if (!shapes.length) shapes = guitarShapes(chord, 'strum')
  if (!shapes.length) shapes = guitarShapes(chord, 'power')
  const centerFret = o.center ?? (style === 'strum' ? 1 : style === 'funk' ? 8 : 5)
  let best = null
  for (const sh of shapes) {
    let score = Math.abs(sh.pos - centerFret) * (style === 'strum' ? 1.2 : 0.6)
    if (style === 'strum') score -= sh.pitches.length * 1.5 // fuller is better
    if (style === 'strum') score -= sh.frets.filter(f => f === 0).length * 0.8 // open strings ring
    if (style === 'jazz') score -= sh.pitches.length * (o.full ?? 0.8)          // fuller grips when they fit
    if (style !== 'strum') {
      // whole-tone clusters are fine in the middle of a grip, tiring when there are two
      let seconds = 0
      for (let k = 1; k < sh.pitches.length; k++) if (sh.pitches[k] - sh.pitches[k - 1] === 2) seconds++
      score += Math.max(0, seconds - 1) * 2
      const pcs = sh.pitches.map(p => ((p - chord.root) % 12 + 12) % 12)
      if (chord.i3 != null && chord.i7 != null && pcs.includes(chord.i3) && pcs.includes(chord.i7)) score -= 1 // guide tones
    }
    if (prev) score += (voiceDistance(prev.pitches, sh.pitches) / sh.pitches.length) * (style === 'strum' ? 0.6 : 2.2)
    if (rng) score += rng.next() * 0.6
    if (!best || score < best.score) best = { score, sh }
  }
  return best ? best.sh : null
}
