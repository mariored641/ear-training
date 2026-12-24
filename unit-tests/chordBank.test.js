import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { CATALOG_BY_ID } from '../src/data/backingStyleCatalog.js'
import { songbook } from '../src/lib/charts/songbook.js'
import { barEntries } from '../src/lib/chordEntry.js'
import { parseMeter } from '../src/lib/meter.js'
import { chordDisplayName } from '../src/utils/chordName.js'
import { validProgression } from '../src/utils/backingState.js'

const jazz = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../public/data/jazz-standards.json'), 'utf8'))
const names = (song, bar) => barEntries(song.chords, parseMeter(song.timeSignature))[bar].map(c => `${chordDisplayName(song.chords[c.i])}@${c.at}`).join(' ')
const find = title => { const s = jazz.find(x => x.title === title); assert.ok(s, title); return s }

test('every song of the bank can be loaded', () => {
  const all = [...jazz, ...songbook.blues(), ...songbook.rock()]
  assert.ok(jazz.length > 350)
  for (const s of all) {
    assert.ok(validProgression(s.chords), s.title)
    assert.ok(s.tempo >= 40 && s.tempo <= 320, `${s.title} ${s.tempo}`)
    assert.ok(parseMeter(s.timeSignature), s.title)
    assert.ok(/^[A-G][b#]?$/.test(s.key.root), s.title)
    if (s.genre) assert.ok(CATALOG_BY_ID[s.genre], `${s.title}: ${s.genre}`)
    const { beats } = parseMeter(s.timeSignature)
    assert.equal(s.chords.reduce((n, c) => n + (c.beats ?? beats), 0) % beats, 0, s.title)
  }
  for (const list of [jazz, songbook.blues(), songbook.rock()]) assert.equal(new Set(list.map(s => s.title)).size, list.length, 'titles are unique: favourites go by title')
})

test('forms and changes that every player knows', () => {
  const bars = title => { const s = find(title); return barEntries(s.chords, parseMeter(s.timeSignature)).length }
  for (const [title, n] of Object.entries({ 'Autumn Leaves': 32, 'All the Things You Are': 36, 'Alone Together': 44, 'Giant Steps': 16, 'Dolphin Dance': 34, 'Wave': 44, 'The Girl from Ipanema': 40, 'All of Me': 32, 'Naima': 20, 'Solar': 12, 'A Foggy Day': 34, 'All Blues': 24 })) assert.equal(bars(title), n, title)
  assert.equal(names(find('Giant Steps'), 0), 'B@0 D7@2')
  assert.equal(names(find('Autumn Leaves'), 0), 'Am7@0')
  // What the old conversion lost: half-diminished chords, and the third and fourth chord of a bar.
  assert.equal(names(find('Autumn Leaves'), 4), 'F#ø@0')
  assert.equal(names(find('Darn That Dream'), 2), 'Em@0 Em/D@1 A7/C#@2 Cm6@3')
  assert.ok(jazz.filter(s => s.chords.some(c => c.beats === 1)).length > 40)
})
