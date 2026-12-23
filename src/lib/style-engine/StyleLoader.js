/**
 * StyleLoader.js — Load native-JSON style files from public/styles-native/.
 *
 * Replaces the old `fetch(.sty).then(parseSty)` runtime path. The JSON files
 * are byte-equivalent to what `parseSty()` produced (see scripts/sty-to-native.mjs
 * + scripts/verify-native-parity.mjs for the guarantee).
 *
 * Production code paths should call `loadStyleById(id)` where `id` matches an
 * entry id in `useBackingTrackEngine.js`'s GENRE_CATALOG. File-upload UI paths
 * (where the user pulls an arbitrary .sty from their disk) still go through
 * `parseSty` in `StyleParser.js` — this loader is for shipped presets only.
 */

import { bandStyle } from '../band/styles.js'
import { remapLatinKit } from './latinKit.js'

const INDEX_URL = '/styles-native/index.json'

let indexPromise = null

export function loadIndex() {
  if (!indexPromise) {
    indexPromise = fetch(INDEX_URL)
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status} — ${INDEX_URL}`)
        return r.json()
      })
      .catch(err => {
        // Allow retry on transient failures
        indexPromise = null
        throw err
      })
  }
  return indexPromise
}

export async function loadStyleByPath(relativePath) {
  const url = `/styles-native/${relativePath}`
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status} — ${url}`)
  return res.json()
}

// ── Generative styles (kind: 'generative') ────────────────────────────────────
// Listed in their own index so the Yamaha parity checks (which walk index.json
// and compare every entry to its source .sty) are not affected.

const GEN_INDEX_URL = '/styles-native/gen/index.json'
let genIndexPromise = null

export function loadGenIndex() {
  if (!genIndexPromise) {
    genIndexPromise = fetch(GEN_INDEX_URL)
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status} — ${GEN_INDEX_URL}`)
        return r.json()
      })
      .catch(err => {
        genIndexPromise = null
        throw err
      })
  }
  return genIndexPromise
}

export const isGenerativeId = id => typeof id === 'string' && id.startsWith('gen_')

// ── Template styles (kind: 'template') ────────────────────────────────────────
// A whole performance (built from a MIDI + its chord chart by
// scripts/midi-to-template.mjs) replayed over the user's chords.

const TPL_INDEX_URL = '/styles-native/tpl/index.json'
let tplIndexPromise = null

export function loadTemplateIndex() {
  if (!tplIndexPromise) {
    tplIndexPromise = fetch(TPL_INDEX_URL)
      .then(r => {
        if (!r.ok) throw new Error(`HTTP ${r.status} — ${TPL_INDEX_URL}`)
        return r.json()
      })
      .catch(err => {
        tplIndexPromise = null
        throw err
      })
  }
  return tplIndexPromise
}

export const isTemplateId = id => typeof id === 'string' && id.startsWith('tpl_')

export async function loadStyleById(id) {
  const band = bandStyle(id)
  if (band) return band
  if (isTemplateId(id)) {
    const idx = await loadTemplateIndex()
    const entry = idx.styles.find(s => s.id === id)
    if (!entry) throw new Error(`Unknown template style id: ${id}`)
    return loadStyleByPath(entry.path)
  }
  if (isGenerativeId(id)) {
    const gen = await loadGenIndex()
    const entry = gen.styles.find(s => s.id === id)
    if (!entry) throw new Error(`Unknown generative style id: ${id}`)
    return loadStyleByPath(entry.path)
  }
  const idx = await loadIndex()
  const entry = idx.styles.find(s => s.id === id)
  if (!entry) throw new Error(`Unknown style id: ${id}`)
  const style = await loadStyleByPath(entry.path)
  return remapLatinKit({ ...style, id })
}
