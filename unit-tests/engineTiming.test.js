import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { OfflineEngine } from '../src/lib/style-engine/OfflineEngine.js'
import { BackingTrackEngineCore } from '../src/lib/style-engine/BackingTrackEngineCore.js'
import { BAND_STYLES } from '../src/lib/band/styles.js'
import { presetOrFallback } from '../src/lib/soundfont/standIn.js'
import { AMBIENT_GENRES, ambientChordToMidi } from '../src/lib/style-engine/ambient.js'

const NATIVE = path.join(import.meta.dirname, '../public/styles-native')
const read = file => JSON.parse(fs.readFileSync(path.join(NATIVE, file), 'utf8'))
const paths = Object.fromEntries(['index.json', 'gen/index.json', 'tpl/index.json'].flatMap(f => read(f).styles.map(s => [s.id, s.path])))
const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']

/** Practice mode "+1 semitone every round": the root the bass plays on each downbeat, against the key on the screen. */
async function practice(id, bars) {
  const engine = new OfflineEngine()
  engine.setStyle(BAND_STYLES.find(s => s.id === id) ?? { ...read(paths[id]), id })
  engine.setSeed(1)
  engine.setPlannedPasses(0)
  let key = 0
  const chart = () => Array.from({ length: bars }, () => ({ symbol: NAMES[key % 12], beats: 4 }))
  engine.setChordProgression(chart())
  engine.onBeforePass = () => { key++; engine.setChordProgression(chart()) }
  const downbeats = []
  engine.onBeat = ({ loopBeat }) => { if (loopBeat >= 0 && loopBeat % 4 === 0) downbeats.push({ t: engine.clock.now, key }) }
  await engine.play()
  for (let i = 0; i < 4 * (3 * bars + 4) && engine.clock.tick(); i++);
  return downbeats.slice(0, 3 * bars).map(({ t, key }) => {
    const first = engine.events.filter(n => n.ch === 1 && n.on > t - 0.12 && n.on < t + 0.35).sort((a, b) => a.on - b.on)[0]
    return first ? (first.pitch - key + 1200) % 12 : 0
  })
}

for (const id of ['country_highway', 'gen_pop_ballad', 'tpl_dreamy_d_mixo', 'latin_bossa', 'blues_texas']) {
  test(`practice mode: every bar of a new round is in the new key, the first one too (${id})`, async () => {
    for (const bars of [1, 4]) assert.deepEqual(await practice(id, bars), Array(3 * bars).fill(0), `${bars} bar round`)
  })
}

test('no new round is announced before the ending', async () => {
  const engine = new OfflineEngine()
  engine.setStyle(BAND_STYLES[0])
  engine.setPlannedPasses(2)
  engine.setChordProgression([{ symbol: 'G', beats: 4 }, { symbol: 'D', beats: 4 }])
  const passes = []
  engine.onBeforePass = ({ pass }) => passes.push(pass)
  await engine.play()
  while (engine.clock.tick());
  assert.deepEqual(passes, [1])
})

test('a change of tempo moves the end of a held note with the beats still to come', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let now = 0
  const off = []
  const engine = new BackingTrackEngineCore({ now: () => now, noteOn: () => {}, noteOff: (channel, pitch) => off.push([pitch, now]), allNotesOff: () => {} })
  const pass = ms => { for (let i = 0; i < ms; i += 10) { now += 0.01; t.mock.timers.tick(10) } }
  engine._clock = { setTempo: () => {}, stop: () => {} }
  engine._tempo = 60
  engine._nextBeatAt = 1                                    // the first beat is under way
  engine._emitNote(4, { pitch: 60, velocity: 80 }, 0, 4, 0)       // four beats long
  engine._emitNote(4, { pitch: 64, velocity: 80 }, 0, 0.9, 0)     // ends within this beat: stays
  pass(500)
  engine.setTempo(120)
  pass(4000)
  const at = Object.fromEntries(off)
  assert.ok(Math.abs(at[64] - 0.9) < 0.03, `short note ended at ${at[64]}`)
  assert.ok(Math.abs(at[60] - 2.5) < 0.03, `long note ended at ${at[60]}`)
  assert.equal(off.length, 2)
  assert.equal(engine._releases.size, 0)
})

/** An engine with one chord to the bar, ready to play. */
function band(id, symbols, passes = 0) {
  const engine = new OfflineEngine()
  const style = BAND_STYLES.find(s => s.id === id) ?? { ...read(paths[id]), id }
  const beats = parseInt(style.timeSignature) || 4
  engine.setStyle(style)
  engine.setSeed(3)
  engine.setPlannedPasses(passes)
  const chart = names => engine.setChordProgression(names.map(symbol => ({ symbol, beats })))
  chart(symbols)
  return { engine, chart, beats }
}

// Styles whose chords ring longest, one of each kind: a one-bar round, so that they ring over the change
for (const id of ['jazz_waltz', 'rock_brit', 'latin_fastbossa', 'gen_jazz_swing', 'tpl_dreamy_d_mixo']) {
  test(`practice mode: nothing of the old key rings on in the new round (${id})`, async () => {
    const { engine, chart, beats } = band(id, ['C'])
    const changes = []
    engine.onBeforePass = ({ pass }) => { chart([NAMES[pass % 12]]) }
    let last = -1
    engine.onBeat = ({ loopBeat }) => { if (loopBeat === 0 && last > 0) changes.push(engine.clock.now); last = loopBeat }
    await engine.play()
    for (let i = 0; i < 12 * beats && engine.clock.tick(); i++);
    assert.ok(changes.length > 3)
    for (const t of changes) {
      const over = engine.events.filter(n => n.ch !== 9 && n.on < t - 0.05 && n.off > t + 0.05)
      assert.deepEqual(over.map(n => [n.ch, n.pitch, +(n.off - t).toFixed(2)]), [])
    }
  })
}

for (const id of ['latin_bossa', 'jazz_waltz', 'country_highway', 'gen_pop_ballad', 'tpl_dreamy_d_mixo']) {
  test(`"play it N times" is N rounds and then the ending (${id})`, async () => {
    for (const passes of [1, 3]) {
      const { engine, beats } = band(id, ['C', 'F', 'G', 'C'], passes)
      const heard = []
      engine.onBeat = ({ loopBeat, chord }) => { if (loopBeat >= 0 && chord && ['main', 'fill'].includes(engine._playbackPhase)) heard.push(loopBeat) }
      const announced = []
      engine.onBeforePass = ({ pass }) => announced.push(pass)
      await engine.play()
      for (let i = 0; i < 200 * beats && engine.clock.tick(); i++);
      assert.equal(engine.clock.isRunning, false, 'it ends by itself')
      assert.equal(heard.filter(b => b === 0).length, passes, `${passes} rounds`)
      assert.deepEqual(announced, Array.from({ length: passes - 1 }, (_, i) => i + 1))
    }
  })
}

for (const id of ['country_nashville', 'latin_bossa', 'gen_pop_ballad']) {
  test(`practice mode: a new tempo counts from the first beat of the round (${id})`, async () => {
    const { engine, beats } = band(id, ['C'])
    engine.setTempo(60)
    engine.onBeforePass = ({ pass }) => engine.setTempo(60 + 20 * pass)
    await engine.play()
    for (let i = 0; i < 6 * beats && engine.clock.tick(); i++);
    const lengths = engine.clock.beats.map(b => Math.round(b.dur * 1000))
    const from = lengths.indexOf(750)
    assert.equal(engine.clock.beats[from].beat, 0, 'the change falls on a downbeat')
    assert.deepEqual(lengths.slice(from - 1, from + beats + 1), [1000, ...Array(beats).fill(750), 600])
  })
}

test('live: a held note ends where the round in the new key begins, also one that sounds a little late', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let now = 0
  const log = []
  const engine = new BackingTrackEngineCore({ now: () => now, noteOn: (c, p) => log.push(['on', p, now]), noteOff: (c, p) => log.push(['off', p, now]), allNotesOff: () => {} })
  engine.setChordProgression([{ symbol: 'C', beats: 4 }])
  engine.onBeforePass = () => engine.setChordProgression([{ symbol: 'Db', beats: 4 }])
  engine._clock = { stop: () => {} }                                       // it is playing
  engine._emitNote(4, { pitch: 64, velocity: 80 }, 0, 3, 0, true)          // rings two beats into the next round
  engine._emitNote(4, { pitch: 67, velocity: 80 }, 1.01, 3, 0, true)       // humanised: a little after the downbeat
  engine._startPass(1, 1)
  engine._emitNote(4, { pitch: 65, velocity: 80 }, 1, 2, 0, true)          // the new key
  for (let i = 0; i < 350; i++) { now += 0.01; t.mock.timers.tick(10) }
  const off = pitch => log.filter(([what, p]) => what === 'off' && p === pitch).map(([, , at]) => at)
  assert.ok(Math.abs(off(64)[0] - 1) < 0.03, `ended at ${off(64)}`)
  assert.ok(off(67)[0] > 1.01 && off(67)[0] < 1.1, `ended at ${off(67)}`)
  assert.ok(Math.abs(off(65)[0] - 2) < 0.03, `the new note ended at ${off(65)}`)
})

test('a play() that still waits for the audio to wake up is cancelled by a stop', async () => {
  let wake
  const clocks = []
  const engine = new BackingTrackEngineCore({
    isReady: () => true, now: () => 0, noteOn: () => {}, noteOff: () => {}, allNotesOff: () => {}, setGain: () => {}, setChannelVolume: () => {},
    resumeAudio: () => new Promise(done => { wake = done }),
    createClock: () => { const clock = { setTempo() {}, setTimeSignature() {}, start() {}, stop() {} }; clocks.push(clock); return clock },
  })
  engine.setStyle({ ...read(paths.latin_bossa), id: 'latin_bossa' })
  engine.setChordProgression([{ symbol: 'C', beats: 4 }])
  const started = engine.play()
  engine.stop(true)                                         // the student has left the page
  wake()
  await started
  assert.equal(clocks.length, 0)
})

// One style of every kind: native patterns, a waltz, a band session, a generative session, a template
const KINDS = ['latin_bossa', 'jazz_waltz', 'country_highway', 'gen_pop_ballad', 'tpl_dreamy_d_mixo']

for (const id of KINDS) {
  test(`another key in mid-song is played from the next bar, and the old one stops there (${id})`, async () => {
    const { engine, chart, beats } = band(id, ['C', 'C', 'C', 'C'])
    let changed = null, bar = null, playing = 0
    engine.onBeat = ({ beat, loopBeat }) => {
      if (loopBeat < 0 || !['main', 'fill'].includes(engine._playbackPhase)) return
      playing++
      if (changed === null && playing === 2 * beats + 2) { changed = engine.clock.now; chart(['Gb', 'Gb', 'Gb', 'Gb']) }      // in the middle of a bar
      else if (changed !== null && bar === null && beat === 0) bar = engine.clock.now
    }
    await engine.play()
    for (let i = 0; i < 9 * beats && engine.clock.tick(); i++);
    const melodic = engine.events.filter(n => n.ch !== 9)
    assert.deepEqual(melodic.filter(n => n.on < bar - 0.05 && n.off > bar + 0.05), [], 'nothing of the old key rings on')
    const bass = melodic.filter(n => n.ch === 1 && n.on > bar - 0.05).sort((x, y) => x.on - y.on)
    assert.ok([6, 10, 1].includes(bass[0].pitch % 12), `the bass opens the bar with a note of the new chord, not ${bass[0].pitch % 12}`)
    const white = notes => notes.filter(n => [0, 2, 4, 5, 7, 9, 11].includes(n.pitch % 12)).length / notes.length
    assert.ok(white(melodic.filter(n => n.on < bar - 0.05)) > 0.85)
    assert.ok(white(melodic.filter(n => n.on > bar - 0.05)) < 0.4)
  })

  test(`the number of repeats can change in mid-song (${id})`, async () => {
    const rounds = async (first, then) => {
      const { engine, beats } = band(id, ['C', 'F', 'G', 'C'], first)
      let starts = 0
      engine.onBeat = ({ loopBeat }) => {
        if (loopBeat < 0 || !['main', 'fill'].includes(engine._playbackPhase)) return
        if (loopBeat === 0) starts++
        if (starts === 1 && loopBeat === 1) engine.setPlannedPasses(then)
      }
      await engine.play()
      for (let i = 0; i < 26 * beats && engine.clock.tick(); i++);
      return { starts, running: engine.clock.isRunning }
    }
    assert.deepEqual(await rounds(0, 1), { starts: 1, running: false }, 'endless to one: ends after the round that is playing')
    assert.deepEqual(await rounds(1, 3), { starts: 3, running: false }, 'one to three')
    const endless = await rounds(2, 0)
    assert.ok(endless.running && endless.starts > 4, 'two to endless goes on')
  })
}

for (const id of KINDS) {
  test(`repeats and stop also count when they are pressed in the last bar of a round (${id})`, async () => {
    const run = async (first, press) => {
      const { engine, beats } = band(id, ['C'], first)
      let starts = 0, pressed = false
      engine.onBeat = ({ loopBeat }) => {
        if (loopBeat < 0 || !['main', 'fill'].includes(engine._playbackPhase)) return
        if (loopBeat === 0) starts++
        if (!pressed && loopBeat === 1) { pressed = true; press(engine) }
      }
      await engine.play()
      for (let i = 0; i < 20 * beats && engine.clock.tick(); i++);
      return engine.clock.isRunning ? 'goes on' : starts
    }
    assert.equal(await run(0, e => e.setPlannedPasses(1)), 1)
    assert.equal(await run(1, e => e.setPlannedPasses(3)), 3)
    assert.equal(await run(1, e => e.setPlannedPasses(0)), 'goes on')
    assert.equal(await run(0, e => e.stop()), 1)
  })
}

test('without an ending the last bar still takes another number of repeats', async () => {
  const run = async (first, ...presses) => {
    const { engine, beats } = band('gen_pop_ballad', ['C'], first)
    engine.setArrangement({ ending: 'none' })
    let starts = 0
    engine.onBeat = ({ loopBeat }) => {
      if (loopBeat < 0) return
      if (loopBeat === 0) starts++
      if (starts === 1 && loopBeat >= 1 && presses[loopBeat - 1] !== undefined) engine.setPlannedPasses(presses[loopBeat - 1])
    }
    await engine.play()
    for (let i = 0; i < 20 * beats && engine.clock.tick(); i++);
    return engine.clock.isRunning ? 'goes on' : starts
  }
  assert.equal(await run(1), 1)
  assert.equal(await run(1, 3), 3)
  assert.equal(await run(0, 1, 0), 'goes on')
  assert.equal(await run(0, 2, 1), 1)
})

test('the turnaround of the ending is in the key that was chosen in mid-song', async () => {
  const { engine, chart, beats } = band('gen_jazz_swing', ['C', 'C', 'C', 'C'], 1)
  let changed = false, ending = null
  engine.onBeat = ({ loopBeat }) => { if (!changed && loopBeat === 1) { changed = true; chart(['Gb', 'Gb', 'Gb', 'Gb']) } }
  engine.onPhaseChange = ({ phase }) => { if (phase === 'ending') ending ??= engine.clock.now }
  await engine.play()
  for (let i = 0; i < 20 * beats && engine.clock.tick(); i++);
  const bass = engine.events.filter(n => n.ch === 1 && n.on > ending - 0.05).sort((x, y) => x.on - y.on)
  assert.equal(bass[0].pitch % 12, 8, 'A flat, the second degree of G flat')
})

test('practice mode still finds its rounds after an edit in the last bar', async () => {
  const { engine, chart, beats } = band('tpl_dreamy_d_mixo', ['C', 'C'])
  const announced = []
  engine.onBeforePass = ({ pass }) => announced.push(pass)
  let edited = false
  engine.onBeat = ({ loopBeat }) => { if (!edited && loopBeat === beats + 1) { edited = true; chart(['D', 'D']) } }
  await engine.play()
  for (let i = 0; i < 9 * beats && engine.clock.tick(); i++);
  assert.deepEqual(announced.slice(0, 3), [1, 2, 3])
})

test('instruments that only our library has get a stand-in in the others', () => {
  const others = new Set(['0:0', '0:25', '0:27', '128:0'])
  const has = key => others.has(key)
  assert.deepEqual(['0:3', '0:105', '0:106', '0:107', '128:48'].map(k => presetOrFallback(k, has)), ['0:0', '0:25', '0:25', '0:27', '128:0'])
  assert.equal(presetOrFallback('0:107', () => true), '0:107')
})

test('ambient: rising chords in a playable range on channels no band style keeps for its bass or drums', () => {
  for (const symbol of ['C', 'Am7', 'F#m7b5', 'Bbmaj9', 'G13', 'Esus4']) {
    const notes = ambientChordToMidi(symbol)
    assert.deepEqual(notes, [...notes].sort((a, b) => a - b))
    assert.ok(notes[0] >= 60 && notes.at(-1) <= 96, `${symbol} ${notes}`)
  }
  for (const { channel } of Object.values(AMBIENT_GENRES)) assert.ok(![1, 9].includes(channel))
})
