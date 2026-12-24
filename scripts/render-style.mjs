#!/usr/bin/env node
/**
 * render-style.mjs — render a backing-track style to MIDI / audio, offline,
 * through the app's real engine (BackingTrackEngineCore) and synth.
 *
 *   node scripts/render-style.mjs <style> --progression <name|std:Title|file.json> [options]
 *
 *   <style>            style id (gen_jazz_swing, jazz_swing, …) or a path to a style JSON
 *   --progression P    built-in name, std:<title regex> (Preset Library), or JSON file
 *   --passes N         times through the progression / form (default 1)
 *   --seed S           default 1
 *   --tempo T          default: progression tempo, else style tempo
 *   --energy E         generative: one section at this energy (0..1)
 *   --plan file.json   generative: arrangement plan (else the progression file's plan, else auto)
 *   --out base         output path without extension (default listening/<style>__<prog>)
 *   --wav / --mp3      also render audio (mp3 needs ffmpeg)
 *   --no-countin       skip the count-in bar
 *   --dump             print a readable per-bar score
 *   --json             write the raw events as JSON next to the MIDI
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderPerformance } from './lib/offline-engine.mjs'
import { performanceToMidi } from './lib/midi-write.mjs'
import { loadProgression } from './lib/progressions.mjs'
import { getInstrumentMap, registerGenreInstruments } from '../src/constants/genreInstrumentMap.js'
import { masterForStyle } from '../src/constants/styleLoudness.js'
import { drumKitFor } from '../src/constants/drumKits.js'
import { bandStyle } from '../src/lib/band/styles.js'
import { templatePrograms } from '../src/lib/template-engine/schema.js'
import { noteName } from '../src/lib/gen-engine/theory.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const NATIVE = path.join(ROOT, 'public', 'styles-native')

export function loadStyle(ref) {
  const band = bandStyle(ref)
  if (band) return band
  if (fs.existsSync(ref)) return JSON.parse(fs.readFileSync(ref, 'utf8'))
  const gen = path.join(NATIVE, 'gen', `${ref}.json`)
  if (fs.existsSync(gen)) return JSON.parse(fs.readFileSync(gen, 'utf8'))
  const index = JSON.parse(fs.readFileSync(path.join(NATIVE, 'index.json'), 'utf8'))
  const entry = index.styles.find(s => s.id === ref)
  if (!entry) throw new Error(`Unknown style "${ref}"`)
  const style = JSON.parse(fs.readFileSync(path.join(NATIVE, entry.path), 'utf8'))
  style.id = style.id ?? ref
  return style
}

/** GM programs per channel, the way the app assigns them. */
export function programsFor(style, id) {
  if (style.kind === 'band') return templatePrograms(style)
  if (style.kind === 'generative') {
    const i = style.instruments ?? {}
    return { 0: i.piano ?? 0, 1: i.bass ?? 33, 2: i.guitar ?? 26, 3: i.pad ?? 48, 4: 0 }
  }
  if (style.instruments) registerGenreInstruments(id, style.instruments, { overDefaults: true })
  const map = getInstrumentMap(id)
  return { 0: map?.piano?.program ?? 0, 1: map?.bass?.program ?? 33, 2: map?.guitar?.program ?? 26, 3: map?.pad?.program ?? 48, 4: map?.melody?.program ?? 0 }
}

const NAMES = { 0: 'Keys', 1: 'Bass', 2: 'Guitar', 3: 'Pad', 4: 'Melody', 5: 'Gtr 2', 9: 'Drums' }
const DRUM_NAMES = {
  36: 'K', 38: 'S', 37: 'rim', 42: 'h', 44: 'hp', 46: 'ho', 51: 'rd', 53: 'bell', 49: 'CR', 57: 'CR2',
  50: 't1', 48: 't1', 47: 't2', 45: 't3', 43: 't4', 41: 't4', 54: 'tmb', 70: 'shk',
}

/** Readable per-bar score: what each instrument plays, in beats. */
export function dumpPerformance(perf, { maxBars = 400 } = {}) {
  const { beats, beatsPerBar: bpb } = perf
  const pos = sec => {
    let lo = 0, hi = beats.length - 1
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (beats[mid].time <= sec) lo = mid; else hi = mid - 1 }
    return lo + (sec - beats[lo].time) / beats[lo].dur
  }
  const lines = []
  const byBar = new Map()
  for (const ev of perf.events) {
    const p = pos(ev.on)
    const bar = Math.floor(p / bpb + 1e-6)
    if (!byBar.has(bar)) byBar.set(bar, [])
    byBar.get(bar).push({ ...ev, p: p - bar * bpb, d: (ev.off - ev.on) / (beats[Math.min(beats.length - 1, Math.floor(p))]?.dur ?? 0.5) })
  }
  const secAt = new Map((perf.sections ?? []).map(s => [s.bar, s]))
  const fmt = x => (Math.round(x * 100) / 100).toString()
  for (const b of perf.bars.slice(0, maxBars)) {
    const s = secAt.get(b.bar)
    if (s) lines.push(`\n══ ${s.label} [${s.type}${s.transform && s.transform !== 'none' ? ' · ' + s.transform : ''}] pass ${s.pass + 1}${s.energy == null ? '' : ' · energy ' + s.energy.toFixed(2)} · ${b.time.toFixed(1)}s`)
    const evs = (byBar.get(b.bar) ?? []).sort((x, y) => x.p - y.p)
    lines.push(`bar ${b.bar}${b.loopBeat >= 0 ? ` (chart bar ${Math.floor(b.loopBeat / bpb) + 1})` : ''} ${b.phase}`)
    for (const ch of [9, 1, 0, 2, 5, 3]) {
      const list = evs.filter(e => e.ch === ch)
      if (!list.length) continue
      let str
      if (ch === 9) str = list.map(e => `${fmt(e.p)}:${DRUM_NAMES[e.pitch] ?? e.pitch}${e.vel < 50 ? '°' : e.vel > 108 ? '!' : ''}`).join(' ')
      else if (ch === 1) str = list.map(e => `${fmt(e.p)}:${noteName(e.pitch)}(${fmt(e.d)})`).join(' ')
      else {
        // group simultaneous notes into chords
        const groups = []
        for (const e of list) {
          const g = groups[groups.length - 1]
          if (g && e.p - g.p < 0.09) g.notes.push(e)
          else groups.push({ p: e.p, notes: [e] })
        }
        str = groups.map(g => `${fmt(g.p)}:[${g.notes.sort((x, y) => x.pitch - y.pitch).map(n => noteName(n.pitch)).join(' ')}](${fmt(g.notes[0].d)})`).join(' ')
      }
      lines.push(`  ${NAMES[ch].padEnd(6)} ${str}`)
    }
  }
  return lines.join('\n')
}

/** Render one style × progression to files. Returns { perf, files }. */
export async function renderToFiles(o) {
  const style = typeof o.style === 'string' ? loadStyle(o.style) : o.style
  const id = style.id ?? (typeof o.style === 'string' ? path.basename(o.style, '.json') : 'style')
  const bpb = parseInt(style.timeSignature) || 4
  const example = style.kind === 'band' ? { name: 'example', chords: style.chart } : 'ii_v_i_keys'
  const source = o.progression ?? example
  const prog = typeof source === 'string' ? loadProgression(source, bpb) : source
  let plan = o.plan ?? prog.plan ?? null
  if (o.energy != null && style.kind === 'generative') {
    const bars = Math.round(prog.chords.reduce((n, c) => n + c.beats, 0) / bpb)
    plan = { sections: [{ id: 's1', type: style.arrange?.letters?.A ?? 'A', label: `energy ${o.energy}`, startBar: 0, bars, energy: o.energy }], passes: o.passes ?? 1 }
  }
  const perf = await renderPerformance({
    style, progression: prog.chords, plan,
    tempo: o.tempo ?? prog.tempo ?? style.tempo,
    seed: o.seed ?? 1, passes: o.passes ?? prog.passes ?? plan?.passes ?? 1,
    countIn: o.countIn !== false,
  })
  const programs = programsFor(style, id)
  const base = o.out ?? path.join(ROOT, 'listening', `${id}__${prog.name}`)
  fs.mkdirSync(path.dirname(base), { recursive: true })
  const files = {}
  files.mid = `${base}.mid`
  fs.writeFileSync(files.mid, performanceToMidi(perf, { programs, names: NAMES }))
  if (o.json) { files.json = `${base}.events.json`; fs.writeFileSync(files.json, JSON.stringify({ tempo: perf.tempo, beatsPerBar: perf.beatsPerBar, bars: perf.bars, sections: perf.sections, events: perf.events })) }
  if (o.wav || o.mp3) {
    const { performanceToWav, wavToMp3 } = await import('./lib/wav-render.mjs')
    files.wav = `${base}.wav`
    const mix = { programs }
    if (style.kind === 'band') {
      mix.custom = true
      mix.kit = drumKitFor(id).program
      if (style.family === 'jazz') mix.master = masterForStyle(id)
      mix.controls = {}
      mix.volumes = {}
      for (const tr of style.tracks) {
        mix.volumes[tr.channel] = tr.volume / 127 * (tr.group === 'pad' || tr.group === 'melody' ? 0.7 : 0.85)
        if (tr.channel !== 9) mix.controls[tr.channel] = { 10: tr.pan, 91: tr.reverb, 93: 0 }
      }
    }
    fs.writeFileSync(files.wav, await performanceToWav(perf, mix))
    if (o.mp3) {
      const mp3 = wavToMp3(files.wav, { keepWav: !!o.wav })
      if (mp3) { files.mp3 = mp3; if (!o.wav) delete files.wav }
    }
  }
  return { perf, files, style, prog, plan }
}

// ─── CLI ──────────────────────────────────────────────────────────────────────

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const flag = name => args.includes(`--${name}`)
  const val = name => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined }
  const styleRef = args.find(a => !a.startsWith('--') && args[args.indexOf(a) - 1]?.startsWith('--') !== true) ?? args[0]
  if (!styleRef || flag('help')) {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0])
    process.exit(styleRef ? 0 : 1)
  }
  const planFile = val('plan')
  const t0 = Date.now()
  const { perf, files } = await renderToFiles({
    style: styleRef,
    progression: val('progression'),
    passes: val('passes') ? Number(val('passes')) : undefined,
    seed: val('seed') ? Number(val('seed')) : undefined,
    tempo: val('tempo') ? Number(val('tempo')) : undefined,
    energy: val('energy') != null ? Number(val('energy')) : undefined,
    plan: planFile ? JSON.parse(fs.readFileSync(planFile, 'utf8')) : undefined,
    out: val('out'),
    wav: flag('wav'), mp3: flag('mp3'), json: flag('json'),
    countIn: !flag('no-countin'),
  })
  if (flag('dump')) console.log(dumpPerformance(perf))
  console.log(`\n${perf.bars.length} bars · ${perf.events.length} notes · ${perf.duration.toFixed(1)}s · ${Date.now() - t0}ms`)
  for (const f of Object.values(files)) console.log('  →', path.relative(ROOT, f))
}
