import test from 'node:test'
import assert from 'node:assert/strict'
import { chordFromText, chordsFromBars, keyFromText } from '../src/lib/charts/chordText.js'
import { chordDisplayName } from '../src/utils/chordName.js'
import { oldChordToSymbol } from '../src/utils/chordSymbol.js'
import { parseChordSymbol, CHORD_ALIASES } from '../src/lib/style-engine/YamChordMap.js'

const shown = text => chordDisplayName(chordFromText(text))
const NAMES = {
  'C': 'C', 'C-': 'Cm', 'C^7': 'Cmaj7', 'C^': 'Cmaj7', 'C7': 'C7', 'C-7': 'Cm7', 'Ch7': 'Cø', 'Ch': 'Cø', 'C-7b5': 'Cø', 'Co7': 'Cdim7', 'Co': 'Cdim',
  'C6': 'C6', 'C69': 'C69', 'C6/9': 'C69', 'C-6': 'Cm6', 'C-69': 'Cm69', 'C-^7': 'Cmmaj7', 'C-^9': 'Cmmaj9', 'C^9': 'Cmaj9', 'C^13': 'Cmaj9', 'C^7#11': 'Cmaj7#11', 'C^9#11': 'Cmaj7#11',
  'C^7#5': 'Cmaj7#5', 'C+^7': 'Cmaj7#5', 'C+': 'Caug', 'C+7': 'C7#5', 'C7#5': 'C7#5', 'C9': 'C9', 'C13': 'C13', 'C-9': 'Cm9', 'C-11': 'Cm11', 'C7b9': 'C7b9', 'C7(b9)': 'C7b9', 'C7#9': 'C7#9',
  'C7alt': 'C7alt', 'C7b5': 'C7b5', 'C7#11': 'C7#11', 'C9#11': 'C9#11', 'C13#11': 'C13#11', 'C13b9': 'C13b9', 'C7b9b5': 'C7b5b9', 'C7#9#5': 'C7#9b13', 'C7b13': 'C7b13', 'C7b9b13': 'C7b9b13',
  'C7sus': 'C7sus4', 'C7sus4': 'C7sus4', 'C9sus': 'C9sus4', 'C13sus': 'C13sus4', 'C7susb9': 'C7sus4b9', 'C7b9sus': 'C7sus4b9', 'Csus': 'Csus4', 'Csus2': 'Csus2', 'C2': 'Csus2', 'Cadd9': 'Cadd9', 'C-add9': 'Cmadd9',
  'C5': 'C5', 'C-b6': 'Cm', 'C-#5': 'Cm', 'C-7/Bb': 'Cm7/Bb', 'F#h7/C': 'F#ø/C', 'Cb^7': 'Bmaj7', 'Dm7b5': 'Dø', 'Cmaj7': 'Cmaj7', 'Cdim7': 'Cdim7', 'Am': 'Am', 'Bbmaj7(+5)': 'Bbmaj7#5', 'D7(9)': 'D9', 'C/C': 'C',
}

test('chords as they are written in iReal Pro and in books', () => {
  for (const [text, name] of Object.entries(NAMES)) assert.equal(shown(text), name, text)
  for (const text of ['', 'n', 'W', '?', 'H7', 'pedal']) assert.equal(chordFromText(text), null, text)
  assert.deepEqual([keyFromText('G-'), keyFromText('Bbm'), keyFromText('C#')], [{ root: 'G', type: 'minor' }, { root: 'Bb', type: 'minor' }, { root: 'C#', type: 'major' }])
})

test('the band and the neck take every one of them for the same chord, and none for a plain major by mistake', () => {
  const warn = console.warn
  const unknown = []
  console.warn = message => unknown.push(message)
  try {
    for (const text of Object.keys(NAMES)) {
      const chord = chordFromText(text)
      const band = parseChordSymbol(oldChordToSymbol(chord)).typeName, neck = parseChordSymbol(chordDisplayName(chord)).typeName
      assert.equal(neck, band, `${text}: neck ${neck}, band ${band}`)
    }
  } finally { console.warn = warn }
  assert.deepEqual(unknown, [])
  assert.ok(CHORD_ALIASES['7'])
})

test('bars: chords start on the beat they were written on, and an empty bar goes on', () => {
  const show = bars => { const r = chordsFromBars(bars, 4); return r.chords.map(c => chordDisplayName(c) + (c.beats ? `:${c.beats}` : '')).join(' ') }
  const at = (...list) => list.map(([text, beat]) => ({ text, at: beat }))
  assert.equal(show([at(['C', 0]), null, [], at(['F', 0], ['G', 3])]), 'C C C F:3 G:1')
  assert.equal(show([at(['C', 0]), at(['F', 2])]), 'C C:2 F:2')                 // it enters in the middle of the bar
  assert.equal(show([at(['C', 0], ['C', 2])]), 'C')
  assert.equal(show([at(['C', 0], ['D', 1], ['E', 2], ['F', 3])]), 'C:1 D:1 E:1 F:1')
  assert.deepEqual(chordsFromBars([at(['?', 0])], 4).bad, ['?', 'N.C.'])
})
