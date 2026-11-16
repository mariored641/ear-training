/**
 * Invariants of the arrangement layer (src/lib/gen-engine/arranger.js + session.js):
 * sections on the bar grid, determinism, transforms and transitions.
 * Run: node --test unit-tests/genArranger.test.js
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { GenSession, regridHalfTime, swingFor } from '../src/lib/gen-engine/session.js'
import { hitPositions, endingChord, barsFromProgression } from '../src/lib/gen-engine/arranger.js'
import { parseChart } from '../scripts/lib/progressions.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const readJson = (...p) => JSON.parse(fs.readFileSync(path.join(ROOT, ...p), 'utf8'))
const STYLE = id => readJson('public', 'styles-native', 'gen', `${id}.json`)
const SONG = name => readJson('docs', 'generative-styles', 'songs', `${name}.json`)

const balladStyle = STYLE('gen_pop_ballad')
const jazzStyle = STYLE('gen_jazz_swing')
const funkStyle = STYLE('gen_funk')
const bossaStyle = STYLE('gen_bossa')
const ballad = SONG('ballad_song')

const POP = 'C | G | Am | F | C | G | Am | F | C | G | Am | F | C | G | Am | F'
const EIGHT = 'C | G | Am | F | C | G | Am | F'
const HALF_BAR = 'C D | G | C D | F | C D | G | C D | F'   // a chord change on beat 3

/** Play a whole performance; returns [{ notes, meta }] (count-in excluded). */
function play(st, chart, o = {}) {
  const s = new GenSession({ style: st, progression: parseChart(chart), seed: o.seed ?? 7, passes: o.passes ?? 1, plan: o.plan, tempo: o.tempo })
  const bars = []
  for (let b = s.nextBar(); b; b = s.nextBar()) bars.push(b)
  return bars
}
const body = bars => bars.filter(b => b.meta.section?.type !== 'ending')

// ─── sections ─────────────────────────────────────────────────────────────────

// Protects: the form always lines up with the chart — no bar is missing, doubled or off the grid.
test('section boundaries are bar-aligned and every section plays exactly its bars', () => {
  const plan = {
    sections: [
      { id: 'i', type: 'intro', label: 'Intro', startBar: 0, bars: 4 },
      { id: 'v', type: 'verse', label: 'Verse', startBar: 4, bars: 4 },
      { id: 'c', type: 'chorus', label: 'Chorus', startBar: 8, bars: 8 },
    ],
  }
  const bars = body(play(balladStyle, POP, { plan }))
  assert.equal(bars.length, 16, 'the intro plays on the only pass, so all 16 chart bars sound')

  const seen = []
  for (const bar of bars) {
    const m = bar.meta
    const sec = plan.sections.find(s => s.id === m.section.id)
    assert.ok(sec, `bar ${m.t} belongs to a planned section, got ${m.section.id}`)
    assert.ok(m.section.barIn >= 0 && m.section.barIn < sec.bars, `bar ${m.t} barIn ${m.section.barIn} < ${sec.bars}`)
    assert.equal(m.section.bars, sec.bars, `bar ${m.t}: section length`)
    assert.equal(m.section.type, sec.type, `bar ${m.t}: section type`)
    assert.equal(m.srcBar, sec.startBar + m.section.barIn, `bar ${m.t}: chart bar`)
    const last = seen[seen.length - 1]
    if (!last || last.id !== m.section.id || last.pass !== m.pass) seen.push({ id: m.section.id, pass: m.pass, bars: 0 })
    seen[seen.length - 1].bars++
  }
  assert.deepEqual(seen.map(s => [s.id, s.bars]), [['i', 4], ['v', 4], ['c', 8]])
  assert.deepEqual(body(play(balladStyle, POP, { plan })).map(b => b.meta.t), [...Array(16).keys()], 'bars are contiguous')
})

// ─── determinism ──────────────────────────────────────────────────────────────

// Protects: a saved arrangement is reproducible; the seed only colours the playing, never the form.
test('same seed + same plan → identical notes; a new seed changes the notes but not the form', () => {
  const opts = { plan: ballad.plan, passes: 1, tempo: ballad.tempo }
  const a = play(balladStyle, ballad.chords, { ...opts, seed: 21 })
  const b = play(balladStyle, ballad.chords, { ...opts, seed: 21 })
  const c = play(balladStyle, ballad.chords, { ...opts, seed: 22 })
  assert.deepEqual(a.map(x => x.notes), b.map(x => x.notes), 'same seed → same notes')
  assert.notDeepEqual(a.map(x => x.notes), c.map(x => x.notes), 'a different seed changes the notes')

  const form = bars => bars.map(x => `${x.meta.section.id}@${x.meta.section.barIn}/${x.meta.section.bars}:${x.meta.section.transform}`).join('|')
  assert.equal(form(a), form(c), 'the section sequence does not depend on the seed')
})

// ─── half-time ────────────────────────────────────────────────────────────────

/** Beat positions (0.5 grid) where the comping voicing changes inside a bar. */
function harmonicChanges(bar) {
  const on = []
  for (const n of [...bar.notes.CHORD1, ...bar.notes.CHORD2]) {
    const hit = on.find(o => Math.abs(o.p - n.position) < 0.13)
    if (hit) hit.pcs.add(n.pitch % 12)
    else on.push({ p: n.position, pcs: new Set([n.pitch % 12]) })
  }
  on.sort((x, y) => x.p - y.p)
  const out = []
  let prev = null
  for (const o of on) {
    const sig = [...o.pcs].sort((x, y) => x - y).join(',')
    if (prev !== null && sig !== prev) out.push(Math.round(o.p * 2) / 2)
    prev = sig
  }
  return out
}

// Protects: half-time stretches the groove, not the harmony — chords still change where the chart says.
test('half-time does not move the chord changes', () => {
  const run = transform => body(play(balladStyle, HALF_BAR, {
    seed: 9,
    plan: { sections: [{ id: 'c', type: 'chorus', startBar: 0, bars: 8, transform }] },
  })).map(harmonicChanges)
  const straight = run('none')
  const half = run('halftime')
  assert.deepEqual(straight.slice(0, 4), [[2], [], [2], []], 'sanity: C→D on beat 3 in the odd bars only')
  // the comping may anticipate a change by an eighth (it does that in normal time too) — never more
  half.forEach((changes, i) => {
    assert.equal(changes.length > 0, straight[i].length > 0, `bar ${i}: a change exactly where the chart has one`)
    for (const c of changes) assert.ok(c >= 1.5 && c <= 2, `bar ${i}: the change sits on beat 3 (or its anticipation), got ${c}`)
  })
})

// ─── stop-time ────────────────────────────────────────────────────────────────

// Protects: stop-time / hits mean exactly the written attacks — no bass or comping note sneaks between them.
test('stop-time leaves only the defined hits (bass and comping)', () => {
  const check = (st, type, transform, options, expect) => {
    const plan = { sections: [{ id: 's', type, startBar: 0, bars: 8, transform, options }] }
    for (const bar of body(play(st, EIGHT, { plan, passes: 1, tempo: st.tempo }))) {
      const where = `${st.id} ${transform} bar ${bar.meta.t}`
      assert.deepEqual(bar.meta.flags.hitPositions, expect, `${where}: hit positions`)
      for (const acc of ['BASS', 'CHORD1', 'CHORD2']) {
        for (const n of bar.notes[acc]) {
          assert.ok(expect.some(p => Math.abs(n.position - p) < 0.1), `${where} ${acc}: attack at ${n.position.toFixed(2)} is not a hit`)
        }
      }
      for (const n of bar.notes.RHYTHM) {
        assert.ok(['hit', 'time', 'fill'].includes(n.role), `${where}: drum ${n.role} outside the hits`)
      }
      if (!bar.meta.fill) assert.ok(bar.notes.BASS.length > 0, `${where}: the bass plays the hits`)
    }
  }
  check(jazzStyle, 'A', 'stoptime', undefined, jazzStyle.arrange.stopHits ?? [0])
  check(balladStyle, 'chorus', 'stoptime', { hitBeats: [0, 2] }, [0, 2])
  check(balladStyle, 'chorus', 'hits', undefined, hitPositions(balladStyle.arrange.hits[0], 4))
})

// ─── transitions ──────────────────────────────────────────────────────────────

// Protects: a big fill is a real transition — it announces a different section and is answered by a crash.
test('a big fill belongs to a section change, not to a repeat of the same short section', () => {
  const sections = [
    { id: 'a1', type: 'verse', startBar: 0, bars: 4, energy: 0.6 },
    { id: 'b1', type: 'chorus', startBar: 4, bars: 4, energy: 0.6 },
  ]
  const toChange = body(play(balladStyle, EIGHT, { seed: 3, plan: { sections, form: ['a1', 'b1'], ending: 'none' } }))
  const out = toChange[3]
  assert.equal(out.meta.section.id, 'a1')
  assert.equal(out.meta.section.barIn, 3, 'the fill sits on the last bar of the section')
  assert.ok(out.meta.fill >= 2, `big fill before a new section (got ${out.meta.fill})`)
  assert.equal(toChange[4].meta.section.id, 'b1')
  assert.equal(toChange[4].meta.crash, true, 'the new section opens on a crash')

  const toRepeat = body(play(balladStyle, EIGHT, { seed: 3, plan: { sections, form: ['a1', 'a1'], ending: 'none' } }))
  assert.equal(toRepeat[3].meta.section.barIn, 3)
  assert.ok(toRepeat[3].meta.fill <= 1, `a repeat of the same 4-bar section gets at most a one-beat fill (got ${toRepeat[3].meta.fill})`)
})

// ─── energy ───────────────────────────────────────────────────────────────────

// Protects: the plan's energy reaches the drums — a chorus hits harder and busier than a verse.
test('the chorus/explode section is denser and louder on the drums than the verse', () => {
  const bars = body(play(balladStyle, ballad.chords, { plan: ballad.plan, passes: 1, tempo: ballad.tempo }))
  const stat = pick => {
    const list = bars.filter(b => pick(b.meta))
    const dn = list.reduce((n, b) => n + b.notes.RHYTHM.length, 0)
    const dv = list.reduce((n, b) => n + b.notes.RHYTHM.reduce((v, x) => v + x.velocity, 0), 0)
    return { bars: list.length, density: dn / list.length, velocity: dv / dn }
  }
  const verse = stat(m => m.section.type === 'verse')
  const chorus = stat(m => m.section.type === 'chorus' && m.section.transform === 'explode')
  assert.ok(verse.bars >= 4 && chorus.bars >= 4, 'both sections are present in the song')
  assert.ok(chorus.density > verse.density * 1.5, `drum density ${verse.density.toFixed(1)} → ${chorus.density.toFixed(1)}`)
  assert.ok(chorus.velocity > verse.velocity + 5, `drum velocity ${verse.velocity.toFixed(1)} → ${chorus.velocity.toFixed(1)}`)
})

// ─── half-time (native) ───────────────────────────────────────────────────────

const onGrid = (p, grid) => grid.some(g => Math.abs(p - Math.floor(p + 0.06) - g) < 0.07)

// Protects: half-time is a feel, not a stretched bar — the backbeat moves to beat 3, the cymbal
// keeps the real pulse, and the bass lays back on long notes instead of a stretched pattern.
test('half-time: backbeat on 3, cymbal in real time, long bass notes, everything on the real grid', () => {
  const run = transform => body(play(balladStyle, EIGHT, {
    seed: 4, plan: { sections: [{ id: 'c', type: 'chorus', startBar: 0, bars: 8, transform }], ending: 'none' },
  }))
  const half = run('halftime'), normal = run('none')
  for (const bar of half) {
    const where = `bar ${bar.meta.t}`
    const back = bar.notes.RHYTHM.filter(n => n.role === 'backbeat')
    if (!bar.meta.fill) assert.ok(back.length >= 1, `${where}: there is a backbeat`)
    for (const n of back) assert.ok(Math.abs(n.position - 2) < 0.1, `${where}: backbeat on beat 3, got ${n.position.toFixed(2)}`)
    for (const n of bar.notes.RHYTHM.filter(x => x.role === 'kick' || x.role === 'ghost')) {
      assert.ok(onGrid(n.position, [0, 0.5]), `${where}: ${n.role} at ${n.position.toFixed(2)} is on the eighth-note grid`)
    }
    assert.ok(bar.notes.BASS.length >= 1 && bar.notes.BASS.length <= 3, `${where}: 1–3 bass notes, got ${bar.notes.BASS.length}`)
    assert.ok(Math.abs(bar.notes.BASS[0].position) < 0.1, `${where}: the bass is on the downbeat`)
  }
  const time = bars => bars.reduce((n, b) => n + b.notes.RHYTHM.filter(x => x.role === 'time').length, 0)
  assert.ok(time(half) >= time(normal) * 0.9, 'the cymbal pulse is not halved')
  const meanDur = bars => { const d = bars.flatMap(b => b.notes.BASS.map(n => n.duration)); return d.reduce((a, b) => a + b, 0) / d.length }
  assert.ok(meanDur(half) >= 1.4, `long bass notes in half-time (mean ${meanDur(half).toFixed(2)} beats)`)
  assert.ok(meanDur(half) > meanDur(normal) * 1.8, 'clearly longer than in normal time')
})

// Protects: stretched half-time hits never fall between the real swing grid (no flams against the ride).
test('half-time in a swing feel puts kick and snare on the swung eighth grid', () => {
  assert.ok(Math.abs(regridHalfTime(2 * 0.25, 0.66) - 0.66) < 1e-9, 'a stretched 16th lands on the swung and')
  assert.ok(Math.abs(regridHalfTime(2 * (2 / 3), 0.66) - 1.66) < 1e-9, 'a stretched triplet lands on the swung and')
  assert.ok(Math.abs(regridHalfTime(2 * 1.01, 0.66) - 2.02) < 1e-9, 'the humanisation survives')
  const st = { ...jazzStyle, arrange: { ...jazzStyle.arrange, transforms: [...jazzStyle.arrange.transforms, 'halftime'] } }
  const tempo = 140
  const sw = swingFor(st, tempo).swing8
  const bars = body(play(st, EIGHT, { seed: 2, tempo, plan: { sections: [{ id: 'a', type: 'A', startBar: 0, bars: 8, transform: 'halftime', energy: 0.7 }], ending: 'none' } }))
  for (const bar of bars) {
    for (const n of bar.notes.RHYTHM.filter(x => ['kick', 'ghost', 'backbeat'].includes(x.role))) {
      assert.ok(onGrid(n.position, [0, sw]), `bar ${bar.meta.t}: ${n.role} at ${n.position.toFixed(2)} (swing ${sw.toFixed(2)})`)
    }
    assert.ok(bar.notes.BASS.length <= 3, `bar ${bar.meta.t}: two-feel bass in half-time`)
  }
})

// ─── hits, push, drop ─────────────────────────────────────────────────────────

// Protects: band hits are not played into a dead silence — the hi-hat keeps the pulse.
test('hits: the drummer keeps time between the band hits', () => {
  const plan = { sections: [{ id: 'v', type: 'verse', startBar: 0, bars: 8, transform: 'hits' }], ending: 'none' }
  const bars = body(play(funkStyle, EIGHT, { plan }))
  const time = bars.reduce((n, b) => n + b.notes.RHYTHM.filter(x => x.role === 'time').length, 0)
  assert.ok(time >= bars.length * 2, `hi-hat between the hits (${time} strokes in ${bars.length} bars)`)
})

// Protects: a push is the NEXT chord, an eighth early, and the next downbeat is not attacked again.
test('push: the band lands on the next section\'s chord an eighth early', () => {
  const chart = 'Em7 | Em7 | Em7 | Em7 | Cmaj7 | Cmaj7 | Cmaj7 | Cmaj7'
  const plan = { sections: [
    { id: 'v', type: 'verse', startBar: 0, bars: 4, push: true },
    { id: 'c', type: 'chorus', startBar: 4, bars: 4 },
  ], ending: 'none' }
  for (const st of [funkStyle, balladStyle, jazzStyle]) {
    for (const seed of [1, 2, 3]) {
      const bars = body(play(st, chart, { seed, plan }))
      const where = `${st.id} seed ${seed}`
      const pushBar = bars[3], landing = bars[4]
      assert.equal(pushBar.meta.flags.push, true, `${where}: push flagged`)
      const pushed = pushBar.notes.BASS.filter(n => n.position > 3.3)
      assert.equal(pushed.length, 1, `${where}: one pushed bass note`)
      assert.equal(pushed[0].pitch % 12, 0, `${where}: the pushed bass note is C (the next chord), got pc ${pushed[0].pitch % 12}`)
      assert.ok(pushed[0].position + pushed[0].duration > 4.3, `${where}: tied over the bar line`)
      assert.ok(landing.notes.BASS.every(n => n.position > pushed[0].position + pushed[0].duration - 4), `${where}: nothing under the tied bass note`)
      for (const acc of ['CHORD1', 'CHORD2']) {
        for (const n of pushBar.notes[acc].filter(x => x.position > 3.3)) {
          assert.ok([0, 2, 4, 7, 9, 11].includes(n.pitch % 12), `${where}: pushed ${acc} note ${n.pitch} belongs to Cmaj7`)
        }
      }
    }
  }
})

// Protects: after a drop (a beat of silence) the whole band is back on the downbeat —
// no anticipation or tie "remembered" from the cut bar swallows it.
test('drop: silence on the last beat, then everybody on the downbeat', () => {
  const chart = 'Am7 | D7 | Gmaj7 | Cmaj7 | F#m7b5 | B7 | Em7 | E7 | Am7 | D7 | Gmaj7 | Cmaj7 | F#m7b5 | B7 | Em7 | Em7'
  const plan = { sections: [
    { id: 'a', type: 'A', startBar: 0, bars: 8, drop: true, energy: 0.6 },
    { id: 'b', type: 'B', startBar: 8, bars: 8, energy: 0.75 },
  ], ending: 'none' }
  for (const st of [bossaStyle, funkStyle, balladStyle, jazzStyle]) {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const bars = body(play(st, chart, { seed, plan }))
      const where = `${st.id} seed ${seed}`
      const cut = bars[7], back = bars[8]
      for (const acc of Object.keys(cut.notes)) {
        for (const n of cut.notes[acc]) {
          assert.ok(n.position < 3, `${where}: ${acc} attack at ${n.position.toFixed(2)} inside the drop`)
          if (acc !== 'RHYTHM') assert.ok(n.position + n.duration <= 3.001, `${where}: ${acc} rings into the drop`)
        }
      }
      assert.ok(back.notes.BASS.some(n => n.position < 0.1 && n.pitch % 12 === 9), `${where}: bass root (A) on the downbeat after the drop`)
      assert.ok(back.notes.RHYTHM.some(n => n.position < 0.1), `${where}: drums on the downbeat after the drop`)
    }
  }
})

// Protects: nothing rings or anticipates across the bar line into stop-time.
test('no part plays across a section boundary into stop-time', () => {
  const chart = 'Am7 | D7 | Gmaj7 | Cmaj7 | F#m7b5 | B7 | Em7 | E7 | Am7 | D7 | Gmaj7 | Cmaj7 | F#m7b5 | B7 | Em7 | Em7'
  const plan = { sections: [
    { id: 'a', type: 'A', startBar: 0, bars: 8, energy: 0.7 },
    { id: 'b', type: 'B', startBar: 8, bars: 8, transform: 'stoptime' },
  ], ending: 'none' }
  for (const st of [bossaStyle, funkStyle, balladStyle, jazzStyle]) {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const bars = body(play(st, chart, { seed, plan }))
      const lastBar = bars[7]
      for (const acc of ['BASS', 'CHORD1', 'CHORD2', 'PAD']) {
        for (const n of lastBar.notes[acc]) {
          assert.ok(n.position + n.duration <= 4.001, `${st.id} seed ${seed}: ${acc} note at ${n.position.toFixed(2)} rings ${(n.position + n.duration - 4).toFixed(2)} beats into the stop-time`)
          assert.notEqual(n.role, 'antic', `${st.id} seed ${seed}: ${acc} anticipates into the stop-time hit`)
        }
      }
      assert.ok(bars[8].notes.BASS.some(n => n.position < 0.1), `${st.id} seed ${seed}: the first stop-time hit has its bass note`)
    }
  }
})

// ─── build ────────────────────────────────────────────────────────────────────

// Protects: a build really ramps — more strokes and more velocity every bar, the whole band
// climbing with it, and a crash on the downbeat it leads to.
test('build: density and velocity ramp bar by bar, then a crash on the next downbeat', () => {
  const plan = { sections: [
    { id: 'v', type: 'verse', startBar: 0, bars: 8, energy: 0.4, buildBars: 4 },
    { id: 'c', type: 'chorus', startBar: 8, bars: 8 },
  ], ending: 'none' }
  for (const st of [balladStyle, funkStyle]) {
    const bars = body(play(st, POP, { plan, seed: 5 }))
    const build = bars.slice(4, 8)
    const roll = build.map(b => b.notes.RHYTHM.filter(n => n.role === 'build' && n.pitch === 38))
    const vel = list => list.reduce((a, n) => a + n.velocity, 0) / list.length
    for (let i = 1; i < 4; i++) {
      assert.ok(roll[i].length >= roll[i - 1].length, `${st.id}: roll strokes do not thin out (${roll.map(r => r.length)})`)
      assert.ok(vel(roll[i]) > vel(roll[i - 1]) + 4, `${st.id}: roll velocity rises (${roll.map(r => vel(r).toFixed(0))})`)
      assert.ok(build[i].meta.energy > build[i - 1].meta.energy, `${st.id}: energy rises`)
    }
    assert.ok(roll[3].length >= roll[0].length * 2, `${st.id}: the roll at least doubles its subdivision (${roll.map(r => r.length)})`)
    const bandVel = b => { const l = [...b.notes.BASS, ...b.notes.CHORD1]; return vel(l) }
    assert.ok(bandVel(build[3]) > bandVel(build[0]) + 5, `${st.id}: bass and keys get louder through the build`)
    assert.equal(bars[8].meta.crash, true, `${st.id}: crash on the downbeat after the build`)
    assert.ok(bars[8].notes.RHYTHM.some(n => n.role === 'crash' && n.position < 0.05), `${st.id}: the crash is there`)
  }
})

// ─── form awareness ───────────────────────────────────────────────────────────

// Protects: the song has one peak — the last time the biggest section comes round — and the
// band announces it with the biggest fill.
test('the last chorus of the last pass is the peak of the song', () => {
  const plan = { sections: [
    { id: 'v', type: 'verse', startBar: 0, bars: 8 },
    { id: 'c', type: 'chorus', startBar: 8, bars: 8 },
  ], ending: 'none' }
  for (const st of [balladStyle, funkStyle]) {
    const bars = body(play(st, POP, { plan, passes: 3, seed: 2 }))
    const chorus = pass => bars.filter(b => b.meta.pass === pass && b.meta.section.type === 'chorus')
    const peaks = bars.filter(b => b.meta.section.peak)
    assert.equal(peaks.length, 8, `${st.id}: exactly one section is the peak`)
    assert.ok(peaks.every(b => b.meta.pass === 2 && b.meta.section.type === 'chorus'), `${st.id}: it is the last chorus`)
    const E = pass => chorus(pass)[0].meta.section.energy
    assert.ok(E(2) > E(1) && E(1) > E(0), `${st.id}: choruses grow ${E(0).toFixed(2)} → ${E(1).toFixed(2)} → ${E(2).toFixed(2)}`)
    const verses = bars.filter(b => b.meta.section.type === 'verse')
    assert.ok(Math.max(...verses.map(b => b.meta.section.energy)) < E(2) - 0.15, `${st.id}: verses stay clearly under the peak`)
    const into = bars[bars.indexOf(peaks[0]) - 1]
    assert.equal(into.meta.fill, 3, `${st.id}: the biggest fill leads into the peak`)
  }
})

// ─── intros and endings ───────────────────────────────────────────────────────

// Protects: a song ends on the tonic of the chart — also when the chart never plays it.
test('the ending lands on the tonic of the chart', () => {
  const tonic = chart => endingChord(barsFromProgression(parseChart(chart), 4))
  assert.equal(tonic('Dm7 | G7 | Em7 | A7').root, 0, 'ii–V–iii–VI in C ends on C although C never appears')
  assert.equal(tonic('Dm7 | G7 | Em7 | A7').quality, 'maj')
  assert.equal(tonic('C | Am | F | G').root, 0)
  assert.equal(tonic('Am | F | C | G | Am | F | E7 | Am').root, 9, 'A minor')
  for (const st of [balladStyle, funkStyle, bossaStyle, jazzStyle]) {
    for (const ending of ['auto', 'hit', 'rit', 'tag']) {
      const all = play(st, 'C | Am | Dm7 | G7 | C | Am | Dm7 | G7', { plan: { ending } })
      const end = all.filter(b => b.meta.section?.type === 'ending')
      assert.ok(end.length >= 2, `${st.id} ${ending}: an ending is played`)
      assert.equal(end[end.length - 1].meta.last, true)
      const final = end[end.length - 2]
      assert.ok(final.notes.BASS.length === 1 && final.notes.BASS[0].pitch % 12 === 0, `${st.id} ${ending}: bass on the tonic`)
      assert.ok(final.notes.BASS[0].position < 0.1 && final.notes.BASS[0].duration >= 2, `${st.id} ${ending}: held from the downbeat`)
      const chord = [...final.notes.CHORD1, ...final.notes.CHORD2]
      assert.ok(chord.length >= 3, `${st.id} ${ending}: a final chord`)
      for (const n of chord) assert.ok([0, 2, 4, 7, 9, 11].includes(n.pitch % 12), `${st.id} ${ending}: final chord note ${n.pitch} belongs to C`)
      assert.ok(final.notes.RHYTHM.some(n => [49, 57].includes(n.pitch) && n.position < 0.05), `${st.id} ${ending}: cymbal on the last chord`)
    }
  }
})

// Protects: each family ends its own way — jazz tags a ii–V and rolls the cymbal, a ballad
// slows down and ends softly, funk hits hard.
test('endings by family: jazz tag with ii–V, soft ritardando, band hit', () => {
  const ending = (st, chart, plan = {}) => play(st, chart, { plan }).filter(b => b.meta.section?.type === 'ending')
  // jazz, chart resolved on the tonic → one more ii–V, then the last chord
  const tag = ending(jazzStyle, 'Dm7 | G7 | Cmaj7 | Cmaj7 | Dm7 | G7 | Cmaj7 | Cmaj7')
  assert.deepEqual(tag.map(b => b.meta.endingKind ?? 'ring'), ['turn', 'roll', 'ring'])
  const turnBass = tag[0].notes.BASS
  assert.equal(turnBass[0].pitch % 12, 2, 'the tag starts on the ii (D)')
  assert.ok(turnBass.some(n => Math.abs(n.position - 2) < 0.1 && n.pitch % 12 === 7), 'the V (G) arrives on beat 3')
  assert.ok(tag[0].meta.tempoScale[3] < tag[0].meta.tempoScale[0], 'the tag broadens into the last chord')
  assert.ok(tag[1].notes.RHYTHM.filter(n => n.pitch === 51).length >= 6, 'cymbal roll under the last chord')
  // jazz, chart ends on its dominant → the turnaround is already there
  const direct = ending(jazzStyle, 'Cmaj7 | A7 | Dm7 | G7 | Cmaj7 | A7 | Dm7 | G7')
  assert.deepEqual(direct.map(b => b.meta.endingKind ?? 'ring'), ['roll', 'ring'])
  // ballad: the last bar of the song slows down, the last chord is soft
  const all = play(balladStyle, EIGHT, { plan: { sections: [{ id: 'o', type: 'outro', startBar: 0, bars: 8 }] } })
  const lastBody = body(all).pop()
  assert.ok(lastBody.meta.tempoScale[3] < 0.8, 'ritardando in the last bar')
  const soft = all.filter(b => b.meta.section?.type === 'ending')[0]
  assert.equal(soft.meta.endingKind, 'soft')
  assert.ok(Math.max(...soft.notes.RHYTHM.map(n => n.velocity)) < 96, 'no fortissimo crash after a ritardando')
  assert.ok(!soft.notes.RHYTHM.some(n => [41, 43, 45].includes(n.pitch)), 'no floor tom')
  // funk: a hard hit
  const hit = ending(funkStyle, 'Em7 | Em7 | Am7 | B7 | Em7 | Em7 | Cmaj7 | B7', { sections: [{ id: 'c', type: 'chorus', startBar: 0, bars: 8 }] })[0]
  assert.equal(hit.meta.endingKind, 'hit')
  assert.ok(Math.max(...hit.notes.RHYTHM.map(n => n.velocity)) >= 100, 'the final hit is loud')
  assert.equal(hit.notes.BASS[0].pitch % 12, 4, 'on the tonic (E)')
})

// Protects: a played intro is opt-in, sits in front of the form, plays once, and does not
// renumber the planned sections.
test('auto intro: only when asked, first pass only, from the right chart bars', () => {
  const chart = 'Dm7 | G7 | Cmaj7 | Cmaj7 | Dm7 | G7 | Cmaj7 | A7'
  const none = body(play(jazzStyle, chart, { passes: 2 }))
  assert.equal(none.length, 16, 'no intro unless the plan asks for one')
  assert.ok(none.every(b => b.meta.section.type !== 'intro'))

  const withIntro = body(play(jazzStyle, chart, { passes: 2, plan: { intro: 'auto' } }))
  assert.equal(withIntro.length, 20, 'four intro bars, once')
  const intro = withIntro.slice(0, 4)
  assert.ok(intro.every(b => b.meta.section.type === 'intro' && b.meta.pass === 0))
  assert.deepEqual(intro.map(b => b.meta.srcBar), [4, 5, 6, 7], 'jazz: the last four bars set up the top')
  assert.equal(intro[0].meta.section.index, -1, 'the synthetic intro has no form index')
  assert.equal(withIntro[4].meta.section.index, 0, 'the first planned section keeps index 0')
  assert.equal(withIntro[4].meta.srcBar, 0)
  assert.ok(withIntro.slice(4).every(b => b.meta.section.type !== 'intro'), 'not repeated on the second pass')

  // funk: a vamp on the first bar, the band enters one by one
  const funk = body(play(funkStyle, 'Em7 | A7 | Em7 | A7 | Cmaj7 | B7 | Em7 | B7', { plan: { intro: 'auto' } })).slice(0, 4)
  assert.deepEqual(funk.map(b => b.meta.srcBar), [0, 0, 0, 0])
  assert.ok(funk[0].notes.RHYTHM.length > 0 && funk[0].notes.BASS.length === 0, 'drums alone first')
  assert.ok(funk[3].notes.BASS.length > 0 && funk[3].notes.CHORD2.length > 0, 'bass and guitar are in by the last intro bar')
  assert.ok(funk.every(b => b.notes.CHORD1.length === 0), 'keys wait for the song')

  // a plan that already has an intro section keeps it
  const own = body(play(balladStyle, POP, { plan: { intro: 'auto', sections: [
    { id: 'i', type: 'intro', startBar: 0, bars: 4 }, { id: 'v', type: 'verse', startBar: 4, bars: 12 }] } }))
  assert.equal(own.length, 16)
})

// ─── line awareness ───────────────────────────────────────────────────────────

// Protects: the walking bass knows where it is going — beat 4 leads into the next chord's
// root by a step or a half step (now and then from the fifth).
test('walking bass approaches the next chord by step or half step', () => {
  const chart = 'Dm7 | G7 | Cmaj7 | A7 | Dm7 | G7 | Em7 | A7 | Dm7 | G7 | Cmaj7 | A7 | Fmaj7 | Bb7 | Em7 | A7'
  let stepwise = 0, total = 0
  for (const seed of [1, 2, 3, 4]) {
    const bars = body(play(jazzStyle, chart, { seed, plan: { sections: [{ id: 'a', type: 'A', startBar: 0, bars: 16, energy: 0.62 }], ending: 'none' } }))
    for (let i = 0; i + 1 < bars.length; i++) {
      const walk = bars[i].notes.BASS.filter(n => n.role !== 'skip')
      const lastNote = walk[walk.length - 1]
      const target = bars[i + 1].notes.BASS[0]
      if (!lastNote || !target || lastNote.position < 2.9) continue
      total++
      const d = Math.abs(lastNote.pitch - target.pitch)
      assert.ok(d <= 7 && d !== 0, `seed ${seed} bar ${i}: approach interval ${d}`)
      if (d <= 2) stepwise++
    }
  }
  assert.ok(total >= 40, 'enough bar lines checked')
  assert.ok(stepwise / total >= 0.8, `${stepwise}/${total} bar lines are approached by step`)
})
