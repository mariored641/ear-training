/**
 * build-standards.mjs — the jazz standards of the bank, from the visual transcription of the Real Book.
 *
 *   node scripts/build-standards.mjs [folder of the transcription]     → public/data/jazz-standards.json
 *
 * Reads source-charts.json (chords as printed, with the beat they start on) and scripts/data/standards-forms.json, which
 * says for each tune which printed bars make one chorus, how it feels and how fast it goes, and corrects a few misread chords.
 * A tune is left out when a bar of its chorus has no chord, cannot be read, or is in another meter.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chordFromText, chordsFromBars, keyFromText } from '../src/lib/charts/chordText.js'
import { parseMeter } from '../src/lib/meter.js'
import { barEntries } from '../src/lib/chordEntry.js'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const FROM = process.argv[2] ?? 'D:/Users/Documents/music/practice/Real Book Volume I'
const charts = JSON.parse(fs.readFileSync(path.join(FROM, 'source-charts.json'), 'utf8'))
const { forms, fixes } = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/data/standards-forms.json'), 'utf8'))

const expand = text => text.split(',').flatMap(r => { const [a, b = a] = r.trim().split('-').map(Number); return Array.from({ length: b - a + 1 }, (_, i) => a + i) })
const STYLE = { swing: 'Swing', ballad: 'Ballad', waltz: 'Jazz Waltz', bossa: 'Bossa Nova', samba: 'Samba', latin: 'Latin', funk: 'Funk', rock: 'Rock', even8: 'Even 8ths' }
const letter = n => ({ '2/2': '4/4' })[n] ?? n

function barAt(flat, n) {
  let i = n - 1
  while (i > 0 && (flat[i] === '%' || flat[i] === '~')) i--
  return flat[i]
}
/** The chord that sounds when a printed bar begins: '~ 3:Gb7' starts with it. */
function chordBefore(flat, n) {
  for (let i = n - 2; i >= 0; i--) {
    const last = String(flat[i]).split(/\s+/).map(t => t.replace(/^[\d.]+:/, '')).findLast(t => !['%', '~', 'n'].includes(t))
    if (last) return last
  }
  return '?'
}
/** 'C^7 3:E-7' → chords with the beat they start on. */
function read(flat, n) {
  const text = barAt(flat, n)
  const out = []
  for (const token of text.replace(/\s+(lyd\.?|alt\.?|pedal|Phrygian|Dorian|Aeolian)/g, '$1').split(/\s+/)) {
    const m = token.match(/^([\d.]+):(.*)$/)
    const at = m ? Number(m[1]) - 1 : 0, symbol = (m ? m[2] : token).replace(/^\((.*)\)$/, '$1')
    if (symbol === 'n') continue
    out.push({ text: ['~', '%'].includes(symbol) ? chordBefore(flat, n) : symbol, at })
  }
  return out
}

const songs = [], left = []
for (const f of forms) {
  const chart = charts[f.id]
  if (chart.title !== f.title) throw new Error(`form ${f.id} is for ${f.title}, the chart is ${chart.title}`)
  if (f.skip) { left.push([f.title, f.skip]); continue }
  let meter = letter(f.meter ?? chart.meter)
  let size = parseMeter(meter)?.beats
  if (!size) { left.push([f.title, `meter ${chart.meter}`]); continue }
  const flat = chart.rows.flat()
  for (const [n, text] of Object.entries(fixes[f.id] ?? {})) flat[n - 1] = text
  let bars = expand(f.form).map(n => read(flat, n))
  // A slow six that is felt as a waltz is two bars of three.
  if (size === 6 && f.feel === 'waltz') {
    bars = bars.flatMap(b => [b.filter(c => c.at < 3), b.filter(c => c.at >= 3).map(c => ({ ...c, at: c.at - 3 }))].map((half, i, both) => (i && !half.length ? [{ ...both[0].at(-1), at: 0 }] : half)))
    meter = '3/4'
    size = 3
  }
  if (bars.some(b => !b.length)) { left.push([f.title, 'a bar without a chord']); continue }
  const unread = bars.flat().filter(c => !chordFromText(c.text)).map(c => c.text)
  if (unread.length) { left.push([f.title, `cannot read ${[...new Set(unread)].join(' ')}`]); continue }
  const { chords } = chordsFromBars(bars, size)
  const count = barEntries(chords, parseMeter(meter)).length
  if (count !== bars.length) throw new Error(`${f.title}: ${count} bars instead of ${bars.length}`)
  const key = keyFromText(f.key ?? chart.key)
  if (!key) { left.push([f.title, 'no key']); continue }
  songs.push({ title: chart.title, composer: chart.composer, style: STYLE[f.feel], feel: f.feel, key, timeSignature: meter, tempo: f.tempo, chords })
}
const byTitle = s => s.title.replace(/^[^A-Za-z0-9]+/, '').replace(/^(The|A|An) /, '')
songs.sort((a, b) => byTitle(a).localeCompare(byTitle(b), 'en'))
fs.writeFileSync(path.join(ROOT, 'public/data/jazz-standards.json'), `[\n${songs.map(s => JSON.stringify(s)).join(',\n')}\n]\n`)
console.log(`${songs.length} tunes, ${left.length} left out`)
if (process.argv.includes('--left') || process.env.LEFT) for (const [t, why] of left) console.log(`  ${t}: ${why}`)
