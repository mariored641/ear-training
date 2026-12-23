/**
 * latinKit.js — hand percussion written for a Latin kit.
 *
 * Four Yamaha styles write their congas, bongos and timbales for a "Cuban" / "Pop Latin" kit whose
 * notes 22-82 mean other things than in General MIDI: on a normal kit the conga part came out as
 * metronome clicks, snare rolls and hi-hats, and the shaker as a guiro. Their percussion channel is
 * moved to the right keys when the style is loaded. Strokes that General MIDI does not have live on
 * keys 88-105 of the Latin kit (custom-soundfont-v1/recorded/drums.py, hand_drums).
 */

/** Style id → the source channel that was written for a Latin kit (the other drum channel is plain GM). */
export const LATIN_KIT_CHANNEL = Object.freeze({
  jazz_cool: '8',
  latin_mambo: '8',
  latin_fastbossa: '8',
  latin_chacha: '9',
})

/** Latin kit note → our key. Notes that are not listed mean the same as in General MIDI. */
export const LATIN_KEYS = Object.freeze({
  // conga: tip, heel, open, mute, open slap, slap, muted slap; tumba: tip, heel, open, mute
  22: 88, 23: 89, 24: 90, 25: 91, 26: 92, 27: 93, 28: 94, 29: 95, 30: 96, 31: 97, 32: 98,
  // bongo high: open, rim, tip, heel, slap; bongo low: open, then the same strokes
  36: 60, 37: 60, 38: 99, 39: 100, 40: 101, 41: 102, 42: 61, 43: 61, 44: 99, 45: 100, 46: 101, 47: 102,
  // timbales and their shells, cowbells
  48: 66, 53: 103, 54: 65, 59: 104, 60: 105, 61: 56, 62: 56, 63: 56,
  // guiro, tambourine, maracas, shaker, cabasa, triangle
  64: 73, 65: 74, 68: 54, 72: 70, 73: 82, 74: 69, 81: 80, 82: 81,
})

/** Keys above General MIDI, for libraries without a Latin kit (the A/B lab only). */
export const HAND_TO_GM = Object.freeze({
  88: 62, 89: 62, 90: 63, 91: 62, 92: 63, 93: 62, 94: 62, 95: 64, 96: 64, 97: 64, 98: 64,
  99: 60, 100: 60, 101: 60, 102: 60, 103: 76, 104: 76, 105: 56,
})

/** Returns the style with its Latin channel on our keys. Every other style comes back untouched. */
export function remapLatinKit(style, id = style?.id) {
  const source = LATIN_KIT_CHANNEL[id]
  if (!source || !style?.parts) return style
  const parts = Object.fromEntries(Object.entries(style.parts).map(([name, part]) => {
    const channel = part?.channels?.[source]
    if (!channel?.notes?.length) return [name, part]
    const notes = channel.notes.map(n => ({ ...n, pitch: LATIN_KEYS[n.pitch] ?? n.pitch }))
    return [name, { ...part, channels: { ...part.channels, [source]: { ...channel, notes } } }]
  }))
  return { ...style, parts }
}
