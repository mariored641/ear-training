/**
 * Dump what every catalogue style plays, one JSON per style: .work/stems/<style>.json
 *   { id, category, tempo, duration, channels: { "2": { program, cc: {7,10,91}, events: [{on,off,pitch,vel}] } } }
 * Python (recorded/play.py, tools/mix.py) plays these with any pack, so levels and A/B tests use the real parts.
 *
 *   CSF_REPO_ROOT=<up-to-date checkout> node tools/stems.mjs [--bars 16] [--seed 1]
 */
import fs from 'node:fs'
import path from 'node:path'
import { styles, perform } from './usage-live.mjs'

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? Number(process.argv[i + 1]) : d }
const out = '.work/stems'
fs.mkdirSync(out, { recursive: true })
const APP = { 0: .85, 1: .85, 2: .85, 3: .7, 4: .7, 9: .85 }          // DEFAULT_VOLUMES in useBackingTrackEngine
for (const s of await styles()) {
  const perf = await perform(s, { bars: arg('bars', 16), seed: arg('seed', 1) })
  const channels = {}
  for (const e of perf.events) {
    const c = channels[e.ch] ??= { program: e.ch === 9 ? null : s.programs[e.ch] ?? 0, cc: { 7: Math.round((APP[e.ch] ?? .85) * 127) }, events: [] }
    c.events.push({ on: +e.on.toFixed(5), off: e.ch === 9 ? null : +e.off.toFixed(5), pitch: e.pitch, vel: e.vel })
  }
  for (const t of s.style.tracks ?? []) if (channels[t.channel]) {
    const fader = { piano: .85, bass: .85, guitar: .85, pad: .7, melody: .7, drums: .85 }[t.group] ?? .85
    channels[t.channel].cc = { 7: Math.round(fader * (t.volume ?? 100)), ...(t.channel === 9 ? {} : { 10: t.pan ?? 64, 91: t.reverb ?? 40, 93: t.chorus ?? 0 }) }
  }
  fs.writeFileSync(path.join(out, s.id + '.json'), JSON.stringify({ id: s.id, label: s.label, category: s.category, tempo: s.tempo, bpb: s.bpb, duration: perf.duration, channels }))
}
console.log(fs.readdirSync(out).length, 'styles in', out)
