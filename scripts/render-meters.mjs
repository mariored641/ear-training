#!/usr/bin/env node
/**
 * render-meters.mjs — hear styles in meters they were not written in (src/lib/count-engine).
 *
 *   node scripts/render-meters.mjs <out folder> rock_classic:7/8 jazz_cool:5/4 latin_bossa:own …   [--tempo N] [--bars N] [--parts]
 *
 * 'own' renders the style as it was written, to compare with. Prints the level of every render (dB RMS).
 */
import fs from 'node:fs'
import path from 'node:path'
import { loadStyle, programsFor } from './render-style.mjs'
import { renderPerformance } from './lib/offline-engine.mjs'
import { performanceToWav, wavToMp3 } from './lib/wav-render.mjs'
import { drumKitFor } from '../src/constants/drumKits.js'
import { countedStyle } from '../src/lib/count-engine/session.js'
import { styleMeter } from '../src/data/styleMeters.js'
import { parseMeter } from '../src/lib/meter.js'

const args = process.argv.slice(2)
const val = name => { const i = args.indexOf(`--${name}`); return i < 0 ? undefined : Number(args.splice(i, 2)[1]) }
const tempo = val('tempo'), wanted = val('bars') ?? 8
const each = args.includes('--parts') && args.splice(args.indexOf('--parts'), 1)      // the level of every instrument by itself
const [out, ...jobs] = args
fs.mkdirSync(out, { recursive: true })
const CHART = { rock: 'Am G F E7', blues: 'A7 D7 A7 E7', country: 'G C D G', jazz: 'Dm7 G7 Cmaj7 A7b9', latin: 'Dm7 G7 Cmaj7 A7b9', gen: 'Dm7 G7 Cmaj7 A7b9', reggae: 'C G Am F', tpl: 'D C G D' }
for (const job of jobs) {
  const [id, name] = job.split(':')
  const own = loadStyle(id)
  const meter = name === 'own' ? styleMeter(id) : parseMeter(name)
  const style = name === 'own' ? { ...own, id } : countedStyle({ ...own, id }, meter)
  const chords = CHART[id.split('_')[0]].split(' ').map(symbol => ({ symbol, beats: meter.beats }))
  const perf = await renderPerformance({ style, progression: chords, tempo: tempo ?? own.tempo, passes: Math.ceil(wanted / 4) })
  const mix = { custom: true, kit: drumKitFor(id).program, programs: programsFor(own, id), volumes: {}, controls: {} }
  if (own.kind === 'band') for (const tr of own.tracks) {
    mix.volumes[tr.channel] = tr.volume / 127 * (tr.group === 'pad' || tr.group === 'melody' ? 0.7 : 0.85)
    if (tr.channel !== 9) mix.controls[tr.channel] = { 10: tr.pan, 91: tr.reverb, 93: 0 }
  }
  // Level from the first bar of music to the ending.
  const level = wav => {
    const from = 44 + Math.round(perf.bars[1].time * 44100) * 4, to = 44 + Math.round(perf.bars.at(-1).time * 44100) * 4
    let sum = 0
    for (let i = from; i < to; i += 2) sum += wav.readInt16LE(i) ** 2
    return (10 * Math.log10(sum / ((to - from) / 2)) - 90.3).toFixed(1)
  }
  if (each) {
    const parts = []
    for (const ch of [...new Set(perf.events.map(e => e.ch))].sort((a, b) => a - b)) parts.push(`${ch === 9 ? 'drums' : ch === 1 ? 'bass' : `ch${ch}`} ${level(await performanceToWav({ ...perf, events: perf.events.filter(e => e.ch === ch) }, mix))}`)
    console.log(`${id.padEnd(20)} ${name.padEnd(8)} ${parts.join('  ')}`)
    continue
  }
  const wav = await performanceToWav(perf, mix)
  const file = path.join(out, `${id}_${name.replace('/', '-')}.wav`)
  fs.writeFileSync(file, wav)
  console.log(`${id.padEnd(20)} ${name.padEnd(8)} ${level(wav)} dB  ${wavToMp3(file) ?? file}`)
}
