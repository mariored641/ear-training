/**
 * ambient.js — the ambient styles: no arrangement, every chord is held on one instrument. Pure, no React.
 * Used by useBackingTrackEngine.js and by the listening tools (custom-soundfont-v1/tools/stems.mjs).
 */
import { getChordData, parseChordSymbol } from './YamChordMap.js'

/** Style id → General MIDI program and MIDI channel. The channels match the reactive exercise. */
export const AMBIENT_GENRES = Object.freeze({
  ambient_strings:  { gm: 48, channel: 3 },
  ambient_pad:      { gm: 89, channel: 7 },
  ambient_choir:    { gm: 52, channel: 5 },
  ambient_synthstr: { gm: 50, channel: 6 },
})

/** Channel volume, 0..1. Set on every start: another style may have left its own mix on the channel. */
export const AMBIENT_VOLUME = 0.85

/** Chord symbol → ascending voicing with the root at C4..B4, extensions above it. */
export function ambientChordToMidi(symbol) {
  const { rootPitch, typeName } = parseChordSymbol(symbol)
  const { intervals } = getChordData(typeName)
  const root = 60 + rootPitch
  const notes = [root]
  for (const interval of intervals.slice(1)) {
    let note = root + interval
    while (note <= notes.at(-1)) note += 12
    notes.push(note)
  }
  return notes
}
