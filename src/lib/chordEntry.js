/**
 * Chord entry, without any UI: the bars of a progression, a cursor that walks them, the
 * chord types on the pad, and the edits. A progression is the flat list the player keeps; a chord
 * without `beats` fills its bar, and the chords that share a bar say how many beats each one lasts.
 *
 * `meter` is a number of beats or a meter (lib/meter.js).
 */
import { noteToPc } from '../constants/neckShapes.js'
import { chordBeats } from '../utils/backingState.js'
import { asMeter, barGrids } from './meter.js'

export const MAX_BARS = 128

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

/** Bars as lists of { i, at, len }: the chord's index, the beat of the bar it starts on, and how long it lasts. */
export function barEntries(chords, meter = 4) {
  const { beats: size } = asMeter(meter)
  const bars = []
  let current = [], at = 0
  chordBeats(chords, size).forEach((len, i) => {
    current.push({ i, at, len })
    at += len
    if (at % size === 0) { bars.push(current); current = []; at = 0 }
  })
  if (current.length) bars.push(current)
  return bars
}

/** Bars as lists of chord indices, cut where the band's bars are (chordBeats). */
export const toBars = (chords, meter = 4) => barEntries(chords, meter).map(bar => bar.map(c => c.i))

/** The fewest places that hold a bar's chords: 0 one chord, 1 two, up to 3 for four (an index into barGrids). */
export function barLevel(entries, meter = 4) {
  const grids = barGrids(meter)
  const level = grids.findIndex(grid => entries.every(c => grid.includes(c.at)))
  return level < 0 ? grids.length - 1 : level
}

/**
 * Cursor = { bar, beat, level }. `bar` may be one past the end (a bar about to be added). `beat` is where in the bar the
 * next chord goes; between two chords it is a chord about to be added. `level` is the division picked on the pad:
 * without it the cursor only stops at the chords that are there.
 */
export const START = { bar: 0, beat: 0, level: 0 }
const entryAt = (bars, { bar, beat = 0 }) => bars[bar]?.find(c => c.at === beat)
export const isPending = (chords, meter, cursor) => !entryAt(barEntries(chords, meter), cursor)
export const chordAt = (chords, meter, cursor) => chords[entryAt(barEntries(chords, meter), cursor)?.i] ?? null

/** The beats of its bar where the cursor stops. */
function stops(bars, meter, { bar, level = 0 }) {
  const places = new Set([...(bars[bar] ?? []).map(c => c.at), ...(level ? barGrids(meter)[level] ?? [] : [0])])
  return [...places].sort((a, b) => a - b)
}

export function nextCursor(chords, meter, cursor) {
  const bars = barEntries(chords, meter)
  const beat = bars[cursor.bar] && stops(bars, meter, cursor).find(b => b > cursor.beat)
  if (beat) return { ...cursor, beat }
  const last = bars.length < MAX_BARS ? bars.length : bars.length - 1
  return cursor.bar >= last ? cursor : { bar: cursor.bar + 1, beat: 0, level: 0 }
}

export function prevCursor(chords, meter, cursor) {
  const bars = barEntries(chords, meter)
  const beat = stops(bars, meter, cursor).findLast(b => b < cursor.beat)
  if (beat !== undefined) return { ...cursor, beat }
  return cursor.bar === 0 ? cursor : { bar: cursor.bar - 1, beat: bars[cursor.bar - 1].at(-1).at, level: 0 }
}

/** The chord just before the cursor: what a new place starts from. */
function chordBefore(chords, meter, { bar, beat }) {
  const entries = barEntries(chords, meter)[bar]
  return entries ? chords[entries.findLast(c => c.at < beat)?.i ?? entries[0].i] : chords[chords.length - 1]
}

/** The chords of one bar written out again, each with its length. A single chord just fills the bar. */
function rewriteBar(chords, meter, entries, kept) {
  const { beats: size } = asMeter(meter)
  const written = kept.map(({ chord, at }, k) => {
    const { beats: _, ...plain } = chord
    return kept.length === 1 ? plain : { ...plain, beats: (kept[k + 1]?.at ?? size) - at }
  })
  return [...chords.slice(0, entries[0].i), ...written, ...chords.slice(entries.at(-1).i + 1)]
}

/** Put a chord at the cursor: replace the one that starts there, shorten the one that sounds there, or add a bar. */
export function putChord(chords, meter, cursor, chord) {
  const bars = barEntries(chords, meter)
  const { beats: _, ...plain } = chord
  if (cursor.bar >= bars.length) return bars.length >= MAX_BARS ? chords : [...chords, plain]
  const entries = bars[cursor.bar]
  const here = entryAt(bars, cursor)
  if (here) return chords.map((c, i) => (i !== here.i ? c : c.beats === undefined ? plain : { ...plain, beats: c.beats }))
  const kept = [...entries.map(c => ({ chord: chords[c.i], at: c.at })), { chord: plain, at: cursor.beat }].sort((a, b) => a.at - b.at)
  return rewriteBar(chords, meter, entries, kept)
}

/** Divide a bar more coarsely: only the chords that start on the places of that level stay. */
export function coarsenBar(chords, meter, bar, level) {
  const entries = barEntries(chords, meter)[bar]
  const grid = barGrids(meter)[level]
  if (!entries || entries.every(c => grid.includes(c.at))) return chords
  return rewriteBar(chords, meter, entries, entries.filter(c => grid.includes(c.at)).map(c => ({ chord: chords[c.i], at: c.at })))
}

export function deleteBar(chords, meter, bar) {
  const bars = barEntries(chords, meter)
  if (bars.length < 2 || !bars[bar]) return chords
  const gone = new Set(bars[bar].map(c => c.i))
  return chords.filter((_, i) => !gone.has(i))
}

/**
 * The same chart in another meter, bar for bar. A chord moves to the nearest place of the new bar on the same
 * division (the half of 4/4 is beat 5 of 4+3/8), and one that has no place left is dropped.
 */
export function remeter(chords, from, to) {
  const a = asMeter(from), b = asMeter(to)
  if (a.beats === b.beats && a.groups.join() === b.groups.join()) return chords
  const gridsA = barGrids(a), gridsB = barGrids(b)
  return barEntries(chords, a).flatMap(entries => {
    const level = barLevel(entries, a)
    const grid = gridsB[Math.min(level, gridsB.length - 1)]
    const same = gridsA[level].length === grid.length
    const taken = new Set()
    const kept = []
    for (const c of entries) {
      const place = gridsA[level].indexOf(c.at)
      const at = same && place >= 0 ? grid[place]
        : grid.filter(g => !taken.has(g)).sort((x, y) => Math.abs(x - c.at * b.beats / a.beats) - Math.abs(y - c.at * b.beats / a.beats))[0]
      if (at === undefined || taken.has(at) || (kept.length && at < kept.at(-1).at)) continue
      taken.add(at)
      kept.push({ chord: chords[c.i], at: kept.length ? at : 0 })
    }
    return rewriteBar(entries.map(c => chords[c.i]), b, entries.map((c, i) => ({ ...c, i })), kept)
  })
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
export function withRoot(chords, meter, cursor, root, key) {
  const here = chordAt(chords, meter, cursor)
  if (here && noteToPc(here.root) === noteToPc(root)) return { ...here, root }
  const like = here ?? chordBefore(chords, meter, cursor)
  const degree = (noteToPc(root) - noteToPc(key?.root ?? 'C') + 12) % 12
  const [triad, seventh] = DEGREES[key?.type === 'minor' ? 'minor' : 'major'][degree] ?? ['maj', '7']
  const t = typeById(isTriad(like) ? triad : seventh)
  return { root, quality: t.quality, extensions: [...t.extensions] }
}

/** A type was tapped: on the chord at the cursor, or for a new slot on the root before it. */
export function withType(chords, meter, cursor, id) {
  const base = chordAt(chords, meter, cursor) ?? { root: chordBefore(chords, meter, cursor)?.root ?? 'C' }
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
