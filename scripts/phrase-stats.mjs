/** Statistics over many generated phrases. node scripts/phrase-stats.mjs [turns=200] [level=2] [case,case…] — split the cases over parallel runs */
import { PhraseSession } from '../src/lib/phrase-engine/session.js'
import { fingerprint, similarity } from '../src/lib/phrase-engine/critic.js'
import { CASES } from './lib/phrase-cases.mjs'

const turns = Number(process.argv[2] ?? 200), level = Number(process.argv[3] ?? 2)
const only = process.argv[4]?.split(',')
const rows = []
for (const [name, c] of Object.entries(CASES)) {
  if (only && !only.includes(name)) continue
  const s = new PhraseSession({ ...c, level, mood: 'auto' }, 7)
  const st = { none: 0, n: 0, notes: 0, beats: 0, strong: 0, strongOk: 0, land: 0, fig: 0, bend: 0, slur: 0, slide: 0, pitch: 0, range: 0, exact: 0, near: 0, ms: 0, top: 0 }
  const seen = new Set(), prints = []
  for (let i = 0; i < turns; i++) {
    const t0 = performance.now()
    const p = s.next({ fromBeat: (i * 4 * c.beatsPerBar) % s.chart.beats, beats: 2 * c.beatsPerBar })
    const dt = performance.now() - t0
    st.ms += dt; st.top = Math.max(st.top, dt)
    if (!p) { st.none++; continue }
    st.n++; st.notes += p.notes.length; st.beats += p.beats
    for (const n of p.notes) {
      if (n.strength === 0) { st.strong++; if (['root', 'guide', 'fifth', 'color'].includes(n.kind)) st.strongOk++ }
      if (n.bend) st.bend++
      if (n.link === 'h' || n.link === 'p') st.slur++
      if (n.link === 's' || n.grace) st.slide++
      st.pitch += n.m
    }
    if (['root', 'guide', 'fifth'].includes(p.notes.at(-1).kind)) st.land++
    if (p.figures.length) st.fig++
    st.range += Math.max(...p.notes.map(n => n.m)) - Math.min(...p.notes.map(n => n.m))
    const key = p.notes.map(n => `${n.t}:${n.m}`).join()
    if (seen.has(key)) st.exact++
    seen.add(key)
    const fp = fingerprint(p.notes)
    if (prints.some(q => similarity(fp, q) > 0.5)) st.near++
    prints.push(fp)
  }
  const pc = (a, b) => Math.round((a / b) * 100)
  rows.push({ case: name, none: st.none, perBeat: +(st.notes / st.beats).toFixed(2), nps: +(st.notes / st.beats * c.tempo / 60).toFixed(1), 'strong%': pc(st.strongOk, st.strong), 'land%': pc(st.land, st.n), 'fig%': pc(st.fig, st.n), bends: +(st.bend / st.n).toFixed(2), slurs: +(st.slur / st.n).toFixed(2), slides: +(st.slide / st.n).toFixed(2), pitch: Math.round(st.pitch / st.notes), range: +(st.range / st.n).toFixed(1), exact: st.exact, 'near%': pc(st.near, st.n), ms: +(st.ms / turns).toFixed(1), max: Math.round(st.top) })
}
console.table(rows)
