#!/usr/bin/env node
/**
 * render-template.mjs — play a template style over a chord chart, offline, to MIDI.
 *
 *   node scripts/render-template.mjs tpl_dreamy_d_mixo --chart "Am G | F G | Am | Am" --passes 4 --out out.mid
 *   node scripts/render-template.mjs tpl_dreamy_d_mixo --source --out same.mid      (its own chart → the source)
 *   node scripts/render-template.mjs <id> --progression blues_rock                   (built-in charts, scripts/lib/progressions.mjs)
 *
 * Prints the plan: which source bar (and section) each bar of the chart took.
 * --no-ending   stop after the passes without the ending
 * --mp3         also render audio through the app's own engine core + synth (needs ffmpeg)
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { TemplateSession } from '../src/lib/template-engine/session.js'
import { parseChartText } from '../src/lib/template-engine/analyze.js'
import { barsToMidi } from '../src/lib/template-engine/midiWrite.js'
import { loadProgression } from './lib/progressions.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const ref = args[0]
if (!ref) { console.error('usage: node scripts/render-template.mjs <id|file.json> [--chart "…" | --progression name | --source] [--passes n] [--out file.mid]'); process.exit(2) }
const file = fs.existsSync(ref) ? ref : path.join(ROOT, 'public', 'styles-native', 'tpl', `${ref}.json`)
const style = JSON.parse(fs.readFileSync(file, 'utf8'))
const bpb = parseInt(style.timeSignature) || 4

let progression = style.chart
if (opt('--chart')) progression = parseChartText(opt('--chart'), bpb)
else if (opt('--progression')) progression = loadProgression(opt('--progression'), bpb).chords
const passes = Number(opt('--passes') ?? 1)

const s = new TemplateSession({ style, progression, beatsPerBar: bpb, passes })
const bars = []
for (let guard = 0; guard < 5000; guard++) {
  const bar = s.nextBar()
  if (!bar) break
  if (args.includes('--no-ending') && bar.meta.phase === 'ending') break
  bars.push(bar)
  if (bar.meta.last) break
}

// plan summary: one line per pass
let line = [], pass = 0
const flush = () => { if (line.length) console.log(`pass ${pass + 1}: ${line.join(' ')}`); line = [] }
for (const b of bars) {
  const m = b.meta
  if (m.phase === 'ending') { if (m.pass !== pass || line.length) flush(); pass = m.pass; line.push(m.sourceBar != null ? `E${m.sourceBar + 1}` : 'ring'); continue }
  if (m.pass !== pass) { flush(); pass = m.pass }
  line.push(`${m.sourceBar + 1}${m.section ? m.section.label[0] : ''}`)
}
flush()

const out = opt('--out')
if (out) {
  fs.writeFileSync(out, barsToMidi(bars, style, { tempo: Number(opt('--tempo') ?? style.tempo), beatsPerBar: bpb }))
  console.log(`wrote ${out} (${bars.length} bars)`)
}

if (args.includes('--mp3')) {
  // the real playback path: BackingTrackEngineCore → TemplateSession, recorded offline
  const { renderPerformance } = await import('./lib/offline-engine.mjs')
  const { performanceToWav, wavToMp3 } = await import('./lib/wav-render.mjs')
  const { templatePrograms } = await import('../src/lib/template-engine/schema.js')
  const { templatePresetsByChannel } = await import('../src/lib/template-engine/templatePresets.js')
  const perf = await renderPerformance({ style, progression, tempo: Number(opt('--tempo') ?? style.tempo), passes })
  const volumes = {}, controls = {}
  for (const t of style.tracks) {
    volumes[t.channel] = (t.volume ?? 100) / 127
    controls[t.channel] = { 10: t.pan ?? 64, 91: t.reverb ?? 40, 93: t.chorus ?? 0 }
  }
  const base = (out ?? `${style.id}.mid`).replace(/\.mid$/i, '')
  fs.writeFileSync(`${base}.wav`, await performanceToWav(perf, { programs: templatePrograms(style), presets: templatePresetsByChannel(style), volumes, controls }))
  const mp3 = wavToMp3(`${base}.wav`)
  console.log(`wrote ${mp3 ?? base + '.wav'} (${perf.duration.toFixed(1)} s, ${perf.events.length} notes)`)
}
