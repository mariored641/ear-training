/**
 * Playback callbacks for generative styles — the contract ear-training
 * exercises (R1/R2) listen to, checked against the real engine through the
 * offline engine (same class the app runs, no browser).
 * Run: node --test unit-tests/genCallbacks.test.js
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { OfflineEngine } from '../scripts/lib/offline-engine.mjs'
import { parseChart } from '../scripts/lib/progressions.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const readJson = (...p) => JSON.parse(fs.readFileSync(path.join(ROOT, ...p), 'utf8'))
const GEN_STYLE = id => readJson('public', 'styles-native', 'gen', `${id}.json`)
const YAMAHA_STYLE = id => readJson('public', 'styles-native', 'jazz', `${id}.json`)
const SONG = name => readJson('docs', 'generative-styles', 'songs', `${name}.json`)

const CHART = 'Dm7 | G7 | Cmaj7 | Cmaj7'   // a repeated bar: no change between bars 3 and 4

const chordKey = c => (c ? `${c.rootPitch}:${c.typeName}` : null)
const sectionType = s => (s ? s.type : null)

/**
 * Play a performance on the engine's own clock and record every callback.
 * Mirrors renderPerformance() in scripts/lib/offline-engine.mjs: the clock is
 * ticked as fast as it will go (never slept), and a Yamaha style is stopped
 * after `passes` full progression loops.
 */
async function record({ style, chart, plan = null, passes = 1, seed = 1, maxBars = 400 }) {
  const engine = new OfflineEngine()
  const generative = style.kind === 'generative'
  const out = { beats: [], chords: [], phases: [], sections: [] }

  engine.setStyle(JSON.parse(JSON.stringify(style)))
  engine.setChordProgression(parseChart(chart))
  engine.setSkipIntro(false)
  if (generative) {
    engine.setArrangement(plan)
    engine.setSeed(seed)
    engine.setPlannedPasses(passes)
  }

  // `beats` on each entry = how many onBeat callbacks had fired when it arrived
  engine.onPhaseChange = ({ phase, partName }) => out.phases.push({ phase, partName, beats: out.beats.length })
  engine.onChordChange = c => out.chords.push({ ...c, beats: out.beats.length })
  engine.onSectionChange = ({ section, pass, timelineBar }) =>
    out.sections.push({ section, pass, timelineBar, beats: out.beats.length })

  let loops = 0, lastLoopBeat = -1
  engine.onBeat = ({ beat, bar, chord, loopBeat, ending }) => {
    out.beats.push({ beat, bar, chord, loopBeat, ending: !!ending })
    if (generative || loopBeat < 0) return
    if (lastLoopBeat >= 0 && loopBeat < lastLoopBeat) {
      loops++
      if (loops >= passes) engine.stop(false)
    }
    lastLoopBeat = loopBeat
  }

  await engine.play()
  let guard = maxBars * engine._beatsPerBar
  while (engine.clock.tick() && guard-- > 0) { /* run */ }
  assert.ok(guard > 0, 'the performance ended on its own')
  return out
}

const firstChordBar = beats => beats.find(b => chordKey(b.chord) !== null)?.bar

/** (bar, beat) of every beat whose chord differs from the chord of the previous beat. */
function musicalChanges(beats) {
  const changes = []
  for (let i = 1; i < beats.length; i++) {
    const from = chordKey(beats[i - 1].chord), to = chordKey(beats[i].chord)
    if (to !== null && from !== null && from !== to) changes.push({ bar: beats[i].bar, beat: beats[i].beat, from, to })
  }
  return changes
}

// ─── 1 ────────────────────────────────────────────────────────────────────────

// Protects: R1/R2 get exactly one onBeat per beat with a 0..3 beat and a bar that never skips.
test('onBeat fires once per beat, beat cycles 0..3, bar advances without skipping (generative)', async () => {
  const { beats } = await record({ style: GEN_STYLE('gen_jazz_swing'), chart: CHART, passes: 2 })
  assert.ok(beats.length > 0, 'the performance produced beats')

  assert.deepEqual(beats.map(b => b.beat), beats.map((_, i) => i % 4),
    'one onBeat per beat, beat cycles 0..3')

  for (let i = 1; i < beats.length; i++) {
    const prev = beats[i - 1], cur = beats[i]
    assert.equal(cur.bar, cur.beat === 0 ? prev.bar + 1 : prev.bar,
      `bar ${cur.bar} / beat ${cur.beat} follows bar ${prev.bar} / beat ${prev.beat}`)
  }

  const bars = [...new Set(beats.map(b => b.bar))]
  assert.deepEqual(bars, bars.map((_, i) => bars[0] + i), 'no bar is skipped')
  assert.equal(beats.length, bars.length * 4, 'no beats are skipped')
  assert.ok(bars.length >= 9, 'count-in plus the 8 chart bars over 2 passes')
})

// ─── 2 ────────────────────────────────────────────────────────────────────────

// Protects: every musical chord change is announced, on its beat, with `to` equal to what onBeat reports.
// (That onChordChange is also silent between identical-chord bars is the `todo` test below.)
test('every musical chord change is announced with the chord onBeat reports (generative)', async () => {
  const { beats, chords } = await record({ style: GEN_STYLE('gen_jazz_swing'), chart: CHART, passes: 2 })
  const expected = musicalChanges(beats)
  assert.deepEqual(expected.map(c => c.to), ['7:7th', '0:Maj7', '2:min7', '7:7th', '0:Maj7'],
    'Dm7→G7→Cmaj7, Cmaj7→Dm7 at the loop, then the same again on pass 2')

  for (const change of expected) {
    const fired = chords.find(c => c.bar === change.bar && c.beat === change.beat)
    assert.ok(fired, `a change is announced at bar ${change.bar} beat ${change.beat}`)
    assert.equal(chordKey(fired.to), change.to, `bar ${change.bar} beat ${change.beat}: to`)
    assert.equal(chordKey(fired.from), change.from, `bar ${change.bar} beat ${change.beat}: from`)

    const beat = beats.find(b => b.bar === change.bar && b.beat === change.beat)
    assert.equal(chordKey(fired.to), chordKey(beat.chord), `bar ${change.bar} beat ${change.beat}: to matches onBeat`)
  }
})

// Protects: onChordChange is a true change signal — one call per change and nothing between two identical-chord bars.
test('onChordChange fires exactly when the chord changes, never between identical-chord bars', async () => {
  const { beats, chords } = await record({ style: GEN_STYLE('gen_jazz_swing'), chart: CHART, passes: 2 })
  const expected = musicalChanges(beats)

  assert.deepEqual(chords.map(c => `${c.bar}:${c.beat}`), expected.map(c => `${c.bar}:${c.beat}`),
    'one onChordChange per musical change, on the beat it happens, and none elsewhere')

  const spurious = chords.filter(c => chordKey(c.from) === chordKey(c.to))
  assert.deepEqual(spurious, [], 'Cmaj7 → Cmaj7 is not a chord change')

  for (const c of chords) {
    const beat = beats.find(b => b.bar === c.bar && b.beat === c.beat)
    assert.ok(beat, `an onBeat exists at bar ${c.bar} beat ${c.beat}`)
    assert.equal(chordKey(c.to), chordKey(beat.chord), `bar ${c.bar} beat ${c.beat}: to matches onBeat`)
  }
})

// ─── 3 ────────────────────────────────────────────────────────────────────────

// Protects: an exercise can tell the count-in/intro (no chord yet) from the main part it should be listening to.
test('onPhaseChange reports the intro phase before the main phase (generative)', async () => {
  const { phases, beats } = await record({ style: GEN_STYLE('gen_jazz_swing'), chart: CHART, passes: 2 })
  assert.ok(phases.length >= 2, 'more than one phase is reported')

  const firstMain = phases.findIndex(p => p.phase === 'main')
  assert.ok(firstMain > 0, 'the main phase is announced after the first (intro) phase')
  assert.equal(phases[0].phase, 'intro', 'playback opens in the intro phase')
  assert.equal(phases[0].partName, 'Count-in', 'the intro phase is the count-in')
  assert.ok(phases.slice(0, firstMain).every(p => p.phase !== 'main'), 'main is not announced before the count-in ends')

  const firstChorded = beats.findIndex(b => chordKey(b.chord) !== null)
  assert.equal(firstChorded, 4, 'the count-in is one bar of four beats')
  assert.equal(phases[firstMain].beats, firstChorded, 'the main phase is announced right after the count-in')
  assert.ok(beats.slice(0, firstChorded).every(b => chordKey(b.chord) === null),
    'no chord is reported while the intro phase is running')
  assert.ok(beats.slice(firstChorded).every(b => chordKey(b.chord) !== null || b.ending),
    'every beat after the main phase starts carries a chord (except the ending)')
})

// ─── 4 ────────────────────────────────────────────────────────────────────────

// Protects: the arrangement of a song is announced section by section, in form order, on the running timeline.
test('onSectionChange walks ballad_song in form order with an increasing timelineBar', async () => {
  const ballad = SONG('ballad_song')
  const plan = ballad.plan
  const byId = new Map(plan.sections.map(s => [s.id, s]))
  const form = plan.form.map(f => (typeof f === 'string' ? { id: f } : f))
  const formTypes = form.map(f => byId.get(f.id).type)

  let cursor = 0
  const formStarts = form.map(f => { const start = cursor; cursor += byId.get(f.id).bars; return start })

  const { sections } = await record({
    style: GEN_STYLE(ballad.style), chart: ballad.chords, plan, passes: ballad.passes ?? 1, seed: 1,
  })
  assert.ok(sections.length > 0, 'sections were announced')
  assert.ok(sections.every(s => s.section), 'every announcement carries a section')

  const body = sections.filter(s => sectionType(s.section) !== 'ending')
  assert.deepEqual(body.map(s => sectionType(s.section)), formTypes, 'section types follow the plan form')
  assert.deepEqual(body.map(s => s.section.label), form.map((f, i) => f.label ?? byId.get(f.id).label), 'labels follow the plan form')
  assert.deepEqual(body.map(s => s.timelineBar), formStarts, 'each section starts on its planned timeline bar')

  for (let i = 1; i < sections.length; i++) {
    assert.ok(sections[i].timelineBar > sections[i - 1].timelineBar,
      `timelineBar ${sections[i].timelineBar} follows ${sections[i - 1].timelineBar}`)
  }

  const endings = sections.filter(s => sectionType(s.section) === 'ending')
  if (endings.length) {
    assert.equal(sections[sections.length - 1].section.type, 'ending', 'the ending is announced last')
    assert.equal(endings[0].timelineBar, formStarts[formStarts.length - 1] + byId.get(form[form.length - 1].id).bars,
      'the ending starts after the last form section')
  }
})

// ─── 5 ────────────────────────────────────────────────────────────────────────

// Protects: a Yamaha style and a generative style report beats and chord changes at the same relative bars, so exercises need one contract.
test('the Yamaha jazz_swing reports onBeat and onChordChange exactly like the generative style', async () => {
  const gen = await record({ style: GEN_STYLE('gen_jazz_swing'), chart: CHART, passes: 2 })
  const yam = await record({ style: YAMAHA_STYLE('jazz_swing'), chart: CHART, passes: 2 })

  for (const [name, run] of [['generative', gen], ['yamaha', yam]]) {
    assert.deepEqual(run.beats.map(b => b.beat), run.beats.map((_, i) => i % 4), `${name}: one onBeat per beat, 0..3`)
  }

  const chartBars = CHART.split('|').length * 2   // 4 chart bars × 2 passes
  const relative = run => {
    const base = firstChordBar(run.beats)
    return run.chords
      .filter(c => c.bar - base >= 0 && c.bar - base < chartBars)   // the span the passes actually cover
      .map(c => ({ at: `${c.bar - base}:${c.beat}`, to: chordKey(c.to) }))
  }
  assert.notEqual(YAMAHA_STYLE('jazz_swing').kind, 'generative', 'the comparison style really is the Yamaha one')
  assert.deepEqual(relative(gen).map(c => c.at), relative(yam).map(c => c.at),
    'chord changes land on the same relative bars')
  assert.deepEqual(relative(gen).map(c => c.to), relative(yam).map(c => c.to),
    'chord changes report the same chords')

  const changesInPasses = run => {
    const base = firstChordBar(run.beats)
    return musicalChanges(run.beats)
      .map(c => `${c.bar - base}:${c.beat}`)
      .filter(at => Number(at.split(':')[0]) < CHART.split('|').length * 2)
  }
  assert.deepEqual(changesInPasses(gen), changesInPasses(yam), 'the musical changes themselves line up too')
})
