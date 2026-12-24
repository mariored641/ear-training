/**
 * profiles.js — who is playing: family (genre) habits, moods, levels, and which family/feel a
 * backing style belongs to.
 */

/** Leap/step taste per family: index = interval in semitones (0..12). */
const STEPS = {
  jazz:    [0.10, 1.00, 1.05, 0.70, 0.55, 0.34, 0.08, 0.26, 0.14, 0.14, 0.05, 0.02, 0.05],
  latin:   [0.18, 0.80, 1.05, 0.75, 0.60, 0.45, 0.08, 0.30, 0.14, 0.14, 0.05, 0.02, 0.06],
  blues:   [0.22, 0.45, 1.05, 1.00, 0.45, 0.40, 0.08, 0.16, 0.05, 0.05, 0.05, 0.00, 0.07],
  rock:    [0.20, 0.40, 1.10, 1.00, 0.55, 0.50, 0.04, 0.26, 0.06, 0.06, 0.05, 0.00, 0.10],
  country: [0.14, 0.80, 1.10, 0.85, 0.50, 0.40, 0.05, 0.18, 0.12, 0.14, 0.03, 0.00, 0.08],
  funk:    [0.45, 0.45, 1.05, 1.00, 0.40, 0.40, 0.06, 0.24, 0.05, 0.05, 0.06, 0.00, 0.12],
}

/**
 * density: notes per beat the player reaches for · figure: chance a sentence is built around a
 * vocabulary figure · approach: chance a target is approached chromatically / enclosed
 * bend / slur / slide / grace / vib / curl: technique habits (0..1)
 */
export const FAMILIES = {
  jazz:    { steps: STEPS.jazz,    density: 2.3, figure: 0.7, approach: 0.55, bend: 0.03, slur: 0.28, slide: 0.12, grace: 0.12, vib: 0.35, curl: 0 },
  latin:   { steps: STEPS.latin,   density: 1.8, figure: 0.55, approach: 0.2,  bend: 0.02, slur: 0.25, slide: 0.18, grace: 0.12, vib: 0.5,  curl: 0 },
  blues:   { steps: STEPS.blues,   density: 2.2, figure: 0.75, approach: 0,    bend: 0.5,  slur: 0.5,  slide: 0.2,  grace: 0.2,  vib: 0.85, curl: 0.7 },
  rock:    { steps: STEPS.rock,    density: 2.4, figure: 0.65, approach: 0,    bend: 0.45, slur: 0.55, slide: 0.25, grace: 0.15, vib: 0.8,  curl: 0.15 },
  country: { steps: STEPS.country, density: 2.6, figure: 0.65, approach: 0.25, bend: 0.3,  slur: 0.5,  slide: 0.25, grace: 0.2,  vib: 0.35, curl: 0 },
  funk:    { steps: STEPS.funk,    density: 2.5, figure: 0.6,  approach: 0,    bend: 0.15, slur: 0.35, slide: 0.15, grace: 0.15, vib: 0.4,  curl: 0.35 },
}

/** Character of a phrase. Factors multiply the family habits. */
export const MOODS = {
  calm:   { density: 0.6,  long: 2.2, reg: -0.1, span: 0.7, bend: 0.8, slur: 1.1, chrom: 0.5, vel: -12, fig: 0.8 },
  sing:   { density: 0.8,  long: 1.8, reg: 0.15, span: 1.0, bend: 1.4, slur: 1.2, chrom: 0.7, vel: -3,  fig: 0.8 },
  groove: { density: 1.0,  long: 0.7, reg: -0.1, span: 0.8, bend: 0.9, slur: 0.9, chrom: 1.0, vel: 0,   fig: 1.2 },
  fire:   { density: 1.45, long: 0.5, reg: 0.3,  span: 1.3, bend: 1.2, slur: 1.2, chrom: 1.1, vel: 9,   fig: 1.1 },
  tense:  { density: 1.05, long: 1.0, reg: 0.1,  span: 1.1, bend: 1.0, slur: 1.0, chrom: 1.4, vel: 3,   fig: 1.0 },
}
export const MOOD_IDS = Object.keys(MOODS)

/** Fastest playing the student is asked to follow, in notes per second. */
export const LEVELS = {
  1: { nps: 4.3, density: 0.62, approach: 0.4, figMax: 4.3 },
  2: { nps: 6.9, density: 1.0,  approach: 1.0, figMax: 7.2 },
  3: { nps: 10.5, density: 1.35, approach: 1.2, figMax: 11 },
}

/** Family + rhythmic feel of a backing style. swing = share of the beat taken by the first eighth. */
export function styleProfile({ id = '', family = null, tempo = 120 }) {
  const jazzSwing = Math.max(0.54, Math.min(0.67, 0.667 - (tempo - 110) * 0.0009))
  const is = (...parts) => parts.some(p => id.includes(p))
  if (is('bossa', 'samba', 'mambo', 'salsa', 'chacha')) return { family: 'latin', feel: 'straight', swing: 0.5 }
  if (id === 'latin_54') return { family: 'jazz', feel: 'swing', swing: jazzSwing }
  if (is('reggae')) return { family: 'funk', feel: 'straight', swing: 0.55 }
  if (is('funk')) return { family: 'funk', feel: 'straight', swing: 0.5 }
  if (is('jazz')) return { family: 'jazz', feel: 'swing', swing: jazzSwing }
  if (is('blues')) {
    if (is('twelve')) return { family: 'blues', feel: 'triplet', swing: 0.667 }
    if (is('chicago')) return { family: 'blues', feel: 'triplet', swing: 0.667 }
    if (is('texas')) return { family: 'blues', feel: 'swing', swing: 0.62 }
    return { family: 'blues', feel: 'straight', swing: 0.5 }          // minor soul, British
  }
  if (is('western')) return { family: 'country', feel: 'swing', swing: 0.64 }
  if (is('country')) return { family: 'country', feel: 'straight', swing: 0.5 }
  if (is('southern')) return { family: 'rock', feel: 'straight', swing: 0.55 }
  if (FAMILIES[family]) return { family, feel: family === 'jazz' ? 'swing' : 'straight', swing: family === 'jazz' ? jazzSwing : 0.5 }
  return { family: 'rock', feel: 'straight', swing: 0.5 }
}
