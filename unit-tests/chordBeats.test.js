import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { parseMeter } from '../src/lib/meter.js'
import { chordBeats, progressionBarCount } from '../src/utils/backingState.js'

const half = { beats: 2 }, whole = {}

test('every bar on the screen is one bar for the band', () => {
  assert.deepEqual(chordBeats([whole, half, half, whole], 4), [4, 2, 2, 4])
  assert.deepEqual(chordBeats([whole, half, half, whole], 3), [3, 2, 1, 3], 'two chords share a waltz bar 2 + 1')
  assert.deepEqual(chordBeats([whole, whole, half], 4), [4, 4, 4], 'a last bar with one half chord is filled')
  assert.deepEqual(chordBeats([half, whole, whole], 4), [2, 2, 4], 'a chord never crosses the bar the screen shows it in')
  assert.deepEqual(chordBeats([{ beats: 8 }, whole], 4), [8, 4], 'a chord may last more than a bar')
  assert.deepEqual(chordBeats([], 4), [])
})

test('all standards of the library stay on the bar line', () => {
  const songs = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../public/data/jazz-standards.json'), 'utf8'))
  let split = 0
  for (const song of songs) {
    const meter = parseMeter(song.timeSignature).beats
    const beats = chordBeats(song.chords, meter)
    let at = 0
    for (const length of beats) {
      assert.ok(length > 0, song.title)
      assert.equal(Math.floor(at / meter), Math.floor((at + length - 0.001) / meter), `${song.title}: a chord crosses a bar line`)
      at += length
    }
    assert.equal(at % meter, 0, song.title)
    assert.equal(progressionBarCount(song.chords, meter), at / meter)
    if (meter === 3 && song.chords.some(c => c.beats)) split++
  }
  assert.ok(split > 15, `${split} waltzes have bars with two chords`)
})
