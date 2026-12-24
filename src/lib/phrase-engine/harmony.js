/**
 * harmony.js — what every pitch means at a given moment.
 *
 * tonality()  finds the tonic and working scale of a progression.
 * palette()   labels the 12 pitch classes over one chord (root / guide / fifth / color / scale /
 *             avoid / blue / chrom / out). The families weigh those labels differently, which is
 *             most of what makes a blues line sound unlike a jazz line over the same chords.
 */
import { parseChord, mod12, estimateKey, NOTE_PC } from '../gen-engine/theory.js'

const MAJOR = [0, 2, 4, 5, 7, 9, 11]
const MINOR = [0, 2, 3, 5, 7, 8, 10]

const pcsOf = c => c.tones.map(t => mod12(c.root + t))

/**
 * @param {{ symbols: string[], key: {root:string,type:string}, family: string, scale?: number[]|null }} o
 *        scale: pitch classes the student chose on the neck, or { follow: intervals } for a scale that
 *        moves with the chord root (null = follow the key).
 */
export function tonality({ symbols, key, family, scale = null }) {
  const chords = symbols.map(parseChord)
  let tonic = NOTE_PC[key?.root] ?? 0
  let mode = key?.type === 'minor' ? 'minor' : 'major'
  const first = chords[0]
  if (family === 'blues' && first) {
    tonic = first.root
    // Blues colours belong over dominants and plain triads; a maj7 vamp wants a major line.
    mode = ['min', 'hdim'].includes(first.quality) ? 'minor' : first.i7 === 11 ? 'major' : 'blues'
  } else if (chords.length) {
    // A stale key setting (chords edited by hand) must not drag the whole line out of tune.
    const fit = (t, m) => {
      const set = new Set((m === 'minor' ? MINOR : MAJOR).map(i => mod12(t + i)))
      const all = chords.flatMap(pcsOf)
      return all.filter(p => set.has(p)).length / all.length
    }
    const est = estimateKey(chords)
    // (Em7 A7 in E minor is dorian, not a wrong key: one foreign note is no reason to move the tonic.)
    if (fit(tonic, mode) < 0.8 && fit(est.tonic, est.mode) - fit(tonic, mode) > 0.12) { tonic = est.tonic; mode = est.mode }
  }

  // Bend the key scale to the chart: A G D in "A major" is played with a G natural.
  let pcs = (mode === 'minor' ? MINOR : MAJOR).map(i => mod12(tonic + i))
  const used = new Set(chords.flatMap(pcsOf))
  pcs = pcs.map(p => {
    if (used.has(p) || p === tonic) return p
    for (const alt of [mod12(p - 1), mod12(p + 1)]) if (used.has(alt) && !pcs.includes(alt)) return alt
    return p
  })
  // Minor-pentatonic root of the working scale: the tonic in minor, the relative minor in major.
  const pentRoot = mode === 'major' ? mod12(tonic + 9) : tonic
  return { tonic, mode, pcs: new Set(pcs), pentRoot, student: scale?.follow ? { follow: scale.follow } : scale?.length ? new Set(scale) : null }
}

/** Chord scale inside the key: chord tones plus the key notes that do not fight an altered chord tone. */
function chordScale(chord, ton) {
  const tones = pcsOf(chord)
  if (!ton.pcs.has(chord.root)) return new Set(chord.scale.map(i => mod12(chord.root + i)))
  const set = new Set(tones)
  for (const p of ton.pcs) {
    const fights = tones.some(t => !ton.pcs.has(t) && (mod12(t - p) === 1 || mod12(p - t) === 1))
    if (!fights) set.add(p)
  }
  return set
}

const BLUES = {
  minor: [0, 3, 5, 7, 10],
  major: [0, 2, 4, 7, 9],
  mix:   [0, 2, 3, 4, 5, 7, 9, 10],
}

/**
 * @returns {string[]} kind of each pitch class (index = absolute pitch class)
 * @param {'minor'|'major'|'mix'} flavour  blues colour of this phrase
 */
export function palette(chord, ton, family, flavour = 'minor') {
  const set = ton.student ? new Set(ton.student.follow ? ton.student.follow.map(i => mod12(chord.root + i)) : ton.student)
    : ton.mode === 'blues' ? new Set(BLUES[flavour].map(i => mod12(ton.tonic + i)))
    : chordScale(chord, ton)
  const kinds = new Array(12).fill('chrom')
  const tones = pcsOf(chord)
  const altered = chord.altered || (chord.quality === 'dom' && ton.mode === 'minor')
  // The key's major third against the b7 of the IV chord is the one blues note that sounds like a mistake.
  if (ton.mode === 'blues' && tones.includes(mod12(ton.tonic + 3))) set.delete(mod12(ton.tonic + 4))

  for (let p = 0; p < 12; p++) {
    const d = mod12(p - chord.root)
    const key = mod12(p - ton.tonic)
    if (chord.tones.includes(d) && !(ton.student && !set.has(p))) {
      kinds[p] = d === 0 ? 'root' : d === chord.i3 || d === chord.i7 ? 'guide' : d === chord.i5 ? 'fifth' : 'color'
    } else if (set.has(p)) {
      const overChordTone = tones.includes(mod12(p - 1))
      const lydian = d === 6 && chord.i3 === 4 && chord.t11 !== 6 && family !== 'jazz' && family !== 'latin'
      if ((overChordTone || lydian) && !(altered && d === 1) && ton.mode !== 'blues') kinds[p] = 'avoid'
      else kinds[p] = d === 2 || d === 9 || (d === 6 && chord.t11 === 6) ? 'color' : 'scale'
    } else if (ton.student) {
      continue                                   // the student chose the notes: nothing is added to them
    } else if (family === 'country' ? d === 3 && chord.i3 === 4
      : family === 'blues' || family === 'rock' || family === 'funk' ? key === 6 || (key === 3 && ton.mode !== 'minor')
      : false) {
      kinds[p] = 'blue'
    }
  }
  return kinds
}

/** Weight of a label at metric strength 0 (strong) / 1 (beat) / 2 (off the beat). */
export const KIND_WEIGHTS = {
  jazz: {
    root: [0.7, 0.7, 0.7], guide: [1.35, 1.1, 1], fifth: [0.8, 0.8, 0.9], color: [0.7, 0.9, 1],
    scale: [0.12, 0.5, 1], avoid: [0.01, 0.12, 0.6], blue: [0.05, 0.15, 0.25], chrom: [0.002, 0.02, 0.3],
  },
  latin: {
    root: [0.7, 0.7, 0.7], guide: [1.3, 1.1, 1], fifth: [0.9, 0.9, 0.9], color: [0.9, 1, 1],
    scale: [0.14, 0.5, 1], avoid: [0.01, 0.1, 0.5], blue: [0, 0.02, 0.05], chrom: [0.001, 0.01, 0.12],
  },
  blues: {
    root: [1.15, 1, 1], guide: [1.4, 1.15, 0.95], fifth: [1, 1, 1], color: [0.45, 0.7, 0.8],
    scale: [0.35, 0.8, 1], avoid: [0.06, 0.35, 0.7], blue: [0.12, 0.3, 0.55], chrom: [0.0005, 0.004, 0.03],
  },
  rock: {
    root: [1.2, 1, 1], guide: [1.2, 1, 0.9], fifth: [1.1, 1, 1], color: [0.4, 0.75, 0.9],
    scale: [0.22, 0.7, 1], avoid: [0.02, 0.2, 0.55], blue: [0.02, 0.05, 0.12], chrom: [0.0002, 0.001, 0.006],
  },
  country: {
    root: [1.1, 1, 1], guide: [1.3, 1.1, 1], fifth: [1.1, 1, 1], color: [0.6, 0.9, 1],
    scale: [0.12, 0.45, 0.9], avoid: [0.01, 0.12, 0.5], blue: [0.02, 0.1, 0.45], chrom: [0.0005, 0.01, 0.13],
  },
  funk: {
    root: [1.2, 1, 1], guide: [1.1, 1, 0.9], fifth: [1, 1, 1], color: [0.7, 0.9, 0.9],
    scale: [0.3, 0.75, 1], avoid: [0.02, 0.2, 0.5], blue: [0.05, 0.12, 0.35], chrom: [0.0005, 0.004, 0.04],
  },
}
