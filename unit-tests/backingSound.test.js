// The sound side of the backing tracks: kits, power chords, Latin percussion, master bus, loudness and the packs themselves.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { joinPowerChords, POWER_CHORD_OFFSET } from '../src/lib/style-engine/powerChords.js'
import { remapLatinKit, LATIN_KIT_CHANNEL, LATIN_KEYS, HAND_TO_GM } from '../src/lib/style-engine/latinKit.js'
import { drumKitFor, DRUM_KITS, KIT } from '../src/constants/drumKits.js'
import { STYLE_TRIM_DB, WARM_DB, masterForStyle } from '../src/constants/styleLoudness.js'
import { MasterBus } from '../src/lib/soundfont/masterBus.js'
import { countClicks } from '../src/lib/soundfont/clicks.js'
import { BandSession } from '../src/lib/band/session.js'
import { PEDAL_STEEL, slideKeys } from '../src/lib/style-engine/pedalSteel.js'
import { GENRE_CATALOG } from '../src/data/backingStyleCatalog.js'
import { BAND_STYLES } from '../src/lib/band/styles.js'
import { OfflineEngine } from '../src/lib/style-engine/OfflineEngine.js'
import { BackingTrackEngineCore } from '../src/lib/style-engine/BackingTrackEngineCore.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const LIB = path.join(ROOT, 'custom-soundfont-v1')
const manifest = JSON.parse(fs.readFileSync(path.join(LIB, 'packs/manifest.json'), 'utf8')).packs
const styleIds = GENRE_CATALOG.flatMap(c => c.subtypes).map(s => s.id)

const note = (pitch, position, duration = 1, velocity = 100) => ({ pitch, position, duration, velocity })

// ── power chords ──

test('power chord: root, fifth and octave struck together become one key', () => {
  const [chord, ...rest] = joinPowerChords([note(45, 0, 1, 90), note(52, .01, 1.5, 104), note(57, .02, 1, 80)], .05)
  assert.equal(rest.length, 0)
  assert.equal(chord.pitch, 45 + POWER_CHORD_OFFSET)
  assert.equal(chord.velocity, 104)
  assert.equal(chord.position, 0)
  assert.ok(Math.abs(chord.duration - 1.51) < 1e-9, 'rings as long as its longest string')
})

test('power chord: single notes, thirds, other intervals and high roots stay as they are', () => {
  for (const notes of [
    [note(45, 0)],
    [note(45, 0), note(49, 0), note(52, 0)],                 // a major triad must keep its third
    [note(45, 0), note(50, 0)],                              // a fourth
    [note(64, 0), note(71, 0)],                              // above the recorded range
    [note(45, 0), note(52, .5)],                             // not struck together
    [note(45, 0), note(52, 0), note(57, 0), note(64, 0)],    // more than a power chord
  ]) assert.deepEqual(joinPowerChords(notes, .05).map(n => n.pitch).sort(), notes.map(n => n.pitch).sort())
})

test('power chords reach the synth in the band styles that play them, and only on their channels', () => {
  const play = channels => {
    const style = BAND_STYLES.find(s => s.id === 'rock_strip')
    const engine = new OfflineEngine()
    engine.setStyle({ ...style, kind: 'band', timeSignature: '4/4' })
    engine.setPowerChordChannels(channels)
    engine.setChordProgression(['A', 'G', 'D', 'A'].map(symbol => ({ symbol, beats: 4 })))
    engine.setPlannedPasses(1)
    engine._resetForPlay(); engine._playGenerative()
    for (let i = 0; i < 40 && engine.clock.tick(); i++);
    return engine.events
  }
  const guitar = BAND_STYLES.find(s => s.id === 'rock_strip').tracks.filter(t => [29, 30].includes(t.program)).map(t => t.channel)
  const joined = play(guitar), plain = play([])
  const high = events => events.filter(e => guitar.includes(e.ch) && e.pitch >= 88 && e.pitch <= 111).length
  assert.equal(high(plain), 0)
  assert.ok(high(joined) > 5)
  assert.deepEqual(joined.filter(e => !guitar.includes(e.ch)), plain.filter(e => !guitar.includes(e.ch)))
})

test('a library without recorded power chords gets the plain notes, also when it is swapped in mid-song', () => {
  let has = true
  const engine = new BackingTrackEngineCore({ hasPowerChords: () => has })
  engine.setPowerChordChannels([2])
  const chord = [note(45, 0), note(52, 0)]
  assert.equal(engine._playedNotes(2, chord, .5).length, 1)
  assert.equal(engine._playedNotes(4, chord, .5).length, 2, 'only on the guitar channel')
  has = false
  assert.equal(engine._playedNotes(2, chord, .5).length, 2)
})

test('starting again while a soft stop waits for its ending never leaves two clocks running', async () => {
  const clocks = []
  const engine = new BackingTrackEngineCore({
    isReady: () => true, resumeAudio: async () => {}, now: () => 0, noteOn() {}, noteOff() {}, allNotesOff() {}, setGain() {}, setChannelVolume() {}, midiControl() {},
    createClock() {
      const clock = { running: false, setTempo() {}, setTimeSignature() {}, start() { this.running = true }, stop() { this.running = false } }
      clocks.push(clock)
      return clock
    },
  })
  engine.setStyle({ ...BAND_STYLES.find(s => s.id === 'blues_chicago') })
  engine.setChordProgression([{ symbol: 'A7', beats: 4 }])
  await engine.play()
  engine.stop()                       // soft: the ending is still to come
  engine.setStyle({ ...BAND_STYLES.find(s => s.id === 'rock_strip') })
  await engine.play()
  assert.deepEqual(clocks.map(c => c.running), [false, true])
  engine.stop(true)
  assert.deepEqual(clocks.map(c => c.running), [false, false])
})

// ── Latin kit ──

test('Latin percussion: only the listed channel of the listed styles moves, notes keep their time and force', () => {
  for (const [id, source] of Object.entries(LATIN_KIT_CHANNEL)) {
    const file = path.join(ROOT, 'public/styles-native', id.split('_')[0], `${id}.json`)
    const style = { ...JSON.parse(fs.readFileSync(file, 'utf8')), id }
    const moved = remapLatinKit(style)
    let changed = 0
    for (const [name, part] of Object.entries(style.parts)) {
      for (const [ch, channel] of Object.entries(part.channels)) {
        const after = moved.parts[name].channels[ch]
        if (ch !== source) { assert.equal(after, channel); continue }
        assert.equal(channel.ctab.accType.endsWith('RHYTHM'), true, `${id} channel ${ch} is percussion`)
        channel.notes.forEach((n, i) => {
          assert.deepEqual({ ...after.notes[i], pitch: 0 }, { ...n, pitch: 0 })
          assert.equal(after.notes[i].pitch, LATIN_KEYS[n.pitch] ?? n.pitch)
          if (after.notes[i].pitch !== n.pitch) changed++
        })
      }
    }
    assert.ok(changed > 0, id)
  }
  const other = { id: 'latin_salsa', parts: {} }
  assert.equal(remapLatinKit(other), other)
})

test('every hand stroke has a General MIDI stand-in for libraries without a Latin kit', () => {
  for (const key of Object.values(LATIN_KEYS)) if (key >= 88) assert.ok(HAND_TO_GM[key] >= 35 && HAND_TO_GM[key] <= 81)
})

// ── kits and loudness ──

test('kits: every listed style exists, every kit is in the library, unknown styles get the studio kit', () => {
  for (const id of Object.keys(DRUM_KITS)) assert.ok(styleIds.includes(id), `${id} is in the catalogue`)
  for (const program of Object.values(KIT)) assert.ok(manifest[`128:${program}`], `128:${program}`)
  assert.deepEqual(drumKitFor('no_such_style'), { bank: 128, program: 0 })
})

/** Keys that sound in a pack: the key ranges of its zones. */
function keysOf(program) {
  const data = fs.readFileSync(path.join(LIB, 'packs', manifest[`128:${program}`].file))
  const at = data.indexOf('igen') + 8, end = at + data.readUInt32LE(at - 4), keys = new Set()
  for (let i = at; i < end; i += 4) {
    if (data.readUInt16LE(i) === 43) for (let k = data[i + 2]; k <= data[i + 3]; k++) keys.add(k)
  }
  return keys
}

test('every drum that a style can play, intros, fills and endings included, exists in its kit', () => {
  const kits = Object.fromEntries(Object.values(KIT).map(p => [p, keysOf(p)]))
  const read = file => JSON.parse(fs.readFileSync(path.join(ROOT, 'public/styles-native', file), 'utf8'))
  const paths = Object.fromEntries(['index.json', 'gen/index.json', 'tpl/index.json'].flatMap(f => read(f).styles.map(s => [s.id, s.path])))
  const silent = {}
  for (const id of styleIds.filter(s => !s.startsWith('ambient_'))) {
    const style = BAND_STYLES.find(s => s.id === id) ?? remapLatinKit({ ...read(paths[id]), id })
    const keys = new Set()
    if (style.parts) {
      for (const part of Object.values(style.parts)) {
        for (const c of Object.values(part.channels ?? {})) if (c.ctab?.accType?.endsWith('RHYTHM')) c.notes.forEach(n => keys.add(n.pitch))
      }
    } else {
      for (const seed of [1, 2, 3]) {
        const engine = new OfflineEngine()
        engine.setStyle(style)
        engine.setSeed(seed)
        engine.setChordProgression((style.chart ?? ['C', 'Am7', 'Dm7', 'G7'].map(symbol => ({ symbol, beats: 4 }))))
        engine.setPlannedPasses(2)
        engine._resetForPlay(); engine._playGenerative()
        for (let i = 0; i < 2000 && engine.clock.tick(); i++);
        engine.events.filter(e => e.ch === 9).forEach(e => keys.add(e.pitch))
      }
    }
    const missing = [...keys].filter(k => !kits[drumKitFor(id).program].has(k)).sort((a, b) => a - b)
    if (missing.length) silent[id] = missing
  }
  assert.deepEqual(silent, {})
})

test('every pack can be heard: none was levelled down to silence', () => {
  for (const [key, pack] of Object.entries(manifest)) {
    const data = fs.readFileSync(path.join(LIB, 'packs', pack.file))
    const at = data.indexOf('igen') + 8, end = at + data.readUInt32LE(at - 4)
    let loudest = -Infinity
    for (let i = at; i < end; i += 4) {
      // Samples decode at full scale and generator 48 turns each zone down; FluidSynth applies 0.4 of it, in centibels.
      if (data.readUInt16LE(i) === 48) loudest = Math.max(loudest, -data.readUInt16LE(i + 2) * 0.04)
    }
    assert.ok(loudest > -30, `${key} ${pack.name}: loudest zone at ${loudest.toFixed(1)} dB`)
  }
})

test('loudness: every catalogue style has a measured trim in range', () => {
  for (const id of styleIds.filter(s => !s.startsWith('ambient_'))) {
    assert.ok(id in STYLE_TRIM_DB, `${id}: run custom-soundfont-v1/tools/loudness.py --write`)
    assert.ok(STYLE_TRIM_DB[id] >= -6 && STYLE_TRIM_DB[id] <= 9)
  }
  assert.deepEqual(masterForStyle('no_such_style'), { trimDb: 0, warmDb: 0 })
  assert.deepEqual(masterForStyle('country_highway'), { trimDb: STYLE_TRIM_DB.country_highway, warmDb: WARM_DB })
  assert.equal(masterForStyle('latin_bossa').warmDb, 0)
})

// ── master bus ──

const RATE = 48000
const tone = (hz, level, seconds = 1) => Float32Array.from({ length: RATE * seconds }, (_, i) => level * Math.sin(2 * Math.PI * hz * i / RATE))
const peak = x => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0)

test('master bus: nothing passes -1 dBFS, however hot the input or the trim', () => {
  const ceiling = 10 ** (-1 / 20) + 1e-6
  const noise = Float32Array.from({ length: RATE }, (_, i) => 4 * Math.sin(i * i * 1e-4) * (i % 9000 < 40 ? 3 : 1))
  for (const [x, trimDb, warmDb] of [[noise, 0, 0], [tone(60, 3), 0, 3], [tone(1000, .5), 9, -3]]) {
    const l = Float32Array.from(x), r = Float32Array.from(x, v => -v)
    new MasterBus(RATE, { trimDb, warmDb }).render(l, r)
    assert.ok(peak(l) <= ceiling && peak(r) <= ceiling)
  }
})

test('master bus: quiet music only gets the make-up gain, in time, and blocks do not matter', () => {
  const x = tone(1000, .01)
  const l = Float32Array.from(x), r = Float32Array.from(x)
  new MasterBus(RATE).render(l, r)
  const gain = 20 * Math.log10(peak(l.subarray(RATE / 2)) / .01)
  assert.ok(Math.abs(gain - 4.9) < .6, `gain ${gain.toFixed(2)} dB`)
  const whole = Float32Array.from(x), wholeR = Float32Array.from(x), parts = Float32Array.from(x), partsR = Float32Array.from(x)
  new MasterBus(RATE).process(whole, wholeR)
  const bus = new MasterBus(RATE)
  for (let i = 0; i < x.length; i += 128) bus.process(parts.subarray(i, i + 128), partsR.subarray(i, i + 128))
  assert.deepEqual(parts, whole)
})

test('master bus: the trim is plain gain, in dB', () => {
  const level = trimDb => { const l = tone(1000, .004), r = tone(1000, .004); const b = new MasterBus(RATE); b.setTrim(trimDb); b.render(l, r); return peak(l.subarray(RATE / 2)) }
  assert.ok(Math.abs(20 * Math.log10(level(6) / level(0)) - 6) < .05)
})

// ── the library ──

test('library: every pack states how it was made, from CC0 sources that are pinned in sources.json', () => {
  const sources = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(LIB, 'recorded/sources.json'), 'utf8')).sources.map(s => [s.id, s]))
  for (const s of Object.values(sources)) assert.equal(s.licence, 'CC0-1.0', s.id)
  for (const [key, p] of Object.entries(manifest)) {
    const data = fs.readFileSync(path.join(LIB, 'packs', p.file))
    assert.equal(data.length, p.bytes, key)
    assert.equal(data.toString('latin1', 8, 12), 'sfbk')
    assert.ok(['CC0 recording', 'our synthesis'].includes(p.made), `${key}: ${p.made}`)
    assert.equal(p.made === 'CC0 recording', p.sources.length > 0, key)
    for (const id of p.sources) assert.ok(sources[id], `${key} names an unknown source ${id}`)
  }
})

test('click monitor: bright percussion is no click, a lost block is one', () => {
  const RATE = 48000, block = new Float32Array(2048)
  let seed = 7
  const noise = () => (seed = (seed * 16807) % 2147483647) / 1073741823.5 - 1
  for (let i = 0; i < block.length; i++) block[i] = 0.5 * noise() * Math.exp(-i / 900) + 0.2 * Math.sin(2 * Math.PI * 110 * i / RATE)
  assert.equal(countClicks(block), 0)
  const music = Float32Array.from({ length: 2048 }, (_, i) => 0.4 * Math.sin(2 * Math.PI * 220 * (i < 1024 ? i : i + 77) / RATE))
  assert.equal(countClicks(music), 1)
})

// ── pedal steel ──

test('pedal steel: slides go to their own keys, everything else stays', () => {
  const plain = [{ pitch: 67, velocity: 80 }]
  assert.equal(slideKeys(plain), plain)
  assert.deepEqual(slideKeys([{ pitch: 66, slide: 1, velocity: 80 }, { pitch: 69, slide: -2, velocity: 80 }, ...plain]).map(n => n.pitch), [18, 117, 67])
})

test('pedal steel: the common string rings through the bend, the other one is not picked again, chords never bleed', () => {
  const style = BAND_STYLES.find(s => s.tracks.some(t => t.program === PEDAL_STEEL))
  const channel = 'ch' + style.tracks.find(t => t.program === PEDAL_STEEL).channel
  for (const chart of ['D', 'Dm7', 'D G', 'D A Bm G']) {
    const session = new BandSession({ style, progression: chart.split(' ').map(symbol => ({ symbol, beats: 4 })), passes: 0, seed: 3 })
    let slides = 0
    for (let bar = 0; bar < 32; bar++) {
      const notes = session.nextBar().notes[channel] ?? []
      for (const n of notes.filter(n => n.slide)) {
        slides++
        assert.equal(n.slide, 1)
        const before = notes.find(m => m.pitch === n.pitch + 1 && m.position < n.position)
        assert.ok(Math.abs(before.position + before.duration - n.position) < 1e-6, 'the bent string hands over without a gap')
        const common = notes.find(m => m !== before && m.position < n.position && m.position + m.duration > n.position + 0.5)
        assert.ok(common, 'the other string rings on')
      }
      for (const n of notes) {
        assert.ok(n.pitch >= 48 && n.pitch <= 87, `key ${n.pitch} exists with both slides`)
        assert.ok(n.position + n.duration <= 4.001, 'nothing rings into the next bar')
      }
    }
    assert.ok(chart === 'Dm7' || slides > 0, chart)
  }
})
