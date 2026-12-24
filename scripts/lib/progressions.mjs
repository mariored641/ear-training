/**
 * progressions.mjs — test progressions for renders and tests.
 *
 * A progression is { name, title, tempo?, chords: [{ symbol, beats }], plan? }.
 * Text form: bars separated by '|', several chords in a bar share it evenly,
 * '%' repeats the previous bar.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { oldChordToSymbol } from '../../src/utils/chordSymbol.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..', '..')

export function parseChart(text, bpb = 4) {
  const out = []
  let prev = null
  for (const rawBar of text.split('|').map(s => s.trim()).filter(Boolean)) {
    const syms = rawBar === '%' && prev ? prev : rawBar.split(/\s+/)
    prev = syms
    // In three, a split bar is 2 + 1, just as in the chord editor.
    if (bpb === 3 && syms.length === 2) {
      out.push({ symbol: syms[0], beats: 2 }, { symbol: syms[1], beats: 1 })
    } else {
      for (const symbol of syms) out.push({ symbol, beats: bpb / syms.length })
    }
  }
  return out
}

const BUILTIN = {
  ii_v_i_keys: {
    title: 'ii-V-I in C, F, Bb, Eb',
    chart: 'Dm7 | G7 | Cmaj7 | % | Gm7 | C7 | Fmaj7 | % | Cm7 | F7 | Bbmaj7 | % | Fm7 | Bb7 | Ebmaj7 | %',
  },
  blues_jazz: {
    title: 'Jazz blues in F (12 bars)',
    chart: 'F7 | Bb7 | F7 | Cm7 F7 | Bb7 | Bdim7 | F7 | Am7b5 D7b9 | Gm7 | C7 | F7 D7 | Gm7 C7',
  },
  blues_rock: {
    title: 'Rock blues in A (12 bars)',
    chart: 'A7 | % | % | % | D7 | % | A7 | % | E7 | D7 | A7 | E7',
  },
  rhythm_changes_a: {
    title: 'Rhythm changes — A section in Bb',
    chart: 'Bbmaj7 G7 | Cm7 F7 | Dm7 G7 | Cm7 F7 | Fm7 Bb7 | Ebmaj7 Ebm6 | Dm7 G7 | Cm7 F7',
  },
  hard_chords: {
    title: 'Hard chords — Giant Steps (8 bars) + m7b5 / alt / sus / slash',
    chart: 'Bmaj7 D7 | Gmaj7 Bb7 | Ebmaj7 | Am7 D7 | Gmaj7 Bb7 | Ebmaj7 F#7 | Bmaj7 | Fm7 Bb7 | ' +
           'Em7b5 | A7alt | Dm7 | G7sus4 | C/E | F/G | Cmaj7#11 | B7#9',
  },
  pop_axis: {
    title: 'Pop I-V-vi-IV in C',
    chart: 'C | G | Am | F | C | G | Am | F',
  },
  modal_vamp: {
    title: 'Modal vamp — D dorian / Eb dorian (So What form, 32 bars)',
    chart: Array(16).fill('Dm7').concat(Array(8).fill('Ebm7'), Array(8).fill('Dm7')).join(' | '),
  },
}

let standards = null
function loadStandards() {
  if (!standards) standards = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', 'jazz-standards.json'), 'utf8'))
  return standards
}

/** A tune from the Preset Library (1460 standards) by title (regex, case-insensitive). */
export function standard(titleRe, bpb = 4) {
  const re = new RegExp(titleRe, 'i')
  const song = loadStandards().find(s => re.test(s.title))
  if (!song) throw new Error(`No standard matches /${titleRe}/`)
  return {
    name: song.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''),
    title: song.title,
    tempo: song.tempo,
    timeSignature: song.timeSignature,
    chords: song.chords.map(c => ({ symbol: oldChordToSymbol(c), beats: c.beats ?? bpb })),
  }
}

/**
 * Resolve a progression by built-in name, 'std:<title regex>', or a JSON file
 * ({ title?, tempo?, chords: "chart" | [{symbol, beats}] | ["Dm7", …], plan?, passes? }).
 */
export function loadProgression(ref, bpb = 4) {
  if (BUILTIN[ref]) return { name: ref, title: BUILTIN[ref].title, chords: parseChart(BUILTIN[ref].chart, bpb) }
  if (ref.startsWith('std:')) return standard(ref.slice(4), bpb)
  if (fs.existsSync(ref)) {
    const j = JSON.parse(fs.readFileSync(ref, 'utf8'))
    let chords = j.chords
    let extra = {}
    if (typeof chords === 'string' && chords.startsWith('std:')) {
      const std = standard(chords.slice(4), bpb)
      chords = std.chords
      extra = { tempo: std.tempo }
    } else if (typeof chords === 'string') chords = parseChart(chords, bpb)
    else if (Array.isArray(chords) && typeof chords[0] === 'string') chords = chords.map(symbol => ({ symbol, beats: bpb }))
    return { ...extra, ...j, name: j.name ?? path.basename(ref, path.extname(ref)), title: j.title ?? path.basename(ref), chords }
  }
  throw new Error(`Unknown progression "${ref}". Built-in: ${Object.keys(BUILTIN).join(', ')}; or std:<title>; or a JSON file.`)
}

export const BUILTIN_PROGRESSIONS = Object.keys(BUILTIN)
