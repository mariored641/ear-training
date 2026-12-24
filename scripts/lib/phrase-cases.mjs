/** Musical situations used by the phrase tools and tests: a chart, a key, a place on the neck, a style. */
import { shapeSet, majorRootOf } from '../../src/constants/neckShapes.js'
import { styleProfile } from '../../src/lib/phrase-engine/profiles.js'

const mk = ({ id, tempo, chart, key, shape = null, area = null, beatsPerBar = 4, ...rest }) => ({
  id, tempo, key, beatsPerBar, voice: 'guitar',
  chords: chart.split(' ').map(symbol => ({ symbol, beats: beatsPerBar })),
  area: area ?? (shape ? { cells: shapeSet(shape, majorRootOf(key.root, key.type)).cells } : {}),
  ...styleProfile({ id, tempo }), ...rest,
})
const C = { root: 'C', type: 'major' }, Am = { root: 'A', type: 'minor' }

export const CASES = {
  blues:    mk({ id: 'blues_chicago', tempo: 106, chart: 'A7 D7 A7 A7 D7 D7 A7 A7 E7 D7 A7 E7', key: { root: 'A', type: 'major' } }),
  slow:     mk({ id: 'blues_twelve', tempo: 58, chart: 'G7 C7 G7 G7 C7 C7 G7 G7 D7 C7 G7 D7', key: { root: 'G', type: 'major' } }),
  minor:    mk({ id: 'blues_minor', tempo: 78, chart: 'Am7 Dm7 Am7 Am7 Dm7 Dm7 Am7 Am7 F7 E7 Am7 E7', key: Am, shape: 'caged_G' }),
  jazz:     mk({ id: 'jazz_cool', tempo: 126, chart: 'Dm7 G7 Cmaj7 A7 Dm7 G7 Cmaj7 Cmaj7', key: C }),
  bebop:    mk({ id: 'jazz_bebop', tempo: 200, chart: 'Cmaj7 A7 Dm7 G7 Em7 A7 Dm7 G7', key: C, shape: 'caged_E' }),
  autumn:   mk({ id: 'jazz_swing', tempo: 140, chart: 'Am7 D7 Gmaj7 Cmaj7 F#m7b5 B7 Em7 Em7', key: { root: 'E', type: 'minor' } }),
  bossa:    mk({ id: 'latin_bossa', tempo: 130, chart: 'Dm7 G7 Cmaj7 Cmaj7 Fmaj7 E7 Am7 A7', key: C }),
  waltz:    mk({ id: 'jazz_waltz', tempo: 110, beatsPerBar: 3, chart: 'Dm7 G7 Cmaj7 Fmaj7', key: C }),
  rock:     mk({ id: 'rock_classic', tempo: 108, chart: 'D C G D D C G A', key: { root: 'D', type: 'major' } }),
  ballad:   mk({ id: 'rock_power_ballad', tempo: 72, chart: 'G D Em C G D C D', key: { root: 'G', type: 'major' }, shape: 'caged_E' }),
  gallop:   mk({ id: 'rock_gallop', tempo: 152, chart: 'Em Em C D Em G C D', key: { root: 'E', type: 'minor' } }),
  country:  mk({ id: 'country_freight', tempo: 94, chart: 'E E A E B7 A E B7', key: { root: 'E', type: 'major' } }),
  bluegrass: mk({ id: 'country_bluegrass', tempo: 164, chart: 'G C G D G C D D7', key: { root: 'G', type: 'major' } }),
  funk:     mk({ id: 'gen_funk', tempo: 100, chart: 'Em7 Em7 A7 A7', key: { root: 'E', type: 'minor' } }),
  lesson:   mk({ id: 'blues_minor', tempo: 78, chart: 'Am Am G7 G7', key: Am, shape: 'octave_134' }),
  small:    mk({ id: 'rock_power_ballad', tempo: 72, chart: 'Am F C G', key: Am, area: { fretFrom: 5, fretTo: 8, strings: [1, 2, 3] } }),
}
