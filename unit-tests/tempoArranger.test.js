import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { arrangeForTempo } from '../src/lib/style-engine/TempoArranger.js'
import { generatePhrasesForChord, parseChordSymbol } from '../src/lib/style-engine/ChordEngine.js'
import { ZERO_CONFIG } from '../src/lib/style-engine/Humanizer.js'
import { OfflineEngine, renderPerformance } from '../scripts/lib/offline-engine.mjs'
import { programsFor } from '../scripts/render-style.mjs'

const read = path => JSON.parse(readFileSync(new URL('../public/styles-native/' + path, import.meta.url)))
const catalog = read('index.json').styles
const load = id => ({ ...read(catalog.find(s => s.id === id).path), id })
const phrases = (style, tempo, name = 'Main_A') =>
  generatePhrasesForChord(arrangeForTempo(style, name, tempo), name, parseChordSymbol('C7'))
const bar = notes => notes.filter(n => n.position < 4)

test('every native main part preserves its meter, source and unmodified home tempo', () => {
  for (const { id, tempo } of catalog) {
    const style = load(id)
    const before = JSON.stringify(style)
    assert.equal(style.tempo, tempo, id)
    for (const [name, source] of Object.entries(style.parts)) {
      if (!name.startsWith('Main_')) continue
      assert.equal(arrangeForTempo(style, name, tempo), style, id)
      for (const bpm of [20, Math.round(tempo * 0.7), 300]) {
        const part = arrangeForTempo(style, name, bpm).parts[name]
        assert.equal(part.sizeInBeats, source.sizeInBeats)
        for (const [key, channel] of Object.entries(part.channels)) {
          assert.equal(channel.ctab, source.channels[key].ctab)
          if (source.channels[key].notes.length) assert.ok(channel.notes.length, id)
          for (const n of channel.notes) {
            assert.ok(n.position >= 0 && n.position < part.sizeInBeats, id + ' ' + name + ' ' + n.position)
            assert.ok(n.duration > 0 && Number.isFinite(n.duration), id)
            assert.ok(n.velocity >= 1 && n.velocity <= 127, id)
          }
        }
      }
    }
    assert.equal(JSON.stringify(style), before, id)
  }
})

test('Gypsy slow practice preserves la pompe and adds soft swung upstrokes and moving bass', () => {
  const style = load('jazz_gypsy')
  const home = phrases(style, 232)
  const slow = phrases(style, 90)
  assert.deepEqual(bar(home.BASS).map(n => n.position), [0, 2])
  assert.deepEqual(bar(slow.BASS).map(n => n.position), [0, 1, 2, 3])
  assert.deepEqual(bar(slow.RHYTHM), bar(home.RHYTHM))
  for (let beat = 0; beat < 4; beat++) {
    const main = slow.CHORD1.find(n => n.position === beat)
    const pickup = slow.CHORD1.find(n => Math.abs(n.position - beat - 2 / 3) < 0.01)
    assert.ok(main.duration * 60 / 90 < 0.25)
    assert.ok(pickup.velocity < main.velocity)
    assert.ok(pickup.position + pickup.duration < beat + 1)
  }
  assert.ok(slow.CHORD1.find(n => n.position === 1).velocity > slow.CHORD1[0].velocity)
  // Main C already has its return strokes in CHORD2.
  assert.equal(phrases(style, 90, 'Main_C').CHORD1.length, phrases(style, 232, 'Main_C').CHORD1.length)
  const nylon = bar(phrases(style, 90, 'Main_D').CHORD2)
  assert.ok(nylon.every(n => n.duration < 0.5))
  assert.deepEqual([...new Set(nylon.map(n => Math.floor(n.position)))], [0, 1, 2, 3])
})

test('Jazz Swing voices its pad on the Strings patch', () => {
  assert.equal(programsFor(load('jazz_swing'), 'jazz_swing')[3], 48)
})

test('slow Jazz Waltz plays distinct brush taps on all three beats and the late swung upbeats', () => {
  const style = load('jazz_waltz')
  const mainParts = Object.keys(style.parts).filter(name => name.startsWith('Main_'))
  for (const tempo of [32, 47]) for (const part of mainParts) {
    const notes = phrases(style, tempo, part).RHYTHM
    const original = phrases(style, 86, part).RHYTHM
    const brush = (position, pitch) => notes.find(n => n.pitch === pitch && n.position === position)
    for (let beat = 0; beat < style.parts[part].sizeInBeats; beat++) {
      assert.ok(brush(beat, 25)?.velocity >= 72, `${part} missing pulse at ${beat}`)
      assert.ok(brush(beat + 2 / 3, 28)?.velocity >= 63, `${part} missing swung upbeat at ${beat}`)
    }
    assert.ok(brush(0, 25).velocity > brush(1, 25).velocity)
    assert.deepEqual(notes.filter(n => n.pitch === 26), original.filter(n => n.pitch === 26))
  }
  assert.equal(arrangeForTempo(style, 'Main_A', 86), style)
})

test('fast arrangements thin dense figures but retain shuffle, reggae and Latin accents', () => {
  const blues = load('blues_slow')
  const triplet = phrases(blues, 60)
  const fast = phrases(blues, 210)
  assert.ok(fast.CHORD1.length < triplet.CHORD1.length)
  assert.ok(fast.CHORD1.some(n => n.position > 0.55 && n.position < 0.66))
  const train = load('country_train')
  assert.ok(phrases(train, 230).CHORD2.length < phrases(train, 80).CHORD2.length)
  const reggae = load('reggae')
  for (const bpm of [60, 230]) {
    assert.ok(phrases(reggae, bpm).CHORD2.every(n => n.position % 1 === 0.5))
  }
  const bossa = load('latin_bossa')
  const clave = bpm => phrases(bossa, bpm).RHYTHM.filter(n => n.pitch === 37)
  assert.deepEqual(clave(90), clave(168))
  assert.deepEqual(clave(300), clave(168))
})

test('tempo changes inside a part follow the clock and split chords without restarting', async () => {
  const engine = new OfflineEngine()
  const style = Object.freeze(load('jazz_gypsy'))
  engine.setStyle(style)
  engine.setHumanizerConfig(ZERO_CONFIG)
  engine.setChordProgression([{ symbol: 'C', beats: 2 }, { symbol: 'F', beats: 2 }])
  engine.setSkipIntro(true)
  await engine.play()
  const played = []
  for (const bpm of [232, 90, 90, 300, 232]) {
    const start = engine.events.length
    engine.setTempo(bpm)
    engine.clock.tick()
    const { time, dur } = engine.clock.beats.at(-1)
    const events = engine.events.slice(start)
    assert.ok(events.every(n => n.on >= time && n.on < time + dur))
    assert.ok(events.some(n => n.ch === 9 && n.on === time))
    played.push(events)
  }
  assert.ok(played[1].some(n => n.ch === 0 && n.on > engine.clock.beats[1].time + 0.4))
  assert.equal(played[2].find(n => n.ch === 1).pitch % 12, 5)
  assert.equal(engine._partLoopCount, 1)
  assert.equal(engine._partName, 'Main_A')
  assert.equal(style.tempo, 232)
  engine.stop(true)
})

test('offline tempo override uses the same adaptation, with fills and endings intact', async () => {
  const style = load('jazz_gypsy')
  const progression = ['C', 'Am', 'Dm', 'G7'].map(symbol => ({ symbol, beats: 4 }))
  const render = tempo => renderPerformance({ style, progression, tempo, seed: 10 })
  const slow = await render(90)
  const home = await render(232)
  assert.equal(style.tempo, 232)
  assert.equal(slow.tempo, 90)
  assert.ok(slow.events.length > home.events.length)
  assert.deepEqual(slow.bars.map(b => b.partName), home.bars.map(b => b.partName))
  assert.ok(slow.bars.some(b => b.phase === 'ending'))
})
