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

// Expand the written form once, before it reaches any of the playback engines.
// Keep the positions in bars, not chord indices. A bar may have several changes.
export function songFromParts({ parts, ...song }) {
  if (!parts.length) throw new Error('Empty chart: ' + song.title)
  const charts = []
  const sections = []
  let startBar = 0
  for (const { type, chart, repeat = 1 } of parts) {
    const bars = chart.split('|').map(b => b.trim())
    if (!Number.isSafeInteger(repeat) || repeat < 1 || bars.includes('') || /^[%.]/.test(bars[0])) {
      throw new Error(`Invalid section in ${song.title}: ${type}`)
    }
    const length = bars.length * repeat
    sections.push({ id: `s${sections.length + 1}`, type, startBar, bars: length })
    for (let i = 0; i < repeat; i++) charts.push(chart)
    startBar += length
  }
  return {
    ...songFromChart({ ...song, chart: charts.join('|') }),
    arrangement: { songTitle: song.title, tempo: song.tempo, sections },
    barCount: startBar,
  }
}

export const songbook = { blues: () => BLUES.map(songFromChart), rock: () => ROCK.map(songFromParts) }
