import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CHORD_FAMILIES, MAX_BARS, typeOf, toBars, nextCursor, prevCursor, chordAt, isPending, putChord, joinBar, deleteBar, withRoot, withType, withBass,
} from '../src/lib/chordEntry.js'
import { oldChordToSymbol } from '../src/utils/chordSymbol.js'
import { chordDisplayName } from '../src/utils/chordName.js'
import { parseChordSymbol } from '../src/lib/style-engine/YamChordMap.js'

const C = { root: 'C', quality: 'major', extensions: [] }
const C7 = { root: 'C', quality: 'major', extensions: ['maj7'] }
const key = { root: 'C', type: 'major' }
const names = chords => chords.map(c => chordDisplayName(c) + (c.beats ? `:${c.beats}` : '')).join(' ')

/** What the pad does on a tap. */
function pad(chords, cursor = { bar: 0, half: 0 }, bpb = 4) {
  const s = { chords, cursor }
  const put = c => { s.chords = putChord(s.chords, bpb, s.cursor, c); return s }
  s.root = r => put(withRoot(s.chords, bpb, s.cursor, r, key))
  s.type = t => put(withType(s.chords, bpb, s.cursor, t))
  s.next = () => { s.cursor = nextCursor(toBars(s.chords, bpb), s.cursor); return s }
  s.half = () => { s.cursor = { ...s.cursor, half: 1 }; return s }
  return s
}

test('four chords in a row: root, next, root, next', () => {
  assert.equal(names(pad([C7, C7, C7, C7]).root('D').next().root('G').next().root('C').next().root('A').chords), 'Dm7 G7 Cmaj7 Am7')
  assert.equal(names(pad([C, C, C, C]).root('A').next().root('F').next().root('C').next().root('G').chords), 'Am F C G')
})

test('walking past the end adds a bar only when a chord is chosen', () => {
  const s = pad([C]).next()
  assert.deepEqual(s.cursor, { bar: 1, half: 0 })
  assert.equal(s.chords.length, 1)
  assert.equal(names(s.root('G').next().root('A').type('m7').chords), 'C G Am7')
})

test('the second half splits the bar only when a chord is chosen, and next goes through both halves', () => {
  const s = pad([C, C]).half()
  assert.equal(isPending(toBars(s.chords), s.cursor), true)
  assert.deepEqual(nextCursor(toBars(s.chords), s.cursor), { bar: 1, half: 0 })
  s.root('G')
  assert.equal(names(s.chords), 'C:2 G:2 C')
  const bars = toBars(s.chords)
  assert.deepEqual(nextCursor(bars, { bar: 0, half: 0 }), { bar: 0, half: 1 })
  assert.deepEqual(prevCursor(bars, { bar: 1, half: 0 }), { bar: 0, half: 1 })
  assert.equal(names(joinBar(s.chords, 4, 0)), 'C C')
  assert.equal(names(deleteBar(s.chords, 4, 0)), 'C')
  assert.equal(names(deleteBar([C], 4, 0)), 'C')              // a chart always has a bar
})

test('replacing half a bar keeps its length', () => {
  const s = pad([{ ...C, beats: 2 }, { ...C, beats: 2 }, C], { bar: 0, half: 1 }).type('m')
  assert.equal(names(s.chords), 'C:2 Cm:2 C')
  assert.equal(toBars(s.chords).length, 2)
})

test('a waltz: two chords in a bar of three are still one bar', () => {
  const s = pad([C, C], { bar: 0, half: 0 }, 3).half().root('G')
  assert.deepEqual(toBars(s.chords, 3), [[0, 1], [2]])
  assert.equal(names(joinBar(s.chords, 3, 0)), 'C C')
})

test('the form stops at the maximum length', () => {
  const full = Array(MAX_BARS).fill(C)
  assert.deepEqual(nextCursor(toBars(full), { bar: MAX_BARS - 1, half: 0 }), { bar: MAX_BARS - 1, half: 0 })
  assert.equal(putChord(full, 4, { bar: MAX_BARS, half: 0 }, C).length, MAX_BARS)
})

test('the root guesses the type from the key, and never touches the chord when it is the same root', () => {
  const guess = (r, k, like = C) => chordDisplayName(withRoot([like], 4, { bar: 0, half: 0 }, r, k))
  assert.equal(guess('B', key), 'Bdim')
  assert.equal(guess('Eb', key), 'Eb')
  assert.equal(guess('Eb', key, C7), 'Eb7')
  assert.equal(guess('D', { root: 'A', type: 'minor' }), 'Dm')
  assert.equal(guess('G', { root: 'A', type: 'minor' }, C7), 'G7')
  const sus = { root: 'C', quality: 'sus4', extensions: ['7'], bassNote: 'G' }
  assert.deepEqual(withRoot([sus], 4, { bar: 0, half: 0 }, 'C', key), sus)
})

test('slash bass: set, change, remove', () => {
  const e = withBass(C, 'E')
  assert.equal(chordDisplayName(e), 'C/E')
  assert.equal(withBass(e, 'G').bassNote, 'G')
  assert.equal('bassNote' in withBass(e, 'E'), false)
  assert.equal('bassNote' in withBass(e, 'C'), false)
})

test('every type on the pad is distinct, finds its button again, and is what the band and the neck play', () => {
  const seen = new Set()
  for (const { id, types } of CHORD_FAMILIES) {
    assert.equal(types.length, 6)
    for (const t of types) {
      const chord = { root: 'Bb', quality: t.quality, extensions: t.extensions }
      assert.equal(typeOf(chord)?.id, t.id)
      const band = parseChordSymbol(oldChordToSymbol(chord))
      const neck = parseChordSymbol(chordDisplayName(chord))
      assert.equal(neck.typeName, band.typeName, `${id} ${t.id}: neck ${neck.typeName}, band ${band.typeName}`)
      assert.equal(neck.rootPitch, 10)
      assert.ok(!seen.has(band.typeName), `${t.id} sounds like another button (${band.typeName})`)
      seen.add(band.typeName)
    }
  }
  assert.equal(chordAt([C], [[0]], { bar: 0, half: 0 }), C)
})
