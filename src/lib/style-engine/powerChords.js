/**
 * powerChords.js — a distorted power chord is one sound, not two or three.
 *
 * An amplifier distorts the sum of the strings: root and fifth grind against each other and sound
 * like one thick note. Two separately distorted samples can never do that. The overdrive and
 * distortion packs of the custom library therefore hold whole recorded-through-the-amp power chords
 * on keys 88-111. This module finds root + fifth (+ octave) struck together and plays that key.
 *
 * Pure, no imports: used live, by the offline exporter and by the listening tools.
 */

/** Overdrive and distortion guitar: the packs that hold power chords. */
export const POWER_CHORD_PROGRAMS = Object.freeze([29, 30])
/** The chord on root R sits on key R + 48. Roots E2 (40) to D#4 (63). */
export const POWER_CHORD_OFFSET = 48
/** Strings of one stroke start within this many seconds. */
export const STRUM_SECONDS = 0.035

const LOWEST = 40, HIGHEST = 63
const SHAPE = [0, 7, 12]

/**
 * @param {Array<{position: number, duration: number, pitch: number, velocity: number}>} notes  one channel
 * @param {number} strum  STRUM_SECONDS in the unit of `position` (beats)
 * @returns {Array}  the same notes, with every pure power chord replaced by one note
 */
export function joinPowerChords(notes, strum) {
  if (notes.length < 2) return notes
  const sorted = [...notes].sort((a, b) => a.position - b.position || a.pitch - b.pitch)
  const used = new Set()
  const out = []
  sorted.forEach((note, i) => {
    if (used.has(i)) return
    const stroke = []
    for (let k = i; k < sorted.length && sorted[k].position - note.position < strum; k++) {
      if (!used.has(k)) stroke.push(k)
    }
    const at = pitch => stroke.find(k => sorted[k].pitch === pitch)
    const root = stroke.length > 3 ? undefined : stroke.find(k => {
      const p = sorted[k].pitch
      return p >= LOWEST && p <= HIGHEST && at(p + 7) !== undefined
        && stroke.every(j => SHAPE.includes(sorted[j].pitch - p))
    })
    const chord = stroke.map(k => sorted[k])
    stroke.forEach(k => used.add(k))
    if (root === undefined) { out.push(...chord); return }        // any other chord stays whole
    const position = Math.min(...chord.map(n => n.position))
    out.push({
      ...sorted[root],
      pitch: sorted[root].pitch + POWER_CHORD_OFFSET,
      velocity: Math.max(...chord.map(n => n.velocity)),
      position,
      duration: Math.max(...chord.map(n => n.position + n.duration)) - position,
    })
  })
  return out
}
