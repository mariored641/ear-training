import test from 'node:test'
import assert from 'node:assert/strict'
import { songbook, songFromParts } from '../src/lib/charts/songbook.js'
import { playSong } from '../src/lib/charts/songStyle.js'
import { parseMeter } from '../src/lib/meter.js'
import { barEntries, MAX_BARS } from '../src/lib/chordEntry.js'
import { oldChordToSymbol } from '../src/utils/chordSymbol.js'
import { bandStyle } from '../src/lib/band/styles.js'
import { countedStyle } from '../src/lib/count-engine/session.js'
import { readFileSync } from 'node:fs'
import { OfflineEngine } from '../src/lib/style-engine/OfflineEngine.js'

const songs = songbook.rock()
const get = title => songs.find(song => song.title === title)

test('one result per title, with continuous sections in bars, including split and odd-meter bars', () => {
  assert.equal(songs.filter(s => s.title.startsWith('Sweet Child')).length, 1)
  assert.equal(songs.filter(s => s.title.startsWith('Free Bird')).length, 1)
  for (const song of songs) {
    const { arrangement, barCount, title, group } = song
    assert.equal(arrangement.songTitle, title)
    assert.equal(barCount, barEntries(song.chords, parseMeter(song.timeSignature)).length, title)
    assert.ok(barCount <= MAX_BARS, title)
    let cursor = 0
    for (const section of arrangement.sections) {
      assert.equal(section.startBar, cursor, title)
      assert.ok(section.bars > 0, title)
      cursor += section.bars
    }
    assert.equal(cursor, barCount, title)
    if (group === 'song') assert.ok(new Set(arrangement.sections.map(s => s.type)).size > 1, title)
    else assert.ok(['cycle', 'excerpt'].includes(group), title)
  }
  assert.throws(() => songFromParts({ parts: [{ type: 'verse', chart: '%', repeat: 2 }] }), /Invalid section/)
})

test('the requested song loads in concert pitch with a 16-bar verse, chorus and separate solo changes', () => {
  const song = get("Sweet Child O' Mine")
  assert.deepEqual(playSong(song, 'jazz_cool'), { genre: 'rock_strip', tempo: 125, meter: null })
  assert.equal(song.key.root, 'Db')
  const sections = song.arrangement.sections
  assert.deepEqual(sections.slice(1, 3).map(s => [s.type, s.startBar, s.bars]), [['verse', 16, 16], ['chorus', 32, 8]])
  const solo = sections.findLast(s => s.type === 'solo')
  assert.notEqual(song.chords[solo.startBar].root, song.key.root)
  assert.equal(sections.at(-1).type, 'outro')
  assert.equal(get('Californication').key.root, 'A')
  assert.equal(get('Money').timeSignature, '7/4')
  assert.equal(get('Nothing Else Matters').timeSignature, '6/8')
})

test('the transport reaches every written bar exactly once per pass after the count-in', async () => {
  for (const song of songs) {
    const band = bandStyle(song.genre) ?? JSON.parse(readFileSync(new URL(`../public/styles-native/latin/${song.genre}.json`, import.meta.url), 'utf8'))
    const meter = parseMeter(song.timeSignature)
    const engine = new OfflineEngine()
    engine.setStyle(song.timeSignature === '4/4' ? band : countedStyle(band, meter))
    engine.setTempo(song.tempo)
    engine.setPlannedPasses(1)
    engine.setChordProgression(song.chords.map(c => ({ symbol: oldChordToSymbol(c), beats: c.beats ?? meter.beats })))
    const downbeats = []
    let phase
    engine.onPhaseChange = change => { phase = change.phase }
    engine.onBeat = ({ beat, loopBeat }) => {
      if (!beat && loopBeat >= 0 && phase !== 'ending') downbeats.push(loopBeat)
    }
    await engine.play()
    assert.equal(phase, 'intro', song.title)
    let remaining = (song.barCount + 16) * meter.beats
    while (engine.clock.tick()) assert.ok(--remaining > 0, song.title)
    assert.equal(phase, 'stopped', song.title)
    assert.deepEqual(downbeats, Array.from({ length: song.barCount }, (_, i) => i * meter.beats), song.title)
  }
})
