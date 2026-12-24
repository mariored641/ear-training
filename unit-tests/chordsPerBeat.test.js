// A chord on every beat: every kind of band has to follow it, bass and harmony alike.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { GENRE_CATALOG } from '../src/data/backingStyleCatalog.js'
import { BAND_STYLES } from '../src/lib/band/styles.js'
import { parseChord } from '../src/lib/gen-engine/theory.js'
import { renderPerformance } from '../scripts/lib/offline-engine.mjs'

const root = path.join(import.meta.dirname, '../public/styles-native')
const index = JSON.parse(fs.readFileSync(path.join(root, 'index.json'), 'utf8'))
function load(id) {
  const band = BAND_STYLES.find(s => s.id === id)
  if (band) return { ...band, kind: 'band', timeSignature: '4/4' }
  for (const dir of fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory())) {
    const file = path.join(root, dir.name, `${id}.json`)
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'))
  }
  return null
}
export const BAR = ['C', 'F#m7', 'Bb7', 'Ebmaj7']

for (const { id } of GENRE_CATALOG.filter(c => c.category !== 'ambient').flatMap(c => c.subtypes)) {
  // (passing notes of a walking bass and early Latin accents are not in the chord: hence 0.7)
  test(`${id}: four chords in a bar`, async () => {
    const style = load(id)
    assert.ok(style, `no file for ${id} (${Object.keys(index).length})`)
    const bpb = parseInt(style.timeSignature) || 4
    const symbols = BAR.slice(0, Math.min(4, bpb))
    const progression = [...symbols.map((symbol, i) => ({ symbol, beats: i === symbols.length - 1 ? bpb - i : 1 })), { symbol: 'C', beats: bpb }]
    const { events, bars } = await renderPerformance({ style, progression, passes: 4, countIn: false })
    const played = bars.filter(b => b.loopBeat >= 0 && !b.ending)
    assert.ok(played.length >= 6, `${played.length} bars`)
    const beat = 60 / style.tempo
    let right = 0, all = 0
    for (const ev of events) {
      if (ev.ch === 9) continue
      const bar = played.findLast(b => b.time <= ev.on + 0.03)
      if (!bar || bar.loopBeat !== 0) continue
      const at = (ev.on - bar.time) / beat
      if (at > bpb - 0.3 || (at % 1) > 0.3 && (at % 1) < 0.97) continue           // on the beats only
      const chord = parseChord(symbols[Math.min(symbols.length - 1, Math.round(at))])
      const pcs = [chord.root, chord.root + (chord.i3 ?? 4), chord.root + chord.i5, chord.root + (chord.i7 ?? chord.i6 ?? 0), chord.root + 2, chord.root + 9].map(p => p % 12)
      all++
      if (pcs.includes(ev.pitch % 12)) right++
    }
    if (process.env.SHOW) console.log(id, right, all)
    assert.ok(all > 10 && right / all > 0.7, `${right} of ${all} notes on the beats belong to their chord`)
  })
}
