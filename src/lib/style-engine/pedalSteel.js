/**
 * pedalSteel.js — one string rings on while a pedal bends the other.
 *
 * That is what makes a pedal steel sound like one, and a pitch wheel cannot do it: it bends the whole channel. The pack
 * therefore holds every pitch two more times, without a pick: sliding down onto it from a semitone above (the fourth that
 * resolves to the third) on key - 48, and up onto it from a tone below on key + 48. An arrangement marks such a note with
 * `slide`, the distance it comes from. Pure, no imports: used live, by the offline exporter and by the listening tools.
 */

/** Program of the pedal steel in the custom library (custom-soundfont-v1/recorded/melodic.py, pedal_steel). */
export const PEDAL_STEEL = 107

const SHIFT = 48

/**
 * @param {Array<{pitch: number, slide?: number}>} notes  one channel
 * @returns {Array}  the same notes, the sliding ones on their own keys
 */
export function slideKeys(notes) {
  if (!notes.some(n => n.slide)) return notes
  return notes.map(({ slide, ...note }) => slide ? { ...note, pitch: note.pitch + (slide > 0 ? -SHIFT : SHIFT) } : note)
}
