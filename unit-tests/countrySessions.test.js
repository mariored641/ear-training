import test from 'node:test'
import assert from 'node:assert/strict'
import { BAND_STYLES, bandStyle } from '../src/lib/band/styles.js'
import { BandSession } from '../src/lib/band/session.js'
import { OfflineEngine, renderPerformance } from '../scripts/lib/offline-engine.mjs'
import { parseChart } from '../scripts/lib/progressions.mjs'
import { LESSONS, lessonPresetVariants, exportPlanFor } from '../src/data/lessonBackingTracks.js'
import { oldChordToSymbol } from '../src/utils/chordSymbol.js'
import { templatePresetsByChannel } from '../src/lib/template-engine/templatePresets.js'

const bands = BAND_STYLES.filter(s => s.family === 'country')
const start = (name, progression = parseChart('G')) =>
  new BandSession({ style: bandStyle('country_' + name), progression, seed: 113 })

test('the grooves differ at equal tempo even without the electric or banjo', () => {
  const signatures = new Set()
  for (const style of bands) {
    const session = new BandSession({ style, tempo: 108, progression: parseChart('G | D/F# | Em | C') })
    const { notes } = session.nextBar()
    signatures.add(JSON.stringify(['ch1', 'ch2', 'ch9'].map(ch =>
      notes[ch]?.map(n => [n.pitch, Math.round(n.position * 12)]))))
    assert.equal(session.nextBar().notes.ch1[0].pitch % 12, 6)
  }
  assert.equal(signatures.size, 5)
  const freight = start('freight').nextBar().notes
  assert.deepEqual(freight.ch1.map(n => n.pitch % 12), [7, 2, 7, 2])
  assert.equal(freight.ch9.filter(n => n.pitch === 38).length, 16)
  const grass = start('bluegrass').nextBar().notes
  assert.equal(grass.ch9, undefined)
  assert.equal(grass.ch4.length, 8)
  assert.deepEqual(grass.ch5.map(n => Math.floor(n.position)), [1, 1, 3, 3])
  assert.equal(templatePresetsByChannel(bandStyle('country_bluegrass'))[4].program, 25)
  const swing = start('western').nextBar().notes
  assert.equal(swing.ch1.length, 4)
  assert.ok(swing.ch0[0].position > 0.61 && swing.ch0[0].position < 0.7)
  assert.ok(start('nashville').nextBar().notes.ch2.every(n => n.position < 3))
  assert.ok(start('highway').nextBar().notes.ch1.some(n => Math.abs(n.position - 1.5) < 0.03))
})

test('country: one-bar vamp, live edit, breakdown, return, ending and independent answer fader', () => {
  for (const style of bands) {
    const session = new BandSession({ style, progression: parseChart('G') })
    for (let i = 0; i < 12; i++) session.nextBar()
    const quiet = session.nextBar().notes
    if (style.breakType === 'strip') assert.deepEqual(Object.keys(quiet).sort(), ['ch1', 'ch2'])
    else assert.ok(Object.values(quiet).flat().every(n => n.position < 0.1))
    session.setProgression(parseChart('Dm/F A7'))
    assert.deepEqual(session.nextBar().notes.ch1.filter(n => n.position % 2 < 0.08).map(n => n.pitch % 12), [5, 9])
    session.requestEnd()
    assert.equal(session.nextBar().notes.ch1[0].pitch % 12, 5)
    assert.equal(session.nextBar(), null)
    const engine = new OfflineEngine()
    const mix = {}
    engine._io.setChannelVolume = (ch, volume) => { mix[ch] = volume }
    engine.setStyle(style)
    engine.setChannelVolume(4, 0)
    assert.equal(mix[4], 0)
    assert.ok(mix[1] > 0 && mix[2] > 0)
  }
})

// Rehearse the proposed migration by track ID. No imports from this test in the app.
const proposals = {
  nashville: ['amg7-easy-country', 'amg7-country', 'blues-Fm', 'cam-easy', 'cg7-easy-folk', 'amdmem-countryballad'],
  freight: ['cg7-easy-country', 'blues-F', 'cfg-country'],
  highway: ['cg7-country', 'blues-E', 'blues-Em', 'amdmem-country'],
}
test('audition: all legacy country lesson versions have playable, uncommitted replacements', async () => {
  const seen = new Set()
  const tracks = new Set()
  for (const { n, items } of LESSONS) for (const { trackId, neck } of items) {
    for (const p of lessonPresetVariants(n, trackId)) {
      if (!p.genre.startsWith('country_')) continue
      assert.equal(bandStyle(p.genre), undefined, 'lessons stay on the legacy catalog during audition')
      const target = Object.keys(proposals).find(k => proposals[k].includes(trackId))
      const style = bandStyle('country_' + target)
      assert.ok(style, trackId)
      if (n <= 4) assert.ok(style.tempo <= 100)
      const plan = exportPlanFor({ ...p.track, genre: style.id, tempo: style.tempo }, neck, p.variantId)
      const progression = p.chords.map(c => ({ symbol: oldChordToSymbol(c), beats: c.beats ?? 4 }))
      if (n <= 3) assert.ok(progression.every((c, i) => c.beats === 4 && c.symbol === progression[i ^ 1].symbol))
      const run = await renderPerformance({ style, progression, passes: plan.repetitions, seed: 113 })
      assert.ok(run.duration >= 300 && run.duration <= 600, p.id)
      assert.equal(run.bars.length, plan.repetitions * progression.length + 2, p.id)
      assert.equal(run.bars.at(-1).phase, 'ending')
      seen.add(p.id)
      tracks.add(trackId)
    }
  }
  assert.equal(seen.size, 60)
  assert.deepEqual(tracks, new Set(Object.values(proposals).flat()))
})
