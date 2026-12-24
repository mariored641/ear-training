import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { BAND_STYLES, bandStyle } from '../src/lib/band/styles.js'
import { BandSession } from '../src/lib/band/session.js'
import { loadStyleById } from '../src/lib/style-engine/StyleLoader.js'
import { templatePresetsByChannel } from '../src/lib/template-engine/templatePresets.js'
import { OfflineEngine, renderPerformance } from '../scripts/lib/offline-engine.mjs'
import { mod12, parseChord } from '../src/lib/gen-engine/theory.js'

const chart = (...symbols) => symbols.map(symbol => ({ symbol, beats: 4 }))
const session = (id, progression) => new BandSession({ style: bandStyle(id), progression, seed: 31 })

test('distinct bands per family, unique channels and available custom patches', async () => {
  const { packs } = JSON.parse(readFileSync(new URL('../custom-soundfont-v1/packs/manifest.json', import.meta.url)))
  const grooves = new Set()
  for (const family of ['rock', 'blues', 'country']) {
    assert.equal(BAND_STYLES.filter(s => s.family === family).length, 5)
  }
  assert.equal(BAND_STYLES.filter(s => s.family === 'jazz').length, 6)
  for (const style of BAND_STYLES) {
    assert.equal(await loadStyleById(style.id), style)
    const channels = style.tracks.map(t => t.channel)
    assert.equal(new Set(channels).size, channels.length)
    const presets = templatePresetsByChannel(style, true, 0)
    for (const tr of style.tracks) {
      if (tr.channel !== 9) {
        assert.equal(presets[tr.channel].program, tr.program)
        assert.ok(packs['0:' + tr.program])
      } else grooves.add(JSON.stringify(tr.lanes))
      for (const line of tr.bars ?? tr.lanes.flat()) assert.ok([2, 3, 4].includes(line.length / parseInt(style.timeSignature)), line)
    }
  }
  assert.equal(grooves.size, 19) // Bluegrass and Hot Club have no drum kit
  assert.deepEqual(BAND_STYLES.filter(s => !s.tracks.some(t => t.channel === 9)).map(s => s.id), ['country_bluegrass', 'jazz_hot_club'])
})

test('all arrangements run through the playback clock, count in, loop and resolve at home', async () => {
  for (const style of BAND_STYLES) {
    const { bars, events } = await renderPerformance({ style, progression: style.chart, passes: 2, seed: 42 })
    assert.equal(bars.length, style.chart.length * 2 + 2, style.id)
    assert.equal(bars[0].phase, 'intro')
    assert.equal(bars[1 + style.chart.length].loopBeat, 0)
    assert.equal(bars.at(-1).phase, 'ending')
    const lastBass = events.filter(n => n.ch === 1).at(-1)
    assert.equal(mod12(lastBass.pitch), parseChord(style.chart[0].symbol).bass)
    for (const tr of style.tracks) assert.ok(events.some(n => n.ch === tr.channel), style.id)
    for (const n of events) {
      assert.ok(n.on >= 0 && n.off > n.on && n.vel > 0 && n.vel <= 127, JSON.stringify(n))
      assert.ok(Number.isInteger(n.pitch) && n.pitch > 0 && n.pitch < 128)
    }
  }
})

test('split bars: bass lands on the written inversion, no pitched part rings across changes', () => {
  const progression = ['Dbm7/Ab', 'G7b9', 'F#dim7', 'Asus4', 'Bbm7b5', 'Emaj9'].map(symbol => ({ symbol, beats: 2 }))
  for (const style of BAND_STYLES) {
    const bpb = parseInt(style.timeSignature)
    const s = session(style.id, progression.map((chord, i) => ({ ...chord, beats: i % 2 ? bpb - 2 : 2 })))
    for (let bar = 0; bar < 24; bar++) {
      s.setTempo(bar % 2 ? 46 : 210)
      const { notes, meta } = s.nextBar()
      for (const start of [0, 2]) {
        const first = notes.ch1.find(n => n.position >= start)
        assert.ok(first.position < start + 0.1, style.id)
        assert.equal(mod12(first.pitch), parseChord(progression[meta.srcBar * 2 + start / 2].symbol).bass)
      }
      for (const [channel, part] of Object.entries(notes)) {
        if (channel === 'ch9') continue
        for (const n of part) assert.ok(n.position + n.duration <= (n.position < 2 ? 2 : bpb) + 1e-7, style.id)
      }
    }
  }
})

test('compound subdivision, swung pairs and straight eighths keep different time', () => {
  for (const [id, count, offset] of [['blues_twelve', 12, 1/3], ['blues_chicago', 8, 2/3], ['rock_classic', 8, 0.5]]) {
    const s = session(id)
    s.nextBar()
    const hats = s.nextBar().notes.ch9.filter(n => [42, 46].includes(n.pitch))
    assert.equal(hats.length, count)
    assert.ok(Math.abs(hats[1].position - offset) < 0.03)
  }
})

test('the ballad builds on a one-bar vamp, follows live edits and accepts a soft stop', () => {
  const s = session('rock_power_ballad', chart('C'))
  assert.equal(s.nextBar().notes.ch5, undefined)
  s.nextBar()
  s.nextBar()
  s.setProgression(chart('F#m', 'G'))
  const bar = s.nextBar()
  assert.equal(bar.notes.ch1[0].pitch % 12, 6)
  assert.ok(bar.notes.ch5.length)
  s.requestEnd()
  assert.equal(s.nextBar().meta.srcBar, 1)
  assert.equal(s.nextBar().meta.last, true)
  assert.equal(s.nextBar(), null)
})

test('guitar fader mutes both sides without muting bass or drums', () => {
  const engine = new OfflineEngine()
  const mix = {}
  engine._io.setChannelVolume = (ch, gain) => { mix[ch] = gain }
  engine.setStyle(bandStyle('rock_strip'))
  engine.setChannelVolume(2, 0)
  assert.equal(mix[2], 0)
  assert.equal(mix[5], 0)
  assert.ok(mix[1] > 0 && mix[9] > 0)
})
