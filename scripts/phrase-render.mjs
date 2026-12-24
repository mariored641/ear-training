/**
 * Render the improviser over the app's real band: it plays `bars`, then leaves `bars` for the student.
 *   node scripts/phrase-render.mjs <case> [--seed 1] [--mood auto] [--level 2] [--turns 4] [--solo] [--dense] [--out base]
 * --random: the control group. --dense: no gaps for the student (for listening tests). Writes listening/phrases/<name>.mp3 + .txt (tab).
 */
import fs from 'node:fs'
import path from 'node:path'
import { Rng } from '../src/lib/gen-engine/rng.js'
import { PhraseSession } from '../src/lib/phrase-engine/session.js'
import { perform, BEND_RANGE } from '../src/lib/phrase-engine/perform.js'
import { leadPreset } from '../src/lib/phrase-engine/voices.js'
import { tabText } from '../src/lib/phrase-engine/notation.js'
import { renderPerformance } from './lib/offline-engine.mjs'
import { performanceToWav, wavToMp3 } from './lib/wav-render.mjs'
import { loadStyle, programsFor } from './render-style.mjs'
import { CASES } from './lib/phrase-cases.mjs'

/** Same number of notes, random scale notes on a random eighth grid: what "stays in the scale" sounds like. */
function randomise(notes, s, turn) {
  const rng = new Rng(turn * 991 + 5)
  const cells = s.cells.filter(k => s.ton.pcs.has(k.m % 12) && k.m >= 60)
  const slots = Array.from({ length: beats * 2 }, (_, k) => k).sort(() => rng.next() - 0.5).slice(0, notes.length).sort((a, b) => a - b)
  notes.length = slots.length
  slots.forEach((k, i) => { const c = rng.pick(cells); notes[i] = { t: k * 6, d: 6, g: 2, m: c.m, s: c.s, f: c.f, v: 90, strength: 1 } })
}

const [name = 'blues', ...rest] = process.argv.slice(2)
const opt = (k, d) => { const i = rest.indexOf(`--${k}`); return i < 0 ? d : rest[i + 1] }
const flag = k => rest.includes(`--${k}`)
const c = CASES[name], seed = Number(opt('seed', 1)), turns = Number(opt('turns', 4)), bars = Number(opt('bars', 2))
const dense = flag('dense')
const session = new PhraseSession({ ...c, mood: opt('mood', 'auto'), level: Number(opt('level', 2)) }, seed)
const beats = bars * c.beatsPerBar, stride = dense ? beats : beats * 2
const passes = Math.ceil((turns * stride) / session.chart.beats)
const style = loadStyle(c.id)
const perf = await renderPerformance({ style, progression: c.chords, tempo: c.tempo, seed, passes })
const startBeat = perf.bars.find(b => b.loopBeat === 0)
const t0 = startBeat.time, spb = 60 / c.tempo
const events = [], wheel = [], text = []
const VOICE_CH = [13, 14, 15]
const lead = leadPreset(c)
for (let i = 0; i < turns; i++) {
  const p = session.next({ fromBeat: (i * stride) % session.chart.beats, beats })
  if (!p) continue
  if (flag('random')) randomise(p.notes, session, i)       // control for listening tests
  text.push(`#${i} ${p.mood} ${p.form} ${p.finish} [${p.figures}]\n${tabText(p.notes, p.beats, { bpb: c.beatsPerBar })}\n`)
  const open = new Map()
  for (const e of perform(p.notes, { tempo: c.tempo, swing: c.swing, seed: seed * 100 + i })) {
    const t = t0 + (i * stride + e.at) * spb, ch = VOICE_CH[e.voice]
    if (e.type === 'bend') wheel.push({ t, ch, semis: e.semis })
    else if (e.type === 'on') { const ev = { ch, pitch: e.midi, vel: Math.min(127, Math.round(e.vel * lead.punch)), on: t, off: t + 4 }; events.push(ev); open.set(`${ch}:${e.midi}`, ev) }
    else { const ev = open.get(`${ch}:${e.midi}`); if (ev) ev.off = t }
  }
}
const end = t0 + turns * stride * spb
const band = flag('solo') ? [] : perf.events.filter(e => e.on < end)
const leadVol = Math.min(1, lead.volume), presets = Object.fromEntries(VOICE_CH.map(ch => [ch, { bank: 0, program: lead.program }]))
const out = opt('out', path.join('listening', 'phrases', `${name}_s${seed}`))
fs.mkdirSync(path.dirname(out), { recursive: true })
const bandControls = Object.fromEntries((style.tracks ?? []).filter(t => t.channel !== 9 && t.pan).map(t => [t.channel, { 10: t.pan }]))
const wav = await performanceToWav({ events: [...band, ...events], wheel, duration: end }, {
  custom: true, programs: programsFor(style, c.id), presets, bendRange: BEND_RANGE,
  volumes: { 0: 0.55, 1: 0.7, 2: 0.55, 3: 0.4, 4: 0.5, 5: 0.5, 9: 0.65, 13: leadVol, 14: leadVol, 15: leadVol },
  controls: bandControls,
})
fs.writeFileSync(`${out}.wav`, wav)
fs.writeFileSync(`${out}.txt`, text.join('\n'))
console.log(wavToMp3(`${out}.wav`) ?? `${out}.wav`)
process.exit(0)
