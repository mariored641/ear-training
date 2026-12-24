import test from 'node:test'
import assert from 'node:assert/strict'
import { PhraseTrader } from '../src/lib/phrase-engine/PhraseTrader.js'
import { CASES } from '../scripts/lib/phrase-cases.mjs'

/** Runs the trader against a fake transport; emit() is replaced so nothing waits for real time. */
function run(c, { beats, step = 0.02, onStep = () => {}, ...settings }) {
  const total = c.chords.reduce((a, x) => a + x.beats, 0)
  let t = -4
  const played = []
  const io = { noteOn() {}, noteOff() {}, bend() {}, bendRange() {} }
  const trader = new PhraseTrader({
    io,
    getTransportPosition: () => (t < 0
      ? { playing: true, inProgression: false, phase: 'intro', loopBeat: 0, secondsPerBeat: 0.5 }
      : { playing: true, inProgression: true, phase: 'main', loopBeat: t % total, secondsPerBeat: 0.5 }),
  })
  trader.emit = (e, delay) => { if (e.type === 'on') played.push(t + delay / 500) }
  trader.set({ ...c, level: 2, mood: 'auto', mode: 'trade', bars: 2, ...settings })
  const views = []
  for (; t < beats; t += step) { trader.tick(); onStep(t, trader); if (t >= 0) views.push({ t, ...trader.view() }) }
  return { played, views, trader }
}

test('plays only in its own turns, for several times through the form', () => {
  for (const [name, bars] of [['blues', 2], ['rock', 1], ['jazz', 4], ['waltz', 2]]) {
    const c = CASES[name], turn = bars * c.beatsPerBar
    const { played, views } = run(c, { beats: 140, bars })
    assert.ok(played.length > 40, name)
    for (const t of played) assert.ok(((t + 0.05) % (2 * turn)) < turn + 0.15, `${name}: note at beat ${t}`)
    for (const v of views) {
      if (Math.abs(v.t / turn - Math.round(v.t / turn)) * turn < 0.03) continue      // on the boundary itself
      assert.equal(v.who, v.t % (2 * turn) < turn ? 'app' : 'you', `${name} at ${v.t}`)
    }
    const turnsHeard = new Set(played.map(t => Math.floor((t + 0.05) / (2 * turn))))
    assert.equal(turnsHeard.size, Math.ceil(140 / (2 * turn)), `${name}: a turn was skipped`)
  }
})

test('changing settings while playing keeps it going', () => {
  let changed = false
  const { played } = run(CASES.blues, {
    beats: 80,
    onStep: (t, trader) => { if (!changed && t > 20) { changed = true; trader.set({ ...trader.settings, bars: 1, level: 3, area: { fretFrom: 5, fretTo: 8 } }) } },
  })
  assert.ok(changed && played.some(t => t > 40))
})

test('stops with the track', () => {
  const { trader } = run(CASES.blues, { beats: 10 })
  trader.getPos = () => ({ playing: false, inProgression: false })
  trader.tick()
  assert.equal(trader.view(), null)
})
