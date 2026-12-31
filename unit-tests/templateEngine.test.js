/**
 * Template styles (src/lib/template-engine/): a recorded performance replayed
 * over any chords.
 * Run: node --test unit-tests/templateEngine.test.js
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readMidi } from '../src/lib/template-engine/midiRead.js'
import { buildTemplate, parseChartText } from '../src/lib/template-engine/analyze.js'
import { TemplateSession } from '../src/lib/template-engine/session.js'
import { roundTrip } from '../src/lib/template-engine/verify.js'
import { validateTemplate, playableProgram } from '../src/lib/template-engine/schema.js'
import { Timeline, chartSpans, chordSlots, encodePitch, decodePitch, transposeSymbol } from '../src/lib/template-engine/harmony.js'
import { barsToMidi } from '../src/lib/template-engine/midiWrite.js'
import { parseChord, mod12 } from '../src/lib/gen-engine/theory.js'
import { renderPerformance } from '../scripts/lib/offline-engine.mjs'
import { templatePresetsByChannel, usesMsBasicGuitars } from '../src/lib/template-engine/templatePresets.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC = path.join(ROOT, 'templates', 'dreamy_d_mixo')
const spec = JSON.parse(fs.readFileSync(path.join(SRC, 'spec.json'), 'utf8'))
const midi = readMidi(fs.readFileSync(path.join(SRC, spec.midi)))
const style = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'styles-native', 'tpl', `${spec.id}.json`), 'utf8'))

test('Epic Ballad: both verses and the 3+1 chorus changes survive playback', async () => {
  const dir = path.join(ROOT, 'templates', 'epic_d_minor')
  const chartSpec = JSON.parse(fs.readFileSync(path.join(dir, 'spec.json'), 'utf8'))
  const source = readMidi(fs.readFileSync(path.join(dir, chartSpec.midi)))
  const ballad = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'styles-native', 'tpl', `${chartSpec.id}.json`), 'utf8'))
  assert.deepEqual(buildTemplate(source, chartSpec), ballad)
  assert.deepEqual(validateTemplate(ballad).errors, [])
  const rt = roundTrip(ballad, source)
  assert.deepEqual(rt.mismatches, [])
  assert.equal(rt.matched, 1138)
  assert.equal(ballad.bars, 32)
  const perf = await renderPerformance({ style: ballad, progression: ballad.chart, tempo: 60, passes: 2, countIn: false })
  const bass = perf.events.filter(e => e.ch === 1)
  const bassAt = sec => bass.find(e => Math.abs(e.on - sec) < 0.001)?.pitch
  for (const start of [0, 128]) {
    assert.equal(bassAt(start), 38)
    assert.equal(bassAt(start + 32), 38)
    for (const bar of [19, 23, 27]) {
      assert.equal(bassAt(start + bar * 4), 38)
      assert.equal(bassAt(start + bar * 4 + 3), 36)
    }
  }
})


/** Play `passes` passes of a chart (no ending). Returns the bars. */
function play(progression, passes = 1) {
  const s = new TemplateSession({ style, progression, beatsPerBar: 4, passes })
  const bars = []
  for (;;) {
    const b = s.nextBar()
    if (!b || b.meta.phase === 'ending') break
    bars.push(b)
  }
  return bars
}

test('the installed template is what the spec builds (no hand edits, no stale file)', () => {
  const built = buildTemplate(midi, { ...spec, chart: parseChartText(spec.chart.join(' | ')) })
  assert.deepEqual(built, style)
  assert.deepEqual(validateTemplate(style).errors, [])
})

test('round trip: its own chart gives back the source MIDI, note for note', () => {
  const rt = roundTrip(style, midi)
  assert.equal(rt.total, 2100)
  assert.deepEqual(rt.mismatches, [])
  assert.equal(rt.matched, rt.total)
})

test('round trip through the app engine core (count-in, scheduling, durations)', async () => {
  const perf = await renderPerformance({ style, progression: style.chart, tempo: style.tempo, passes: 1 })
  const spb = 60 / style.tempo
  const got = new Map()
  for (const e of perf.events) {
    const beat = e.on / spb - 4 // after the one-bar count-in
    if (beat < -1e-6 || beat >= 180 - 1e-6) continue
    got.set(`${e.ch}|${Math.round(beat * 480)}|${e.pitch}`, e)
  }
  const ch = new Map(style.tracks.map(t => [t.name, t.channel]))
  let n = 0
  for (const t of midi.tracks) for (const note of t.notes) {
    const e = got.get(`${ch.get(t.name)}|${note.tick}|${note.pitch}`)
    assert.ok(e, `missing ${t.name} tick ${note.tick} pitch ${note.pitch}`)
    assert.equal(e.vel, note.vel)
    if (ch.get(t.name) !== 9) assert.ok(Math.abs((e.off - e.on) / spb * 480 - note.dur) < 1, `duration of ${t.name} @${note.tick}`)
    n++
  }
  assert.equal(n, 2100)
  assert.equal(got.size, 2100, 'no extra notes')
})

test('a transposed chart transposes every note, timing untouched', () => {
  const a = play(style.chart)
  const b = play(style.chart.map(c => ({ symbol: transposeSymbol(c.symbol, 2), beats: c.beats })))
  for (let i = 0; i < a.length; i++) {
    for (const k of Object.keys(a[i].notes)) {
      a[i].notes[k].forEach((x, j) => {
        const y = b[i].notes[k][j]
        assert.equal(y.position, x.position)
        assert.equal(y.duration, x.duration)
        assert.equal(y.pitch - x.pitch, k === 'ch9' ? 0 : 2)
      })
    }
  }
})

test('each part moves as one when transposed (no octave flips between chords)', () => {
  const a = play(style.chart)
  const b = play(style.chart.map(c => ({ symbol: transposeSymbol(c.symbol, 6), beats: c.beats })))
  const shifts = new Map()
  for (let i = 0; i < a.length; i++) for (const k of Object.keys(a[i].notes)) {
    if (k === 'ch9') continue
    a[i].notes[k].forEach((x, j) => {
      if (!shifts.has(k)) shifts.set(k, new Set())
      shifts.get(k).add(b[i].notes[k][j].pitch - x.pitch)
    })
  }
  for (const [k, set] of shifts) assert.equal(set.size, 1, `${k} moved by ${[...set]}`)
})

const OTHER_CHARTS = {
  loop: 'C | G | Am | F',
  modal: 'Am G | G | Am | Am',
  blues: 'E7 | A7 | E7 | E7 | A7 | A7 | E7 | E7 | B7 | A7 | E7 | B7',
  jazz: 'Dm7 | G7 | Cmaj7 | Am7 | Dm7 | G7 | Em7 A7 | Dm7 G7 | Cmaj7 | Fmaj7 | Bm7b5 E7 | Am7 | Dm7 | G7 | C | C',
}

for (const [name, text] of Object.entries(OTHER_CHARTS)) {
  test(`other chords (${name}): notes fit the new harmony as well as the source fits its own`, () => {
    const prog = parseChartText(text)
    const chart = chartSpans(prog)
    const tl = new Timeline(chart)
    const bars = play(prog, Math.ceil(90 / (chart.total / 4)))
    let total = 0, outside = 0
    for (const [i, bar] of bars.entries()) {
      for (const [k, notes] of Object.entries(bar.notes)) {
        if (k === 'ch9') continue
        const tr = style.tracks.find(t => `ch${t.channel}` === k)
        for (const n of notes) {
          assert.ok(n.duration > 0, 'positive duration')
          assert.ok(n.pitch >= tr.range[0] - 7 && n.pitch <= tr.range[1] + 7, `${tr.name} pitch ${n.pitch} far outside its range`)
          const sp = tl.spanAt(i * 4 + n.position + 0.01)
          total++
          if (!chordSlots(sp.chord, tl.key).includes(mod12(n.pitch - sp.chord.root))) outside++
        }
      }
    }
    assert.ok(total > 500)
    assert.ok(outside / total < 0.04, `${(100 * outside / total).toFixed(1)}% outside the chord scales`)
  })
}

test('a short loop travels through the song instead of repeating its first bars', () => {
  const bars = play(parseChartText('C | G | Am | F'), 10)
  const used = new Set(bars.map(b => b.meta.sourceBar))
  assert.ok(used.size >= 30, `only ${used.size} source bars used in 40 bars`)
  assert.equal(bars[0].meta.sourceBar, 0, 'starts at the top of the song')
  const labels = [...new Set(bars.map(b => b.meta.section?.label))]
  assert.ok(labels.includes('Verse') && labels.includes('Chorus'), labels.join(','))
})

test('the ending plays after the last pass and the performance stops', () => {
  const s = new TemplateSession({ style, progression: parseChartText('Em C | G D'), beatsPerBar: 4, passes: 0 })
  const metas = []
  for (let i = 0; i < 5; i++) metas.push(s.nextBar().meta)
  s.requestEnd()
  for (let guard = 0; guard < 40; guard++) {
    const b = s.nextBar()
    if (!b) break
    metas.push(b.meta)
    if (b.meta.last) break
  }
  const ending = metas.filter(m => m.phase === 'ending')
  assert.equal(ending.length, 3) // two ending bars + the ring-out bar
  assert.ok(metas[metas.length - 1].last)
  assert.equal(s.nextBar(), null)
  // the pass that was playing finished first (2-bar chart → an even number of main bars)
  assert.equal(metas.filter(m => m.phase === 'main').length % 2, 0)
})

test('anticipations: a note pushed an eighth early belongs to the next chord', () => {
  const tl = new Timeline(chartSpans(parseChartText('D C | C')))
  assert.equal(tl.noteSpan(1.5, 1.0).symbol, 'C')   // rings into beat 2
  assert.equal(tl.noteSpan(1.5, 0.3).symbol, 'D')   // short: stays on D
  assert.equal(tl.noteSpan(1.25, 1.0).symbol, 'D')  // too early to be a push
  assert.equal(tl.noteSpan(7.5, 1.0).symbol, 'D')   // the chart loops: bar 1 again
})

test('encode/decode: same chord gives the same pitch, other chords follow the scale', () => {
  const key = { tonic: 7, mode: 'major' }
  const D = parseChord('D'), Am = parseChord('Am')
  const sD = chordSlots(D, key)
  assert.deepEqual(sD, [0, 2, 4, 7 - 2, 7, 9, 10]) // D mixolydian in G major
  for (let p = 30; p < 90; p++) {
    const e = encodePitch(p, D.root, sD)
    assert.equal(decodePitch(e, D.root, D.root, sD), p)
  }
  // F# (the 3rd of D) becomes C (the 3rd of Am)
  const sA = chordSlots(Am, { tonic: 7, mode: 'major' })
  const e = encodePitch(66, D.root, sD)
  assert.equal(mod12(decodePitch(e, D.root, Am.root, sA)), 0)
})

test('MIDI writer output reads back', () => {
  const bars = play(style.chart).slice(0, 4)
  const back = readMidi(barsToMidi(bars, style))
  const count = bars.reduce((n, b) => n + Object.values(b.notes).reduce((m, x) => m + x.length, 0), 0)
  assert.equal(back.tracks.reduce((n, t) => n + t.notes.length, 0), count)
  assert.equal(playableProgram(30), 29)
  assert.equal(playableProgram(49), 48)
})

// ── MS Basic guitars of tpl_dreamy_d_mixo (bank 1) ────────────────────────────────

test('dreamy guitars map to the MS Basic bank 1 by sourceProgram (Overdrive ≠ Distortion)', () => {
  assert.equal(style.id, 'tpl_dreamy_d_mixo')
  assert.ok(usesMsBasicGuitars(style))
  const m = templatePresetsByChannel(style)
  // channel → [bank, program]: left rhythm / right chords / arpeggios / muted / fills
  assert.deepEqual([0, 2, 3, 4, 7].map(c => [m[c].bank, m[c].program]),
    [[1, 29], [1, 30], [1, 27], [1, 28], [1, 26]])
  // the other parts keep the JJazzLab library, strings stay on 48 (49 is a separate decision)
  assert.deepEqual([1, 5, 6].map(c => [m[c].bank, m[c].program]), [[0, 33], [0, 48], [0, 89]])
  assert.equal(m[9], undefined)              // drums are not in the map (bank-128 kit)
  // the app-wide fallback is untouched
  assert.equal(playableProgram(30), 29)
  assert.equal(style.tracks.find(t => t.channel === 2).program, 29)
})

test('custom bank 0 preserves distinct dreamy guitars and covers the legacy bank-0 map', () => {
  const m = templatePresetsByChannel(style, true, 0)
  assert.deepEqual([0, 2, 3, 4, 7].map(c => [m[c].bank, m[c].program]),
    [[0, 29], [0, 30], [0, 27], [0, 28], [0, 26]])
  const read = dir => JSON.parse(fs.readFileSync(path.join(ROOT, dir, 'manifest.json'), 'utf8')).packs
  const custom = read('custom-soundfont-v1/packs')
  const legacy = Object.keys(read('public/soundfonts/packs-v1')).filter(k => !k.startsWith('1:'))
  for (const key of [...legacy, ...Object.values(m).map(p => `${p.bank}:${p.program}`)]) {
    assert.ok(custom[key], `missing custom preset ${key}`)
  }
})

test('fallback map is plain bank 0 (old manifest, full SF2, load failure)', () => {
  const m = templatePresetsByChannel(style, false)
  for (const t of style.tracks) if (t.channel !== 9) assert.deepEqual(m[t.channel], { bank: 0, program: t.program })
})

test('only tpl_dreamy_d_mixo is remapped', () => {
  const other = { ...style, id: 'tpl_other', tracks: style.tracks.map(t => ({ ...t })) }
  assert.ok(!usesMsBasicGuitars(other))
  for (const p of Object.values(templatePresetsByChannel(other))) assert.equal(p.bank, 0)
  assert.ok(!usesMsBasicGuitars({ ...style, kind: 'generative' }))
})

test('every preset the dreamy map needs exists in the packs manifest and on disk', () => {
  const dir = path.join(ROOT, 'public', 'soundfonts', 'packs-v1')
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
  const need = [{ bank: 128, program: 0 }, ...Object.values(templatePresetsByChannel(style))]
  for (const { bank, program } of need) {
    const pack = manifest.packs[`${bank}:${program}`]
    assert.ok(pack, `${bank}:${program} missing from manifest`)
    assert.equal(fs.statSync(path.join(dir, pack.file)).size, pack.bytes, pack.file)
  }
  // all 19 JJazzLab packs are still there, and a rebuild keeps the extras
  assert.equal(Object.keys(manifest.packs).filter(k => !k.startsWith('1:')).length, 19)
  const extra = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'soundfont-packs-extra.json'), 'utf8'))
  assert.deepEqual(Object.keys(extra.packs).sort(), ['1:26', '1:27', '1:28', '1:29', '1:30'])
  for (const [k, v] of Object.entries(extra.packs)) assert.deepEqual(manifest.packs[k], v)
})

test('Original chords at 89 BPM still replays all 2,100 notes (922 of them guitar)', () => {
  const bars = play(style.chart)
  const count = bars.reduce((n, b) => n + Object.values(b.notes).reduce((m, x) => m + x.length, 0), 0)
  assert.equal(count, 2100)
  const guitar = style.tracks.filter(t => [0, 2, 3, 4, 7].includes(t.channel)).reduce((n, t) => n + t.notes.length, 0)
  assert.equal(guitar, 922)
})
