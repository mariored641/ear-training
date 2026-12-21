// Shared by the picker, lessons, export tools and tests. Saved IDs are resolved
// separately so retired entries can never become new lesson assignments.
import { BAND_STYLES } from '../lib/band/styles.js'

const bandEntries = family => BAND_STYLES.filter(s => s.family === family)
  .map(({ id, label, tempo }) => ({ id, label, bpm: tempo, human: family }))

export const GENRE_CATALOG = [
  {
    category: 'jazz',
    label: 'Jazz',
    icon: '🎷',
    subtypes: [
      { id: 'jazz_swing',   label: 'Jazz Swing',       bpm: 184, sty: '/styles-appdata/Yamaha/Jazzvocal.s264.sty',        human: 'jazz' },
      { id: 'jazz_cool',    label: 'LA Cool Swing',    bpm: 126, sty: '/styles/Swing&Jazz/LACoolSwing.STY',               human: 'jazz' },
      { id: 'jazz_waltz',   label: 'Jazz Waltz',  bpm: 86, sty: '/styles-appdata/Yamaha/JazzWaltzFast.S499.sty',    human: 'jazz' },
      { id: 'jazz_bebop',   label: 'Bebop',            bpm: 240, sty: '/styles/Swing&Jazz/Bebop.S468.sst',                human: 'jazz' },
      { id: 'jazz_gypsy',   label: 'Gypsy Swing',      bpm: 232, sty: '/styles/Swing&Jazz/GypsySwing.S173.prs',           human: 'jazz' },
      { id: 'jazz_gospel',  label: 'Gospel Swing',     bpm: 110, sty: '/styles/Swing&Jazz/GospelSwing.S046.sst',          human: 'jazz' },
    ],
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
    subtypes: [
      ...bandEntries('country'),
      // Audition only: keep the old IDs resolvable for lessons and saved charts.
      { id: 'country_train',    label: 'Country Train Bt', bpm: 80,  sty: '/styles/Country/CountryTrain Bt.sty',        human: 'rock' },
      { id: 'country_finger',   label: 'Finger Pickin',   bpm: 68,  sty: '/styles/Country/FingerPickin.sty',            human: 'rock' },
      { id: 'country_modern',   label: 'Mod Pickin!',     bpm: 96,  sty: '/styles-appdata/Yamaha/ModPickin!.T151.STY',  human: 'rock' },
      { id: 'country_brothers', label: 'Cntry Brothers',  bpm: 92,  sty: '/styles/Country/CntryBrothers.S624.prs',      human: 'rock' },
      { id: 'country_shuffle',  label: 'Country Shuffle', bpm: 126, sty: '/styles/Country/CountryShuffle.S477.bcs',     human: 'rock' },
      { id: 'country_modpop',   label: 'Mod Cntry Pop',   bpm: 68,  sty: '/styles/Country/ModCntryPop.S096.prs',        human: 'rock' },
      { id: 'country_waltz',    label: 'Swing Waltz',     bpm: 74,  sty: '/styles/Country/SwingWaltz.S714.prs',           human: 'rock' },
      { id: 'country_ballad',   label: 'Pop Ballad',      bpm: 77,  sty: '/styles/Country/PopBallad.S540.prs',            human: 'rock' },
      { id: 'country_90sgpop',  label: "90's Guitar Pop", bpm: 100, sty: "/styles/Country/90'sGuitarPop.S080.prs",        human: 'rock' },
      { id: 'country_folkball', label: 'Folk Ballad',     bpm: 71,  sty: '/styles/Country/Folkball.S702.sty',             human: 'rock' },
    ],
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
