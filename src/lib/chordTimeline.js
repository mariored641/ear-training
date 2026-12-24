/**
 * Chord timeline for the live neck: the chart as proportional segments.
 *
 * Consecutive bars on the same chord become one segment, so "Am | Am | G7 | G7"
 * reads as two blocks and the width of a block is how long the chord lasts.
 * Pure layout, no DOM: the component measures its width and draws the result.
 */
import { chordSpans } from './arpeggioLookahead.js'

/** Average glyph width of the chord font, in em. Slightly generous, so labels never clip. */
const GLYPH_EM = 0.62
const LABEL_PAD = 8
const MIN_BAR_PX = 40
const ROW_CHOICES = [16, 8, 4, 2, 1]

/** Merge neighbouring chords with the same name. `from`/`to` are chord indices (inclusive). */
export function buildSegments(chords, beatsPerBar, nameOf) {
  const segments = []
  for (const span of chordSpans(chords, beatsPerBar)) {
    const name = nameOf(chords[span.index])
    const last = segments[segments.length - 1]
    if (last && last.name === name) {
      last.to = span.index
      last.endBeat = span.endBeat
    } else {
      segments.push({ name, from: span.index, to: span.index, startBeat: span.startBeat, endBeat: span.endBeat })
    }
  }
  return segments
}

export const segmentOfChord = (segments, chordIndex) => (
  segments.findIndex(s => chordIndex >= s.from && chordIndex <= s.to)
)

/** Largest font (px, up to `maxFont`) at which `name` fits a box of `boxPx`. */
export function labelFont(name, boxPx, maxFont) {
  const chars = Math.max(1, String(name).length)
  return Math.min(maxFont, Math.max(0, boxPx - LABEL_PAD) / (chars * GLYPH_EM))
}

function rowsFor(segments, totalBeats, rowBeats) {
  const rows = []
  for (let start = 0; start < totalBeats; start += rowBeats) {
    const end = start + rowBeats
    const pieces = []
    segments.forEach((s, segment) => {
      const a = Math.max(s.startBeat, start)
      const b = Math.min(s.endBeat, end)
      if (b > a) pieces.push({ segment, name: s.name, left: (a - start) / rowBeats, width: (b - a) / rowBeats })
    })
    rows.push({ startBeat: start, endBeat: end, pieces })
  }
  return rows
}

/**
 * Split the timeline into rows. As many bars per row as stay readable, preferring a
 * count that divides the form (a 12-bar blues on a phone is 3 rows of 4, not 8 + 4).
 */
export function layoutTimeline({ segments, beatsPerBar, width, maxFont, minFont = 15 }) {
  const totalBeats = segments.length ? segments[segments.length - 1].endBeat : 0
  if (!totalBeats || !(width > 0)) return { barsPerRow: 0, rowBeats: 0, totalBeats, rows: [] }
  const totalBars = Math.ceil(totalBeats / beatsPerBar)
  const choices = [...new Set([...(totalBars <= 16 ? [totalBars] : []), ...ROW_CHOICES])]
    .filter(n => n <= totalBars)
    .sort((a, b) => b - a)
  const options = choices.map(barsPerRow => ({ barsPerRow, rows: rowsFor(segments, totalBeats, barsPerRow * beatsPerBar) }))
  const readable = options.filter(o => (
    width / o.barsPerRow >= MIN_BAR_PX
    && o.rows.every(r => r.pieces.every(p => labelFont(p.name, p.width * width, maxFont) >= minFont))
  ))
  const best = readable.find(o => o.barsPerRow >= 4 && totalBars % o.barsPerRow === 0)
    ?? readable[0]
    ?? options[options.length - 1]
  const rows = best.rows.map(r => ({
    ...r,
    pieces: r.pieces.map(p => ({ ...p, font: Math.floor(labelFont(p.name, p.width * width, maxFont)) })),
  }))
  return { barsPerRow: best.barsPerRow, rowBeats: best.barsPerRow * beatsPerBar, totalBeats, rows }
}

/**
 * Frets to draw for one position. A wide neck starts at the nut whenever the position
 * fits; a narrow one shows the position with a fret on each side.
 */
export function positionFretWindow({ fretStart, fretEnd, fit, frets = 24 }) {
  const need = fretEnd - fretStart + 3
  const count = Math.min(frets + 1, Math.max(need, fit))
  if (count >= 12 && fretEnd + 1 < count) return [0, count - 1]
  const spare = Math.floor((count - need) / 2)
  const from = Math.max(0, Math.min(fretStart - 1 - spare, frets + 1 - count))
  // One fret short of the nut: start at the nut instead of cutting it off.
  return from === 1 ? [0, count - 1] : [from, Math.min(frets, from + count - 1)]
}
