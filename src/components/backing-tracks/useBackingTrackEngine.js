import { validProgression, progressionBarCount } from '../../utils/backingState.js';
import { chordSpans } from '../../lib/arpeggioLookahead.js';
/**
 * useBackingTrackEngine.js
 * Central state + audio hook for BackingPlayer — powered by BackingTrackEngine
 * (SoundFont + Yamaha .sty + ChordEngine + Humanizer)
 *
 * Drop-in replacement for the old useBackingTrack.js (Tone.js samplers).
 * Returns the same API, plus: currentChordSymbol, currentBeat, beatsPerBar, sfStatus, sfMsg
 */

import { useState, useRef, useCallback, useEffect } from 'react'
import { BackingTrackEngine }  from '../../lib/style-engine/BackingTrackEngine'
import { loadStyleById, loadGenIndex, isGenerativeId, loadTemplateIndex, isTemplateId } from '../../lib/style-engine/StyleLoader'
import { genStyleChannels }    from '../../lib/gen-engine/schema.js'
import { BAND_STYLES } from '../../lib/band/styles.js'
import { hasTrackMix, templateChannels } from '../../lib/template-engine/schema.js'
import { PRESETS as HUMAN_PRESETS } from '../../lib/style-engine/Humanizer'
import { parseChordSymbol, PITCH_NAMES, NOTE_PITCHES } from '../../lib/style-engine/YamChordMap'
import { getChordData }        from '../../lib/style-engine/YamChordMap'
import { templatePresetsByChannel, usesMsBasicGuitars } from '../../lib/template-engine/templatePresets.js'
import * as SFP                from '../../lib/soundfont/SoundFontPlayer'
import { getDefaultLibrary } from '../../lib/soundfont/SoundFontRegistry'
import { getInstrumentMap, registerGenreInstruments } from '../../constants/genreInstrumentMap'
import i18n                    from '../../i18n'
import { readLastState, useRemember, hasLastState } from '../../utils/lastState'
import { oldChordToSymbol }   from '../../utils/chordSymbol.js'

// ─── Genre Catalog ─────────────────────────────────────────────────────────────
// loadStyleById resolves composed bands and native JSON. Ambient runs separately.

/**
 * Styles removed in the 2026-12 curation (dropped, or merged into another style) →
 * the style that replaces them. Used to restore saved state. See docs/style-curation.md.
 */
export const REMOVED_STYLE_ALIASES = {
  jazz_club: 'jazz_cool',
  jazz_ballad: 'rock_16beat2',
  jazz_bigband: 'jazz_swing',
  blues_gospel: 'jazz_gospel',
  blues_simple: 'blues_kool',
  blues_koolfunk: 'blues_funk',
  blues_soul: 'blues_kool',
  blues_shuffle: 'blues_slow',
  blues_16beat: 'blues_slow',
  rock_funkpop: 'rock_brit',
  pop_retro: 'pop_uk',
  pop_80s: 'pop_uk',
  pop_hiphop: 'pop_uk'
}

// These IDs still belong to saved progressions and course videos, outside the picker.
const LEGACY_STYLES = [
  { id: 'blues_kool',    label: 'Soul Shuffle',   bpm: 94,  sty: '/styles/R&B/KoolShuffle.STY',                  human: 'blues' },
  { id: 'blues_slow',    label: 'Slow Blues',     bpm: 60,  sty: '/styles/R&B/SlowBlues.S594.sst',               human: 'blues' },
  { id: 'blues_funk',    label: 'Jazz Funk',      bpm: 120, sty: '/styles/R&B/JazzFunk.STY',                     human: 'blues' },
  { id: 'blues_rock60s',   label: "60's Rock & Roll", bpm: 132, sty: "/styles/R&B/60'sRock&Roll.S605.prs",       human: 'blues' },
  { id: 'rock_standard', label: 'Standard Rock',  bpm: 135, sty: '/styles-appdata/Yamaha/StandardRock.STY',   human: 'rock' },
  { id: 'rock_pop',      label: 'Pop Rock',      bpm: 94,  sty: '/styles/Pop&Rock/PopRock.STY',              human: 'rock' },
  { id: 'rock_power',    label: 'Power Rock',    bpm: 112, sty: '/styles/Pop&Rock/PowerRock.STY',            human: 'rock' },
  { id: 'rock_brit',     label: 'Brit Pop Rock',   bpm: 104, sty: '/styles/Pop&Rock/BritRockPop7.T310.prs',    human: 'rock' },
  { id: 'rock_16beat2',  label: '16 Beat Ballad', bpm: 72, sty: '/styles/Pop&Rock/16BeatBallad2.S014.prs',   human: 'rock' },
  { id: 'pop_chart',     label: 'Chart Pop',     bpm: 92,  sty: '/styles/Dance/ChartPop.S321.prs',           human: 'rock' },
  { id: 'pop_uk',        label: 'UK Pop',        bpm: 116, sty: '/styles/Dance/UKPop.S583.prs',              human: 'rock' },
]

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

// ─── Flat maps built from catalog ─────────────────────────────────────────────

const GENRE_STYLES = {}
const GENRE_HUMAN  = {}
export const GENRE_BPM = {}
for (const cat of [...GENRE_CATALOG, { subtypes: LEGACY_STYLES }]) {
  for (const sub of cat.subtypes) {
    GENRE_STYLES[sub.id] = sub.sty
    GENRE_HUMAN[sub.id]  = sub.human
    GENRE_BPM[sub.id]    = sub.bpm
  }
}

// ─── Ambient mode — GM patch map ──────────────────────────────────────────────
// Maps ambient genre id → { gm: GM program, channel: MIDI channel }
// Channels match those used by the reactive exercise to avoid conflicts.

const AMBIENT_GENRE_MAP = {
  ambient_strings:  { gm: 48, channel: 3 },  // Strings
  ambient_pad:      { gm: 89, channel: 7 },  // Warm Pad
  ambient_choir:    { gm: 52, channel: 5 },  // Choir Aahs
  ambient_synthstr: { gm: 50, channel: 6 },  // Synth Strings 1
}

export function isAmbientGenre(id) {
  return id != null && id in AMBIENT_GENRE_MAP
}

/** Generative styles are composed bar by bar and understand song sections. */
export function isGenerativeGenre(id) {
  return isGenerativeId(id)
}

// ─── SoundFont presets per genre ──────────────────────────────────────────────
// Sounds are streamed per instrument ("packs"), so before playing we load only
// the presets this genre's style actually uses.
//
// MIDI channel ← accType (mirrors BackingTrackEngine.ACCTYPE_TO_CHANNEL)
const ACCTYPE_TO_CHANNEL = {
  RHYTHM: 9, SUBRHYTHM: 9, BASS: 1, CHORD1: 0, CHORD2: 2, PAD: 3, PHRASE1: 4, PHRASE2: 4,
}
const DRUM_CHANNEL = 9

/**
 * GM program per melodic channel for a genre. Channels without a genre
 * override keep the SoundFontPlayer defaults: Grand Piano / Finger Bass /
 * Jazz Guitar / Strings, and Grand Piano on the PHRASE channel (4), which the
 * styles never program-change.
 */
export function channelProgramsForGenre(genreId) {
  const map = getInstrumentMap(genreId)
  return {
    0: map?.piano?.program  ?? 0,
    1: map?.bass?.program   ?? 33,
    2: map?.guitar?.program ?? 26,
    3: map?.pad?.program    ?? 48,
    4: map?.melody?.program ?? 0,
  }
}

/** Set of MIDI channels that have notes anywhere in the style (null = unknown → all) */
export function usedChannelsOfStyle(style) {
  if (hasTrackMix(style)) return new Set(templateChannels(style))
  if (style?.kind === 'generative') return new Set(genStyleChannels(style))
  if (!style?.parts) return null
  const used = new Set()
  for (const part of Object.values(style.parts)) {
    for (const ch of Object.values(part?.channels ?? {})) {
      const channel = ACCTYPE_TO_CHANNEL[ch?.ctab?.accType]
      if (channel !== undefined && ch.notes?.length) used.add(channel)
    }
  }
  return used
}

// ─── MS Basic guitars (tpl_dreamy_d_mixo) ───────────────────────────────────────
// That template plays its guitars from the MS Basic packs in bank 1 (see
// lib/template-engine/templatePresets.js). They need the SF3 pack library; if they cannot be
// loaded (old manifest, download failure) the style falls back to the bank-0 JJazzLab map.
const msBasicFailed = new Set()   // style ids that fell back to bank 0 this session

/** Should this template style use its MS Basic packs right now? */
function msBasicActive(style) {
  if (!usesMsBasicGuitars(style) || msBasicFailed.has(style.id)) return false
  return (SFP.getCurrentLibrary() ?? getDefaultLibrary()).id === 'jjazzlab'
}

function templateSounds(style) {
  return (SFP.getCurrentLibrary() ?? getDefaultLibrary()).id === 'custom-v1'
    ? templatePresetsByChannel(style, true, 0)
    : templatePresetsByChannel(style, msBasicActive(style))
}

/**
 * Presets ({ bank, program }) to load before playing `genreId`.
 * @param {string} genreId
 * @param {object} [style]  the loaded style — narrows the list to used channels
 */
export function presetsForGenre(genreId, style) {
  if (isAmbientGenre(genreId)) return [{ bank: 0, program: AMBIENT_GENRE_MAP[genreId].gm }]
  if (hasTrackMix(style)) {
    const byChannel = templateSounds(style)
    const unique = new Map(Object.values(byChannel).map(p => [`${p.bank}:${p.program}`, p]))
    return [SFP.DRUM_KIT, ...unique.values()]
  }
  const used = usedChannelsOfStyle(style)
  const presets = []
  if (!used || used.has(DRUM_CHANNEL)) presets.push(SFP.DRUM_KIT)
  for (const [channel, program] of Object.entries(channelProgramsForGenre(genreId))) {
    if (!used || used.has(Number(channel))) presets.push({ bank: 0, program })
  }
  return presets
}

// ─── 12-bar blues preset (shared across blues sub-styles) ─────────────────────

const BLUES_PRESET_12 = [
  { root: 'C', quality: 'major', extensions: ['7'] },
  { root: 'F', quality: 'major', extensions: ['7'] },
  { root: 'C', quality: 'major', extensions: ['7'] },
  { root: 'C', quality: 'major', extensions: ['7'] },
  { root: 'F', quality: 'major', extensions: ['7'] },
  { root: 'F', quality: 'major', extensions: ['7'] },
  { root: 'C', quality: 'major', extensions: ['7'] },
  { root: 'C', quality: 'major', extensions: ['7'] },
  { root: 'G', quality: 'major', extensions: ['7'] },
  { root: 'F', quality: 'major', extensions: ['7'] },
  { root: 'C', quality: 'major', extensions: ['7'] },
  { root: 'G', quality: 'major', extensions: ['7'] },
]

// ─── Genre defaults ────────────────────────────────────────────────────────────

export const GENRE_DEFAULTS = {
  // ── Jazz ──
  jazz_swing: {
    tempo: 184,
    defaultChord: { root: 'C', quality: 'major', extensions: ['maj7'] },
    presetBarCount: 8,
    preset: [
      { root: 'D', quality: 'minor', extensions: ['7'] },
      { root: 'G', quality: 'major', extensions: ['7'] },
      { root: 'C', quality: 'major', extensions: ['maj7'] },
      { root: 'A', quality: 'minor', extensions: ['7'] },
      { root: 'D', quality: 'minor', extensions: ['7'] },
      { root: 'G', quality: 'major', extensions: ['7'] },
      { root: 'C', quality: 'major', extensions: ['maj7'] },
      { root: 'C', quality: 'major', extensions: ['maj7'] },
    ],
  },
  jazz_cool: {
    tempo: 126,
    defaultChord: { root: 'C', quality: 'major', extensions: ['maj7'] },
    presetBarCount: 8,
    preset: [
      { root: 'D', quality: 'minor', extensions: ['7'] },
      { root: 'G', quality: 'major', extensions: ['7'] },
      { root: 'C', quality: 'major', extensions: ['maj7'] },
      { root: 'A', quality: 'minor', extensions: ['7'] },
      { root: 'D', quality: 'minor', extensions: ['7'] },
      { root: 'G', quality: 'major', extensions: ['7'] },
      { root: 'C', quality: 'major', extensions: ['maj7'] },
      { root: 'C', quality: 'major', extensions: ['maj7'] },
    ],
  },
  jazz_waltz: {
    tempo: 86,
    defaultChord: { root: 'C', quality: 'major', extensions: ['maj7'] },
    presetBarCount: 6,
    preset: [
      { root: 'C', quality: 'major', extensions: ['maj7'] },
      { root: 'E', quality: 'minor', extensions: ['7'] },
      { root: 'A', quality: 'minor', extensions: ['7'] },
      { root: 'D', quality: 'minor', extensions: ['7'] },
      { root: 'G', quality: 'major', extensions: ['7'] },
      { root: 'C', quality: 'major', extensions: ['maj7'] },
    ],
  },

  jazz_bebop: {
    tempo: 240,
    defaultChord: { root: 'C', quality: 'major', extensions: ['maj7'] },
    presetBarCount: 8,
    preset: [
      { root: 'D', quality: 'minor',  extensions: ['7'] },
      { root: 'G', quality: 'major',  extensions: ['7'] },
      { root: 'C', quality: 'major',  extensions: ['maj7'] },
      { root: 'A', quality: 'major',  extensions: ['7'] },
      { root: 'D', quality: 'minor',  extensions: ['7'] },
      { root: 'G', quality: 'major',  extensions: ['7'] },
      { root: 'C', quality: 'major',  extensions: ['maj7'] },
      { root: 'C', quality: 'major',  extensions: ['maj7'] },
    ],
  },
  jazz_gypsy: {
    tempo: 232,
    defaultChord: { root: 'D', quality: 'minor', extensions: [] },
    presetBarCount: 8,
    preset: [
      { root: 'D', quality: 'minor', extensions: [] },
      { root: 'D', quality: 'minor', extensions: [] },
      { root: 'A', quality: 'major', extensions: ['7'] },
      { root: 'A', quality: 'major', extensions: ['7'] },
      { root: 'D', quality: 'minor', extensions: [] },
      { root: 'D', quality: 'minor', extensions: [] },
      { root: 'A', quality: 'major', extensions: ['7'] },
      { root: 'D', quality: 'minor', extensions: [] },
    ],
  },
  jazz_gospel: {
    tempo: 110,
    defaultChord: { root: 'C', quality: 'major', extensions: [] },
    presetBarCount: 8,
    preset: [
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: ['7'] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'F', quality: 'minor', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: ['7'] },
    ],
  },

  // ── Latin ──
  latin_bossa: {
    tempo: 168,
    defaultChord: { root: 'C', quality: 'major', extensions: ['maj7'] },
    presetBarCount: 8,
    preset: [
      { root: 'C', quality: 'major', extensions: ['maj7'] },
      { root: 'A', quality: 'minor', extensions: ['7'] },
      { root: 'D', quality: 'minor', extensions: ['7'] },
      { root: 'G', quality: 'major', extensions: ['7'] },
      { root: 'C', quality: 'major', extensions: ['maj7'] },
      { root: 'A', quality: 'minor', extensions: ['7'] },
      { root: 'D', quality: 'minor', extensions: ['7'] },
      { root: 'G', quality: 'major', extensions: ['7'] },
    ],
  },
  latin_samba: {
    tempo: 96,
    defaultChord: { root: 'C', quality: 'major', extensions: [] },
    presetBarCount: 8,
    preset: [
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: ['7'] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: ['7'] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
    ],
  },
  latin_54: {
    tempo: 168,
    defaultChord: { root: 'D', quality: 'minor', extensions: [] },
    presetBarCount: 4,
    preset: [
      { root: 'D', quality: 'minor', extensions: ['7'] },
      { root: 'D', quality: 'minor', extensions: ['7'] },
      { root: 'A', quality: 'major', extensions: ['7'] },
      { root: 'D', quality: 'minor', extensions: ['7'] },
    ],
  },
  latin_fastbossa: {
    tempo: 175,
    defaultChord: { root: 'C', quality: 'major', extensions: ['maj7'] },
    presetBarCount: 8,
    preset: [
      { root: 'C', quality: 'major', extensions: ['maj7'] },
      { root: 'A', quality: 'minor', extensions: ['7'] },
      { root: 'D', quality: 'minor', extensions: ['7'] },
      { root: 'G', quality: 'major', extensions: ['7'] },
      { root: 'C', quality: 'major', extensions: ['maj7'] },
      { root: 'A', quality: 'minor', extensions: ['7'] },
      { root: 'D', quality: 'minor', extensions: ['7'] },
      { root: 'G', quality: 'major', extensions: ['7'] },
    ],
  },
  latin_mambo: {
    tempo: 104,
    defaultChord: { root: 'C', quality: 'minor', extensions: [] },
    presetBarCount: 8,
    preset: [
      { root: 'C', quality: 'minor', extensions: [] },
      { root: 'C', quality: 'minor', extensions: [] },
      { root: 'F', quality: 'minor', extensions: [] },
      { root: 'G', quality: 'major', extensions: ['7'] },
      { root: 'C', quality: 'minor', extensions: [] },
      { root: 'C', quality: 'minor', extensions: [] },
      { root: 'F', quality: 'minor', extensions: [] },
      { root: 'G', quality: 'major', extensions: ['7'] },
    ],
  },
  latin_samba2: {
    tempo: 110,
    defaultChord: { root: 'C', quality: 'major', extensions: [] },
    presetBarCount: 8,
    preset: [
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: ['7'] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: ['7'] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
    ],
  },
  latin_salsa: {
    tempo: 92,
    defaultChord: { root: 'C', quality: 'minor', extensions: [] },
    presetBarCount: 8,
    preset: [
      { root: 'C', quality: 'minor', extensions: [] },
      { root: 'C', quality: 'minor', extensions: [] },
      { root: 'G', quality: 'major', extensions: ['7'] },
      { root: 'G', quality: 'major', extensions: ['7'] },
      { root: 'C', quality: 'minor', extensions: [] },
      { root: 'C', quality: 'minor', extensions: [] },
      { root: 'G', quality: 'major', extensions: ['7'] },
      { root: 'C', quality: 'minor', extensions: [] },
    ],
  },
  latin_chacha: {
    tempo: 132,
    defaultChord: { root: 'C', quality: 'minor', extensions: [] },
    presetBarCount: 4,
    preset: [
      { root: 'C', quality: 'minor', extensions: [] },
      { root: 'G', quality: 'major', extensions: ['7'] },
      { root: 'C', quality: 'minor', extensions: [] },
      { root: 'G', quality: 'major', extensions: ['7'] },
    ],
  },

  // ── Blues ──
  blues_kool: {
    tempo: 94,
    defaultChord: { root: 'C', quality: 'major', extensions: ['7'] },
    presetBarCount: 12,
    preset: BLUES_PRESET_12,
  },
  blues_slow: {
    tempo: 60,
    defaultChord: { root: 'C', quality: 'major', extensions: ['7'] },
    presetBarCount: 12,
    preset: BLUES_PRESET_12,
  },
  blues_funk: {
    tempo: 120,
    defaultChord: { root: 'C', quality: 'major', extensions: ['7'] },
    presetBarCount: 12,
    preset: BLUES_PRESET_12,
  },
  blues_rock60s: {
    tempo: 132,
    defaultChord: { root: 'C', quality: 'major', extensions: ['7'] },
    presetBarCount: 12,
    preset: BLUES_PRESET_12,
  },

  // ── Rock ──
  rock_standard: {
    tempo: 135,
    defaultChord: { root: 'C', quality: 'major', extensions: [] },
    presetBarCount: 8,
    preset: [
      { root: 'C',  quality: 'major', extensions: [] },
      { root: 'C',  quality: 'major', extensions: [] },
      { root: 'F',  quality: 'major', extensions: [] },
      { root: 'F',  quality: 'major', extensions: [] },
      { root: 'G',  quality: 'major', extensions: [] },
      { root: 'F',  quality: 'major', extensions: [] },
      { root: 'C',  quality: 'major', extensions: [] },
      { root: 'G',  quality: 'major', extensions: [] },
    ],
  },
  rock_pop: {
    tempo: 94,
    defaultChord: { root: 'C', quality: 'major', extensions: [] },
    presetBarCount: 8,
    preset: [
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'A', quality: 'minor', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'A', quality: 'minor', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: [] },
    ],
  },
  rock_power: {
    tempo: 112,
    defaultChord: { root: 'C', quality: 'major', extensions: [] },
    presetBarCount: 8,
    preset: [
      { root: 'C',  quality: 'major', extensions: [] },
      { root: 'Bb', quality: 'major', extensions: [] },
      { root: 'F',  quality: 'major', extensions: [] },
      { root: 'C',  quality: 'major', extensions: [] },
      { root: 'C',  quality: 'major', extensions: [] },
      { root: 'Bb', quality: 'major', extensions: [] },
      { root: 'F',  quality: 'major', extensions: [] },
      { root: 'G',  quality: 'major', extensions: [] },
    ],
  },
  rock_brit: {
    tempo: 104,
    defaultChord: { root: 'C', quality: 'major', extensions: [] },
    presetBarCount: 8,
    preset: [
      { root: 'C',  quality: 'major', extensions: [] },
      { root: 'Bb', quality: 'major', extensions: [] },
      { root: 'F',  quality: 'major', extensions: [] },
      { root: 'C',  quality: 'major', extensions: [] },
      { root: 'C',  quality: 'major', extensions: [] },
      { root: 'Bb', quality: 'major', extensions: [] },
      { root: 'F',  quality: 'major', extensions: [] },
      { root: 'C',  quality: 'major', extensions: [] },
    ],
  },
  rock_16beat2: {
    tempo: 72,
    defaultChord: { root: 'C', quality: 'major', extensions: [] },
    presetBarCount: 8,
    preset: [
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'A', quality: 'minor', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'A', quality: 'minor', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: [] },
    ],
  },
  pop_chart: {
    tempo: 92,
    defaultChord: { root: 'C', quality: 'major', extensions: [] },
    presetBarCount: 4,
    preset: [
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'A', quality: 'minor', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: [] },
    ],
  },
  pop_uk: {
    tempo: 116,
    defaultChord: { root: 'C', quality: 'major', extensions: [] },
    presetBarCount: 4,
    preset: [
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'A', quality: 'minor', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: [] },
    ],
  },

  // ── Country ── (presets in C Major)
  country_train: {
    tempo: 80,
    defaultChord: { root: 'C', quality: 'major', extensions: [] },
    presetBarCount: 8,
    preset: [
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
    ],
  },
  country_finger: {
    tempo: 68,
    defaultChord: { root: 'C', quality: 'major', extensions: [] },
    presetBarCount: 8,
    preset: [
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
    ],
  },
  country_modern: {
    tempo: 96,
    defaultChord: { root: 'C', quality: 'major', extensions: [] },
    presetBarCount: 8,
    preset: [
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'A', quality: 'minor', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'A', quality: 'minor', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: [] },
    ],
  },
  country_brothers: {
    tempo: 92,
    defaultChord: { root: 'C', quality: 'major', extensions: [] },
    presetBarCount: 8,
    preset: [
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: ['7'] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
    ],
  },
  country_shuffle: {
    tempo: 126,
    defaultChord: { root: 'C', quality: 'major', extensions: [] },
    presetBarCount: 8,
    preset: [
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: ['7'] },
      { root: 'C', quality: 'major', extensions: [] },
    ],
  },
  country_modpop: {
    tempo: 68,
    defaultChord: { root: 'C', quality: 'major', extensions: [] },
    presetBarCount: 4,
    preset: [
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'A', quality: 'minor', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: [] },
    ],
  },
  country_waltz: {
    tempo: 74,
    defaultChord: { root: 'C', quality: 'major', extensions: [] },
    presetBarCount: 6,
    preset: [
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'E', quality: 'minor', extensions: [] },
      { root: 'A', quality: 'minor', extensions: [] },
      { root: 'D', quality: 'minor', extensions: [] },
      { root: 'G', quality: 'major', extensions: ['7'] },
      { root: 'C', quality: 'major', extensions: [] },
    ],
  },
  country_ballad: {
    tempo: 77,
    defaultChord: { root: 'C', quality: 'major', extensions: [] },
    presetBarCount: 4,
    preset: [
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'A', quality: 'minor', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: [] },
    ],
  },
  country_90sgpop: {
    tempo: 100,
    defaultChord: { root: 'C', quality: 'major', extensions: [] },
    presetBarCount: 8,
    preset: [
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: [] },
      { root: 'A', quality: 'minor', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: [] },
      { root: 'A', quality: 'minor', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
    ],
  },
  country_folkball: {
    tempo: 71,
    defaultChord: { root: 'C', quality: 'major', extensions: [] },
    presetBarCount: 8,
    preset: [
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'A', quality: 'minor', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: [] },
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'A', quality: 'minor', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: [] },
    ],
  },

  // ── Reggae — one chord per bar so the four mains are easy to hear ──
  reggae: {
    tempo: 84,
    defaultChord: { root: 'C', quality: 'major', extensions: [] },
    presetBarCount: 4,
    preset: [
      { root: 'C', quality: 'major', extensions: [] },
      { root: 'G', quality: 'major', extensions: [] },
      { root: 'A', quality: 'minor', extensions: [] },
      { root: 'F', quality: 'major', extensions: [] },
    ],
  },

  // ── Ambient ──
  ambient_strings: {
    tempo: 75,
    defaultChord: { root: 'C', quality: 'major', extensions: ['maj7'] },
    presetBarCount: 4,
    preset: [
      { root: 'C', quality: 'major', extensions: ['maj7'] },
      { root: 'A', quality: 'minor', extensions: ['7']    },
      { root: 'F', quality: 'major', extensions: ['maj7'] },
      { root: 'G', quality: 'major', extensions: ['7']    },
    ],
  },
  ambient_pad: {
    tempo: 70,
    defaultChord: { root: 'C', quality: 'major', extensions: ['maj7'] },
    presetBarCount: 4,
    preset: [
      { root: 'C', quality: 'major', extensions: ['maj7'] },
      { root: 'A', quality: 'minor', extensions: ['7']    },
      { root: 'F', quality: 'major', extensions: ['maj7'] },
      { root: 'G', quality: 'major', extensions: ['7']    },
    ],
  },
  ambient_choir: {
    tempo: 65,
    defaultChord: { root: 'C', quality: 'major', extensions: ['maj7'] },
    presetBarCount: 4,
    preset: [
      { root: 'C', quality: 'major', extensions: ['maj7'] },
      { root: 'A', quality: 'minor', extensions: ['7']    },
      { root: 'F', quality: 'major', extensions: ['maj7'] },
      { root: 'G', quality: 'major', extensions: ['7']    },
    ],
  },
  ambient_synthstr: {
    tempo: 72,
    defaultChord: { root: 'C', quality: 'major', extensions: ['maj7'] },
    presetBarCount: 4,
    preset: [
      { root: 'C', quality: 'major', extensions: ['maj7'] },
      { root: 'A', quality: 'minor', extensions: ['7']    },
      { root: 'F', quality: 'major', extensions: ['maj7'] },
      { root: 'G', quality: 'major', extensions: ['7']    },
    ],
  },
}

// ─── chordDisplayName (replaces lib/backing-tracks/chords.js dependency) ─────

const QUALITY_SYMBOL = { major: '', minor: 'm', diminished: 'dim', augmented: 'aug', halfDim: 'ø', sus2: 'sus2', sus4: 'sus4' }

export function chordDisplayName(chord) {
  const exts = (chord.extensions || []).join('')
  const name = `${chord.root}${QUALITY_SYMBOL[chord.quality] || ''}${exts}`
  return chord.bassNote ? `${name}/${chord.bassNote}` : name
}

/**
 * Convert an ASCII chord symbol to its prettified Unicode form for DISPLAY ONLY.
 * Do not pass the result back through parseChordSymbol() — it expects ASCII.
 *
 *   "Bb"   → "B♭"
 *   "F#m7" → "F♯m7"
 *   "C7b9" → "C7♭9"
 */
export function prettifyChord(name) {
  if (!name) return name
  return String(name)
    .replace(/b/g, '♭')   // U+266D MUSIC FLAT SIGN
    .replace(/#/g, '♯')   // U+266F MUSIC SHARP SIGN
}

// ─── Key Transpose Utilities ──────────────────────────────────────────────────

const SHARP_NOTE_NAMES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B']
const FLAT_NOTE_NAMES  = ['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B']

const FLAT_MAJOR_KEYS  = new Set(['F','Bb','Eb','Ab','Db','Gb'])
const SHARP_MAJOR_KEYS = new Set(['G','D','A','E','B','F#'])
const FLAT_MINOR_KEYS  = new Set(['D','G','C','F','Bb','Eb'])
const SHARP_MINOR_KEYS = new Set(['E','B','F#','C#','G#','D#'])

function noteNamesForKey(root, type) {
  if (type === 'major') {
    if (FLAT_MAJOR_KEYS.has(root))  return FLAT_NOTE_NAMES
    if (SHARP_MAJOR_KEYS.has(root)) return SHARP_NOTE_NAMES
  } else {
    if (FLAT_MINOR_KEYS.has(root))  return FLAT_NOTE_NAMES
    if (SHARP_MINOR_KEYS.has(root)) return SHARP_NOTE_NAMES
  }
  return FLAT_NOTE_NAMES // C major / A minor — neutral, use flats for accidentals
}

function transposeNoteName(noteName, semitones, names) {
  const pitch = NOTE_PITCHES[noteName]
  if (pitch === undefined) return noteName
  return names[((pitch + semitones) % 12 + 12) % 12]
}

export function transposeChordProgression(chords, semitones, targetRoot, targetType) {
  if (semitones === 0) return chords.map(c => ({ ...c, extensions: [...(c.extensions || [])] }))
  const names = noteNamesForKey(targetRoot, targetType)
  return chords.map(chord => {
    const newRoot = transposeNoteName(chord.root, semitones, names)
    const result  = { ...chord, root: newRoot, extensions: [...(chord.extensions || [])] }
    if (chord.bassNote) result.bassNote = transposeNoteName(chord.bassNote, semitones, names)
    return result
  })
}


// ─── Generative styles: defaults + runtime catalog ────────────────────────────
// A generative style borrows its default chords/preset from the family it belongs to.

const GEN_DEFAULTS_FROM = { jazz: 'jazz_swing', latin: 'latin_bossa', blues: 'blues_funk', rock: 'rock_pop', country: 'country_train' }

function ensureGenDefaults(id, family, tempo) {
  if (GENRE_DEFAULTS[id]) return
  const base = GENRE_DEFAULTS[GEN_DEFAULTS_FROM[family] ?? 'jazz_swing'] ?? GENRE_DEFAULTS.jazz_swing
  GENRE_DEFAULTS[id] = { ...base, tempo: tempo ?? base.tempo }
}
for (const sub of GENRE_CATALOG.find(c => c.category === 'generative').subtypes) {
  ensureGenDefaults(sub.id, sub.family, sub.bpm)
}

// ─── Template styles: defaults + runtime catalog ──────────────────────────────
// The preset of a template style is the chart it was built from, so "Preset"
// (in the key of its home chord) plays the source performance note for note.

const SYMBOL_SUFFIXES = [
  ['maj9', 'major', ['maj7', '9']], ['maj7', 'major', ['maj7']], ['add9', 'major', ['add9']],
  ['m7b5', 'halfDim', []], ['dim7', 'diminished', ['7']], ['dim', 'diminished', []], ['aug', 'augmented', []],
  ['m9', 'minor', ['7', '9']], ['m11', 'minor', ['7', '11']], ['m7', 'minor', ['7']], ['madd9', 'minor', ['add9']], ['m', 'minor', []],
  ['7sus4', 'sus4', ['7']], ['sus4', 'sus4', []], ['sus2', 'sus2', []],
  ['13', 'major', ['7', '13']], ['9', 'major', ['7', '9']], ['7#9', 'major', ['7', '#9']], ['7b9', 'major', ['7', 'b9']], ['7', 'major', ['7']], ['', 'major', []],
]

/** 'Am9' → { root: 'A', quality: 'minor', extensions: ['7', '9'] } (slash basses are dropped). */
export function symbolToChordObject(symbol) {
  const m = String(symbol).match(/^([A-G][b#]?)([^/]*)/)
  if (!m) return { root: 'C', quality: 'major', extensions: [] }
  const hit = SYMBOL_SUFFIXES.find(([suf]) => suf === m[2]) ?? SYMBOL_SUFFIXES[SYMBOL_SUFFIXES.length - 1]
  return { root: m[1], quality: hit[1], extensions: [...hit[2]] }
}

/** GENRE_DEFAULTS entry for a template: its own chart, moved so its first chord is C. */
function ensureTemplateDefaults(id, { chart, tempo, family } = {}) {
  if (!Array.isArray(chart) || !chart.length) {
    if (!GENRE_DEFAULTS[id]) ensureGenDefaults(id, family ?? 'rock', tempo)
    return
  }
  const bpb = 4
  const chords = chart.map(c => {
    const o = symbolToChordObject(c.symbol)
    return c.beats && c.beats !== bpb ? { ...o, beats: c.beats } : o
  })
  const home = NOTE_PITCHES[chords[0].root] ?? 0
  const inC = transposeChordProgression(chords, (12 - home) % 12, 'C', 'major')
  const bars = Math.round(chart.reduce((n, c) => n + (c.beats ?? bpb), 0) / bpb)
  GENRE_DEFAULTS[id] = {
    tempo: tempo ?? GENRE_DEFAULTS[id]?.tempo ?? 100,
    defaultChord: { ...inC[0], extensions: [...inC[0].extensions] },
    presetBarCount: bars,
    preset: inC,
  }
}

/**
 * The chart a template was built from, as a lesson-style preset in its own key:
 * loading it and pressing Play gives the source performance note for note.
 */
export function templateOriginalPreset(genreId, style) {
  if (!hasTrackMix(style) || !Array.isArray(style.chart)) return null
  const chords = style.chart.map(c => {
    const o = symbolToChordObject(c.symbol)
    return c.beats && c.beats !== 4 ? { ...o, beats: c.beats } : o
  })
  return { genre: genreId, chords, tempo: style.tempo, key: { root: chords[0].root, type: chords[0].quality === 'minor' ? 'minor' : 'major' } }
}

for (const style of BAND_STYLES) ensureTemplateDefaults(style.id, style)

function mergeTemplateCatalog(entries) {
  const cat = GENRE_CATALOG.find(c => c.category === 'template')
  let added = false
  for (const e of entries ?? []) {
    if (!e?.id) continue
    ensureTemplateDefaults(e.id, e)
    if (cat.subtypes.some(s => s.id === e.id)) continue
    cat.subtypes.push({ id: e.id, label: e.label ?? e.id, bpm: e.tempo, template: true, family: e.family })
    GENRE_STYLES[e.id] = undefined
    GENRE_BPM[e.id] = e.tempo
    added = true
  }
  return added
}
for (const sub of GENRE_CATALOG.find(c => c.category === 'template').subtypes) {
  ensureTemplateDefaults(sub.id, { tempo: sub.bpm, family: sub.family })
}

/** Add styles listed in gen/index.json that the static catalog does not know yet. Returns true if anything was added. */
function mergeGenerativeCatalog(entries) {
  const cat = GENRE_CATALOG.find(c => c.category === 'generative')
  let added = false
  for (const e of entries ?? []) {
    if (!e?.id || cat.subtypes.some(s => s.id === e.id)) continue
    cat.subtypes.push({ id: e.id, label: e.label ?? e.id, bpm: e.tempo, generative: true, family: e.family })
    GENRE_STYLES[e.id] = undefined
    GENRE_BPM[e.id] = e.tempo
    ensureGenDefaults(e.id, e.family, e.tempo)
    added = true
  }
  return added
}

function validArrangement(a) {
  return a && typeof a === 'object' && Array.isArray(a.sections) ? a : null
}

// ─── Chord format conversion ──────────────────────────────────────────────────
// Old format: { root: 'D', quality: 'minor', extensions: ['7'] }  → symbol string 'Dm7'
// Used when sending chords to BackingTrackEngine

export { oldChordToSymbol }

// ─── Chord display helper ──────────────────────────────────────────────────────
// Converts a { rootPitch, typeName } (from engine callback) to a readable symbol

const YTYPE_DISPLAY = {
  'Maj':       '',      'Maj7':      'maj7',  'Maj6':      '6',
  'Maj(9)':    'add9',  'Maj7(9)':   'maj9',  'Maj6(9)':   '6/9',
  'Maj7#11':   'maj7#11', 'Maj7aug': 'maj7+',
  'min':       'm',     'min7':      'm7',    'min6':      'm6',
  'min(9)':    'madd9', 'min7(9)':   'm9',   'min7(11)':  'm11',
  'minMaj7':   'mM7',   'minMaj7(9)':'mM9',
  '7th':       '7',     '7(9)':      '9',     '7(b9)':     '7b9',
  '7(#9)':     '7#9',   '7(13)':     '13',    '7(b13)':    '7b13',
  '7#11':      '7#11',  '7b5':       '7b5',   '7sus4':     '7sus',
  '7aug':      '7+',    'dim':       'dim',   'dim7':      'dim7',
  'm7b5':      'ø',     'aug':       '+',     'sus4':      'sus4',
  '1+2+5':     'sus2',  '1+5':       '5',     '1+8':       'oct',
}

function chordObjToLabel(chord) {
  if (!chord) return '–'
  const root    = PITCH_NAMES[chord.rootPitch] ?? '?'
  const display = YTYPE_DISPLAY[chord.typeName] ?? chord.typeName ?? ''
  return `${root}${display}`
}

// ─── Per-channel volume mapping ───────────────────────────────────────────────
// Mixer slider key → output MIDI channel (matches BackingTrackEngine.ACCTYPE_TO_CHANNEL).

export const CHANNEL_KEY_TO_INDEX = {
  piano:  0,
  bass:   1,
  guitar: 2,
  pad:    3,
  melody: 4,
  drums:  9,
}

// AccTypes (from parsed style) → mixer slider key
export const ACCTYPE_TO_CHANNEL_KEY = {
  CHORD1:    'piano',
  BASS:      'bass',
  CHORD2:    'guitar',
  PAD:       'pad',
  PHRASE1:   'melody',
  PHRASE2:   'melody',
  RHYTHM:    'drums',
  SUBRHYTHM: 'drums',
}

// ─── Defaults ─────────────────────────────────────────────────────────────────

export const DEFAULT_VOLUMES = {
  piano:  0.85,
  bass:   0.85,
  guitar: 0.85,
  pad:    0.7,
  melody: 0.7,
  drums:  0.85,
}
const DEFAULT_GENRE     = 'jazz_swing'
const DEFAULT_BAR_COUNT = 4

function initialBackingState() {
  const hadSave = hasLastState('backing-tracks')
  const fallback = {
    genre: DEFAULT_GENRE,
    barCount: DEFAULT_BAR_COUNT,
    tempo: GENRE_DEFAULTS[DEFAULT_GENRE].tempo,
    maxLoops: 0,
    volumes: DEFAULT_VOLUMES,
    selectedKey: { root: 'C', type: 'major' },
    chords: null,
  }
  const saved = readLastState('backing-tracks', 1, fallback)
  const aliased = REMOVED_STYLE_ALIASES[saved.genre]
  if (aliased) { saved.genre = aliased; saved.tempo = null }
  const genre = (Object.hasOwn(GENRE_STYLES, saved.genre) || isGenerativeId(saved.genre)) ? saved.genre : DEFAULT_GENRE
  const selectedKey = /^[A-G](?:#|b)?$/.test(saved.selectedKey?.root) && ['major', 'minor'].includes(saved.selectedKey?.type) ? saved.selectedKey : fallback.selectedKey
  const chords = validProgression(saved.chords)
    ? saved.chords
    : makeEmptyBars(genre, Number(saved.barCount) || DEFAULT_BAR_COUNT)
  return {
    genre,
    barCount: Math.max(1, Number(saved.barCount) || DEFAULT_BAR_COUNT),
    tempo: Number(saved.tempo) || GENRE_BPM[genre] || GENRE_DEFAULTS[genre]?.tempo || 120,
    maxLoops: Number.isFinite(Number(saved.maxLoops)) ? Number(saved.maxLoops) : 0,
    volumes: { ...DEFAULT_VOLUMES, ...(saved.volumes && typeof saved.volumes === 'object' ? saved.volumes : {}) },
    selectedKey,
    chords,
    arrangement: validArrangement(saved.arrangement),
    hadSave,
  }
}

function makeEmptyBars(genre, count) {
  const d = (GENRE_DEFAULTS[genre] ?? GENRE_DEFAULTS.jazz_swing).defaultChord
  return Array.from({ length: count }, () => ({ ...d, extensions: [...(d.extensions || [])] }))
}

// ─── Ambient chord → MIDI notes ───────────────────────────────────────────────
// Converts a backing-track chord object to an ascending MIDI voicing.
// Root at octave 4 (MIDI 60+rootPitch); extensions shifted up an octave if needed.

function ambientChordToMidi(chord) {
  const symbol = oldChordToSymbol(chord)
  const { rootPitch, typeName } = parseChordSymbol(symbol)
  const { intervals } = getChordData(typeName)
  const baseMidi = 60 + rootPitch
  const result = [baseMidi]
  let cursor = baseMidi
  for (let i = 1; i < intervals.length; i++) {
    let note = baseMidi + intervals[i]
    while (note <= cursor) note += 12
    result.push(note)
    cursor = note
  }
  return result
}

// ─── Hook ──────────────────────────────────────────────────────────────────────

export function useBackingTrackEngine() {
  const [restored] = useState(initialBackingState)
  const keepSavedTempo = useRef(restored.hadSave)
  const [genre,       setGenreState]    = useState(restored.genre)
  const [barCount,    setBarCountState] = useState(restored.barCount)
  const [chords,      setChordsState]   = useState(restored.chords)
  const [tempo,       setTempoState]    = useState(restored.tempo)
  const [isPlaying,   setIsPlaying]     = useState(false)
  const [currentBar,  setCurrentBar]    = useState(0)
  const [maxLoops,    setMaxLoopsState] = useState(restored.maxLoops)
  const [volumes,     setVolumesState]  = useState(restored.volumes)
  const [isLoading,   setIsLoading]     = useState(false)
  const [loopCount,   setLoopCountState] = useState(0)

  // New state
  const [currentChordSymbol, setCurrentChordSymbol] = useState(null)
  const [currentBeat,        setCurrentBeat]         = useState(null)
  const [beatsPerBar,        setBeatsPerBar]          = useState(4)
  const [sfStatus,           setSfStatus]             = useState('idle')
  const [sfMsg,              setSfMsg]                = useState('')
  const [selectedKey,        setSelectedKeyState]     = useState(restored.selectedKey)
  // Song structure for generative styles (sections on the progression's bars — see gen-engine/arranger.js)
  const [arrangement,        setArrangementState]     = useState(restored.arrangement)
  const [currentSection,     setCurrentSection]       = useState(null)
  const [catalogVersion,     setCatalogVersion]       = useState(0)
  const arrangementRef = useRef(restored.arrangement)
  useRemember('backing-tracks', 1, { genre, barCount, chords, tempo, maxLoops, volumes, selectedKey, arrangement })
  const [playbackPhase,      setPlaybackPhase]        = useState('stopped')   // 'stopped'|'intro'|'main'|'fill'|'ending'
  const [activePartName,     setActivePartName]       = useState(null)
  const [activeStyle,        setActiveStyle]           = useState(null)

  // Practice mode config (stored in ref for sync access in audio callback)
  const practiceRef = useRef({
    tempoEnabled: false, tempoAmount: 5, tempoEvery: 1,
    transposeEnabled: false, transposeSemitones: 1, transposeEvery: 1,
  })

  // Refs — writable without re-renders
  const chordsRef       = useRef(chords)
  const volumesRef      = useRef(volumes)
  const maxLoopsRef     = useRef(maxLoops)
  // Video export plays a fixed number of repetitions without touching the saved Repeats setting.
  const loopsOverrideRef = useRef(null)
  const genreRef        = useRef(genre)
  const barCountRef     = useRef(barCount)
  const tempoRef        = useRef(tempo)
  const isPlayingRef    = useRef(false)
  const beatsPerBarRef  = useRef(4)

  const selectedKeyRef  = useRef(selectedKey)
  const engineRef       = useRef(null)
  const styleCache      = useRef({})   // genre → parsed style object
  const loopCountRef    = useRef(0)
  const lastLoopBeatRef = useRef(-1)

  // Ambient pad engine refs
  const ambientBarTimerRef  = useRef(null)
  const ambientBarIdxRef    = useRef(0)
  const ambientNotesRef     = useRef([])
  const ambientChannelRef   = useRef(3)
  // Audio-clock anchor for the fretboard look-ahead while an ambient pad is playing.
  const ambientAnchorRef    = useRef(null)
  const scheduleAmbientRef  = useRef(null)
  const rebaseAmbientTempoRef = useRef(() => {})

  useEffect(() => { chordsRef.current    = chords    }, [chords])
  useEffect(() => { volumesRef.current   = volumes   }, [volumes])
  useEffect(() => { maxLoopsRef.current  = maxLoops  }, [maxLoops])
  useEffect(() => { genreRef.current     = genre     }, [genre])
  useEffect(() => { barCountRef.current  = barCount  }, [barCount])
  useEffect(() => { tempoRef.current     = tempo     }, [tempo])

  // ── Engine singleton per mount ──────────────────────────────────────────────
  useEffect(() => {
    engineRef.current = new BackingTrackEngine()
    // Generative styles added after the build (analyzer / song-to-style) appear in the picker
    loadGenIndex()
      .then(idx => { if (mergeGenerativeCatalog(idx.styles)) setCatalogVersion(v => v + 1) })
      .catch(() => { /* optional — the built-in generative styles still work */ })
    loadTemplateIndex()
      .then(idx => { if (mergeTemplateCatalog(idx.styles)) setCatalogVersion(v => v + 1) })
      .catch(() => { /* optional */ })
    // Preload the initial genre's .sty so the Mixer can render dynamically
    // before the user hits Play — then, when the browser is idle, download that
    // genre's instrument packs (a few MB, cached in IndexedDB) so Play is quick.
    let idleId = null
    const hasIdle = typeof window.requestIdleCallback === 'function'
    const initialGenre = genreRef.current
    ensureStyle(initialGenre, { keepTempo: keepSavedTempo.current })
      .then(() => {
        const prefetch = () => SFP.prefetchPresets(presetsForGenre(initialGenre, styleCache.current[initialGenre]))
        idleId = hasIdle ? window.requestIdleCallback(prefetch, { timeout: 5000 }) : setTimeout(prefetch, 2000)
      })
      .catch(err => console.warn('[useBackingTrackEngine] initial style preload failed', err))
    return () => {
      if (idleId !== null) (hasIdle ? window.cancelIdleCallback(idleId) : clearTimeout(idleId))
      engineRef.current?.stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── SF2 loading ─────────────────────────────────────────────────────────────
  // Loads the synth (once) + the given instrument presets (only the missing ones).
  const ensureSF2 = useCallback(async (presets) => {
    if (SFP.isReady() && SFP.arePresetsLoaded(presets)) return
    setSfStatus('loading')
    await engineRef.current.init((msg) => {
      setSfMsg(msg)
    }, presets)
    setSfStatus('ready')
    setSfMsg('')
  }, [])

  // ── Instrument overrides per genre ──────────────────────────────────────────
  // Applies the GM program numbers from genreInstrumentMap so e.g. rock styles
  // route the guitar channel to Overdriven instead of whatever the .sty had.
  // Every melodic channel the style uses gets an explicit program (so switching
  // genres never leaves a channel on the previous genre's instrument).
  // Safe no-op until the synth is loaded — play() re-applies once it's ready.
  // If a pack isn't loaded yet, SFP.programChange() fetches it in the background.
  const applyInstrumentOverrides = useCallback((genreId) => {
    if (!SFP.isReady()) return
    // drums (channel 9) intentionally excluded — the drum channel is already
    // flagged as percussion and plays the GM bank-128 kit.
    const cached = styleCache.current[genreId]
    if (hasTrackMix(cached)) {
      // every track of a template has its own channel and preset
      for (const [channel, { bank, program }] of Object.entries(templateSounds(cached))) {
        // MS Basic packs still downloading: leave the channel alone — play() re-applies once they are loaded
        if (bank !== 0 && !SFP.arePresetsLoaded([{ bank, program }])) continue
        SFP.programChange(Number(channel), program, bank)
      }
      return
    }
    const used = usedChannelsOfStyle(cached)
    for (const [channel, program] of Object.entries(channelProgramsForGenre(genreId))) {
      if (used && !used.has(Number(channel))) continue
      SFP.programChange(Number(channel), program)
    }
    // eslint-disable-next-line no-console
    console.info('[engine] applied genre instrument overrides for', genreId)
  }, [])

  // Loads the instrument packs of a style. For a template with MS Basic guitars: if those packs
  // cannot be loaded (old manifest → skipped, download/decoder failure), mark the style as
  // failed and load the plain bank-0 map instead, so it always plays.
  const ensureStyleSounds = useCallback(async (genreName) => {
    const style = styleCache.current[genreName]
    if (style?.kind === 'template' && msBasicActive(style)) {
      const wanted = presetsForGenre(genreName, style)
      try { await ensureSF2(wanted) } catch (err) { console.warn('[engine] MS Basic guitars failed to load:', err?.message) }
      if (SFP.arePresetsLoaded(wanted)) return
      console.warn(`[engine] ${style.id}: MS Basic guitars unavailable — using the JJazzLab guitars`)
      msBasicFailed.add(style.id)
    }
    await ensureSF2(presetsForGenre(genreName, style))
  }, [ensureSF2])

  // ── Style loading ────────────────────────────────────────────────────────────
  const ensureStyle = useCallback(async (genreName, { keepTempo = false } = {}) => {
    const engine = engineRef.current
    if (!(genreName in GENRE_STYLES) && !isGenerativeId(genreName)) throw new Error(`Unknown genre: ${genreName}`)
    const requestedTempo = tempoRef.current
    let style = styleCache.current[genreName]
    if (!style) {
      style = await loadStyleById(genreName)
      if (style.kind === 'template') ensureTemplateDefaults(genreName, style)
      else if (style.kind === 'generative') registerGenreInstruments(genreName, style.instruments)
      else if (style.instruments) registerGenreInstruments(genreName, style.instruments, { overDefaults: true })
      styleCache.current[genreName] = style
    }
    if (genreName !== genreRef.current) return
    engine.setStyle(style)
    engine.setHumanizerConfig(HUMAN_PRESETS[GENRE_HUMAN[genreName]] ?? HUMAN_PRESETS.jazz)
    const bpb = parseInt(style.timeSignature) || 4
    beatsPerBarRef.current = bpb
    setBeatsPerBar(bpb)
    setActiveStyle(style)
    // A fresh genre takes the style's tempo. Restoring a visit keeps the student's tempo.
    if (!keepTempo && tempoRef.current === requestedTempo && style.tempo > 0) {
      setTempoState(style.tempo)
      tempoRef.current = style.tempo
      engine.setTempo(style.tempo)
    } else {
      engine.setTempo(tempoRef.current)
    }
    applyInstrumentOverrides(genreName)
  }, [applyInstrumentOverrides])

  // ── Key selector ─────────────────────────────────────────────────────────────
  const setKey = useCallback((root, type) => {
    const oldKey   = selectedKeyRef.current
    const oldPitch = NOTE_PITCHES[oldKey.root] ?? 0
    const newPitch = NOTE_PITCHES[root] ?? 0
    // Pitch-only shift
    let semitones = ((newPitch - oldPitch) % 12 + 12) % 12
    // Mode shift: Major→Minor = +3 semitones (Dm-G-C → Fm-Bb-Eb)
    //             Minor→Major = −3 semitones
    if (oldKey.type === 'major' && type === 'minor') semitones = (semitones + 3) % 12
    if (oldKey.type === 'minor' && type === 'major') semitones = ((semitones - 3) % 12 + 12) % 12

    if (semitones !== 0) {
      const transposed = transposeChordProgression(chordsRef.current, semitones, root, type)
      setChordsState(transposed)
      chordsRef.current = transposed
    }
    const newKey = { root, type }
    setSelectedKeyState(newKey)
    selectedKeyRef.current = newKey
  }, [])

  // ── Stop ────────────────────────────────────────────────────────────────────
  /**
   * @param {boolean} hard  If true, stop immediately. Default false = soft stop
   *   (waits for progression boundary, plays Ending if available).
   */
  const stop = useCallback((hard = false) => {
    // Clean up ambient timers first (safe no-op for non-ambient genres)
    if (ambientBarTimerRef.current) { clearTimeout(ambientBarTimerRef.current); ambientBarTimerRef.current = null }
    ambientAnchorRef.current = null
    if (ambientNotesRef.current.length > 0) {
      for (const note of ambientNotesRef.current) SFP.noteOff(ambientChannelRef.current, note)
      ambientNotesRef.current = []
    }

    engineRef.current?.stop(hard)
    SFP.stopCracklingMonitor()
    if (hard || !isPlayingRef.current || isAmbientGenre(genreRef.current)) {
      // Immediate UI reset (ambient has no onPhaseChange, so always reset immediately)
      setIsPlaying(false)
      isPlayingRef.current = false
      setCurrentBar(0)
      setCurrentChordSymbol(null)
      setCurrentBeat(null)
      setPlaybackPhase('stopped')
      setActivePartName(null)
      setCurrentSection(null)
      loopCountRef.current    = 0
      setLoopCountState(0)
      lastLoopBeatRef.current = -1
    }
    // For soft stop (non-ambient), UI will be reset when onPhaseChange fires 'stopped'
  }, [])

  // ── Play ─────────────────────────────────────────────────────────────────────
  // `opts.loops` (video export) overrides Repeats for this run only. `play` is also used as a click
  // handler, so anything that isn't a plain { loops } object is ignored. Resolves true once playing.
  const play = useCallback(async (opts) => {
    stop()
    loopsOverrideRef.current = Number.isInteger(opts?.loops) && opts.loops > 0 ? opts.loops : null
    setIsLoading(true)
    let started = false
    try {
      // ── Ambient pad mode — bypass .sty engine, play chords via SoundFont directly ──
      if (isAmbientGenre(genreRef.current)) {
        await ensureSF2(presetsForGenre(genreRef.current))
        const { gm, channel } = AMBIENT_GENRE_MAP[genreRef.current]
        ambientChannelRef.current = channel
        SFP.programChange(channel, gm)
        setBeatsPerBar(4)
        beatsPerBarRef.current = 4
        setPlaybackPhase('main')
        setActivePartName(null)
        loopCountRef.current    = 0
        setLoopCountState(0)
        lastLoopBeatRef.current = -1

        const scheduleAmbientChord = (barIdx) => {
          const chordsArr = chordsRef.current
          if (!chordsArr.length) return
          const idx   = barIdx % chordsArr.length
          const chord = chordsArr[idx]
          const bpm   = tempoRef.current
          const beats = chord.beats ?? beatsPerBarRef.current ?? 4
          const barMs = beats * (60000 / bpm)
          const span = chordSpans(chordsArr, beatsPerBarRef.current || 4)[idx]
          ambientAnchorRef.current = {
            audioTime: SFP.getAudioContext()?.currentTime ?? 0,
            startBeat: span?.startBeat ?? 0,
            beatDuration: 60 / bpm,
          }

          // Note off previous chord
          for (const note of ambientNotesRef.current) SFP.noteOff(ambientChannelRef.current, note)

          // Note on new chord
          const notes = ambientChordToMidi(chord)
          for (const note of notes) SFP.noteOn(ambientChannelRef.current, note, 80)
          ambientNotesRef.current = notes
          ambientBarIdxRef.current = idx

          setCurrentBar(idx)
          setCurrentChordSymbol(oldChordToSymbol(chord))

          // Loop tracking — triggered when progression wraps around
          if (barIdx > 0 && idx === 0) {
            loopCountRef.current += 1
            setLoopCountState(loopCountRef.current)
            const ml = loopsOverrideRef.current ?? maxLoopsRef.current
            if (ml > 0 && loopCountRef.current >= ml) {
              // Finish after current chord duration
              ambientBarTimerRef.current = setTimeout(() => stop(true), barMs)
              return
            }
          }

          ambientBarTimerRef.current = setTimeout(() => scheduleAmbientChord(barIdx + 1), barMs)
        }

        scheduleAmbientRef.current = scheduleAmbientChord
        scheduleAmbientChord(0)
        setIsPlaying(true)
        isPlayingRef.current = true
        started = true
        return true
      }

      await ensureStyle(genreRef.current, { keepTempo: true })
      // Load exactly the instrument packs this style uses (cached after first time)
      await ensureStyleSounds(genreRef.current)
      // SF2 might have just finished loading — re-apply program overrides now
      // that programChange() will actually take effect.
      applyInstrumentOverrides(genreRef.current)

      const engine = engineRef.current
      const bpm    = tempoRef.current
      const bpb    = beatsPerBarRef.current

      engine.setTempo(bpm)
      // Master gain stays at a safe headroom; per-channel volumes are handled below.
      engine.setGain(1.5)
      applyAllVolumes(volumesRef.current)

      // One chord per bar (or half-bar if beats:2), variable beat duration
      engine.setChordProgression(
        chordsRef.current.map(chord => ({
          symbol: oldChordToSymbol(chord),
          beats:  chord.beats ?? bpb,
        }))
      )

      // Reset loop tracking
      loopCountRef.current    = 0
      setLoopCountState(0)
      lastLoopBeatRef.current = -1

      // Count-in is always on — play the style's Intro before the main loop
      engine.setSkipIntro(false)

      // Generative styles: hand over the song structure. A fresh seed per play
      // means no two performances are identical (see DECISIONS.md).
      if (engine.isGenerative()) {
        engine.setArrangement(arrangementRef.current)
        engine.setSeed((Date.now() % 2147483647) || 1)
        engine.setPlannedPasses(loopsOverrideRef.current ?? maxLoopsRef.current)
      }
      engine.onSectionChange = ({ section }) => setCurrentSection(section ?? null)

      engine.onBeat = ({ beat, chord, loopBeat, generative: genBeat, pass }) => {
        // During intro (count-in), loopBeat is -1 — don't update bar/chord
        if (loopBeat < 0) {
          setCurrentBeat(beat)
          return
        }
        const barInProg = Math.floor(loopBeat / bpb)
        setCurrentBar(barInProg)
        setCurrentBeat(beat)
        if (chord) setCurrentChordSymbol(chordObjToLabel(chord))

        // Loop counting, practice mode & max loops.
        // Generative styles report the pass themselves (a song form may jump around the chart).
        const wrapped = genBeat
          ? pass > loopCountRef.current
          : lastLoopBeatRef.current >= 0 && loopBeat < lastLoopBeatRef.current
        if (wrapped) {
          loopCountRef.current = genBeat ? pass : loopCountRef.current + 1
          setLoopCountState(loopCountRef.current)
          const lc = loopCountRef.current

          // ── Practice mode: tempo increase ──
          const pc = practiceRef.current
          if (pc.tempoEnabled && lc % pc.tempoEvery === 0) {
            const newTempo = Math.min(300, tempoRef.current + pc.tempoAmount)
            tempoRef.current = newTempo
            setTempoState(newTempo)
            engine.setTempo(newTempo)
            rebaseAmbientTempoRef.current(newTempo)
          }

          // ── Practice mode: transposition ──
          if (pc.transposeEnabled && lc % pc.transposeEvery === 0) {
            const ROOT_NOTES_INT = ['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B']
            const key = selectedKeyRef.current
            const curIdx = ROOT_NOTES_INT.indexOf(key.root)
            if (curIdx >= 0) {
              const newIdx = (curIdx + pc.transposeSemitones) % 12
              const newRoot = ROOT_NOTES_INT[newIdx]
              const transposed = transposeChordProgression(chordsRef.current, pc.transposeSemitones, newRoot, key.type)
              chordsRef.current = transposed
              setChordsState(transposed)
              const newKey = { root: newRoot, type: key.type }
              selectedKeyRef.current = newKey
              setSelectedKeyState(newKey)
              // Update engine's chord progression so audio follows
              engine.setChordProgression(
                transposed.map(c => ({
                  symbol: oldChordToSymbol(c),
                  beats: c.beats ?? beatsPerBarRef.current,
                }))
              )
            }
          }

          // ── Max loops ──
          // (generative: the arranger was told the number of passes and ends the song itself)
          const ml = loopsOverrideRef.current ?? maxLoopsRef.current
          if (!genBeat && ml > 0 && loopCountRef.current >= ml) {
            // Soft stop — plays ending at progression boundary
            setTimeout(() => stop(false), 0)
          }
        }
        lastLoopBeatRef.current = loopBeat
      }

      engine.onChordChange = ({ to }) => {
        if (to) setCurrentChordSymbol(chordObjToLabel(to))
      }

      engine.onPhaseChange = ({ phase, partName }) => {
        setPlaybackPhase(phase)
        setActivePartName(partName)
        if (phase === 'stopped') {
          // Engine finished (ending completed or hard stop)
          setIsPlaying(false)
          isPlayingRef.current = false
          setCurrentBar(0)
          setCurrentChordSymbol(null)
          setCurrentBeat(null)
          setCurrentSection(null)
          loopCountRef.current    = 0
          setLoopCountState(0)
          lastLoopBeatRef.current = -1
        }
      }

      await engine.play()
      SFP.startCracklingMonitor()
      setIsPlaying(true)
      isPlayingRef.current = true
      started = true
    } catch (err) {
      console.error('[BackingTrackEngine] play error:', err)
      setSfStatus('error')
      setSfMsg(err?.isSoundLoadError
        ? i18n.t('backing.loadFailed')
        : i18n.t('backing.playError', { message: err.message }))
    } finally {
      setIsLoading(false)
    }
    return started
  }, [stop, ensureSF2, ensureStyle, ensureStyleSounds])

  // Video export: load style + instrument packs up front so recording can start with playback.
  // Does not start any sound.
  const prepareForExport = useCallback(async () => {
    stop(true)
    if (isAmbientGenre(genreRef.current)) {
      await ensureSF2(presetsForGenre(genreRef.current))
      return
    }
    await ensureStyle(genreRef.current, { keepTempo: true })
    await ensureStyleSounds(genreRef.current)
  }, [stop, ensureStyleSounds, ensureStyle])

  // ── Tempo ────────────────────────────────────────────────────────────────────
  // Keep the ambient chord's audio-clock anchor and its change-timer on the new
  // tempo. The style engine already does this inside setTempo; ambient chords
  // are scheduled with setTimeout, so the remaining beats are rewritten here.
  rebaseAmbientTempoRef.current = (bpm) => {
    const anchor = ambientAnchorRef.current
    if (!isPlayingRef.current || !anchor || !isAmbientGenre(genreRef.current)) return
    const now = SFP.getAudioContext()?.currentTime
    if (now == null || !(anchor.beatDuration > 0)) return
    const elapsedBeats = Math.max(0, (now - anchor.audioTime) / anchor.beatDuration)
    const idx = ambientBarIdxRef.current
    const beats = chordsRef.current[idx]?.beats ?? beatsPerBarRef.current ?? 4
    const remainingBeats = Math.max(0, beats - elapsedBeats)
    const newBd = 60 / Math.max(20, Math.min(300, bpm))
    anchor.audioTime = now - elapsedBeats * newBd
    anchor.beatDuration = newBd
    if (ambientBarTimerRef.current) clearTimeout(ambientBarTimerRef.current)
    const fire = () => scheduleAmbientRef.current?.(idx + 1)
    if (remainingBeats <= 0.001) fire()
    else ambientBarTimerRef.current = setTimeout(fire, remainingBeats * newBd * 1000)
  }

  const setTempo = useCallback((bpm) => {
    setTempoState(bpm)
    tempoRef.current = bpm
    engineRef.current?.setTempo(bpm)
    rebaseAmbientTempoRef.current(bpm)
  }, [])

  // ── Max loops ────────────────────────────────────────────────────────────────
  const setMaxLoops = useCallback((n) => {
    setMaxLoopsState(n)
    maxLoopsRef.current = n
  }, [])

  // ── Genre change ─────────────────────────────────────────────────────────────
  const setGenre = useCallback((newGenre) => {
    const wasPlaying = isPlayingRef.current
    if (wasPlaying) stop()

    setGenreState(newGenre)
    genreRef.current = newGenre

    const bpm = GENRE_BPM[newGenre] ?? GENRE_DEFAULTS[newGenre]?.tempo ?? 120
    setTempoState(bpm)
    tempoRef.current = bpm

    // Ambient genres have no .sty file — skip style preload and clear active style
    if (isAmbientGenre(newGenre)) {
      setActiveStyle(null)
    } else {
      // Load the .sty in the background so the Mixer (and any other style-driven
      // UI) reflects the new genre's instruments without waiting for Play.
      ensureStyle(newGenre).catch(err => console.warn('[setGenre] style preload failed', err))
    }

    if (wasPlaying) setTimeout(() => play(), 100)
  }, [stop, play, ensureStyle])

  // ── Load preset ──────────────────────────────────────────────────────────────
  const loadPreset = useCallback(() => {
    const wasPlaying = isPlayingRef.current
    if (wasPlaying) stop()

    const defaults   = GENRE_DEFAULTS[genreRef.current] ?? GENRE_DEFAULTS.jazz_swing
    let presetChords = defaults.preset.map(c => ({ ...c, extensions: [...(c.extensions || [])] }))
    const newCount   = defaults.presetBarCount

    // All presets are in C Major. Transpose to selected key.
    // Minor adds 3 semitones on top of the root shift (Major→Minor = +3).
    const { root, type } = selectedKeyRef.current
    let toPitch = NOTE_PITCHES[root] ?? 0
    if (type === 'minor') toPitch = (toPitch + 3) % 12
    if (toPitch !== 0) {
      presetChords = transposeChordProgression(presetChords, toPitch, root, type)
    }

    setChordsState(presetChords)
    chordsRef.current  = presetChords
    setBarCountState(newCount)
    barCountRef.current = newCount

    if (wasPlaying) setTimeout(() => play(), 100)
  }, [stop, play])

  // ── Bar count change ─────────────────────────────────────────────────────────
  const setBarCount = useCallback((newCount) => {
    const wasPlaying = isPlayingRef.current
    if (wasPlaying) stop()

    const defaults = GENRE_DEFAULTS[genreRef.current] ?? GENRE_DEFAULTS.jazz_swing
    const current  = chordsRef.current.slice(0, newCount)
    const filled   = [
      ...current,
      ...Array.from({ length: Math.max(0, newCount - current.length) }, () => ({
        ...defaults.defaultChord,
        extensions: [...(defaults.defaultChord.extensions || [])],
      })),
    ]

    setChordsState(filled)
    chordsRef.current   = filled
    setBarCountState(newCount)
    barCountRef.current = newCount

    if (wasPlaying) setTimeout(() => play(), 100)
  }, [stop, play])

  // ── Load jazz standard preset (from iReal data) ──────────────────────────────
  const loadJazzPreset = useCallback((song) => {
    const wasPlaying = isPlayingRef.current
    if (wasPlaying) stop()

    // ── Auto-switch genre based on time signature ──────────────────────────────
    const ts = song.timeSignature || '4/4'
    let targetGenre = genreRef.current

    if (ts === '3/4' || ts === '6/4') {
      // Waltz feel — use jazz_waltz regardless of current genre
      targetGenre = 'jazz_waltz'
    } else if (ts === '4/4' || ts === '2/4') {
      // If we were on jazz_waltz, switch back to swing
      if (targetGenre === 'jazz_waltz') targetGenre = 'jazz_swing'
    }
    // 5/4 and other odd meters: keep current genre (engine plays in 4/4)

    if (targetGenre !== genreRef.current) {
      setGenreState(targetGenre)
      genreRef.current = targetGenre
      // Note: ensureStyle() in play() will load the correct .sty automatically
    }

    // ── Load chords ────────────────────────────────────────────────────────────
    arrangementRef.current = null
    setArrangementState(null)
    const chords = song.chords.map(c => ({ ...c, extensions: [...(c.extensions || [])] }))
    setChordsState(chords)
    chordsRef.current   = chords
    setBarCountState(chords.length)
    barCountRef.current = chords.length

    // ── Tempo from song (already resolved in JSON, never 0) ───────────────────
    if (song.tempo) {
      setTempoState(song.tempo)
      tempoRef.current = song.tempo
      engineRef.current?.setTempo(song.tempo)
    }

    // ── Update selectedKey to match song key ───────────────────────────────────
    if (song.key) {
      const { root, type } = song.key
      setSelectedKeyState({ root, type })
      selectedKeyRef.current = { root, type }
    }

    if (wasPlaying) setTimeout(() => play(), 100)
  }, [stop, play])

  // ── Load saved user progression ──────────────────────────────────────────────
  const loadSavedProgression = useCallback((prog) => {
    const wasPlaying = isPlayingRef.current
    if (wasPlaying) stop()

    // Set genre directly (no auto-switching)
    if (prog.genre) {
      setGenreState(prog.genre)
      genreRef.current = prog.genre
    }

    arrangementRef.current = validArrangement(prog.arrangement)
    setArrangementState(arrangementRef.current)

    // Deep-copy chords
    const newChords = prog.chords.map(c => ({ ...c, extensions: [...(c.extensions || [])] }))
    setChordsState(newChords)
    chordsRef.current = newChords
    const count = progressionBarCount(newChords, beatsPerBarRef.current)
    setBarCountState(count)
    barCountRef.current = count

    // Tempo
    if (prog.tempo) {
      setTempoState(prog.tempo)
      tempoRef.current = prog.tempo
      engineRef.current?.setTempo(prog.tempo)
    }

    // Key
    if (prog.key) {
      const { root, type } = prog.key
      setSelectedKeyState({ root, type })
      selectedKeyRef.current = { root, type }
    }

    if (wasPlaying) setTimeout(() => play(), 100)
  }, [stop, play])

  // ── Load a lesson preset ("אלתור בהישג יד") ──────────────────────────────────
  // Fills genre, chords, tempo and key. Never starts playback (stops it if running).
  const loadLessonPreset = useCallback((preset) => {
    if (isPlayingRef.current) stop(true)
    if (preset.genre && preset.genre in GENRE_STYLES) {
      setGenreState(preset.genre)
      genreRef.current = preset.genre
    }
    const newChords = preset.chords.map(c => ({ ...c, extensions: [...(c.extensions || [])] }))
    setChordsState(newChords)
    chordsRef.current = newChords
    const count = progressionBarCount(newChords, 4)
    setBarCountState(count)
    barCountRef.current = count
    if (preset.tempo) {
      setTempoState(preset.tempo)
      tempoRef.current = preset.tempo
      engineRef.current?.setTempo(preset.tempo)
    }
    if (preset.key) {
      const key = { root: preset.key.root, type: preset.key.type }
      setSelectedKeyState(key)
      selectedKeyRef.current = key
    }
    // Load the style in the background (mixer + beatsPerBar), keeping the lesson tempo.
    if (!isAmbientGenre(genreRef.current)) {
      ensureStyle(genreRef.current, { keepTempo: true }).catch(err => console.warn('[loadLessonPreset] style preload failed', err))
    }
  }, [stop, ensureStyle])

  // ── Set individual chord ─────────────────────────────────────────────────────
  const setChord = useCallback((barIndex, chord) => {
    setChordsState(prev => {
      const next = [...prev]
      next[barIndex] = chord
      chordsRef.current = next
      return next
    })
  }, [])

  // Replace the entire chords array (used for split-bar insertions / removals)
  const replaceChords = useCallback((newChords) => {
    setChordsState(newChords)
    chordsRef.current  = newChords
    const count = progressionBarCount(newChords, beatsPerBarRef.current)
    setBarCountState(count)
    barCountRef.current = count
  }, [])

  // ── Preview chord (plays on SoundFont piano channel) ─────────────────────────
  const previewChord = useCallback(async (chord) => {
    try {
      const pianoPreset = { bank: 0, program: channelProgramsForGenre(genreRef.current)[0] }
      await ensureSF2([pianoPreset])
      // A template style plays its own parts on channel 0 (a guitar in tpl_dreamy_d_mixo): preview
      // on a channel the style does not use, so a click never swaps the guitar for a piano.
      const style = styleCache.current[genreRef.current]
      const taken = hasTrackMix(style) ? new Set(templateChannels(style)) : new Set()
      const ch = [0, 8, 10, 11, 12].find(c => !taken.has(c)) ?? 8
      await SFP.programChange(ch, pianoPreset.program)
      const symbol           = oldChordToSymbol(chord)
      const { rootPitch, typeName } = parseChordSymbol(symbol)
      const { intervals }    = getChordData(typeName)
      const baseNote         = 48 + rootPitch  // C3 = MIDI 48
      intervals.forEach(semi => {
        const pitch = baseNote + semi
        SFP.noteOn(ch, pitch, 80)
        setTimeout(() => SFP.noteOff(ch, pitch), 1600)
      })
    } catch (err) {
      console.warn('[BackingTrackEngine] previewChord error:', err)
    }
  }, [ensureSF2])

  // ── Volume — per-channel via MIDI CC#7 ──────────────────────────────────────
  const applyAllVolumes = useCallback((volumes) => {
    const engine = engineRef.current
    if (!engine) return
    for (const [key, val] of Object.entries(volumes)) {
      const channelIdx = CHANNEL_KEY_TO_INDEX[key]
      if (channelIdx !== undefined) engine.setChannelVolume(channelIdx, val)
    }
  }, [])

  const setVolume = useCallback((channel, val) => {
    setVolumesState(prev => {
      const next = { ...prev, [channel]: val }
      volumesRef.current = next
      const channelIdx = CHANNEL_KEY_TO_INDEX[channel]
      if (channelIdx !== undefined) {
        engineRef.current?.setChannelVolume(channelIdx, val)
      }
      return next
    })
  }, [])

  // ── Arrangement (generative styles) ──────────────────────────────────────────
  // Takes effect on the next play (the arranger plans the whole song up front).
  const setArrangement = useCallback((plan) => {
    const next = validArrangement(plan)
    arrangementRef.current = next
    setArrangementState(next)
  }, [])

  // ── Practice config ──────────────────────────────────────────────────────────
  const setPracticeConfig = useCallback((config) => {
    practiceRef.current = { ...practiceRef.current, ...config }
  }, [])

  // ── Cleanup ──────────────────────────────────────────────────────────────────
  useEffect(() => () => stop(), [stop])

  // Fretboard look-ahead. Style-engine playback reads the audio clock;
  // ambient pads use the anchor recorded when each chord started.
  const getTransportPosition = useCallback(() => {
    const enginePos = engineRef.current?.getTransportPosition?.()
    if (enginePos?.playing) return enginePos
    const secondsPerBeat = 60 / (tempoRef.current || 120)
    const anchor = ambientAnchorRef.current
    if (!isPlayingRef.current || !anchor) {
      return { playing: false, phase: 'stopped', inProgression: false, loopBeat: 0, secondsPerBeat }
    }
    const now = SFP.getAudioContext()?.currentTime
    const elapsed = now == null || !(anchor.beatDuration > 0)
      ? 0
      : Math.max(0, (now - anchor.audioTime) / anchor.beatDuration)
    return {
      playing: true,
      phase: 'main',
      inProgression: true,
      loopBeat: anchor.startBeat + elapsed,
      secondsPerBeat,
    }
  }, [])

  return {
    // Original API (same as useBackingTrack)
    genre, barCount, chords, tempo, isPlaying, currentBar,
    maxLoops, volumes, isLoading,
    play, stop, setTempo, setMaxLoops, prepareForExport,
    setGenre, setBarCount, loadPreset, loadJazzPreset, loadSavedProgression, loadLessonPreset,
    setChord, replaceChords, previewChord,
    setVolume,
    initPlayer: () => {},  // backward-compat no-op

    // New
    currentChordSymbol,
    currentBeat,
    beatsPerBar,
    getTransportPosition,
    sfStatus,
    sfMsg,
    selectedKey,
    setKey,
    loopCount,
    setPracticeConfig,
    playbackPhase,
    activePartName,
    activeStyle,

    // Generative styles
    isGenerative: isGenerativeId(genre),
    isTemplate: isTemplateId(genre),
    arrangement,
    setArrangement,
    currentSection,
    catalogVersion,
  }
}
