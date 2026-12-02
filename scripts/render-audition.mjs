#!/usr/bin/env node
/**
 * render-audition.mjs — render every jazz / rock / blues style (and the
 * committed generative ones) through ALL its parts, for the listening board:
 *   Intro → Main A → fill → Main B → fill → Main C → fill → Main D → fill → Main A → Ending
 * Uses the app's real engine (OfflineEngine) and SoundFont packs.
 *
 *   node scripts/render-audition.mjs [--only id1,id2] [--force]
 *
 * Output: listening/audition/audio/<id>.mp3 + listening/audition/manifest.json
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { OfflineEngine, renderPerformance } from './lib/offline-engine.mjs'
import { performanceToWav, wavToMp3 } from './lib/wav-render.mjs'
import { parseChart, loadProgression } from './lib/progressions.mjs'
import { loadStyle, programsFor } from './render-style.mjs'
import { PRESETS as HUMAN } from '../src/lib/style-engine/Humanizer.js'
import { Rng, hashKey } from '../src/lib/gen-engine/rng.js'
import { RECIPES } from './curate-styles.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const OUT = path.join(ROOT, 'listening', 'audition')
const AUDIO = path.join(OUT, 'audio')

// Same labels / tempos / humanizer as GENRE_CATALOG in useBackingTrackEngine.js
// Round 2 (after scripts/curate-styles.mjs): the curated jazz / blues / rock set
const STYLES = [
  ...RECIPES.map(r => [r.cat, r.id, r.label, r.bpm, r.human]),
  ['gen', 'gen_jazz_swing', '✨ Gen Jazz Swing', null, 'jazz'],
  ['gen', 'gen_bossa', '✨ Gen Bossa', null, 'bossa'],
  ['gen', 'gen_funk', '✨ Gen Funk', null, 'rock'],
  ['gen', 'gen_pop_ballad', '✨ Gen Pop Ballad', null, 'rock'],
]

// 4-bar progressions (≤ 8 bars → each Main part plays whole, no mid-progression splitting)
const CHARTS = {
  jazz: 'Dm7 | G7 | Cmaj7 | A7',
  jazz3: 'Dm7 | G7 | Cmaj7 | A7',
  blues: 'A7 | D7 | A7 | E7',
  rock: 'C | G | Am | F',
  gen: null,
}
const GEN_SONGS = {
  gen_jazz_swing: 'jazz_song.json',
  gen_bossa: 'bossa_song.json',
  gen_funk: 'funk_song.json',
  gen_pop_ballad: 'ballad_song.json',
}

const PART_HE = {
  intro: 'פתיח / ספירה',
  ending: 'סיום',
}

function partLabel(phase, partName) {
  if (phase === 'intro') return `Intro (${partName.replace(/^Intro_?/, '') || '-'})`
  if (phase === 'ending') return `Ending (${partName.replace(/^Ending_?/, '') || '-'})`
  if (phase === 'fill') return `Fill ${partName.replace(/^Fill_In_?/, '').replace(/^Break/, 'Break')}`
  return partName.replace('_', ' ')
}

/** Yamaha-derived styles: drive the engine ourselves so we stop after one full cycle. */
async function renderYamaha(style, chart, seed = 1) {
  const engine = new OfflineEngine()
  const realRandom = Math.random
  const rng = new Rng(hashKey('audition', seed))
  Math.random = () => rng.next()
  const parts = []   // { time, bar, phase, partName, label }
  try {
    engine.setStyle(style)
    engine.setHumanizerConfig(style.__human)
    engine.setChordProgression(chart)
    engine.setSkipIntro(false)
    const mains = []
    let stopRequested = false
    const mark = (phase, partName) => {
      if (phase === 'stopped') return
      const time = engine.clock?.now ?? 0
      const bar = engine.clock?._bar ?? 0
      parts.push({ time, bar, phase, partName, label: partLabel(phase, partName) })
      if (phase === 'main') {
        if (mains.length && partName === mains[0] && !stopRequested) {
          stopRequested = true
          engine.stop(false)        // ending after this pass
        }
        mains.push(partName)
      }
    }
    engine.onPhaseChange = p => mark(p.phase, p.partName)
    await engine.play()
    mark(engine._playbackPhase, engine._partName)
    let guard = 400 * engine._beatsPerBar
    while (engine.clock.tick() && guard-- > 0) { /* run */ }
    if (guard <= 0) { engine.stop(true); console.warn('  ! guard hit') }
  } finally {
    Math.random = realRandom
  }
  // collapse duplicate marks at the same time (initial mark may repeat a play() emit)
  const dedup = []
  for (const p of parts) {
    const last = dedup[dedup.length - 1]
    if (last && Math.abs(last.time - p.time) < 1e-6) { dedup[dedup.length - 1] = p; continue }
    if (last && last.label === p.label) continue
    dedup.push(p)
  }
  const beats = engine.clock.beats
  const lastBeat = beats[beats.length - 1]
  const end = lastBeat ? lastBeat.time + lastBeat.dur : 0
  const events = engine.events.slice().sort((a, b) => a.on - b.on)
  const lastOn = new Map()
  for (const ev of events) {
    const key = ev.ch * 128 + ev.pitch
    const prev = lastOn.get(key)
    if (prev && prev.off > ev.on - 0.002) prev.off = Math.max(prev.on + 0.01, ev.on - 0.002)
    lastOn.set(key, ev)
  }
  for (const ev of events) if (ev.off > end + 2.5) ev.off = end + 2.5
  return { perf: { events, beats, duration: end, tempo: style.tempo, beatsPerBar: engine._beatsPerBar }, parts: dedup }
}

async function main() {
  const args = process.argv.slice(2)
  const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null
  const force = args.includes('--force')
  fs.mkdirSync(AUDIO, { recursive: true })
  const manPath = path.join(OUT, 'manifest.json')
  const manifest = fs.existsSync(manPath) ? JSON.parse(fs.readFileSync(manPath, 'utf8')) : { styles: {} }

  for (const [genre, id, label, bpm, human] of STYLES) {
    if (only && !only.includes(id)) continue
    const mp3 = path.join(AUDIO, `${id}.mp3`)
    if (!force && fs.existsSync(mp3) && manifest.styles[id]) { console.log(`skip ${id}`); continue }
    const t0 = Date.now()
    const style = loadStyle(id)
    style.__human = HUMAN[human] ?? HUMAN.jazz
    const bpb = parseInt(style.timeSignature) || 4
    if (bpm) style.tempo = bpm
    let perf, parts, chartText
    if (genre === 'gen') {
      const song = loadProgression(path.join(ROOT, 'docs', 'generative-styles', 'songs', GEN_SONGS[id]), bpb)
      if (song.tempo) style.tempo = song.tempo
      chartText = song.title
      perf = await renderPerformance({ style, progression: song.chords, plan: song.plan, seed: 1, passes: song.passes ?? 1 })
      parts = []
      for (const sec of perf.sections) {
        const label = `${sec.label}${sec.transform && sec.transform !== 'none' ? ' · ' + sec.transform : ''}`
        if (parts.length && parts[parts.length - 1].label === label) continue
        parts.push({ time: sec.time, phase: sec.type, label })
      }
      if (!parts.length || parts[0].time > 0.01) parts.unshift({ time: 0, phase: 'intro', label: 'Count-in' })
      const eb = perf.bars.find(b => b.ending)
      if (eb && parts[parts.length - 1].label !== 'Ending') parts.push({ time: eb.time, phase: 'ending', label: 'Ending' })
    } else {
      chartText = CHARTS[genre]
      ;({ perf, parts } = await renderYamaha(style, parseChart(chartText, bpb)))
    }
    const wav = path.join(AUDIO, `${id}.wav`)
    fs.writeFileSync(wav, await performanceToWav(perf, { programs: programsFor(style, id) }))
    const out = wavToMp3(wav, { bitrate: '128k' })
    if (!out) throw new Error('ffmpeg failed')
    manifest.styles[id] = {
      id, genre, label, tempo: style.tempo, change: RECIPES.find(r => r.id === id)?.noteHe ?? null, timeSignature: `${bpb}/4`, chart: chartText,
      duration: Math.round(perf.duration * 100) / 100,
      parts: parts.map(p => ({ time: Math.round(p.time * 100) / 100, phase: p.phase, label: p.label })),
    }
    fs.writeFileSync(manPath, JSON.stringify(manifest, null, 1))
    console.log(`${id}: ${perf.duration.toFixed(0)}s, ${parts.length} parts [${parts.map(p => p.label).join(' → ')}] (${((Date.now() - t0) / 1000).toFixed(1)}s)`)
  }
  manifest.order = STYLES.map(s => s[1])
  manifest.round = 2
  for (const id of Object.keys(manifest.styles)) if (!manifest.order.includes(id)) delete manifest.styles[id]
  manifest.generated = new Date().toISOString()
  fs.writeFileSync(manPath, JSON.stringify(manifest, null, 1))
}

main().catch(e => { console.error(e); process.exit(1) })
