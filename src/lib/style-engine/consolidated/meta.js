/**
 * Consolidated backing-track styles — picker metadata only.
 * The note data lives in patterns.js and is written to public/styles-native.
 * Reggae reuses the existing hand-written file. Ambient stays procedural.
 */

const C = (root, extensions = []) => ({ root, quality: 'major', extensions })
const m = (root, extensions = []) => ({ root, quality: 'minor', extensions })

const BLUES_12 = [
  C('C', ['7']), C('F', ['7']), C('C', ['7']), C('C', ['7']),
  C('F', ['7']), C('F', ['7']), C('C', ['7']), C('C', ['7']),
  C('G', ['7']), C('F', ['7']), C('C', ['7']), C('G', ['7']),
]

const JAZZ_8 = [
  m('D', ['7']), C('G', ['7']), C('C', ['maj7']), m('A', ['7']),
  m('D', ['7']), C('G', ['7']), C('C', ['maj7']), C('C', ['maj7']),
]

const BOSSA_8 = [
  C('C', ['maj7']), m('A', ['7']), m('D', ['7']), C('G', ['7']),
  C('C', ['maj7']), m('A', ['7']), m('D', ['7']), C('G', ['7']),
]

const POP_8 = [
  C('C'), C('G'), m('A'), C('F'),
  C('C'), C('G'), C('F'), C('G'),
]

const ROCK_4 = [
  C('C'), C('C'), C('F'), C('G'),
]

const COUNTRY_8 = [
  C('C'), C('C'), C('F'), C('C'),
  C('C'), C('C'), C('G'), C('C'),
]

const WALTZ_8 = [
  C('C'), C('F'), C('G'), C('C'),
  C('C'), C('F'), C('G'), C('C'),
]

function defaults(tempo, chords, fallback) {
  return {
    tempo,
    defaultChord: fallback,
    presetBarCount: chords.length,
    preset: chords,
  }
}

/** Rhythm styles that have their own native JSON, in picker order. */
export const RHYTHM_STYLES = [
  { id: 'jazz_cx_ballad', label: 'Jazz Ballad', category: 'jazz', bpm: 72, human: 'jazz', division: 'EIGHTH_SHUFFLE', meter: '4/4', source: 'Maj7' },
  { id: 'jazz_cx_swing', label: 'Medium Swing', category: 'jazz', bpm: 126, human: 'jazz', division: 'EIGHTH_SHUFFLE', meter: '4/4', source: 'Maj7' },
  { id: 'jazz_cx_gypsy', label: 'Gypsy Swing', category: 'jazz', bpm: 200, human: 'jazz', division: 'EIGHTH_SHUFFLE', meter: '4/4', source: 'Maj7' },
  { id: 'jazz_cx_waltz', label: 'Jazz Waltz', category: 'jazz', bpm: 168, human: 'jazz', division: 'EIGHTH_SHUFFLE', meter: '3/4', source: 'Maj7' },

  { id: 'rock_cx_ballad', label: 'Rock Ballad', category: 'rock', bpm: 72, human: 'rock', division: 'BINARY', meter: '4/4', source: 'Maj' },
  { id: 'rock_cx_hard', label: 'Hard Rock', category: 'rock', bpm: 120, human: 'rock', division: 'BINARY', meter: '4/4', source: 'Maj' },
  { id: 'rock_cx_pop', label: 'Pop Rock', category: 'rock', bpm: 104, human: 'rock', division: 'BINARY', meter: '4/4', source: 'Maj' },
  { id: 'rock_cx_funk', label: 'Funk Rock', category: 'rock', bpm: 100, human: 'funk', division: 'BINARY', meter: '4/4', source: 'Maj' },

  { id: 'blues_cx_slow', label: 'Slow Blues', category: 'blues', bpm: 60, human: 'blues', division: 'EIGHTH_TRIPLET', meter: '4/4', source: '7th' },
  { id: 'blues_cx_shuffle', label: 'Blues Shuffle', category: 'blues', bpm: 96, human: 'blues', division: 'EIGHTH_TRIPLET', meter: '4/4', source: '7th' },
  { id: 'blues_cx_fast', label: 'Fast Boogie', category: 'blues', bpm: 144, human: 'blues', division: 'EIGHTH_SHUFFLE', meter: '4/4', source: '7th' },
  { id: 'blues_cx_soul', label: 'Soul Blues', category: 'blues', bpm: 92, human: 'blues', division: 'BINARY', meter: '4/4', source: '7th' },

  { id: 'latin_cx_bossa', label: 'Bossa Nova', category: 'latin', bpm: 132, human: 'bossa', division: 'BINARY', meter: '4/4', source: 'Maj7' },
  { id: 'latin_cx_samba', label: 'Samba', category: 'latin', bpm: 100, human: 'latin', division: 'BINARY', meter: '4/4', source: 'Maj' },
  { id: 'latin_cx_chacha', label: 'Cha-Cha', category: 'latin', bpm: 120, human: 'latin', division: 'BINARY', meter: '4/4', source: 'Maj' },

  { id: 'country_cx_train', label: 'Country Train', category: 'country', bpm: 96, human: 'rock', division: 'BINARY', meter: '4/4', source: 'Maj' },
  { id: 'country_cx_finger', label: 'Fingerpicking', category: 'country', bpm: 70, human: 'rock', division: 'BINARY', meter: '4/4', source: 'Maj' },
  { id: 'country_cx_shuffle', label: 'Country Shuffle', category: 'country', bpm: 120, human: 'rock', division: 'EIGHTH_SHUFFLE', meter: '4/4', source: 'Maj' },
  { id: 'country_cx_waltz', label: 'Country Waltz', category: 'country', bpm: 84, human: 'rock', division: 'EIGHTH_SHUFFLE', meter: '3/4', source: 'Maj' },
]

/** Points at the existing reggae JSON. Not rebuilt. */
export const REGGAE_ALIAS = {
  id: 'reggae_cx',
  label: 'Reggae',
  category: 'latin',
  bpm: 84,
  human: 'reggae',
  path: 'reggae/reggae.json',
}

export const AMBIENT_CONSOLIDATED = [
  { id: 'ambient_cx_strings', label: 'Strings', category: 'ambient', bpm: 72, gm: 48, channel: 3 },
  { id: 'ambient_cx_pad', label: 'Warm Pad', category: 'ambient', bpm: 68, gm: 89, channel: 7 },
  { id: 'ambient_cx_choir', label: 'Choir', category: 'ambient', bpm: 64, gm: 52, channel: 5 },
]

const CATEGORY_ORDER = ['jazz', 'latin', 'blues', 'rock', 'country', 'ambient']

function subtype(style) {
  const entry = {
    id: style.id,
    label: style.label,
    bpm: style.bpm,
    consolidated: true,
  }
  if (style.human) entry.human = style.human
  if (style.category !== 'ambient') {
    entry.sty = style.path
      ? `/styles-native/${style.path}`
      : `/styles-native/consolidated/${style.id}.json`
  }
  return entry
}

export const CONSOLIDATED_CATALOG = CATEGORY_ORDER.map(category => ({
  category,
  subtypes: [
    ...RHYTHM_STYLES.filter(style => style.category === category),
    ...(category === 'latin' ? [REGGAE_ALIAS] : []),
    ...AMBIENT_CONSOLIDATED.filter(style => style.category === category),
  ].map(subtype),
})).filter(cat => cat.subtypes.length > 0)

const AMBIENT_CHORDS = [C('C', ['maj7']), m('A', ['7']), C('F', ['maj7']), C('G', ['7'])]

export const CONSOLIDATED_DEFAULTS = {
  jazz_cx_ballad: defaults(72, JAZZ_8, C('C', ['maj7'])),
  jazz_cx_swing: defaults(126, JAZZ_8, C('C', ['maj7'])),
  jazz_cx_gypsy: defaults(200, JAZZ_8, C('C', ['maj7'])),
  jazz_cx_waltz: defaults(168, WALTZ_8, C('C', ['maj7'])),
  rock_cx_ballad: defaults(72, POP_8, C('C')),
  rock_cx_hard: defaults(120, ROCK_4, C('C')),
  rock_cx_pop: defaults(104, POP_8, C('C')),
  rock_cx_funk: defaults(100, ROCK_4, C('C')),
  blues_cx_slow: defaults(60, BLUES_12, C('C', ['7'])),
  blues_cx_shuffle: defaults(96, BLUES_12, C('C', ['7'])),
  blues_cx_fast: defaults(144, BLUES_12, C('C', ['7'])),
  blues_cx_soul: defaults(92, BLUES_12, C('C', ['7'])),
  latin_cx_bossa: defaults(132, BOSSA_8, C('C', ['maj7'])),
  latin_cx_samba: defaults(100, ROCK_4, C('C')),
  latin_cx_chacha: defaults(120, ROCK_4, C('C')),
  reggae_cx: defaults(84, [C('C'), C('G'), m('A'), C('F')], C('C')),
  country_cx_train: defaults(96, COUNTRY_8, C('C')),
  country_cx_finger: defaults(70, POP_8, C('C')),
  country_cx_shuffle: defaults(120, COUNTRY_8, C('C')),
  country_cx_waltz: defaults(84, WALTZ_8, C('C')),
  ambient_cx_strings: defaults(72, AMBIENT_CHORDS, C('C', ['maj7'])),
  ambient_cx_pad: defaults(68, AMBIENT_CHORDS, C('C', ['maj7'])),
  ambient_cx_choir: defaults(64, AMBIENT_CHORDS, C('C', ['maj7'])),
}
