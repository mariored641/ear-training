/** Does it stay creative? 1000 phrases in one sitting. node scripts/phrase-endurance.mjs <case,case> [n=1000] */
import { PhraseSession } from '../src/lib/phrase-engine/session.js'
import { fingerprint, similarity } from '../src/lib/phrase-engine/critic.js'
import { CASES } from './lib/phrase-cases.mjs'
const n = Number(process.argv[3] ?? 1000)
for (const name of (process.argv[2] ?? 'blues').split(',')) {
  const c = CASES[name], s = new PhraseSession({ ...c, level: 2, mood: 'auto' }, 77)
  const keys = new Set(), rhythms = new Set(), prints = [], figs = {}, opens = {}, early = new Set()
  let exact = 0, nearRecent = 0, nearEver = 0, none = 0, newLate = 0
  for (let i = 0; i < n; i++) {
    const p = s.next({ fromBeat: (i * 4 * c.beatsPerBar) % s.chart.beats, beats: 2 * c.beatsPerBar })
    if (!p) { none++; continue }
    const k = p.notes.map(x => `${x.t}:${x.m}`).join(), fp = fingerprint(p.notes)
    if (keys.has(k)) exact++
    keys.add(k); rhythms.add(p.notes.map(x => x.t).join())
    if (prints.slice(-20).some(q => similarity(q, fp) > 0.5)) nearRecent++
    if (prints.some(q => similarity(q, fp) > 0.5)) nearEver++
    for (const g of fp) { if (i < n / 2) early.add(g); else if (!early.has(g)) newLate++ }
    prints.push(fp)
    p.figures.forEach(f => { figs[f] = (figs[f] ?? 0) + 1 })
    const o = p.notes.slice(0, 3).map(x => x.m).join(); opens[o] = (opens[o] ?? 0) + 1
  }
  const top = Object.entries(figs).sort((a, b) => b[1] - a[1])
  console.log(`${name.padEnd(10)} none ${none} exact ${exact} | like one of last 20: ${(nearRecent / n * 100).toFixed(1)}% | like any before: ${(nearEver / n * 100).toFixed(1)}% | rhythms ${rhythms.size} | top opening x${Math.max(...Object.values(opens))} | figures ${top.length}, top ${top.slice(0, 4).map(([f, k]) => f + ' ' + (k / n * 100).toFixed(0) + '%').join(', ')}`)
}
