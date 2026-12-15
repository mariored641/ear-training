#!/usr/bin/env node
/**
 * midi-to-template.mjs — turn a MIDI performance + its chord chart into a
 * template style (kind: "template"): the whole performance, re-playable over
 * any chords. See docs/template-styles.md.
 *
 *   node scripts/midi-to-template.mjs templates/<name>/spec.json        build + install into public/styles-native/tpl/
 *   node scripts/midi-to-template.mjs templates/<name>/spec.json --estimate
 *        print a chord chart guessed from the MIDI (a first draft for spec.chart)
 *
 * spec.json: { id, name, family, midi, chart: "D C | C | …" or [lines] or [{symbol, beats}],
 *              sections: [{ name, startBar, bars, role? }], ending: { bars: [...] },
 *              roles: { "<track name>": "bass|harmony|lead|drums" }, provenance }
 * After building, the script plays the source chart through the template and
 * checks that every note comes back unchanged (exit 1 if not).
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readMidi } from '../src/lib/template-engine/midiRead.js'
import { buildTemplate, parseChartText } from '../src/lib/template-engine/analyze.js'
import { validateTemplate } from '../src/lib/template-engine/schema.js'
import { estimateChords, slotsToChart } from '../src/lib/template-engine/chordEstimate.js'
import { roundTrip } from '../src/lib/template-engine/verify.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TPL_DIR = path.join(ROOT, 'public', 'styles-native', 'tpl')

const args = process.argv.slice(2)
const specPath = args.find(a => !a.startsWith('--'))
if (!specPath) { console.error('usage: node scripts/midi-to-template.mjs <spec.json> [--estimate]'); process.exit(2) }
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'))
const midiPath = path.resolve(path.dirname(specPath), spec.midi)
const midi = readMidi(fs.readFileSync(midiPath))
const bpb = (midi.timeSigs[0]?.num ?? 4) * 4 / (midi.timeSigs[0]?.den ?? 4)

if (args.includes('--estimate')) {
  const notes = []
  for (const t of midi.tracks) for (const n of t.notes) {
    if (n.ch === 9) continue
    notes.push({ start: n.tick / midi.ppq, dur: n.dur / midi.ppq, pitch: n.pitch, vel: n.vel, bass: /bass/i.test(t.name) })
  }
  const last = Math.max(...notes.map(n => n.start))
  const bars = Math.floor(last / bpb) + 1
  const chart = slotsToChart(estimateChords(notes, { totalBeats: bars * bpb, beatsPerBar: bpb }), { beatsPerBar: bpb })
  chart.split(' | ').forEach((b, i) => console.log(String(i + 1).padStart(3), b))
  process.exit(0)
}

const chart = typeof spec.chart === 'string' ? parseChartText(spec.chart, bpb)
  : Array.isArray(spec.chart) && typeof spec.chart[0] === 'string' ? parseChartText(spec.chart.join(' | '), bpb)
  : spec.chart
const style = buildTemplate(midi, { ...spec, chart })
const v = validateTemplate(style)
if (!v.valid) { console.error('Invalid template:\n  ' + v.errors.join('\n  ')); process.exit(1) }

const rt = roundTrip(style, midi)
console.log(`round trip: ${rt.matched}/${rt.total} notes identical${rt.mismatches.length ? ` — ${rt.mismatches.length} differ` : ''}`)
for (const m of rt.mismatches.slice(0, 20)) console.log('  ', JSON.stringify(m))
if (rt.mismatches.length) process.exit(1)

fs.mkdirSync(TPL_DIR, { recursive: true })
const file = path.join(TPL_DIR, `${style.id}.json`)
fs.writeFileSync(file, JSON.stringify(style))
const indexPath = path.join(TPL_DIR, 'index.json')
const index = fs.existsSync(indexPath) ? JSON.parse(fs.readFileSync(indexPath, 'utf8')) : { styles: [] }
index.styles = index.styles.filter(s => s.id !== style.id)
index.styles.push({ id: style.id, label: style.name, family: style.family, tempo: style.tempo, path: `tpl/${style.id}.json`, bars: style.bars, chart: style.chart })
index.styles.sort((a, b) => a.id.localeCompare(b.id))
fs.writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n')
const kb = (fs.statSync(file).size / 1024).toFixed(1)
console.log(`wrote ${path.relative(ROOT, file)} (${kb} KB, ${style.tracks.length} tracks, ${style.bars} bars) and tpl/index.json`)
for (const t of style.tracks) {
  const modes = { pedal: 0, approach: 0 }
  for (const n of t.notes) { if (n[5] > 0) modes.pedal++; if (n[5] === -1) modes.approach++ }
  console.log(`  ch${String(t.channel).padEnd(3)} ${t.name.padEnd(28)} ${t.role.padEnd(8)} prog ${t.sourceProgram}→${t.program}  ${t.notes.length} notes` +
    (t.role !== 'drums' ? `  pedal ${modes.pedal}, approach ${modes.approach}` : ''))
}
