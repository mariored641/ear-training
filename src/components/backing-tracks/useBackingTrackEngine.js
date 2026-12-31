import { chordBeats, validProgression, progressionBarCount } from '../../utils/backingState.js';
import { chordSpans } from '../../lib/arpeggioLookahead.js';
import { chordDisplayName } from '../../utils/chordName.js';
import { remeter } from '../../lib/chordEntry.js';
import { clockRate, meterId, parseMeter } from '../../lib/meter.js';
import { chartMeter, normalMeter } from '../../data/styleMeters.js';
import { countedStyle } from '../../lib/count-engine/session.js';
import { playSong } from '../../lib/charts/songStyle.js';
/**
 * useBackingTrackEngine.js
 * Central state + audio hook for BackingPlayer — powered by BackingTrackEngine
 * (SoundFont + Yamaha .sty + ChordEngine + Humanizer)
 *
 * Drop-in replacement for the old useBackingTrack.js (Tone.js samplers).
 * Returns the same API, plus: currentChordSymbol, currentBeat, beatsPerBar, sfStatus, sfMsg
 */

import { useState, useRef, useCallback, useEffect, useMemo } from 'react'
import { BackingTrackEngine }  from '../../lib/style-engine/BackingTrackEngine'
import { loadStyleById, loadGenIndex, isGenerativeId, loadTemplateIndex, isTemplateId } from '../../lib/style-engine/StyleLoader'
import { genStyleChannels }    from '../../lib/gen-engine/schema.js'
import { GENRE_CATALOG, JAZZ_REPLACEMENTS } from '../../data/backingStyleCatalog.js'
import { lessonPreset } from '../../data/lessonBackingTracks.js'
import { BAND_STYLES } from '../../lib/band/styles.js'
import { hasTrackMix, templateChannels } from '../../lib/template-engine/schema.js'
import { PRESETS as HUMAN_PRESETS } from '../../lib/style-engine/Humanizer'
import { parseChordSymbol, PITCH_NAMES, NOTE_PITCHES } from '../../lib/style-engine/YamChordMap'
import { getChordData }        from '../../lib/style-engine/YamChordMap'
import { templatePresetsByChannel, usesMsBasicGuitars } from '../../lib/template-engine/templatePresets.js'
import * as SFP                from '../../lib/soundfont/SoundFontPlayer'
import { getDefaultLibrary } from '../../lib/soundfont/SoundFontRegistry'
import { getInstrumentMap, registerGenreInstruments } from '../../constants/genreInstrumentMap'
import { drumKitFor } from '../../constants/drumKits'
import { masterForStyle } from '../../constants/styleLoudness'
import { POWER_CHORD_PROGRAMS } from '../../lib/style-engine/powerChords'
import { AMBIENT_GENRES, AMBIENT_VOLUME, ambientChordToMidi } from '../../lib/style-engine/ambient'
import i18n                    from '../../i18n'
import { readLastState, useRemember, hasLastState } from '../../utils/lastState'
import { oldChordToSymbol }   from '../../utils/chordSymbol.js'

export { GENRE_CATALOG }

// ─── Genre Catalog ─────────────────────────────────────────────────────────────
// loadStyleById resolves composed bands and native JSON. Ambient runs separately.

/**
 * Styles removed in the 2026-12 curation (dropped, or merged into another style) →
 * the style that replaces them. Used to restore saved state. See docs/style-curation.md.
 */
export const REMOVED_STYLE_ALIASES = {
  ...JAZZ_REPLACEMENTS,
  blues_gospel: 'jazz_organ',
  blues_simple: 'blues_chicago',
  blues_koolfunk: 'blues_texas',
  blues_soul: 'blues_minor',
  blues_shuffle: 'blues_chicago',
  blues_16beat: 'blues_minor',
  blues_kool: 'blues_chicago',
  blues_slow: 'blues_twelve',
  blues_funk: 'blues_texas',
  blues_rock60s: 'blues_british',
  rock_funkpop: 'rock_southern',
  rock_standard: 'rock_strip',
  rock_power: 'rock_strip',
  rock_brit: 'rock_classic',
  rock_pop: 'rock_southern',
  rock_16beat2: 'rock_power_ballad',
  pop_retro: 'rock_classic',
  pop_80s: 'rock_classic',
  pop_hiphop: 'rock_southern',
  pop_chart: 'rock_southern',
  pop_uk: 'rock_classic',
  country_ballad: 'country_nashville',
  country_folkball: 'country_nashville',
  country_finger: 'country_nashville',
  country_train: 'country_freight',
  country_brothers: 'country_highway',
  country_modern: 'country_highway',
  country_modpop: 'country_nashville',
  country_90sgpop: 'country_highway',
  country_shuffle: 'country_western',
  // Keep three beats per bar and the user's tempo on personal waltz charts.
  country_waltz: 'jazz_trio_waltz',
}

// ─── Flat maps built from catalog ─────────────────────────────────────────────

const GENRE_STYLES = {}
const GENRE_HUMAN  = {}
export const GENRE_BPM = {}
for (const cat of GENRE_CATALOG) {
  for (const sub of cat.subtypes) {
    GENRE_STYLES[sub.id] = sub.sty
    GENRE_HUMAN[sub.id]  = sub.human
    GENRE_BPM[sub.id]    = sub.bpm
  }
}

// ─── Ambient mode: one instrument holds every chord (lib/style-engine/ambient.js) ───

export function isAmbientGenre(id) {
  return id != null && id in AMBIENT_GENRES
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

/** Instruments that a style file names itself. Live playback and the offline exporter must both do this after loading. */
export function registerStyleInstruments(genreId, style) {
  if (style.kind === 'generative') registerGenreInstruments(genreId, style.instruments)
  else if (!hasTrackMix(style) && style.instruments) registerGenreInstruments(genreId, style.instruments, { overDefaults: true })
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

export function templateSounds(style) {
  return (SFP.getCurrentLibrary() ?? getDefaultLibrary()).id === 'custom-v1'
    ? templatePresetsByChannel(style, true, 0)
    : templatePresetsByChannel(style, msBasicActive(style))
}

/**
 * Channels with an overdriven guitar, for engine.setPowerChordChannels(). The engine joins their power
 * chords only while the current library has recorded ones (lib/style-engine/powerChords.js).
 */
export function powerChordChannels(genreId, style) {
  const programs = hasTrackMix(style)
    ? Object.entries(templateSounds(style)).map(([channel, preset]) => [channel, preset.program])
    : Object.entries(channelProgramsForGenre(genreId))
  return programs.filter(([, program]) => POWER_CHORD_PROGRAMS.includes(program)).map(([channel]) => Number(channel))
}

/** Level and warmth of a style for SFP.setMasterStyle(). The table belongs to the library it was measured with. */
export function styleMaster(genreId) {
  return (SFP.getCurrentLibrary() ?? getDefaultLibrary()).master ? masterForStyle(genreId) : {}
}

/**
 * Presets ({ bank, program }) to load before playing `genreId`.
 * @param {string} genreId
 * @param {object} [style]  the loaded style — narrows the list to used channels
 */
export function presetsForGenre(genreId, style) {
  if (isAmbientGenre(genreId)) return [{ bank: 0, program: AMBIENT_GENRES[genreId].gm }]
  if (hasTrackMix(style)) {
    const byChannel = templateSounds(style)
    const unique = new Map(Object.values(byChannel).map(p => [`${p.bank}:${p.program}`, p]))
    return [drumKitFor(genreId), ...unique.values()]
  }
  const used = usedChannelsOfStyle(style)
  const presets = []
  if (!used || used.has(DRUM_CHANNEL)) presets.push(drumKitFor(genreId))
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

// ─── Chord names ─────────────────────────────────────────────────────────────

export { chordDisplayName }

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

const GEN_DEFAULTS_FROM = { jazz: 'jazz_swing', latin: 'latin_bossa', blues: 'blues_funk', rock: 'rock_pop', country: 'country_freight' }

function ensureGenDefaults(id, family, tempo) {
  if (GENRE_DEFAULTS[id]) return
  const base = GENRE_DEFAULTS[GEN_DEFAULTS_FROM[family] ?? 'jazz_swing'] ?? GENRE_DEFAULTS.jazz_swing
  GENRE_DEFAULTS[id] = { ...base, tempo: tempo ?? base.tempo }
}

// ─── Template styles: defaults + runtime catalog ──────────────────────────────
// The preset of a template style is the chart it was built from, so "Preset"
// (in the key of its home chord) plays the source performance note for note.

const SYMBOL_SUFFIXES = [
  ['maj9', 'major', ['maj7', '9']], ['maj7', 'major', ['maj7']], ['add9', 'major', ['add9']],
  ['m7b5', 'halfDim', []], ['dim7', 'diminished', ['7']], ['dim', 'diminished', []], ['aug', 'augmented', []],
  ['m9', 'minor', ['7', '9']], ['m11', 'minor', ['7', '11']], ['m7', 'minor', ['7']], ['madd9', 'minor', ['add9']], ['m', 'minor', []],
  ['7sus4', 'sus4', ['7']], ['sus4', 'sus4', []], ['sus2', 'sus2', []], ['5', 'power', []],
  ['13', 'major', ['7', '13']], ['9', 'major', ['7', '9']], ['7#9', 'major', ['7', '#9']], ['7b9', 'major', ['7', 'b9']], ['7', 'major', ['7']], ['', 'major', []],
]

/** 'Am9' → { root: 'A', quality: 'minor', extensions: ['7', '9'] } (including optional slash bass). */
export function symbolToChordObject(symbol) {
  const m = String(symbol).match(/^([A-G][b#]?)([^/]*)(?:\/([A-G][b#]?))?/)
  if (!m) return { root: 'C', quality: 'major', extensions: [] }
  const hit = SYMBOL_SUFFIXES.find(([suf]) => suf === m[2]) ?? SYMBOL_SUFFIXES[SYMBOL_SUFFIXES.length - 1]
  return { root: m[1], quality: hit[1], extensions: [...hit[2]], ...(m[3] ? { bassNote: m[3] } : {}) }
}

/** GENRE_DEFAULTS entry for a template: its own chart, moved so its first chord is C. */
function ensureTemplateDefaults(id, { chart, tempo, family, timeSignature } = {}) {
  if (!Array.isArray(chart) || !chart.length) {
    if (!GENRE_DEFAULTS[id]) ensureGenDefaults(id, family ?? 'rock', tempo)
    return
  }
  const bpb = parseInt(timeSignature) || 4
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
    return c.beats && c.beats !== (parseInt(style.timeSignature) || 4) ? { ...o, beats: c.beats } : o
  })
  return { genre: genreId, chords, tempo: style.tempo, key: { root: chords[0].root, type: chords[0].quality === 'minor' ? 'minor' : 'major' } }
}

for (const style of BAND_STYLES) ensureTemplateDefaults(style.id, style)
for (const sub of GENRE_CATALOG.find(c => c.category === 'generative').subtypes) {
  ensureGenDefaults(sub.id, sub.family, sub.bpm)
}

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

/** The chart as the engine takes it: every bar on the screen lasts one bar. */
export function chartForBand(chords, beatsPerBar = 4) {
  const beats = chordBeats(chords, beatsPerBar)
  return chords.map((chord, i) => ({ symbol: oldChordToSymbol(chord), beats: beats[i] }))
}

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
const DEFAULT_GENRE     = 'jazz_medium'
const DEFAULT_BAR_COUNT = 4

// The previous lesson defaults are also used to distinguish a custom tempo
// from one that should move to the new arrangement's default.
const previousJazzLessonStyle = {
  'amg7-jazz': 'jazz_cool', 'cg7-jazz': 'jazz_swing', 'cfg-jazz': 'jazz_cool',
  'sevenths-jazz': 'jazz_cool', 'sevenths-gospel': 'jazz_gospel',
}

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
  if (aliased) {
    // A single retired style can have different replacements across lessons.
    // Use the lesson's assignment when reopening a course track, keeping custom tempos.
    const { value } = readLastState('backing-lessons.loaded', 1, { value: null })
    const match = /^L(\d+)-([^~]+)/.exec(value)
    const preset = match && lessonPreset(Number(match[1]), match[2])
    const matchesLesson = Object.hasOwn(JAZZ_REPLACEMENTS, saved.genre)
      ? previousJazzLessonStyle[preset?.track.id] === saved.genre
      : saved.genre !== 'country_waltz'
    if (matchesLesson && preset && BAND_STYLES.some(s => s.id === preset.genre)) {
      if (saved.tempo === GENRE_DEFAULTS[saved.genre]?.tempo) saved.tempo = preset.tempo
      saved.genre = preset.genre
    } else {
      saved.genre = aliased
    }
  }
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
    meter: normalMeter(genre, saved.meter),
    arrangement: validArrangement(saved.arrangement),
    hadSave,
  }
}

function makeEmptyBars(genre, count) {
  const d = (GENRE_DEFAULTS[genre] ?? GENRE_DEFAULTS.jazz_swing).defaultChord
  return Array.from({ length: count }, () => ({ ...d, extensions: [...(d.extensions || [])] }))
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
  // The meter the student chose ('4+3/8'), or null for the one the style is written in. The chart is always in `chartMeter`.
  const [meterChoice,        setMeterChoice]          = useState(restored.meter)
  const meter = useMemo(() => chartMeter(genre, meterChoice), [genre, meterChoice])
  const beatsPerBar = meter.beats
  const [sfStatus,           setSfStatus]             = useState('idle')
  const [sfMsg,              setSfMsg]                = useState('')
  const [selectedKey,        setSelectedKeyState]     = useState(restored.selectedKey)
  // Named song sections for the chart, also used as the plan for generative styles.
  const [arrangement,        setArrangementState]     = useState(restored.arrangement)
  const [currentSection,     setCurrentSection]       = useState(null)
  const [catalogVersion,     setCatalogVersion]       = useState(0)
  const arrangementRef = useRef(restored.arrangement)
  useRemember('backing-tracks', 1, { genre, barCount, chords, tempo, maxLoops, volumes, selectedKey, arrangement, meter: meterChoice })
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
  const runRef          = useRef(0)      // every play() and stop() is a new run; a play() of an older run gives up
  const startingRef     = useRef(false)  // play() is loading its sounds
  const restartTimerRef = useRef(null)
  const genreRef        = useRef(genre)
  const barCountRef     = useRef(barCount)
  const tempoRef        = useRef(tempo)
  const isPlayingRef    = useRef(false)
  const meterChoiceRef  = useRef(restored.meter)
  const beatsPerBarRef  = useRef(meter.beats)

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
  const practiceAheadRef    = useRef(null)        // practice mode: { key } the screen still shows, until the next downbeat
  const scheduleAmbientRef  = useRef(null)
  const rebaseAmbientTempoRef = useRef(() => {})

  useEffect(() => { chordsRef.current    = chords    }, [chords])
  useEffect(() => { volumesRef.current   = volumes   }, [volumes])
  useEffect(() => { maxLoopsRef.current  = maxLoops  }, [maxLoops])
  useEffect(() => { genreRef.current     = genre     }, [genre])
  useEffect(() => { barCountRef.current  = barCount  }, [barCount])
  useEffect(() => { tempoRef.current     = tempo     }, [tempo])

  const meterNow = () => chartMeter(genreRef.current, meterChoiceRef.current)
  /** Another style or meter for the chart that is on the screen: its bars stay, the chords move to the beats of the new bar. */
  const switchMeter = useCallback((nextGenre, nextChoice) => {
    const before = meterNow()
    genreRef.current = nextGenre
    setGenreState(nextGenre)
    meterChoiceRef.current = normalMeter(nextGenre, nextChoice)
    setMeterChoice(meterChoiceRef.current)
    const after = meterNow()
    beatsPerBarRef.current = after.beats
    const moved = remeter(chordsRef.current, before, after)
    if (moved !== chordsRef.current) { chordsRef.current = moved; setChordsState(moved) }
  }, [])
  /** A chart that comes with its own style and meter. */
  const takeChart = useCallback((nextGenre, nextChoice, newChords) => {
    genreRef.current = nextGenre
    setGenreState(nextGenre)
    meterChoiceRef.current = normalMeter(nextGenre, nextChoice)
    setMeterChoice(meterChoiceRef.current)
    beatsPerBarRef.current = meterNow().beats
    chordsRef.current = newChords
    setChordsState(newChords)
    barCountRef.current = progressionBarCount(newChords, beatsPerBarRef.current)
    setBarCountState(barCountRef.current)
  }, [])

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
    const cached = styleCache.current[genreId]
    const kit = drumKitFor(genreId)
    SFP.programChange(DRUM_CHANNEL, kit.program, kit.bank)
    SFP.setMasterStyle(styleMaster(genreId))
    engineRef.current?.setPowerChordChannels(powerChordChannels(genreId, cached))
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
      else registerStyleInstruments(genreName, style)
      styleCache.current[genreName] = style
    }
    if (genreName !== genreRef.current) return
    // A meter the style was not written in is played by the counting session, on the instruments of the style.
    engine.setStyle(meterChoiceRef.current ? countedStyle(style, parseMeter(meterChoiceRef.current)) : style)
    engine.setHumanizerConfig(HUMAN_PRESETS[GENRE_HUMAN[genreName]] ?? HUMAN_PRESETS.jazz)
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

  /** Say which key the chart is in, without moving its chords (setKey transposes them). */
  const declareKey = useCallback((root, type) => {
    selectedKeyRef.current = { root, type }
    setSelectedKeyState(selectedKeyRef.current)
  }, [])

  // ── Stop ────────────────────────────────────────────────────────────────────
  // Practice mode changes key and tempo a moment before the downbeat. The screen follows on the downbeat, or at once when
  // the student stops or edits a chord in between. It reads the refs, so whatever was changed meanwhile stays.
  const showPractice = useCallback(() => {
    if (!practiceAheadRef.current) return
    practiceAheadRef.current = null
    setChordsState(chordsRef.current)
    setSelectedKeyState(selectedKeyRef.current)
    setTempoState(tempoRef.current)
  }, [])

  /**
   * @param {boolean} hard  If true, stop immediately. Default false = soft stop
   *   (waits for progression boundary, plays Ending if available).
   */
  const stop = useCallback((hard = false) => {
    showPractice()
    // A play() that still loads its sounds, or is about to restart, is cancelled
    runRef.current++
    clearTimeout(restartTimerRef.current)
    startingRef.current = false
    setIsLoading(false)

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
  }, [showPractice])

  // ── Play ─────────────────────────────────────────────────────────────────────
  // `opts.loops` (video export) overrides Repeats for this run only. `play` is also used as a click
  // handler, so anything that isn't a plain { loops } object is ignored. Resolves true once playing.
  const play = useCallback(async (opts) => {
    stop(true)                        // whatever still plays, an ending too: two bands must never sound together
    const run = runRef.current
    const cancelled = () => run !== runRef.current   // stopped, another style chosen, or the page left, while loading
    startingRef.current = true
    loopsOverrideRef.current = Number.isInteger(opts?.loops) && opts.loops > 0 ? opts.loops : null
    setIsLoading(true)
    let started = false
    try {
      // ── Ambient pad mode — bypass .sty engine, play chords via SoundFont directly ──
      if (isAmbientGenre(genreRef.current)) {
        await SFP.freeUnusedPacks(presetsForGenre(genreRef.current))
        await ensureSF2(presetsForGenre(genreRef.current))
        if (cancelled()) return false
        const { gm, channel } = AMBIENT_GENRES[genreRef.current]
        ambientChannelRef.current = channel
        SFP.programChange(channel, gm)
        SFP.setMasterStyle(styleMaster(genreRef.current))
        SFP.setGain(SFP.SYNTH_GAIN)
        SFP.plainChannel(channel, AMBIENT_VOLUME)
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
          const span = chordSpans(chordsArr, beatsPerBarRef.current || 4)[idx]
          const rate = clockRate(meterNow())
          const barMs = span.beats * (60000 / bpm / rate)
          ambientAnchorRef.current = {
            audioTime: SFP.getAudioContext()?.currentTime ?? 0,
            startBeat: span?.startBeat ?? 0,
            beatDuration: 60 / bpm / rate,
          }

          // Note off previous chord
          for (const note of ambientNotesRef.current) SFP.noteOff(ambientChannelRef.current, note)

          // Note on new chord
          const notes = ambientChordToMidi(oldChordToSymbol(chord))
          for (const note of notes) SFP.noteOn(ambientChannelRef.current, note, 80)
          ambientNotesRef.current = notes
          ambientBarIdxRef.current = idx

          setCurrentBar(Math.floor(span.startBeat / beatsPerBarRef.current))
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
      if (cancelled()) return false
      // Load exactly the instrument packs this style uses (cached after first time)
      await SFP.freeUnusedPacks(presetsForGenre(genreRef.current, styleCache.current[genreRef.current]))
      await ensureStyleSounds(genreRef.current)
      if (cancelled()) return false
      // SF2 might have just finished loading — re-apply program overrides now
      // that programChange() will actually take effect.
      applyInstrumentOverrides(genreRef.current)

      const engine = engineRef.current
      const bpm    = tempoRef.current
      const bpb    = beatsPerBarRef.current

      engine.setTempo(bpm)
      // Master gain stays at a safe headroom; per-channel volumes are handled below.
      engine.setGain(SFP.SYNTH_GAIN)
      applyAllVolumes(volumesRef.current)

      engine.setChordProgression(chartForBand(chordsRef.current, bpb))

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
      }
      engine.setPlannedPasses(loopsOverrideRef.current ?? maxLoopsRef.current)
      engine.onSectionChange = ({ section }) => setCurrentSection(section ?? null)

      // Practice mode. The key and tempo of a round must be set before its first notes are written:
      // done on the downbeat, the first bars still sounded in the old key. The screen follows on the downbeat.
      practiceAheadRef.current = null
      engine.onBeforePass = ({ pass: lc }) => {
        const pc = practiceRef.current
        const ahead = { key: selectedKeyRef.current }
        if (pc.tempoEnabled && lc % pc.tempoEvery === 0) {
          const newTempo = Math.min(300, tempoRef.current + pc.tempoAmount)
          tempoRef.current = newTempo
          engine.setTempo(newTempo)
          practiceAheadRef.current = ahead
        }
        if (pc.transposeEnabled && lc % pc.transposeEvery === 0) {
          const ROOT_NOTES_INT = ['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B']
          const key = selectedKeyRef.current
          const curIdx = ROOT_NOTES_INT.indexOf(key.root)
          if (curIdx >= 0) {
            const newRoot = ROOT_NOTES_INT[(curIdx + pc.transposeSemitones + 12) % 12]
            const transposed = transposeChordProgression(chordsRef.current, pc.transposeSemitones, newRoot, key.type)
            const newKey = { root: newRoot, type: key.type }
            chordsRef.current = transposed
            selectedKeyRef.current = newKey
            engine.setChordProgression(chartForBand(transposed, beatsPerBarRef.current))
            practiceAheadRef.current = ahead
          }
        }
      }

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

        // Loop counting and practice mode. (The engine itself counts the rounds and plays the ending.)
        // Generative styles report the pass themselves (a song form may jump around the chart).
        const wrapped = genBeat
          ? pass > loopCountRef.current
          : lastLoopBeatRef.current >= 0 && loopBeat < lastLoopBeatRef.current
        if (wrapped) {
          loopCountRef.current = genBeat ? pass : loopCountRef.current + 1
          setLoopCountState(loopCountRef.current)

          showPractice()                             // the key and tempo set in onBeforePass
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
      if (cancelled()) return false
      SFP.startCracklingMonitor()
      setIsPlaying(true)
      isPlayingRef.current = true
      started = true
    } catch (err) {
      if (cancelled()) return false
      console.error('[BackingTrackEngine] play error:', err)
      setSfStatus('error')
      setSfMsg(err?.isSoundLoadError
        ? i18n.t('backing.loadFailed')
        : i18n.t('backing.playError', { message: err.message }))
    } finally {
      if (!cancelled()) {
        startingRef.current = false
        setIsLoading(false)
      }
    }
    return started
  }, [stop, showPractice, ensureSF2, ensureStyle, ensureStyleSounds])

  /** Playing, or about to: a change of style or chart goes on with the new one. */
  const isOn = () => isPlayingRef.current || startingRef.current
  const playAgain = useCallback(() => { restartTimerRef.current = setTimeout(() => play(), 100) }, [play])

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
    const beats = chordSpans(chordsRef.current, beatsPerBarRef.current || 4)[idx]?.beats ?? 4
    const remainingBeats = Math.max(0, beats - elapsedBeats)
    const newBd = 60 / Math.max(20, Math.min(300, bpm)) / clockRate(meterNow())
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
    engineRef.current?.setPlannedPasses(loopsOverrideRef.current ?? n)
  }, [])

  const setArrangement = useCallback((plan) => {
    const next = validArrangement(plan)
    arrangementRef.current = next
    setArrangementState(next)
  }, [])

  // A change in the form invalidates the positions printed on a song chart.
  const clearSong = useCallback(() => {
    if (arrangementRef.current?.songTitle) setArrangement(null)
  }, [setArrangement])

  // ── Genre change ─────────────────────────────────────────────────────────────
  const setGenre = useCallback((newGenre) => {
    const wasPlaying = isOn()
    if (wasPlaying) stop(true)          // at once: the old style must not go on with the new instruments

    // A song owns its pulse and meter, even if both happen to match the old style's defaults.
    const keepTempo = Boolean(arrangementRef.current?.songTitle)
    const meter = keepTempo ? meterId(chartMeter(genreRef.current, meterChoiceRef.current)) : meterChoiceRef.current
    switchMeter(newGenre, meter)

    if (!keepTempo) {
      const bpm = GENRE_BPM[newGenre] ?? GENRE_DEFAULTS[newGenre]?.tempo ?? 120
      setTempoState(bpm)
      tempoRef.current = bpm
    }

    // Ambient genres have no .sty file — skip style preload and clear active style
    if (isAmbientGenre(newGenre)) {
      setActiveStyle(null)
    } else {
      // Load the .sty in the background so the Mixer (and any other style-driven
      // UI) reflects the new genre's instruments without waiting for Play.
      ensureStyle(newGenre, { keepTempo }).catch(err => console.warn('[setGenre] style preload failed', err))
    }

    if (wasPlaying) playAgain()
  }, [stop, playAgain, ensureStyle, switchMeter])

  // ── Meter ──────────────────────────────────────────────────────────────────
  /** '7/8', '2+2+3/8'; null goes back to the meter of the style. The bars of the chart stay. */
  const setMeter = useCallback((id) => {
    const wasPlaying = isOn()
    if (wasPlaying) stop(true)
    switchMeter(genreRef.current, id)
    if (wasPlaying) playAgain()
  }, [stop, playAgain, switchMeter])

  // ── Load preset ──────────────────────────────────────────────────────────────
  const loadPreset = useCallback(() => {
    const wasPlaying = isOn()
    if (wasPlaying) stop(true)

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

    clearSong()
    setChordsState(presetChords)
    chordsRef.current  = presetChords
    setBarCountState(newCount)
    barCountRef.current = newCount

    if (wasPlaying) playAgain()
  }, [stop, playAgain, clearSong])

  // ── Bar count change ─────────────────────────────────────────────────────────
  const setBarCount = useCallback((newCount) => {
    const wasPlaying = isOn()
    if (wasPlaying) stop(true)

    const defaults = GENRE_DEFAULTS[genreRef.current] ?? GENRE_DEFAULTS.jazz_swing
    const current  = chordsRef.current.slice(0, newCount)
    const filled   = [
      ...current,
      ...Array.from({ length: Math.max(0, newCount - current.length) }, () => ({
        ...defaults.defaultChord,
        extensions: [...(defaults.defaultChord.extensions || [])],
      })),
    ]

    clearSong()
    setChordsState(filled)
    chordsRef.current   = filled
    setBarCountState(newCount)
    barCountRef.current = newCount

    if (wasPlaying) playAgain()
  }, [stop, playAgain, clearSong])

  // ── Load a song from the bank or from iReal Pro ──────────────────────────────
  // It brings its key, tempo and meter, and a style that suits it unless the current one does already.
  const loadSong = useCallback((song) => {
    const wasPlaying = isOn()
    if (wasPlaying) stop(true)

    const { genre: nextGenre, meter: nextMeter, tempo: nextTempo } = playSong(song, genreRef.current)
    setArrangement(song.arrangement)
    takeChart(nextGenre, nextMeter, song.chords.map(c => ({ ...c, extensions: [...(c.extensions || [])] })))
    setTempoState(nextTempo)
    tempoRef.current = nextTempo
    engineRef.current?.setTempo(nextTempo)
    if (isAmbientGenre(nextGenre)) setActiveStyle(null)
    else ensureStyle(nextGenre, { keepTempo: true }).catch(err => console.warn('[loadSong] style preload failed', err))

    // ── Update selectedKey to match song key ───────────────────────────────────
    if (song.key) {
      const { root, type } = song.key
      setSelectedKeyState({ root, type })
      selectedKeyRef.current = { root, type }
    }

    if (wasPlaying) playAgain()
  }, [stop, playAgain, ensureStyle, takeChart, setArrangement])

  // ── Load saved user progression ──────────────────────────────────────────────
  const loadSavedProgression = useCallback((prog) => {
    const wasPlaying = isOn()
    if (wasPlaying) stop(true)

    const nextGenre = prog.genre ? REMOVED_STYLE_ALIASES[prog.genre] ?? prog.genre : genreRef.current
    takeChart(nextGenre, prog.meter ?? null, prog.chords.map(c => ({ ...c, extensions: [...(c.extensions || [])] })))
    if (!isAmbientGenre(nextGenre)) ensureStyle(nextGenre, { keepTempo: true }).catch(err => console.warn('[loadSavedProgression]', err))

    setArrangement(prog.arrangement)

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

    if (wasPlaying) playAgain()
  }, [stop, playAgain, ensureStyle, takeChart, setArrangement])

  // ── Load a lesson preset ("אלתור בהישג יד") ──────────────────────────────────
  // Fills genre, chords, tempo and key. Never starts playback (stops it if running).
  const loadLessonPreset = useCallback((preset) => {
    if (isOn()) stop(true)
    clearSong()
    const newChords = preset.chords.map(c => ({ ...c, extensions: [...(c.extensions || [])] }))
    takeChart(preset.genre && preset.genre in GENRE_STYLES ? preset.genre : genreRef.current, null, newChords)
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
  }, [stop, ensureStyle, takeChart, clearSong])

  // Another key or an edited chord in mid-song: the band takes it over at the next bar, without restarting its phrase.
  useEffect(() => {
    if (!isPlayingRef.current || isAmbientGenre(genreRef.current)) return
    engineRef.current?.setChordProgression(chartForBand(chords, beatsPerBarRef.current))
  }, [chords])

  // ── Set individual chord ─────────────────────────────────────────────────────
  const setChord = useCallback((barIndex, chord) => {
    showPractice()
    setChordsState(prev => {
      const next = [...prev]
      next[barIndex] = chord
      chordsRef.current = next
      return next
    })
  }, [showPractice])

  // Replace the entire chords array (used for split-bar insertions / removals)
  const replaceChords = useCallback((newChords) => {
    // The chart that was edited is the one on the screen: a key that practice mode set a moment ago does not count yet
    if (practiceAheadRef.current) selectedKeyRef.current = practiceAheadRef.current.key
    // A bar more or less starts the song again, like changing the number of bars. Only the band sessions go on.
    const bpb = beatsPerBarRef.current
    const restart = isOn() && !isAmbientGenre(genreRef.current) && engineRef.current?.getStyle()?.kind !== 'band'
      && progressionBarCount(newChords, bpb) !== progressionBarCount(chordsRef.current, bpb)
    if (restart) stop(true)
    setChordsState(newChords)
    chordsRef.current  = newChords
    const count = progressionBarCount(newChords, beatsPerBarRef.current)
    if (count !== barCountRef.current) clearSong()
    setBarCountState(count)
    barCountRef.current = count
    if (restart) playAgain()
  }, [stop, playAgain, clearSong])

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

  // ── Practice config ──────────────────────────────────────────────────────────
  const setPracticeConfig = useCallback((config) => {
    practiceRef.current = { ...practiceRef.current, ...config }
  }, [])

  // ── Cleanup ──────────────────────────────────────────────────────────────────
  // Leaving the page ends the music there and then, and leaves a neutral level for the ear-training exercises.
  useEffect(() => () => { stop(true); SFP.setMasterStyle() }, [stop])

  // Fretboard look-ahead. Style-engine playback reads the audio clock;
  // ambient pads use the anchor recorded when each chord started.
  const getTransportPosition = useCallback(() => {
    const enginePos = engineRef.current?.getTransportPosition?.()
    if (enginePos?.playing) return enginePos
    const secondsPerBeat = 60 / (tempoRef.current || 120) / clockRate(meterNow())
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
    setGenre, setBarCount, loadPreset, loadSong, setMeter, loadSavedProgression, loadLessonPreset,
    setChord, replaceChords, previewChord,
    setVolume,
    initPlayer: () => {},  // backward-compat no-op

    // New
    currentChordSymbol,
    currentBeat,
    beatsPerBar,
    meter,
    meterChoice,
    getTransportPosition,
    sfStatus,
    sfMsg,
    selectedKey,
    setKey,
    declareKey,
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
