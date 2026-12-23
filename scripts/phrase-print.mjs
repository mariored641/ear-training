/** Print generated phrases as tab. node scripts/phrase-print.mjs <case> [count] [seed] [mood] [level] */
import { PhraseSession, laneAt } from '../src/lib/phrase-engine/session.js'
import { tabText, readable } from '../src/lib/phrase-engine/notation.js'
import { CASES } from './lib/phrase-cases.mjs'

const [name = 'blues', count = 6, seed = 1, mood = 'auto', level = 2] = process.argv.slice(2)
const c = CASES[name]
const s = new PhraseSession({ ...c, mood, level: Number(level) }, Number(seed))
const bars = c.bars ?? 2, total = s.chart.beats
for (let i = 0; i < Number(count); i++) {
  const from = (i * bars * 2 * c.beatsPerBar) % total
  const p = s.next({ fromBeat: from, beats: bars * c.beatsPerBar })
  if (!p) { console.log('— none —'); continue }
  const names = c.chords.map(x => x.symbol)
  console.log(`#${i} ${p.mood} e${p.energy.toFixed(1)} ${p.form} ${p.finish} ${s.ton.mode === 'blues' ? p.flavour : ''} score ${p.score.toFixed(2)} figs[${p.figures}] bar ${from / c.beatsPerBar + 1}: ${names[Math.floor(from / c.beatsPerBar) % names.length]} ${names[(Math.floor(from / c.beatsPerBar) + 1) % names.length]}`)
  if (process.env.READ) { console.log(readable(p.notes, laneAt(s.chart, from, p.beats), c.beatsPerBar)); continue }
  console.log(tabText(p.notes, p.beats, { bpb: c.beatsPerBar }))
  console.log('kinds:', p.notes.map(n => n.kind[0] + (n.strength === 0 ? '*' : '')).join(' '), '\n')
}
