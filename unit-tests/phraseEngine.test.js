import test from 'node:test'
import assert from 'node:assert/strict'
import { PhraseSession, laneAt, chart } from '../src/lib/phrase-engine/session.js'
import { tonality, palette } from '../src/lib/phrase-engine/harmony.js'
import { VOCABULARY } from '../src/lib/phrase-engine/vocabulary.js'
import { perform, VOICES, BEND_RANGE, tickToBeat } from '../src/lib/phrase-engine/perform.js'
import { areaCells, midiAt } from '../src/lib/phrase-engine/neck.js'
import { fingerprint, similarity } from '../src/lib/phrase-engine/critic.js'
import { MOOD_IDS } from '../src/lib/phrase-engine/profiles.js'
import { parseChord } from '../src/lib/gen-engine/theory.js'
import { CASES } from '../scripts/lib/phrase-cases.mjs'

const play = (c, turns, seed = 5, extra = {}) => {
  const s = new PhraseSession({ level: 2, mood: 'auto', ...c, ...extra }, seed)
  const beats = 2 * c.beatsPerBar
  return Array.from({ length: turns }, (_, i) => s.next({ fromBeat: (i * 2 * beats) % s.chart.beats, beats }))
}

test('every figure has one pitch per attack', () => {
  for (const [family, list] of Object.entries(VOCABULARY)) for (const f of list) assert.equal(f.notes.length, f.d.length, `${family}/${f.id}`)
})

test('every situation yields a phrase, inside its bars and inside the student\'s area', () => {
  for (const [name, c] of Object.entries(CASES)) {
    const area = new Set(areaCells(c.area).map(k => `${k.s}-${k.f}`))
    for (const p of play(c, 12)) {
      assert.ok(p?.notes.length >= 2, name)
      let end = -1
      for (const n of p.notes) {
        assert.ok(area.has(`${n.s}-${n.f}`), `${name}: ${n.s}-${n.f} is outside the area`)
        if (n.x) assert.ok(area.has(`${n.x.s}-${n.x.f}`), `${name}: second voice outside the area`)
        assert.ok(n.t >= end, `${name}: notes overlap`)
        assert.ok(n.d > 0 && n.t + n.d <= p.beats * 12, `${name}: runs into the student's bars`)
        const finger = midiAt(n.s, n.f)
        assert.equal(n.m, finger + (n.bend?.type === 'up' ? n.bend.semis : 0), `${name}: fret and pitch disagree`)
        end = n.t + n.d
      }
    }
  }
})

test('slurs, slides and releases stay on one string', () => {
  for (const c of Object.values(CASES)) for (const p of play(c, 10)) p.notes.forEach((n, i) => {
    if (n.link) assert.equal(n.s, p.notes[i - 1].s)
    if (n.link === 'r') assert.equal(n.f, p.notes[i - 1].f)
  })
})

test('phrases rest on the harmony: strong beats and endings', () => {
  for (const [name, c] of Object.entries(CASES)) {
    const all = play(c, 24).flatMap(p => p.notes.filter(n => n.strength === 0))
    const ok = all.filter(n => ['root', 'guide', 'fifth', 'color'].includes(n.kind)).length
    assert.ok(ok / all.length > 0.8, `${name}: ${ok}/${all.length}`)
  }
})

test('two hundred phrases, never the same one twice, and seeds differ', () => {
  for (const name of ['blues', 'jazz', 'rock', 'small']) {
    const ps = play(CASES[name], 200)
    const keys = ps.map(p => p.notes.map(n => `${n.t}:${n.m}`).join())
    assert.ok(new Set(keys).size === 200, name)
    const close = ps.filter((p, i) => ps.slice(Math.max(0, i - 20), i).some(q => similarity(fingerprint(p.notes), fingerprint(q.notes)) > 0.6)).length
    assert.ok(close <= 10, `${name}: ${close} near-copies`)
  }
  const a = play(CASES.blues, 1, 1)[0].notes.map(n => n.m).join(), b = play(CASES.blues, 1, 2)[0].notes.map(n => n.m).join()
  assert.notEqual(a, b)
  assert.equal(a, play(CASES.blues, 1, 1)[0].notes.map(n => n.m).join(), 'same seed, same phrase')
})

test('ideas are developed inside a turn: every form is really played, and a retold idea keeps its rhythm', () => {
  const forms = {}
  let told = 0, same = 0
  for (const name of ['blues', 'rock', 'jazz', 'funk']) for (const p of play(CASES[name], 60)) {
    forms[p.form] = (forms[p.form] ?? 0) + 1
    if (p.form !== 'pair') continue
    const at = s => p.notes.filter(n => n.seg === s).map(n => n.t % 48).slice(0, 3).join()
    told++
    if (at(0) === at(1)) same++
  }
  for (const f of ['long', 'pair', 'ask', 'riff']) assert.ok(forms[f] > 5, `${f}: ${JSON.stringify(forms)}`)
  assert.ok(same / told > 0.8, `${same}/${told}`)
})

test('a scale chosen by the student is respected', () => {
  const scale = [9, 0, 2, 4, 7]                      // A minor pentatonic
  for (const p of [...play(CASES.small, 40, 3, { scale }), ...play({ ...CASES.lesson }, 40, 4, { scale })]) {
    const out = p.notes.filter(n => !scale.includes(n.m % 12) && n.bend?.type !== 'curl')
    assert.equal(out.length, 0, `outside the scale: ${out.map(n => n.m)}`)
  }
})

test('level 1 is slower than level 3', () => {
  const count = level => play(CASES.rock, 30, 4, { level }).reduce((a, p) => a + p.notes.length, 0)
  assert.ok(count(1) * 1.4 < count(3))
})

test('moods, one-bar and four-bar turns, echo mode and sax all work', () => {
  for (const c of [CASES.blues, CASES.jazz, CASES.waltz]) {
    for (const mood of MOOD_IDS) for (const bars of [1, 2, 4]) for (const extra of [{}, { echo: true }, { voice: 'sax' }]) {
      const s = new PhraseSession({ ...c, mood, level: 2, ...extra }, 9)
      const p = s.next({ fromBeat: 0, beats: bars * c.beatsPerBar })
      assert.ok(p?.notes.length, `${c.id} ${mood} ${bars}`)
      if (extra.voice) assert.ok(p.notes.every(n => !n.bend && !['h', 'p'].includes(n.link)))
    }
  }
})

test('tonality: blues tonic, modal rock, stale key', () => {
  const blues = tonality({ symbols: ['A7', 'D7', 'E7'], key: { root: 'C', type: 'major' }, family: 'blues' })
  assert.deepEqual([blues.tonic, blues.mode], [9, 'blues'])
  const rock = tonality({ symbols: ['A', 'G', 'D', 'A'], key: { root: 'A', type: 'major' }, family: 'rock' })
  assert.ok(rock.pcs.has(7) && !rock.pcs.has(8), 'G natural over a bVII chart')
  const stale = tonality({ symbols: ['Ebmaj7', 'Cm7', 'Fm7', 'Bb7'], key: { root: 'C', type: 'major' }, family: 'jazz' })
  assert.equal(stale.tonic, 3)
  const dorian = tonality({ symbols: ['Em7', 'A7'], key: { root: 'E', type: 'minor' }, family: 'funk' })
  assert.ok(dorian.tonic === 4 && dorian.pcs.has(1) && !dorian.pcs.has(8), 'Em7 A7 is E dorian')
})

test('the major third of the key is not played over the IV chord of a blues', () => {
  const ton = tonality({ symbols: ['A7', 'D7'], key: { root: 'A', type: 'major' }, family: 'blues' })
  for (const f of ['minor', 'major', 'mix']) assert.ok(!['scale', 'guide', 'color'].includes(palette(parseChord('D7'), ton, 'blues', f)[1]), f)
})

test('lanes wrap around the form', () => {
  const lane = laneAt(chart([{ symbol: 'C', beats: 4 }, { symbol: 'G', beats: 4 }]), 6, 8)
  assert.deepEqual(lane.map(l => [l.t, l.chord.symbol]), [[0, 'G'], [24, 'C'], [72, 'G']])
})

test('performance: balanced, sorted, inside the bend range', () => {
  for (const c of Object.values(CASES)) for (const p of play(c, 8)) {
    const ev = perform(p.notes, { tempo: c.tempo, swing: c.swing, seed: 1 })
    const on = new Map()
    let last = -1
    for (const e of ev) {
      assert.ok(e.at >= last && e.voice >= 0 && e.voice < VOICES)
      last = e.at
      const k = `${e.voice}:${e.midi}`
      if (e.type === 'on') { assert.ok(!on.get(k), 'attack over a sounding note'); on.set(k, true) }
      if (e.type === 'off') { assert.ok(on.get(k), 'off without on'); on.set(k, false) }
      if (e.type === 'bend') assert.ok(Number.isFinite(e.semis) && Math.abs(e.semis) <= BEND_RANGE)
    }
    assert.ok([...on.values()].every(v => !v), 'a note is left hanging')
    assert.ok(last <= p.beats + 0.2, 'rings into the student\'s turn')
  }
})

test('swing moves eighths and leaves triplets alone', () => {
  assert.equal(tickToBeat(6, 2 / 3, 2), 2 / 3)
  assert.equal(tickToBeat(4, 2 / 3, 3), 1 / 3)
})

test('a scale that follows the chord root moves with the chords', () => {
  const mixo = [0, 2, 4, 5, 7, 9, 10]
  const ton = tonality({ symbols: ['A7', 'D7'], key: { root: 'A', type: 'major' }, family: 'blues', scale: { follow: mixo } })
  assert.equal(palette(parseChord('D7'), ton, 'blues')[1], 'chrom')     // C# is not in D mixolydian
  assert.equal(palette(parseChord('A7'), ton, 'blues')[1], 'guide')
  for (const p of play(CASES.blues, 6, 2, { scale: { follow: mixo } })) assert.ok(p.notes.length)
})
