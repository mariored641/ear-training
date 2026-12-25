// Any style in any meter: the counting session keeps the bar, the chords and the count.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { GENRE_CATALOG } from '../src/data/backingStyleCatalog.js'
import { normalMeter, styleMeter } from '../src/data/styleMeters.js'
import { BAND_STYLES } from '../src/lib/band/styles.js'
import { CountSession, countedStyle } from '../src/lib/count-engine/session.js'
import { countGroove, countings, COUNT_FEELS, defaultCount } from '../src/lib/count-engine/counting.js'
import { parseChord } from '../src/lib/gen-engine/theory.js'
import { clockRate, meterId, meterName, parseMeter } from '../src/lib/meter.js'
import { playSong, feelOf } from '../src/lib/charts/songStyle.js'
import { renderPerformance } from '../scripts/lib/offline-engine.mjs'

const NATIVE = path.join(import.meta.dirname, '../public/styles-native')
function load(id) {
  const band = BAND_STYLES.find(s => s.id === id)
  if (band) return band
  for (const dir of fs.readdirSync(NATIVE)) {
    const file = path.join(NATIVE, dir, `${id}.json`)
    if (fs.existsSync(file)) return { ...JSON.parse(fs.readFileSync(file, 'utf8')), id }
  }
  throw new Error(id)
}
const STYLES = GENRE_CATALOG.filter(c => c.category !== 'ambient').flatMap(c => c.subtypes).map(s => s.id)

test('the table of written meters agrees with the style files', () => {
  for (const id of STYLES) assert.equal(meterName(styleMeter(id)), load(id).timeSignature ?? '4/4', id)
})

test('a meter is read back from its name, and the own meter of a style is no choice at all', () => {
  for (const id of ['3/4', '5/4', '7/4', '6/8', '7/8', '2+2+3/8', '11/8', '12/8']) { const m = parseMeter(id); assert.deepEqual(parseMeter(meterId(m)), m) }
  assert.equal(meterId(parseMeter('7/8')), '4+3/8')
  assert.equal(meterId(parseMeter('9/8')), '3+3+3/8')
  for (const bad of ['', '4', '1/4', '99/8', 'x/8', '4/5', null]) assert.equal(parseMeter(bad), null, String(bad))
  assert.equal(normalMeter('jazz_swing', '4/4'), null)
  assert.equal(normalMeter('jazz_waltz', '3/4'), null)
  assert.equal(normalMeter('latin_54', '5/4'), null)
  assert.equal(normalMeter('latin_54', '2+3/4'), '2+3/4')
  assert.equal(normalMeter('jazz_swing', 'rubbish'), null)
})

for (const id of STYLES) {
  test(`${id}: plays 3, 5, 6, 7, 9, 11 and 12`, async () => {
    const style = load(id)
    for (const name of ['3/4', '5/4', '7/4', '6/8', '7/8', '3+2+2/8', '9/8', '11/8', '12/8']) {
      const meter = parseMeter(name), n = meter.beats, half = Math.ceil(n / 2)
      const progression = [{ symbol: 'Dm7', beats: n }, { symbol: 'G7', beats: n }, { symbol: 'Cmaj7', beats: half }, { symbol: 'A7b9', beats: n - half }, { symbol: 'Dm7', beats: n }]
      const r = await renderPerformance({ style: countedStyle(style, meter), progression, passes: 2, tempo: style.tempo })
      assert.equal(r.bars.length, 10, `${name}: a count-in, two rounds and an ending`)
      const bar = n * 60 / style.tempo / clockRate(meter)
      for (let i = 1; i < r.bars.length; i++) assert.ok(Math.abs(r.bars[i].time - r.bars[i - 1].time - bar) < 0.002, `${name}: bar ${i}`)
      const beat = bar / n
      const playing = r.bars.slice(1, 9)
      const on = (time, test) => r.events.some(e => Math.abs(e.on - time) < beat * 0.3 && test(e))
      for (const b of playing) {
        assert.ok(on(b.time, e => e.ch === 9 && [35, 36].includes(e.pitch)), `${name}: no kick on one`)
        const symbol = progression[[0, 1, 2, 4][(playing.indexOf(b)) % 4]].symbol
        assert.ok(on(b.time, e => e.ch === 1 && e.pitch % 12 === parseChord(symbol).root), `${name}: ${symbol} without its root`)
      }
      assert.ok(on(playing[2].time + half * beat, e => e.ch === 1 && e.pitch % 12 === 9), `${name}: the second chord of a bar without its root`)
      for (const e of r.events) assert.ok(e.off > e.on && e.pitch > 20 && e.pitch < 100 && (e.vel ?? e.velocity) > 0, `${name} ${JSON.stringify(e)}`)
    }
  })
}

test('the same meter counted another way is another groove', () => {
  const kicks = count => {
    const s = new CountSession({ style: countedStyle(load('rock_classic'), parseMeter(`${count}/8`)), progression: [{ symbol: 'Am', beats: 7 }], tempo: 120 })
    return s.nextBar().notes.ch9.filter(n => n.pitch === 36).map(n => Math.round(n.position * 2) / 2).join(' ')
  }
  assert.notEqual(kicks('4+3'), kicks('2+2+3'))
  assert.notEqual(kicks('2+2+3'), kicks('3+2+2'))
})

test('a new chart while it plays: other chords, another length, and the ending on request', () => {
  const s = new CountSession({ style: countedStyle(load('jazz_cool'), parseMeter('7/4')), progression: [{ symbol: 'C', beats: 7 }, { symbol: 'F', beats: 7 }], tempo: 140 })
  s.nextBar()
  s.setProgression([{ symbol: 'D', beats: 7 }, { symbol: 'G', beats: 7 }, { symbol: 'A', beats: 7 }])
  assert.equal(s.nextBar().meta.srcBar, 1)
  s.setTempo(300)
  assert.equal(s.nextBar().meta.srcBar, 2)
  assert.equal(s.nextPass(), 1)
  s.requestEnd()
  assert.equal(s.nextPass(), null)
  assert.equal(s.nextBar().meta.last, true)
  assert.equal(s.nextBar(), null)
})

test('counting rules: every count of every feel fits its bar', () => {
  for (const feel of COUNT_FEELS) for (let n = 3; n <= 13; n++) {
    assert.equal(defaultCount(n, feel).reduce((a, b) => a + b, 0), n)
    for (const { count } of countings(n)) for (const bar of countGroove({ count, feel, ghosts: 1, doubles: 1 }).bars) {
      assert.ok(bar.hits.every(h => h.slot >= 0 && h.slot < bar.size && h.v > 0 && h.v <= 1), `${feel} ${count}`)
      assert.ok(bar.hits.some(h => h.slot === 0 && h.inst === 'kick'), `${feel} ${count}`)
    }
  }
})

test('a song finds its band, its meter and its tempo', () => {
  const at = (song, current = 'rock_classic') => playSong({ timeSignature: '4/4', ...song }, current)
  assert.deepEqual(at({ style: 'Medium Swing' }), { genre: 'jazz_medium', meter: null, tempo: 140 })
  assert.equal(at({ style: 'Medium Swing' }, 'jazz_hot_club').genre, 'jazz_hot_club')
  assert.equal(at({ style: 'Up Tempo Swing', tempo: 240 }).genre, 'jazz_medium')
  assert.deepEqual(at({ style: 'Jazz Waltz', timeSignature: '3/4', tempo: 150 }), { genre: 'jazz_trio_waltz', meter: null, tempo: 150 })
  assert.deepEqual(at({ feel: 'swing', timeSignature: '5/4', tempo: 170 }), { genre: 'latin_54', meter: null, tempo: 170 })
  assert.equal(at({ style: 'Even 8ths', timeSignature: '7/4' }).meter, '4+3/4')
  assert.deepEqual(at({ genre: 'blues_british', timeSignature: '7/4', tempo: 122 }), { genre: 'blues_british', meter: '4+3/4', tempo: 122 })
  for (const [style, feel] of [['Bossa Nova', 'bossa'], ['Ballad', 'ballad'], ['Slow Blues', 'blues'], ['Afro 12/8', 'latin'], ['Rock Ballad', 'ballad'], ['Medium Up Swing', 'swing'], ['', 'swing']]) assert.equal(feelOf(style), feel, style)
})
