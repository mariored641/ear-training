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
