import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CHORD_FAMILIES, MAX_BARS, START, typeOf, toBars, barEntries, barLevel, nextCursor, prevCursor, chordAt, isPending, putChord, coarsenBar, remeter, deleteBar, withRoot, withType, withBass,
} from '../src/lib/chordEntry.js'
import { oldChordToSymbol } from '../src/utils/chordSymbol.js'
import { chordDisplayName } from '../src/utils/chordName.js'
import { barGrids, parseMeter } from '../src/lib/meter.js'
import { chordBeats } from '../src/utils/backingState.js'
import { parseChordSymbol } from '../src/lib/style-engine/YamChordMap.js'

const C = { root: 'C', quality: 'major', extensions: [] }
const C7 = { root: 'C', quality: 'major', extensions: ['maj7'] }
const key = { root: 'C', type: 'major' }
const names = chords => chords.map(c => chordDisplayName(c) + (c.beats ? `:${c.beats}` : '')).join(' ')

/** What the pad does on a tap. */
function pad(chords, cursor = START, bpb = 4) {
  const s = { chords, cursor }
  const put = c => { s.chords = putChord(s.chords, bpb, s.cursor, c); return s }
  s.root = r => put(withRoot(s.chords, bpb, s.cursor, r, key))
  s.type = t => put(withType(s.chords, bpb, s.cursor, t))
  s.next = () => { s.cursor = nextCursor(s.chords, bpb, s.cursor); return s }
  s.half = () => { s.cursor = { ...s.cursor, beat: 2, level: 1 }; return s }
  s.beat = beat => { s.cursor = { ...s.cursor, beat, level: 3 }; return s }   // four places
  return s
}

test('four chords in a row: root, next, root, next', () => {
  assert.equal(names(pad([C7, C7, C7, C7]).root('D').next().root('G').next().root('C').next().root('A').chords), 'Dm7 G7 Cmaj7 Am7')
  assert.equal(names(pad([C, C, C, C]).root('A').next().root('F').next().root('C').next().root('G').chords), 'Am F C G')
})

test('walking past the end adds a bar only when a chord is chosen', () => {
  const s = pad([C]).next()
  assert.deepEqual(s.cursor, { ...START, bar: 1 })
  assert.equal(s.chords.length, 1)
  assert.equal(names(s.root('G').next().root('A').type('m7').chords), 'C G Am7')
})

test('the second half splits the bar only when a chord is chosen, and next goes through both halves', () => {
  const s = pad([C, C]).half()
  assert.equal(isPending(s.chords, 4, s.cursor), true)
  assert.deepEqual(nextCursor(s.chords, 4, s.cursor), { ...START, bar: 1 })
  s.root('G')
  assert.equal(names(s.chords), 'C:2 G:2 C')
  assert.deepEqual(nextCursor(s.chords, 4, START), { ...START, beat: 2 })
  assert.deepEqual(prevCursor(s.chords, 4, { ...START, bar: 1 }), { ...START, beat: 2 })
  assert.equal(names(coarsenBar(s.chords, 4, 0, 0)), 'C C')
  assert.equal(names(deleteBar(s.chords, 4, 0)), 'C')
  assert.equal(names(deleteBar([C], 4, 0)), 'C')              // a chart always has a bar
})

test('replacing half a bar keeps its length', () => {
  const s = pad([{ ...C, beats: 2 }, { ...C, beats: 2 }, C], { ...START, beat: 2 }).type('m')
  assert.equal(names(s.chords), 'C:2 Cm:2 C')
  assert.equal(toBars(s.chords).length, 2)
})

test('a waltz: two chords in a bar of three are still one bar', () => {
  const s = pad([C, C], START, 3).half().root('G')
  assert.deepEqual(toBars(s.chords, 3), [[0, 1], [2]])
  assert.equal(names(coarsenBar(s.chords, 3, 0, 0)), 'C C')
})

test('four chords in a bar, one on each beat, and any other cut of it', () => {
  const s = pad([C, C]).beat(1).root('D').next().root('E').next().root('F')
  assert.equal(names(s.chords), 'C:1 Dm:1 Em:1 F:1 C')
  assert.deepEqual(s.next().cursor, { ...START, bar: 1 })
  assert.equal(barLevel(barEntries(s.chords)[0]), 3)
  assert.equal(names(coarsenBar(s.chords, 4, 0, 1)), 'C:2 Em:2 C')
  assert.equal(names(coarsenBar(s.chords, 4, 0, 0)), 'C C')
  assert.equal(names(pad([C]).beat(3).root('G').chords), 'C:3 G:1')            // three beats and one
  const three = pad([C]).half().root('F').beat(3).root('G').chords
  assert.equal(names(three), 'C:2 F:1 G:1')
  // Next stops at the chords, and at every beat while the beats are being filled in.
  assert.deepEqual(nextCursor(three, 4, START), { ...START, beat: 2 })
  assert.deepEqual(nextCursor(three, 4, { ...START, level: 3 }), { bar: 0, beat: 1, level: 3 })
  for (const chords of [s.chords, three]) assert.equal(chordBeats(chords, 4).reduce((a, b) => a + b, 0) % 4, 0)
})

test('odd bars are divided the way they are counted', () => {
  const seven = parseMeter('7/8')
  assert.equal(names(pad([C], { ...START, beat: 4, level: 1 }, seven).root('G').chords), 'C:4 G:3')
  assert.equal(names(pad([C], { ...START, beat: 3, level: 1 }, parseMeter('3+4/8')).root('G').chords), 'C:3 G:4')
  assert.equal(names(pad([C], { ...START, beat: 3, level: 1 }, parseMeter('5/4')).root('G').chords), 'C:3 G:2')
})

test('one to four chords are cut where the bar is counted', () => {
  const cuts = id => barGrids(parseMeter(id)).map(starts => starts.map((at, i) => (starts[i + 1] ?? parseMeter(id).beats) - at).join('+'))
  assert.deepEqual(cuts('4/4'), ['4', '2+2', '2+1+1', '1+1+1+1'])
  assert.deepEqual(cuts('3/4'), ['3', '2+1', '1+1+1'])
  assert.deepEqual(cuts('7/4'), ['7', '4+3', '2+2+3', '2+2+2+1'])
  assert.deepEqual(cuts('3+2+2/8'), ['7', '3+4', '3+2+2', '2+1+2+2'])
  assert.deepEqual(cuts('2+2+3/8'), ['7', '4+3', '2+2+3', '2+2+2+1'])
  assert.deepEqual(cuts('5/4'), ['5', '3+2', '2+1+2', '2+1+1+1'])
  assert.deepEqual(cuts('6/8'), ['6', '3+3', '3+2+1', '2+1+2+1'])
})

test('chords already in a bar move with the way it is counted', () => {
  const two = pad([C], { ...START, beat: 4, level: 1 }, parseMeter('7/8')).root('G').chords
  const counted = remeter(two, parseMeter('7/8'), parseMeter('3+2+2/8'))
  assert.equal(names(counted), 'C:3 G:4')
  assert.equal(names(remeter(counted, parseMeter('3+2+2/8'), parseMeter('7/8'))), 'C:4 G:3')
})

test('another meter keeps the bars and what is in them', () => {
  const chart = [C, { ...C, beats: 2 }, { ...C7, beats: 2 }, ...[C, C7, C, C7].map(c => ({ ...c, beats: 1 }))]
  for (const id of ['3/4', '5/4', '6/8', '7/8', '3+2+2/8', '11/8', '12/8', '6/4']) {
    const meter = parseMeter(id)
    const there = remeter(chart, 4, meter)
    assert.equal(barEntries(there, meter).length, 3, id)
    assert.equal(barEntries(there, meter)[1].length, 2, id)
    assert.equal(chordBeats(there, meter.beats).reduce((a, b) => a + b, 0), 3 * meter.beats, id)
    const back = remeter(there, meter, 4)
    assert.equal(names(back).startsWith('C C:2 Cmaj7:2 '), true, id)
  }
  assert.equal(names(remeter(chart, 4, 3)), 'C C:2 Cmaj7:1 C:1 Cmaj7:1 C:1')
  assert.equal(remeter(chart, 4, 4), chart)
})

test('the form stops at the maximum length', () => {
  const full = Array(MAX_BARS).fill(C)
  assert.deepEqual(nextCursor(full, 4, { ...START, bar: MAX_BARS - 1 }), { ...START, bar: MAX_BARS - 1 })
  assert.equal(putChord(full, 4, { ...START, bar: MAX_BARS }, C).length, MAX_BARS)
})

test('the root guesses the type from the key, and never touches the chord when it is the same root', () => {
  const guess = (r, k, like = C) => chordDisplayName(withRoot([like], 4, START, r, k))
  assert.equal(guess('B', key), 'Bdim')
  assert.equal(guess('Eb', key), 'Eb')
  assert.equal(guess('Eb', key, C7), 'Eb7')
  assert.equal(guess('D', { root: 'A', type: 'minor' }), 'Dm')
  assert.equal(guess('G', { root: 'A', type: 'minor' }, C7), 'G7')
  const sus = { root: 'C', quality: 'sus4', extensions: ['7'], bassNote: 'G' }
  assert.deepEqual(withRoot([sus], 4, START, 'C', key), sus)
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
  assert.equal(chordAt([C], 4, START), C)
})
