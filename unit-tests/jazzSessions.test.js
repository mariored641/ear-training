import test from 'node:test'
import assert from 'node:assert/strict'
import { GENRE_CATALOG, JAZZ_REPLACEMENTS, CATALOG_BY_ID } from '../src/data/backingStyleCatalog.js'
import { LESSONS, lessonPresetVariants } from '../src/data/lessonBackingTracks.js'
import { bandStyle, BAND_STYLES } from '../src/lib/band/styles.js'
import { BandSession } from '../src/lib/band/session.js'
import { OfflineEngine, renderPerformance } from '../scripts/lib/offline-engine.mjs'
import { parseChart, loadProgression } from '../scripts/lib/progressions.mjs'
import { oldChordToSymbol } from '../src/utils/chordSymbol.js'
import { playSong } from '../src/lib/charts/songStyle.js'
import { parseChord } from '../src/lib/gen-engine/theory.js'

const jazz = BAND_STYLES.filter(s => s.family === 'jazz')
const session = (style, chart) => new BandSession({ style, progression: parseChart(chart, parseInt(style.timeSignature)), seed: 113 })
const first = (name, chart = 'Dm7') => session(bandStyle('jazz_' + name), chart).nextBar().notes

test('six different rhythm sections even at one tempo on the same changes', () => {
  const picker = GENRE_CATALOG.find(c => c.category === 'jazz')
  assert.deepEqual(picker.subtypes.map(s => s.id), jazz.map(s => s.id))
  const rhythms = new Set()
  for (const style of jazz) {
    const s = session(style, 'Cmaj7 | Am7 | Dm7 | G7')
    s.setTempo(112)
    const bars = Array.from({ length: 8 }, () => s.nextBar().notes)
    // Compare bass attacks and releases, allowing for humanisation.
    rhythms.add(JSON.stringify(bars.map(b => b.ch1.map(n => [
      Math.round(n.position * 12), Math.round(n.duration * 2),
    ]))))
    const engine = new OfflineEngine()
    const levels = {}
    engine._io.setChannelVolume = (ch, level) => { levels[ch] = level }
    engine.setStyle(style)
    for (const tr of style.tracks) {
      engine.setChannelVolume(tr.channel, 0)
      assert.equal(levels[tr.channel], 0, style.id)
      for (const other of style.tracks) if (other !== tr) assert.ok(levels[other.channel] > 0)
      engine.setChannelVolume(tr.channel, 0.85)
    }
    const feel = ({ jazz_brushes: 'ballad', jazz_trio_waltz: 'waltz', jazz_organ: 'funk', jazz_funk: 'funk' })[style.id] ?? 'swing'
    assert.equal(playSong({ feel, timeSignature: style.timeSignature }, style.id).genre, style.id)
  }
  assert.equal(rhythms.size, 6)
})

test('brushes, ride, hot club chokes, organ sustains and straight syncopations survive playback', () => {
  const swing = first('medium')
  assert.equal(swing.ch1.length, 4)
  assert.ok(swing.ch9.some(n => n.pitch === 51 && Math.abs(n.position - 5 / 3) < 0.04))
  assert.ok(first('brushes').ch9.some(n => n.pitch === 26))
  const hot = first('hot_club')
  assert.equal(hot.ch9, undefined)
  assert.ok(hot.ch2[3].duration < hot.ch2[0].duration)
  assert.ok(first('organ').ch0[0].duration > 3.5)
  assert.ok(Math.abs(first('trio_waltz').ch0[0].position - 2 / 3) < 0.05)
  assert.ok(Math.abs(first('funk').ch0[0].position - 0.25) < 0.03)
})

test('written extensions survive a compact inversion in every band', () => {
  for (const [symbol, pcs] of [['C13', [4, 9, 10]], ['C7b9', [1, 4, 10]], ['Cmaj7#11', [4, 6, 11]], ['Cm7b5', [3, 6, 10]]]) {
    for (const style of jazz) {
      const { ch0, ch2 } = session(style, symbol).nextBar().notes
      assert.deepEqual([...new Set((ch0 ?? ch2).map(n => n.pitch % 12))].sort((a, b) => a - b), pcs, style.id + symbol)
    }
  }
})

test('one bar, beginner changes, live edits, slash chords, a 12-bar form and a requested ending', () => {
  for (const style of jazz) {
    const bpb = parseInt(style.timeSignature)
    const s = session(style, 'Am')
    for (let i = 0; i < 8; i++) assert.equal(s.nextBar().meta.t, i)
    s.setProgression(parseChart('C | C | G7 | G7', bpb))
    for (const pc of [0, 0, 7, 7]) assert.equal(s.nextBar().notes.ch1[0].pitch % 12, pc)
    s.setTempo(78)
    s.setProgression(parseChart('D/F# | Em C', bpb))
    assert.equal(s.nextBar().notes.ch1[0].pitch % 12, 6)
    const b = s.nextBar().notes.ch1
    assert.equal(b[0].pitch % 12, 4)
    assert.equal(b.find(n => n.position >= 2).pitch % 12, 0)
    const blues = loadProgression('blues_jazz', bpb).chords
    s.setProgression(blues)
    let beat = 0
    for (const c of blues) {
      if (beat % bpb === 0) assert.equal(s.nextBar().notes.ch1[0].pitch % 12, parseChord(c.symbol).bass)
      beat += c.beats
    }
    s.requestEnd()
    assert.equal(s.nextBar().meta.last, true)
    assert.equal(s.nextBar(), null)
  }
})

const assignments = {
  'amg7-jazz': 'jazz_organ', 'cg7-jazz': 'jazz_medium', 'cfg-jazz': 'jazz_medium',
  'sevenths-jazz': 'jazz_medium', 'sevenths-gospel': 'jazz_organ',
}
test('all 14 jazz lesson variants use the approved arrangements and fit a lesson export', async () => {
  for (const [old, target] of Object.entries(JAZZ_REPLACEMENTS)) {
    assert.ok(!CATALOG_BY_ID[old] && CATALOG_BY_ID[target], old)
    assert.equal(playSong({ genre: old, tempo: 81 }).genre, target)
  }
  const ids = new Set()
  for (const { n, items } of LESSONS) for (const { trackId } of items) {
    for (const p of lessonPresetVariants(n, trackId)) {
      if (!p.genre.startsWith('jazz_')) continue
      assert.equal(p.genre, assignments[trackId], p.id)
      const style = bandStyle(p.genre)
      assert.equal(p.tempo, style.tempo, p.id)
      const plan = p.plan
      const progression = p.chords.map(c => ({ symbol: oldChordToSymbol(c), beats: c.beats ?? 4 }))
      const run = await renderPerformance({ style, progression, passes: plan.repetitions, seed: 113 })
      assert.ok(run.duration >= 300 && run.duration <= 600, p.id)
      assert.equal(run.bars.length, plan.repetitions * progression.length + 2)
      assert.equal(run.bars.at(-1).phase, 'ending')
      ids.add(p.id)
    }
  }
  assert.equal(ids.size, 14)
})

test('hot club: the return is short and late, with the bass and downstrokes unchanged', () => {
  const style = bandStyle('jazz_hot_club')
  const old = { ...style, tracks: style.tracks.map(t => ({ ...t, upstroke: undefined })) }
  const before = session(old, 'Dm'), after = session(style, 'Dm')
  let returns = 0
  for (let i = 0; i < 8; i++) {
    const a = before.nextBar().notes, b = after.nextBar().notes
    assert.deepEqual(a.ch1, b.ch1)
    a.ch2.forEach((n, j) => {
      if (n.position % 1 < 0.4) return assert.deepEqual(b.ch2[j], n)
      returns++
      const delta = b.ch2[j].position - n.position
      assert.ok(delta > 0.16 && delta <= 0.221)
      assert.ok(b.ch2[j].duration < n.duration)
    })
    assert.equal(a.ch2.length, b.ch2.length)
  }
  assert.ok(returns > 0)
})

test('ballad: maintain the slow tempo and never leave a whole bar without moving harmony', () => {
  const style = bandStyle('jazz_brushes')
  assert.equal(style.tempo, 64)
  const s = session(style, 'Dm7 | G7 | Cmaj7 | Cmaj7')
  for (let i = 0; i < 24; i++) {
    const { ch0, ch1, ch9 } = s.nextBar().notes
    assert.ok(ch0.length >= 6 && ch1.length >= 2)
    assert.equal(new Set(ch9.map(n => Math.floor(n.position))).size, 4)
    assert.ok(ch9.every(n => n.velocity < 90))
  }
})

test('waltz: three clicks, three beats per bar, no drift on repeated splits', async () => {
  const style = bandStyle('jazz_trio_waltz')
  const progression = parseChart('D/F# | Em C', 3)
  assert.deepEqual(progression.map(c => c.beats), [3, 2, 1])
  assert.equal(session(style, 'Dm7').countIn().notes.ch9.length, 3)
  const run = await renderPerformance({ style, progression, passes: 8, seed: 113 })
  assert.equal(run.beatsPerBar, 3)
  assert.equal(run.bars.length, 18)
  for (const [i, bar] of run.bars.entries()) {
    assert.ok(Math.abs(bar.time - i * 180 / style.tempo) < 0.001)
  }
})

test('jazz tempo changes keep the beat, the bass pitches and the ending in sync', async () => {
  for (const style of jazz) {
    const n = parseInt(style.timeSignature)
    const chart = parseChart('D/F# | Em C | G7 | C', n)
    const tempos = [20, 40, Math.round(style.tempo * 0.75), style.tempo, Math.round(style.tempo * 1.25), 260, 300]
    const e = new OfflineEngine()
    e.setStyle(style)
    e.setChordProgression(chart)
    e.setPlannedPasses(tempos.length)
    e.setTempo(tempos[0])
    await e.play()
    let t = 0
    // Change speed inside the second bar, then check the next downbeat
    // and all subsequent beats against an independent running clock.
    for (let i = 0; i < (4 * tempos.length + 2) * n; i++) {
      const pass = Math.max(0, Math.floor((i - 2*n - 1) / (4*n)) + 1)
      const tempo = tempos[Math.min(tempos.length - 1, pass)]
      if (e.clock.tempo !== tempo) e.setTempo(tempo)
      assert.ok(e.clock.tick(), style.id)
      const beat = e.clock.beats.at(-1)
      assert.ok(Math.abs(beat.time - t) < 1e-7, style.id)
      assert.equal(beat.beat, i % n)
      assert.equal(beat.dur, 60 / tempo)
      t += 60 / tempo
    }
    assert.equal(e.clock.tick(), false)
    assert.ok(e.events.every(x => x.off > x.on && Number.isFinite(x.off)), style.id)
    const bass = e.events.filter(x => x.ch === 1)
    for (let round = 0; round < tempos.length; round++) {
      for (const [offset, root] of [[0, 6], [n, 4], [n+2, 0], [2*n, 7], [3*n, 0]]) {
        const at = e.clock.beats[(1 + 4*round) * n + offset].time
        const hit = bass.find(x => x.on >= at - 1e-6)
        assert.equal(hit.pitch % 12, root, style.id)
        assert.ok(hit.on - at < 0.08, style.id)
      }
    }
  }
})
