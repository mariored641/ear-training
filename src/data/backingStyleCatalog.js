// Shared by the picker, lessons, export tools and tests. Saved IDs are resolved
// separately so retired entries can never become new lesson assignments.
import { BAND_STYLES } from '../lib/band/styles.js'

const bandEntries = family => BAND_STYLES.filter(s => s.family === family)
  .map(({ id, label, tempo }) => ({ id, label, bpm: tempo, human: family }))

// Shared by saved songs, progressions and the last player session.
export const JAZZ_REPLACEMENTS = {
  jazz_swing: 'jazz_medium', jazz_cool: 'jazz_medium', jazz_bebop: 'jazz_medium',
  jazz_waltz: 'jazz_trio_waltz', jazz_gypsy: 'jazz_hot_club', jazz_gospel: 'jazz_organ',
  jazz_club: 'jazz_medium', jazz_ballad: 'jazz_brushes', jazz_bigband: 'jazz_medium',
  jazz_bossa: 'latin_bossa',
}

export const GENRE_CATALOG = [
  {
    category: 'jazz',
    label: 'Jazz',
    icon: '🎷',
    subtypes: bandEntries('jazz'),
  },
  {
    category: 'latin',
    label: 'World',
    icon: '🌍',
    subtypes: [
      { id: 'latin_bossa',     label: 'Cool Bossa',      bpm: 168, sty: '/styles/Latin/CoolBossa.S460.sty',        human: 'bossa' },
      { id: 'latin_samba',     label: 'Brazilian Samba', bpm: 96,  sty: '/styles/Latin/BrazilianSamba.sty',        human: 'latin' },
      { id: 'latin_54',        label: 'Five-Four',       bpm: 168, sty: '/styles/Swing&Jazz/Five-Four.S725.prs',   human: 'jazz'  },
      { id: 'latin_fastbossa', label: 'Fast Bossa',      bpm: 175, sty: '/styles/Latin/FastBossa.S629.prs',        human: 'bossa' },
      { id: 'latin_mambo',     label: 'Mambo',           bpm: 104, sty: '/styles/Latin/Mambo.S635.prs',            human: 'latin' },
      { id: 'latin_samba2',    label: 'Samba 3',         bpm: 110, sty: '/styles/Latin/Samba_3.S506.STY',          human: 'latin' },
      { id: 'latin_salsa',     label: 'Salsa 1',         bpm: 92,  sty: '/styles/Latin/Salsa 1.S651.STY',          human: 'latin' },
      { id: 'latin_chacha',    label: 'Organ Cha-Cha',   bpm: 132, sty: '/styles/Latin/OrganChaCha.sty',           human: 'latin' },
      { id: 'reggae',          label: 'Reggae',          bpm: 84,  human: 'reggae' },
    ],
  },
  {
    category: 'blues',
    label: 'Blues',
    icon: '🎸',
    subtypes: bandEntries('blues'),
  },
  {
    category: 'rock',
    label: 'Rock',
    icon: '🤘',
    subtypes: bandEntries('rock'),
  },
  {
    category: 'country',
    label: 'Country',
    icon: '🤠',
    subtypes: bandEntries('country'),
  },
  {
    // Generative styles: no fixed patterns — bass lines, comping, grooves and fills
    // are composed bar by bar (src/lib/gen-engine/). More entries are merged at
    // runtime from /styles-native/gen/index.json.
    category: 'generative',
    label: 'Generative',
    icon: '✨',
    subtypes: [
      { id: 'gen_jazz_swing', label: 'Jazz Swing — Trio',         bpm: 140, generative: true, family: 'jazz'  },
      { id: 'gen_bossa',      label: 'Bossa Nova — Violão',       bpm: 132, generative: true, family: 'latin' },
      { id: 'gen_funk',       label: 'Funk 16th — Tight',         bpm: 100, generative: true, family: 'blues' },
      { id: 'gen_pop_ballad', label: 'Pop Ballad — Piano & Band', bpm: 76,  generative: true, family: 'rock'  },
    ],
  },
  {
    // Template styles: a whole recorded performance (all its parts, fills and
    // sections) replayed over the user's chords (src/lib/template-engine/).
    // More entries are merged at runtime from /styles-native/tpl/index.json.
    category: 'template',
    label: 'From Songs',
    icon: '🎼',
    subtypes: [
      { id: 'tpl_dreamy_d_mixo', label: 'Dreamy Mixolydian Rock', bpm: 89, template: true, family: 'rock' },
      { id: 'tpl_epic_d_minor', label: 'Epic Ballad', bpm: 60, template: true, family: 'rock', showOriginalChords: false },
    ],
  },
  {
    category: 'ambient',
    label: 'Ambient',
    icon: '🌙',
    subtypes: [
      { id: 'ambient_strings',  label: 'Strings',       bpm: 75 },
      { id: 'ambient_pad',      label: 'Warm Pad',       bpm: 70 },
      { id: 'ambient_choir',    label: 'Choir',          bpm: 65 },
      { id: 'ambient_synthstr', label: 'Synth Strings',  bpm: 72 },
    ],
  },
]

export const CATALOG_BY_ID = Object.fromEntries(
  GENRE_CATALOG.flatMap(category => category.subtypes.map(style => [style.id, style]))
)
