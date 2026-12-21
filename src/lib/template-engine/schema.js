/**
 * schema.js — template styles (kind: "template"): validation, channels,
 * instruments and mixer groups.
 *
 * A template style is a whole recorded/composed performance (any length, any
 * number of parts) whose pitches are stored relative to its chord chart, so it
 * can be replayed over other chords. See docs/template-styles.md.
 */
import { AVAILABLE_PROGRAMS } from '../gen-engine/schema.js'

// Both composed bands and recorded templates assign independent tracks to mixer groups.
export const hasTrackMix = style => style?.kind === 'template' || style?.kind === 'band'

export const TEMPLATE_SCHEMA = 1
export const DRUM_CHANNEL = 9

/** GM program → the closest program that exists in the SoundFont packs. */
const PROGRAM_FALLBACK = {
  1: 0, 3: 2, 5: 4, 6: 4, 7: 2,
  8: 14, 9: 14, 10: 14, 11: 14, 12: 14, 13: 14, 15: 14,
  16: 4, 17: 4, 18: 4, 19: 4, 20: 4, 21: 4, 22: 4, 23: 4,
  30: 29, 31: 29,
  35: 33, 37: 36, 38: 36, 39: 36,
  40: 48, 41: 48, 42: 48, 43: 48, 44: 48, 45: 48, 46: 25, 47: 48,
  49: 48, 51: 50, 53: 52, 54: 52, 55: 48,
}
export function playableProgram(program) {
  const p = Number(program) || 0
  if (AVAILABLE_PROGRAMS.includes(p)) return p
  if (p in PROGRAM_FALLBACK) return PROGRAM_FALLBACK[p]
  if (p >= 56 && p <= 79) return 48   // brass, reeds, pipes → strings
  if (p >= 80 && p <= 87) return 29   // synth leads → overdriven guitar
  if (p >= 88 && p <= 103) return 89  // pads and fx → warm pad
  if (p >= 104 && p <= 111) return 25 // ethnic plucks → steel guitar
  return 0
}

/** Mixer group of a track (the app's mixer has piano, bass, guitar, pad, melody, drums). */
export function groupOf(track) {
  if (track.channel === DRUM_CHANNEL || track.role === 'drums') return 'drums'
  if (track.role === 'bass') return 'bass'
  if (track.role === 'lead') return 'melody'
  const p = track.sourceProgram ?? track.program
  if (p <= 15) return 'piano'
  if (p >= 24 && p <= 31) return 'guitar'
  if (p >= 32 && p <= 39) return 'bass'
  if ((p >= 40 && p <= 55) || (p >= 88 && p <= 103)) return 'pad'
  return 'melody'
}

/** Mixer channel index of each group (matches CHANNEL_KEY_TO_INDEX in the hook). */
export const GROUP_MIXER_CHANNEL = { piano: 0, bass: 1, guitar: 2, pad: 3, melody: 4, drums: 9 }

/** MIDI channels the style plays on. */
export const templateChannels = style => [...new Set((style.tracks ?? []).map(t => t.channel))]

/** { channel: program } for every melodic track. */
export function templatePrograms(style) {
  const out = {}
  for (const t of style.tracks ?? []) if (t.channel !== DRUM_CHANNEL) out[t.channel] = t.program
  return out
}

export function validateTemplate(style) {
  const errors = [], warnings = []
  const err = m => errors.push(m)
  if (!style || typeof style !== 'object') return { valid: false, errors: ['Style is null'], warnings }
  if (style.kind !== 'template') err(`kind must be "template" (got ${style.kind})`)
  if (style.schema !== TEMPLATE_SCHEMA) err(`schema must be ${TEMPLATE_SCHEMA}`)
  if (!style.id) err('Missing id')
  if (!Array.isArray(style.chart) || !style.chart.length) err('Missing chart (progression of the source)')
  if (!(style.bars > 0)) err('Missing bars')
  if (!(style.ppq > 0)) err('Missing ppq')
  const chans = new Set()
  for (const t of style.tracks ?? []) {
    if (chans.has(t.channel)) err(`Two tracks on channel ${t.channel}`)
    chans.add(t.channel)
    if (t.channel !== DRUM_CHANNEL && !AVAILABLE_PROGRAMS.includes(t.program)) err(`${t.name}: program ${t.program} is not in the SoundFont packs`)
    for (const n of t.notes ?? []) {
      if (n[0] < 0 || n[0] >= style.bars) { err(`${t.name}: note outside the bars`); break }
    }
  }
  if (!style.tracks?.length) err('No tracks')
  for (const b of style.ending?.bars ?? []) if (b < 0 || b >= style.bars) err(`ending bar ${b} outside the template`)
  return { valid: errors.length === 0, errors, warnings }
}
