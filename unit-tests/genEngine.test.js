/**
 * Invariants of the generative style engine (src/lib/gen-engine/).
 * Run: node --test unit-tests/genEngine.test.js
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { GenSession } from '../src/lib/gen-engine/session.js'
import { parseChord, mod12 } from '../src/lib/gen-engine/theory.js'
import { keyStacks, guitarShapes, GUITAR_TUNING } from '../src/lib/gen-engine/voicing.js'
import { validateGenStyle } from '../src/lib/gen-engine/schema.js'
import { KIT } from '../src/lib/gen-engine/drums.js'
import { parseChart } from '../scripts/lib/progressions.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const GEN_DIR = path.join(ROOT, 'public', 'styles-native', 'gen')
const STYLES = fs.readdirSync(GEN_DIR).filter(f => f.endsWith('.json') && f !== 'index.json')
  .map(f => JSON.parse(fs.readFileSync(path.join(GEN_DIR, f), 'utf8')))
const style = id => STYLES.find(s => s.id === id)

const CHARTS = {
  ii_v_i: 'Dm7 | G7 | Cmaj7 | % | Gm7 | C7 | Fmaj7 | % | Cm7 | F7 | Bbmaj7 | % | Fm7 | Bb7 | Ebmaj7 | %',
  blues: 'F7 | Bb7 | F7 | Cm7 F7 | Bb7 | Bdim7 | F7 | Am7b5 D7b9 | Gm7 | C7 | F7 D7 | Gm7 C7',
  hard: 'Bmaj7 D7 | Gmaj7 Bb7 | Ebmaj7 | Am7 D7 | Gmaj7 Bb7 | Ebmaj7 F#7 | Bmaj7 | Fm7 Bb7 | Em7b5 | A7alt | Dm7 | G7sus4 | C/E | F/G | Cmaj7#11 | B7#9',
  pop: 'C | G | Am | F | C | G | Am | F',
}

/** Play a whole performance; returns [{ notes, meta }] (count-in excluded). */
function play(st, chart, o = {}) {
  const s = new GenSession({ style: st, progression: parseChart(chart), seed: o.seed ?? 7, passes: o.passes ?? 2, plan: o.plan, tempo: o.tempo })
  const bars = []
  for (let b = s.nextBar(); b; b = s.nextBar()) bars.push(b)
  return { bars, session: s }
}
const body = bars => bars.filter(b => b.meta.section?.type !== 'ending')
const strip = bars => bars.map(b => b.notes)

// ─── styles ───────────────────────────────────────────────────────────────────

test('all shipped generative styles pass the schema validator', () => {
  assert.ok(STYLES.length >= 4)
  for (const st of STYLES) {
    const r = validateGenStyle(st)
    assert.deepEqual(r.errors, [], `${st.id}: ${r.errors.join('; ')}`)
    assert.ok(st.provenance, `${st.id} has provenance`)
  }
})

// ─── determinism ──────────────────────────────────────────────────────────────

test('same seed → identical output; different seed → different output', () => {
  for (const st of STYLES) {
    for (const chart of Object.values(CHARTS)) {
      const a = strip(play(st, chart, { seed: 11 }).bars)
      const b = strip(play(st, chart, { seed: 11 }).bars)
      assert.deepEqual(a, b, `${st.id} is deterministic`)
    }
    const c = strip(play(st, CHARTS.ii_v_i, { seed: 12 }).bars)
    assert.notDeepEqual(strip(play(st, CHARTS.ii_v_i, { seed: 11 }).bars), c, `${st.id} varies with the seed`)
  }
})

// ─── ranges ───────────────────────────────────────────────────────────────────

test('every note is inside its instrument range, with sane velocity / timing', () => {
  const drumPitches = new Set(Object.values(KIT))
  for (const st of STYLES) {
    for (const chart of Object.values(CHARTS)) {
      for (const energy of [0.2, 0.55, 0.95]) {
        const plan = { sections: [{ type: 'verse', startBar: 0, bars: 64, energy }] }
        for (const { notes, meta } of play(st, chart, { plan }).bars) {
          const where = `${st.id} bar ${meta.t}`
          for (const [acc, list] of Object.entries(notes)) {
            for (const n of list) {
              assert.ok(Number.isInteger(n.pitch), `${where} ${acc} integer pitch`)
              assert.ok(n.velocity >= 1 && n.velocity <= 127, `${where} ${acc} velocity ${n.velocity}`)
              assert.ok(n.position >= 0 && n.position < 4.6, `${where} ${acc} position ${n.position}`)
              assert.ok(n.duration > 0, `${where} ${acc} duration`)
            }
          }
          const bassTiers = st.bass.tiers ?? [st.bass]
          const lo = Math.min(...bassTiers.map(t => (t.range ?? st.bass.range ?? [28, 55])[0]))
          const hi = Math.max(...bassTiers.map(t => (t.range ?? st.bass.range ?? [28, 55])[1]))
          for (const n of notes.BASS) assert.ok(n.pitch >= lo && n.pitch <= hi, `${where} bass ${n.pitch} in [${lo}, ${hi}]`)
          for (const n of notes.CHORD1) assert.ok(n.pitch >= 33 && n.pitch <= 96, `${where} keys ${n.pitch}`)
          for (const n of notes.CHORD2) assert.ok(n.pitch >= GUITAR_TUNING[0] && n.pitch <= 88, `${where} guitar ${n.pitch}`)
          for (const n of notes.PAD) assert.ok(n.pitch >= 48 && n.pitch <= 96, `${where} pad ${n.pitch}`)
          for (const n of notes.RHYTHM) assert.ok(drumPitches.has(n.pitch), `${where} drum ${n.pitch}`)
        }
      }
    }
  }
})

// ─── bass ─────────────────────────────────────────────────────────────────────

test('the bass plays the root (slash bass) when a new chord starts, a chord tone on every downbeat', () => {
  for (const st of STYLES) {
    for (const chart of Object.values(CHARTS)) {
      const { bars, session } = play(st, chart, { passes: 2 })
      let ringing = null   // { pc, endAbs } — a note tied over the bar line
      body(bars).forEach((bar, idx) => {
        const src = session.bars[bar.meta.srcBar]
        const prevBar = idx > 0 ? session.bars[body(bars)[idx - 1].meta.srcBar] : null
        src.chords.forEach((c, ci) => {
          const prevChord = ci > 0 ? src.chords[ci - 1].chord : prevBar?.chords[prevBar.chords.length - 1].chord
          const isNew = !prevChord || prevChord.key !== c.chord.key
          const at = bar.notes.BASS.filter(n => Math.abs(n.position - c.start) < 0.13 && n.velocity > 45)
          const where = `${st.id} bar ${bar.meta.t} beat ${c.start} (${c.symbol})`
          if (at.length) {
            const pc = mod12(at[0].pitch)
            if (isNew) assert.equal(pc, c.chord.bass, `${where}: bass ${pc} is the root`)
            else if (c.start === 0) assert.ok(c.chord.tones.includes(mod12(pc - c.chord.root)), `${where}: downbeat is a chord tone`)
          } else if (isNew) {
            // no attack: it must be because the root was anticipated and is still ringing
            assert.ok(ringing && ringing.pc === c.chord.bass && ringing.endAbs > idx * 4 + c.start + 0.2,
              `${where}: new chord without a bass root`)
          }
        })
        for (const n of bar.notes.BASS) {
          const endAbs = idx * 4 + n.position + n.duration
          if (!ringing || endAbs > ringing.endAbs) ringing = { pc: mod12(n.pitch), endAbs }
        }
      })
    }
  }
})

test('the bass is monophonic (no overlapping notes)', () => {
  for (const st of STYLES) {
    for (const chart of Object.values(CHARTS)) {
      const all = []
      body(play(st, chart).bars).forEach((bar, i) => bar.notes.BASS.forEach(n => all.push({ on: i * 4 + n.position, off: i * 4 + n.position + n.duration, v: n.velocity })))
      all.sort((a, b) => a.on - b.on)
      for (let i = 1; i < all.length; i++) {
        assert.ok(all[i - 1].off <= all[i].on + 0.08, `${st.id}: bass overlap at beat ${all[i].on.toFixed(2)} (prev ends ${all[i - 1].off.toFixed(2)})`)
      }
    }
  }
})

test('walking lines move mostly by step and never leap more than an octave', () => {
  const plan = { sections: [{ type: 'A', startBar: 0, bars: 64, energy: 0.7 }] }
  const pitches = []
  for (const bar of body(play(style('gen_jazz_swing'), CHARTS.ii_v_i, { plan, passes: 4 }).bars)) {
    for (const n of bar.notes.BASS) if (n.role !== 'skip') pitches.push(n.pitch)
  }
  let steps = 0, big = 0
  for (let i = 1; i < pitches.length; i++) {
    const d = Math.abs(pitches[i] - pitches[i - 1])
    assert.ok(d <= 12, `leap of ${d} semitones`)
    if (d <= 2) steps++
    if (d > 7) big++
  }
  assert.ok(steps / pitches.length > 0.5, `stepwise ratio ${(steps / pitches.length).toFixed(2)}`)
  assert.ok(big / pitches.length < 0.08, `large-leap ratio ${(big / pitches.length).toFixed(2)}`)
})

// ─── voicings ─────────────────────────────────────────────────────────────────

const SEVENTHS = ['Cmaj7', 'Dm7', 'G7', 'F#m7b5', 'Bb7', 'Ebmaj7', 'Am9', 'D7b9', 'E7#9', 'A7alt', 'Fm6', 'C6', 'G13', 'Bbmaj7#11', 'Dbm7', 'CmMaj7', 'G7sus4']

test('jazz voicings contain the third and the seventh (sus: the fourth; 6-chords: the sixth)', () => {
  for (const sym of SEVENTHS) {
    const c = parseChord(sym)
    for (const type of ['rootless', 'shell']) {
      for (const size of [3, 4]) {
        for (const stack of keyStacks(c, type, size)) {
          const pcs = stack.map(mod12)
          assert.ok(pcs.includes(c.i3), `${sym} ${type}/${size} [${stack}] has the third`)
          assert.ok(pcs.includes(c.i7 ?? c.i6), `${sym} ${type}/${size} [${stack}] has the seventh`)
        }
      }
    }
  }
})

test('comping only uses notes of the current or the anticipated chord', () => {
  for (const st of STYLES) {
    const { bars, session } = play(st, CHARTS.hard, { passes: 2 })
    const list = body(bars)
    list.forEach((bar, idx) => {
      const chords = session.bars[bar.meta.srcBar].chords.map(c => c.chord)
      const nextMeta = list[idx + 1]?.meta
      const next = nextMeta ? session.bars[nextMeta.srcBar].chords[0].chord : session.endChord
      const allowed = new Set()
      for (const c of [...chords, next]) {
        for (const i of [0, c.i3, c.i5, c.i6, c.i7, c.t9, c.t11, c.t13, 7]) if (i != null) allowed.add(mod12(c.root + i))
        allowed.add(c.bass)
      }
      for (const acc of ['CHORD1', 'CHORD2', 'PAD']) {
        for (const n of bar.notes[acc]) assert.ok(allowed.has(mod12(n.pitch)), `${st.id} bar ${bar.meta.t} ${acc}: pc ${mod12(n.pitch)} not in ${chords.map(c => c.symbol)} / ${next.symbol}`)
      }
    })
  }
})

test('guitar voicings are real grips: one fret per string, ≤ 4-fret span, strings rising', () => {
  for (const sym of [...SEVENTHS, 'C', 'G', 'Am', 'F', 'E', 'Bb', 'F#m', 'Dsus4', 'A5']) {
    const c = parseChord(sym)
    for (const kind of ['strum', 'jazz', 'funk']) {
      const shapes = guitarShapes(c, kind)
      if (kind === 'strum') assert.ok(shapes.length > 0, `${sym}: at least one strummable shape`)
      for (const sh of shapes) {
        const fretted = sh.frets.filter(f => f != null && f > 0)
        if (fretted.length) assert.ok(Math.max(...fretted) - Math.min(...fretted) <= 3, `${sym} ${kind} span`)
        sh.frets.forEach((f, s) => { if (f != null) assert.ok(sh.pitches.includes(GUITAR_TUNING[s] + f)) })
        for (let i = 1; i < sh.pitches.length; i++) assert.ok(sh.pitches[i] > sh.pitches[i - 1] + 1, `${sym} ${kind} rising without semitone rubs`)
      }
    }
  }
})

// ─── drums ────────────────────────────────────────────────────────────────────

test('fills happen only at the end of a phrase; big fills only before a section change', () => {
  for (const st of STYLES) {
    for (const chart of Object.values(CHARTS)) {
      let fills = 0
      for (const bar of body(play(st, chart, { passes: 4 }).bars)) {
        const fillNotes = bar.notes.RHYTHM.filter(n => n.fill)
        const where = `${st.id} bar ${bar.meta.t}`
        if (bar.meta.fill > 0) {
          fills++
          assert.ok(bar.meta.phrase.isEnd, `${where}: fill outside a phrase end`)
          assert.ok(fillNotes.length > 0, `${where}: fill flagged but no fill notes`)
          const size = Math.min(bar.meta.fill, st.drums.fills?.maxSize ?? 3)
          const earliest = size >= 3 ? 0 : 4 - size
          for (const n of fillNotes) assert.ok(n.position >= earliest - 0.1, `${where}: fill note at ${n.position} before its region`)
          if (bar.meta.fill >= 2) assert.equal(bar.meta.section.barIn, bar.meta.section.bars - 1, `${where}: big fill mid-section`)
        } else assert.equal(fillNotes.length, 0, `${where}: fill notes without a fill`)
      }
      assert.ok(fills > 0, `${st.id}: at least one fill in four passes`)
    }
  }
})

test('no two strokes on the same drum at the same instant', () => {
  for (const st of STYLES) {
    for (const bar of play(st, CHARTS.blues, { passes: 3 }).bars) {
      const seen = new Map()
      for (const n of bar.notes.RHYTHM) {
        const prev = seen.get(n.pitch)
        assert.ok(prev == null || n.position - prev >= 0.04, `${st.id} bar ${bar.meta.t}: double stroke on ${n.pitch}`)
        seen.set(n.pitch, n.position)
      }
    }
  }
})

test('swing: off-beat eighths sit on the swung position, straight styles on the half beat', () => {
  const frac = (st, tempo) => {
    const offs = []
    for (const bar of body(play(st, CHARTS.ii_v_i, { tempo }).bars)) {
      for (const n of bar.notes.RHYTHM) if (n.role === 'time') { const f = n.position % 1; if (f > 0.3 && f < 0.85) offs.push(f) }
    }
    return offs.reduce((a, b) => a + b, 0) / offs.length
  }
  assert.ok(Math.abs(frac(style('gen_jazz_swing'), 120) - 0.67) < 0.02, 'medium swing ≈ 2:1')
  assert.ok(frac(style('gen_jazz_swing'), 260) < 0.6, 'fast swing straightens out')
  assert.ok(Math.abs(frac(style('gen_bossa'), 130) - 0.5) < 0.02, 'bossa is straight')
})

// ─── energy ───────────────────────────────────────────────────────────────────

test('energy raises density and loudness', () => {
  for (const st of STYLES) {
    const stat = energy => {
      const plan = { sections: [{ type: 'verse', startBar: 0, bars: 64, energy }] }
      let n = 0, v = 0
      for (const bar of body(play(st, CHARTS.pop, { plan, passes: 4 }).bars)) {
        for (const list of Object.values(bar.notes)) for (const note of list) { n++; v += note.velocity }
      }
      return { n, v: v / n }
    }
    const lo = stat(0.2), hi = stat(0.95)
    assert.ok(hi.n > lo.n * 1.15, `${st.id}: notes ${lo.n} → ${hi.n}`)
    assert.ok(hi.v > lo.v + 4, `${st.id}: velocity ${lo.v.toFixed(1)} → ${hi.v.toFixed(1)}`)
  }
})

// ─── performance ──────────────────────────────────────────────────────────────

test('a bar is generated fast enough to never block audio scheduling', () => {
  for (const st of STYLES) {
    const s = new GenSession({ style: st, progression: parseChart(CHARTS.hard), seed: 3, passes: 0 })
    for (let i = 0; i < 16; i++) s.nextBar()   // warm-up (voicing caches, JIT)
    let worst = 0
    const t0 = performance.now()
    for (let i = 0; i < 400; i++) { const a = performance.now(); s.nextBar(); worst = Math.max(worst, performance.now() - a) }
    const avg = (performance.now() - t0) / 400
    assert.ok(avg < 2, `${st.id}: ${avg.toFixed(3)} ms per bar on average`)
    assert.ok(worst < 25, `${st.id}: worst bar ${worst.toFixed(2)} ms`)
  }
})
