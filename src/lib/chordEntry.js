/**
 * Chord entry, without any UI: bars and halves of a progression, a cursor that walks them, the
 * chord types on the pad, and the edits. A progression is the flat list the player keeps; a chord
 * without `beats` fills its bar, two chords with `beats: 2` share one.
 */
import { noteToPc } from '../constants/neckShapes.js'
import { chordBeats } from '../utils/backingState.js'

export const MAX_BARS = 64

const type = (label, quality, ...extensions) => ({ id: label, label, quality, extensions })
/** One tap = a complete chord type. A row is a family; the first of each row is its plain form. */
export const CHORD_FAMILIES = [
  { id: 'major', types: [type('maj', 'major'), type('maj7', 'major', 'maj7'), type('maj9', 'major', 'maj7', '9'), type('maj#11', 'major', 'maj7', '#11'), type('add9', 'major', 'add9'), type('sus2', 'sus2')] },
  { id: 'minor', types: [type('m', 'minor'), type('m7', 'minor', '7'), type('m9', 'minor', '7', '9'), type('m11', 'minor', '7', '11'), type('mMaj7', 'minor', 'maj7'), type('madd9', 'minor', 'add9')] },
  { id: 'dominant', types: [type('7', 'major', '7'), type('9', 'major', '7', '9'), type('13', 'major', '7', '13'), type('7b9', 'major', '7', 'b9'), type('7#9', 'major', '7', '#9'), type('7#5', 'augmented', '7')] },
  { id: 'other', types: [type('ø', 'halfDim'), type('dim', 'diminished'), type('dim7', 'diminished', '7'), type('aug', 'augmented'), type('sus4', 'sus4'), type('7sus4', 'sus4', '7')] },
]
const TYPES = CHORD_FAMILIES.flatMap(f => f.types)

const sameSet = (a = [], b = []) => a.length === b.length && a.every(x => b.includes(x))
/** The pad's button for a chord, or null for a chord it has no button for (kept as it is). */
export const typeOf = chord => (chord && TYPES.find(t => t.quality === (chord.quality || 'major') && sameSet(t.extensions, chord.extensions))) || null
const typeById = id => TYPES.find(t => t.id === id)

/** Bars as lists of chord indices, cut where the band's bars are (chordBeats). */
export function toBars(chords, beatsPerBar = 4) {
  const bars = []
  let current = [], beats = 0
  chordBeats(chords, beatsPerBar).forEach((length, i) => {
    current.push(i)
    beats += length
    if (beats % beatsPerBar === 0) { bars.push(current); current = [] }
  })
  if (current.length) bars.push(current)
  return bars
}

/** Cursor = { bar, half }. `bar` may be one past the end (a bar about to be added); `half` 1 of an unsplit bar is a half about to be added. */
export const isPending = (bars, { bar, half }) => bar >= bars.length || half >= bars[bar].length

export function nextCursor(bars, { bar, half }) {
  if (bars[bar] && half < bars[bar].length - 1) return { bar, half: half + 1 }
  const last = bars.length < MAX_BARS ? bars.length : bars.length - 1
  return bar >= last ? { bar, half } : { bar: bar + 1, half: 0 }
}

export function prevCursor(bars, { bar, half }) {
  if (half > 0) return { bar, half: half - 1 }
  return bar === 0 ? { bar, half } : { bar: bar - 1, half: bars[bar - 1].length - 1 }
}

export const chordAt = (chords, bars, cursor) => (isPending(bars, cursor) ? null : chords[bars[cursor.bar][cursor.half]])

/** The chord just before the cursor: what a new slot starts from. */
function chordBefore(chords, bars, { bar, half }) {
  if (bar < bars.length) return chords[bars[bar][Math.min(half, bars[bar].length) - 1] ?? bars[bar][0]]
  return chords[chords.length - 1]
}

/** Put a chord at the cursor: replace, split the bar in two, or add a bar. */
export function putChord(chords, beatsPerBar, cursor, chord) {
  const bars = toBars(chords, beatsPerBar)
  const { beats: _, ...plain } = chord
  if (cursor.bar >= bars.length) return bars.length >= MAX_BARS ? chords : [...chords, plain]
  const indices = bars[cursor.bar]
  const next = [...chords]
  if (cursor.half < indices.length) {
    const at = indices[cursor.half]
    next[at] = chords[at].beats === undefined ? plain : { ...plain, beats: chords[at].beats }
    return next
  }
  next.splice(indices[0], 1, { ...chords[indices[0]], beats: 2 }, { ...plain, beats: 2 })
  return next
}

/** A split bar becomes one chord again: its first. */
export function joinBar(chords, beatsPerBar, bar) {
  const indices = toBars(chords, beatsPerBar)[bar]
  if (!indices || indices.length < 2) return chords
  const { beats: _, ...first } = chords[indices[0]]
  return [...chords.slice(0, indices[0]), first, ...chords.slice(indices[0] + indices.length)]
}

export function deleteBar(chords, beatsPerBar, bar) {
  const bars = toBars(chords, beatsPerBar)
  if (bars.length < 2 || !bars[bar]) return chords
  return chords.filter((_, i) => !bars[bar].includes(i))
}

// Chords of the key on its seven degrees, as triads and as sevenths.
const DEGREES = {
  major: { 0: ['maj', 'maj7'], 2: ['m', 'm7'], 4: ['m', 'm7'], 5: ['maj', 'maj7'], 7: ['maj', '7'], 9: ['m', 'm7'], 11: ['dim', 'ø'] },
  minor: { 0: ['m', 'm7'], 2: ['dim', 'ø'], 3: ['maj', 'maj7'], 5: ['m', 'm7'], 7: ['m', 'm7'], 8: ['maj', 'maj7'], 10: ['maj', '7'] },
}
const isTriad = chord => !(chord?.extensions?.length) && chord?.quality !== 'halfDim'

/**
 * A root was tapped. The type is the one the key has on that root, as a triad or a seventh like the
 * chord that was there (or before): in C, over sevenths, D gives Dm7 and G gives G7. Outside the key
 * it is major / dominant. The same root again changes nothing.
 */
export function withRoot(chords, beatsPerBar, cursor, root, key) {
  const bars = toBars(chords, beatsPerBar)
  const here = chordAt(chords, bars, cursor)
  if (here && noteToPc(here.root) === noteToPc(root)) return { ...here, root }
  const like = here ?? chordBefore(chords, bars, cursor)
  const degree = (noteToPc(root) - noteToPc(key?.root ?? 'C') + 12) % 12
  const [triad, seventh] = DEGREES[key?.type === 'minor' ? 'minor' : 'major'][degree] ?? ['maj', '7']
  const t = typeById(isTriad(like) ? triad : seventh)
  return { root, quality: t.quality, extensions: [...t.extensions] }
}

/** A type was tapped: on the chord at the cursor, or for a new slot on the root before it. */
export function withType(chords, beatsPerBar, cursor, id) {
  const bars = toBars(chords, beatsPerBar)
  const base = chordAt(chords, bars, cursor) ?? { root: chordBefore(chords, bars, cursor)?.root ?? 'C' }
  const t = typeById(id)
  const chord = { root: base.root, quality: t.quality, extensions: [...t.extensions] }
  return base.bassNote ? { ...chord, bassNote: base.bassNote } : chord
}

/** Slash bass on the chord at the cursor; the same note again, or the root, removes it. */
export function withBass(chord, note) {
  const { bassNote, ...plain } = chord
  if (noteToPc(note) === noteToPc(chord.root) || (bassNote && noteToPc(bassNote) === noteToPc(note))) return plain
  return { ...plain, bassNote: note }
}
