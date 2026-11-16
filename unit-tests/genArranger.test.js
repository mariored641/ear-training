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
import { GenSession } from '../src/lib/gen-engine/session.js'
import { hitPositions } from '../src/lib/gen-engine/arranger.js'
import { parseChart } from '../scripts/lib/progressions.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const readJson = (...p) => JSON.parse(fs.readFileSync(path.join(ROOT, ...p), 'utf8'))
const STYLE = id => readJson('public', 'styles-native', 'gen', `${id}.json`)
const SONG = name => readJson('docs', 'generative-styles', 'songs', `${name}.json`)

const balladStyle = STYLE('gen_pop_ballad')
const jazzStyle = STYLE('gen_jazz_swing')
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
  assert.deepEqual(half, straight, 'the same chord changes fall on the same beats')
  assert.deepEqual(straight.slice(0, 4), [[2], [], [2], []], 'sanity: C→D on beat 3 in the odd bars only')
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
