import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { BASS, GUITAR, OWN_SAMPLES, PIANO, drumUrl } from '../src/constants/ownSamples.js'
import { LANE_ORDER } from '../src/utils/rhythm/drumModel.js'
import { fromOnset } from '../src/utils/rhythm/fromOnset.js'

const PUBLIC = path.join(import.meta.dirname, '../public')
const midi = name => ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].indexOf(name.slice(0, -1)) + 12 * (Number(name.slice(-1)) + 1)

test('exercise sounds: every note and every drum lane is a file of ours, and all of them stay light', () => {
  const used = [PIANO, GUITAR, BASS].flatMap(s => Object.values(s.urls).map(f => s.baseUrl + f)).concat(LANE_ORDER.map(drumUrl))
  let bytes = 0
  for (const url of used) bytes += fs.statSync(path.join(PUBLIC, url)).size
  assert.ok(bytes < 1.5e6, `${(bytes / 1e6).toFixed(2)} MB`)
  const { files } = JSON.parse(fs.readFileSync(path.join(PUBLIC, OWN_SAMPLES, 'index.json'), 'utf8'))
  const shipped = Object.entries(files).flatMap(([dir, names]) => names.map(n => `${OWN_SAMPLES}/${dir}/${n}.mp3`))
  assert.deepEqual([...used].sort(), shipped.sort())
})

test('exercise sounds: no note is stretched by more than three semitones in the range the exercises use', () => {
  for (const [set, from, to] of [[PIANO, 'C2', 'F#6'], [GUITAR, 'E2', 'A5'], [BASS, 'A1', 'C4']]) {
    const keys = Object.keys(set.urls).map(midi)
    for (let k = midi(from); k <= midi(to); k++) assert.ok(Math.min(...keys.map(s => Math.abs(s - k))) <= 3, `${set.baseUrl} ${k}`)
  }
})

test('no sound comes from another site', () => {
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)) : /\.jsx?$/.test(e.name) ? [path.join(dir, e.name)] : [])
  const outside = walk(path.join(import.meta.dirname, '../src')).filter(f => /https?:\/\/[^'"`\s]*(github\.io|salamander|midi-js-soundfonts|\.(mp3|ogg|wav))/i.test(fs.readFileSync(f, 'utf8')))
  assert.deepEqual(outside, [])
})

test('drum hits start at time zero, whatever silence the decoder left in front', () => {
  const make = (length, rate = 48000, channels = 1) => { const data = Array.from({ length: channels }, () => new Float32Array(length)); return { length, sampleRate: rate, numberOfChannels: channels, getChannelData: c => data[c] } }
  const context = { createBuffer: (channels, length, rate) => make(length, rate, channels) }
  const late = make(4800)
  late.getChannelData(0).fill(0.5, 1200)
  const cut = fromOnset(late, context)
  assert.equal(cut.length, 4800 - 1200 + 24)
  assert.equal(cut.getChannelData(0)[24], 0.5)
  const exact = make(4800)
  exact.getChannelData(0).fill(0.5)
  assert.equal(fromOnset(exact, context), exact)
  const silent = make(4800)
  assert.equal(fromOnset(silent, context), silent)
})
