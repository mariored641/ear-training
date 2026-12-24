/** The bank's text charts (data/songbook.js) → songs in the shape of the jazz standards. */
import { BLUES, ROCK } from '../../data/songbook.js'
import { chordsFromBars, keyFromText } from './chordText.js'

/** 'C . F G' → chords with the beat they start on. Without dots they share the bar evenly. */
function barOf(text, size) {
  const cells = text.trim().split(/\s+/)
  const step = cells.length === size ? 1 : size / cells.length
  return cells.map((cell, i) => ({ text: cell, at: i * step })).filter(c => c.text !== '.')
}

export function songFromChart({ title, by = '', he = '', group, key, chart, style, tempo, meter = '4/4' }) {
  const size = Number(meter.split('/')[0])
  const bars = chart.split('|').map(b => (b.trim() === '%' ? null : barOf(b, size)))
  const { chords, bad } = chordsFromBars(bars, size)
  if (bad.length) throw new Error(`${title}: ${bad.join(', ')}`)
  return { title, composer: by, he, group, key: keyFromText(key), timeSignature: meter, tempo, genre: style, chords }
}

export const songbook = { blues: () => BLUES.map(songFromChart), rock: () => ROCK.map(songFromChart) }
