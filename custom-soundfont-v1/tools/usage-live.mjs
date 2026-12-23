/**
 * What the app really sends to the synth: every catalogue style is performed by the real engine and the
 * notes are counted per preset (keys, velocities) and per drum key. Drives key zones, velocity layers
 * and which kit a style deserves.
 *
 *   CSF_REPO_ROOT=<up-to-date checkout> node tools/usage-live.mjs [--bars 32]   -> docs/usage-live.json
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const REPO = process.env.CSF_REPO_ROOT ? path.resolve(HERE, process.env.CSF_REPO_ROOT) : path.resolve(HERE, '..')
const load = f => import(pathToFileURL(path.join(REPO, f)).href)

// One symbol per bar, the app's stock progressions (GENRE_DEFAULTS). Bands and templates bring their own chart.
const swing = 'Dm7 G7 Cmaj7 Am7 Dm7 G7 Cmaj7 Cmaj7', bossa = 'Cmaj7 Am7 Dm7 G7 Cmaj7 Am7 Dm7 G7', samba = 'C G7 C F C G7 F C'
export const CHARTS = {
  jazz_swing: swing, jazz_cool: swing, jazz_waltz: 'Cmaj7 Em7 Am7 Dm7 G7 Cmaj7', jazz_bebop: 'Dm7 G7 Cmaj7 A7 Dm7 G7 Cmaj7 Cmaj7',
  jazz_gypsy: 'Dm Dm A7 A7 Dm Dm A7 Dm', jazz_gospel: 'C F C C7 F Fm C G7', latin_bossa: bossa, latin_samba: samba,
  latin_54: 'Dm7 Dm7 A7 Dm7', latin_fastbossa: bossa, latin_mambo: 'Cm Cm Fm G7 Cm Cm Fm G7', latin_samba2: samba,
  latin_salsa: 'Cm Cm G7 G7 Cm Cm G7 Cm', latin_chacha: 'Cm G7 Cm G7', reggae: 'C G Am F',
  gen_jazz_swing: swing, gen_bossa: bossa, gen_funk: 'Em7 Em7 A7 A7 Em7 Em7 A7 A7', gen_pop_ballad: 'C Am F G C Am F G',
}

/** Every playable style of the app's catalogue, with its real programs, chart and performance. */
export async function styles() {
  const { GENRE_CATALOG } = await load('src/data/backingStyleCatalog.js')
  const { loadStyle, programsFor } = await load('scripts/render-style.mjs')
  const { remapLatinKit } = await load('src/lib/style-engine/latinKit.js')      // StyleLoader does this in the app
  const { templatePrograms } = await load('src/lib/template-engine/schema.js')
  const out = []
  for (const cat of GENRE_CATALOG) for (const s of cat.subtypes) {
    if (cat.category === 'ambient') continue
    const tpl = path.join(REPO, 'public/styles-native/tpl', s.id + '.json')
    const style = fs.existsSync(tpl) ? JSON.parse(fs.readFileSync(tpl, 'utf8')) : remapLatinKit(loadStyle(s.id), s.id)
    const bpb = parseInt(style.timeSignature) || 4
    const chart = Array.isArray(style.chart) ? style.chart : CHARTS[s.id].split(' ').map(symbol => ({ symbol, beats: bpb }))
    const programs = style.kind === 'template' ? templatePrograms(style) : programsFor(style, s.id)
    out.push({ id: s.id, label: s.label, category: cat.category, tempo: s.bpm, style, chart, programs, bpb })
  }
  return out
}

export async function perform(s, { bars = 32, seed = 1, countIn = false } = {}) {
  const { renderPerformance } = await load('scripts/lib/offline-engine.mjs')
  const own = Math.max(1, Math.round(s.chart.reduce((n, c) => n + (c.beats || s.bpb), 0) / s.bpb))
  return renderPerformance({ style: s.style, progression: s.chart, tempo: s.tempo, seed, passes: Math.ceil(bars / own), countIn, maxBars: bars })
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const bars = Number(process.argv[process.argv.indexOf('--bars') + 1]) || 32
  const presets = {}, kits = {}, perStyle = {}
  for (const s of await styles()) {
    const perf = await perform(s, { bars })
    const mine = perStyle[s.id] = { category: s.category, tempo: s.tempo, presets: {}, drums: {} }
    for (const e of perf.events) {
      if (e.ch === 9) {
        ;(kits[e.pitch] ??= { hits: 0, styles: new Set(), vel: [] }).hits++
        kits[e.pitch].styles.add(s.id); kits[e.pitch].vel.push(e.vel)
        const d = mine.drums[e.pitch] ??= [0, 127, 0]; d[0]++; d[1] = Math.min(d[1], e.vel); d[2] = Math.max(d[2], e.vel)
      } else {
        const p = s.programs[e.ch] ?? 0
        const r = presets[p] ??= { styles: new Set(), keys: {}, vel: [], len: [] }
        r.styles.add(s.id); r.keys[e.pitch] = (r.keys[e.pitch] ?? 0) + 1; r.vel.push(e.vel); r.len.push(e.off - e.on)
        mine.presets[p] = (mine.presets[p] ?? 0) + 1
      }
    }
  }
  const q = (a, f) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(b.length * f))] }
  const out = { bars, presets: {}, drums: {}, styles: perStyle }
  for (const [p, r] of Object.entries(presets)) {
    const keys = Object.entries(r.keys).flatMap(([k, n]) => Array(n).fill(+k))
    out.presets[p] = { styles: [...r.styles], notes: keys.length, key: [0, .02, .5, .98, 1].map(f => q(keys, Math.min(f, .9999))),
      vel: [0, .05, .25, .5, .75, .95, .9999].map(f => q(r.vel, f)), len: [.05, .5, .95].map(f => +q(r.len, f).toFixed(2)) }
  }
  for (const [k, r] of Object.entries(kits)) out.drums[k] = { hits: r.hits, styles: [...r.styles], vel: [0, .05, .5, .95, .9999].map(f => q(r.vel, f)) }
  fs.writeFileSync(path.join(HERE, 'docs/usage-live.json'), JSON.stringify(out, null, 1))
  for (const [p, r] of Object.entries(out.presets)) console.log(String(p).padStart(3), `${r.styles.length} styles`.padEnd(10), `${r.notes} notes`.padEnd(12), 'keys', r.key.join('/'), ' vel', r.vel.join('/'), ' len', r.len.join('/'))
  console.log('\nkey  hits styles vel(min/5/50/95/max)')
  for (const [k, r] of Object.entries(out.drums)) console.log(k.padStart(3), String(r.hits).padStart(5), String(r.styles.length).padStart(3), ' ', r.vel.join('/'))
}
