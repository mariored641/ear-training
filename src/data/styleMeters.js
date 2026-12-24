/** The meter each style is written in, and the one a chart is played in. */
import { meterId, parseMeter, sameMeter } from '../lib/meter.js'

const WRITTEN_IN = { jazz_trio_waltz: '3/4', jazz_waltz: '3/4', latin_54: '5/4' }      // unit-tests/styleMeters.test.js holds this against the style files
export const styleMeter = genre => parseMeter(WRITTEN_IN[genre] ?? '4/4')

/** A chosen meter as it is kept: null when it is the style's own, which then plays as it was written. */
export function normalMeter(genre, id) {
  const meter = id ? parseMeter(id) : null
  return !meter || sameMeter(meter, styleMeter(genre)) ? null : meterId(meter)
}

/** The meter of the chart: the chosen one, else the style's. */
export const chartMeter = (genre, id) => (id && parseMeter(id)) || styleMeter(genre)
