import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSegments, layoutTimeline, segmentOfChord, positionFretWindow } from '../src/lib/chordTimeline.js'
import { OfflineEngine } from '../scripts/lib/offline-engine.mjs'
import { BAND_STYLES } from '../src/lib/band/styles.js'
import { parseChart } from '../scripts/lib/progressions.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const chart = str => str.split('|').flatMap(bar => {
  const names = bar.trim().split(/\s+/)
  return names.map(name => ({ name, beats: 4 / names.length }))
})
const segs = str => buildSegments(chart(str), 4, c => c.name)
const layout = (str, width, maxFont = 27) => layoutTimeline({ segments: segs(str), beatsPerBar: 4, width, maxFont })

test('bars on the same chord become one segment; indices still point at the chords', () => {
  const s = segs('Am | Am | G7 | G7 Am')
  assert.deepEqual(s.map(x => [x.name, x.startBeat, x.endBeat]), [['Am', 0, 8], ['G7', 8, 14], ['Am', 14, 16]])
  assert.equal(segmentOfChord(s, 1), 0)
  assert.equal(segmentOfChord(s, 3), 1)   // the first half of the split bar
  assert.equal(segmentOfChord(s, 4), 2)
})

test('rows cover the form exactly, and a chord over a row break is drawn on both rows', () => {
  for (const [str, width] of [['Am | '.repeat(15) + 'G7', 366], ['C | F | G7 | C | F', 366], ['B♭maj7 E♭m7♭5 | D7♭9 Gm7 | '.repeat(15) + 'C | C', 366]]) {
    const l = layout(str, width)
    const beats = l.rows.reduce((sum, r) => sum + r.pieces.reduce((a, p) => a + p.width * l.rowBeats, 0), 0)
    assert.ok(Math.abs(beats - l.totalBeats) < 1e-6)
  }
  const long = layout('Am | '.repeat(9) + 'G7 | '.repeat(6) + 'C', 366)
  assert.deepEqual(long.rows.map(r => r.pieces.map(p => p.name)), [['Am'], ['Am', 'G7', 'C']])
})

test('bars per row: whole form when it fits, a 12-bar blues in fours on a phone, fewer for long names', () => {
  assert.equal(layout('Am | Dm | Em | Am', 366).barsPerRow, 4)
  assert.equal(layout('A7 | D7 | A7 | A7 | D7 | D7 | A7 | A7 | E7 | D7 | A7 | E7', 366).barsPerRow, 4)
  assert.equal(layout('A7 | D7 | A7 | A7 | D7 | D7 | A7 | A7 | E7 | D7 | A7 | E7', 1148, 36).barsPerRow, 12)
  const wide = layout('B♭maj7 | E♭m7♭5 | D7♭9 | Gm7 | Cm7 | F7 | B♭maj7 | G7', 366)
  assert.equal(wide.barsPerRow, 4)
  for (const r of wide.rows) for (const p of r.pieces) assert.ok(p.font >= 15, `${p.name} at ${p.font}px`)
  assert.deepEqual(layout('', 0).rows, [])
})

test('fret window: from the nut when the position fits, otherwise the position with a fret on each side', () => {
  assert.deepEqual(positionFretWindow({ fretStart: 4, fretEnd: 8, fit: 15 }), [0, 14])
  assert.deepEqual(positionFretWindow({ fretStart: 4, fretEnd: 8, fit: 6 }), [3, 9])
  assert.deepEqual(positionFretWindow({ fretStart: 0, fretEnd: 3, fit: 6 }), [0, 5])
  for (let start = 0; start <= 20; start++) {
    for (const fit of [5, 7, 11, 12, 15, 30]) {
      const [a, b] = positionFretWindow({ fretStart: start, fretEnd: Math.min(24, start + 4), fit })
      assert.ok(a >= 0 && b <= 24 && a <= start && b >= Math.min(24, start + 4), `${start}/${fit}: ${a}-${b}`)
    }
  }
})

// The live neck and the timeline read the transport. Bar-stream styles (generative, bands) used
// to publish no position at all, so there was no next-chord blink on them.
test('generative, template and band styles publish a chart position on every beat', async () => {
  const native = path.join(ROOT, 'public', 'styles-native')
  const all = fs.readdirSync(native, { recursive: true }).map(String).filter(f => f.endsWith('.json'))
    .map(f => JSON.parse(fs.readFileSync(path.join(native, f), 'utf8')))
  const styles = ['generative', 'template'].map(kind => all.find(s => s.kind === kind)).concat(BAND_STYLES[0])
  for (const style of styles) {
    const kind = style.kind
    const engine = new OfflineEngine()
    engine.setStyle(style)
    engine.setChordProgression(parseChart('Am | Dm | Em | Am'))
    engine.setArrangement(null); engine.setSeed(1); engine.setPlannedPasses(1)
    const seen = []
    const schedule = engine._onScheduleBeatGen.bind(engine)
    engine._onScheduleBeatGen = (...a) => { schedule(...a); seen.push(engine._beatAnchor && { ...engine._beatAnchor }) }
    const heard = []
    engine.onBeat = e => heard.push(e.loopBeat)
    await engine.play()
    let guard = 200
    while (heard.length < 24 && engine.clock.tick() && guard-- > 0) { /* run */ }
    engine.stop(false)
    const n = Math.min(seen.length, heard.length)
    assert.ok(n >= 12, `${kind}: only ${n} beats`)
    assert.deepEqual(seen.slice(0, n).map(a => a.loopBeat), heard.slice(0, n), kind)
    assert.ok(heard.some(b => b > 0))
  }
})
