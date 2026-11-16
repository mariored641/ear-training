/**
 * schema.js — validation of generative styles (kind: 'generative', schema 1).
 * The full schema is documented in docs/generative-styles/DESIGN.md.
 *
 * validateGenStyle(style) → { valid, errors, warnings }
 */

import { KIT } from './drums.js'
import { TRANSFORMS } from './arranger.js'

/** GM programs that exist in public/soundfonts/packs-v1 (bank 0). No new packs are added for generative styles. */
export const AVAILABLE_PROGRAMS = [0, 2, 4, 14, 24, 25, 26, 27, 28, 29, 32, 33, 34, 36, 48, 50, 52, 89]

const BASS_GENS = ['walking', 'twofeel', 'pattern']
const GUITAR_SHAPES = ['strum', 'jazz', 'funk', 'power']
const VOICINGS = ['rootless', 'shell', 'triad', 'quartal']

export function validateGenStyle(style) {
  const errors = [], warnings = []
  const err = m => errors.push(m), warn = m => warnings.push(m)
  if (!style || typeof style !== 'object') return { valid: false, errors: ['Style is null'], warnings }
  if (style.kind !== 'generative') err(`kind must be "generative" (got ${style.kind})`)
  if (!style.id) err('Missing id')
  if (!style.name) warn('Style has no name')
  if (!(style.tempo >= 30 && style.tempo <= 320)) err(`tempo out of range: ${style.tempo}`)
  const m = /^(\d+)\/(\d+)$/.exec(style.timeSignature ?? '')
  if (!m) err(`Bad timeSignature: ${style.timeSignature}`)
  const bpb = m ? Number(m[1]) : 4
  const sw = style.feel?.swing
  if (sw != null && sw !== 'auto' && !(sw >= 0.5 && sw <= 0.8)) err(`feel.swing must be "auto" or 0.5–0.8 (got ${sw})`)
  if (!style.provenance) warn('No provenance — every style should say what influenced it')

  for (const [role, program] of Object.entries(style.instruments ?? {})) {
    if (!AVAILABLE_PROGRAMS.includes(program)) err(`instruments.${role}: GM program ${program} is not in the SoundFont packs`)
  }

  const checkPat = (where, pat, companion) => {
    if (typeof pat !== 'string' || !pat.length) { err(`${where}: missing pattern`); return }
    const bars = pat.split('|')
    const n = bars[0].length
    if (n % bpb !== 0) err(`${where}: ${n} steps do not divide into ${bpb} beats`)
    if (bars.some(b => b.length !== n)) err(`${where}: bars of unequal length`)
    if (companion != null) {
      const cb = String(companion).split('|')
      if (cb.length !== bars.length || cb.some(b => b.length !== n)) err(`${where}: prob/opt string does not match the pattern shape`)
    }
  }

  // ── drums ──
  const d = style.drums
  if (!d) warn('No drums')
  else {
    const grooves = d.grooves ?? {}
    if (!Object.keys(grooves).length) err('drums.grooves is empty')
    for (const [name, g] of Object.entries(grooves)) {
      if (!Array.isArray(g.lanes) || !g.lanes.length) { err(`drums.grooves.${name}: no lanes`); continue }
      g.lanes.forEach((lane, i) => {
        const where = `drums.grooves.${name}.lanes[${i}]`
        if (KIT[lane.inst] == null && typeof lane.inst !== 'number') err(`${where}: unknown instrument "${lane.inst}"`)
        if (Array.isArray(lane.steps)) {
          const per = lane.steps.length / (lane.bars ?? 1)
          if (!Number.isInteger(per) || per % bpb !== 0) err(`${where}: ${lane.steps.length} numeric steps do not fit ${lane.bars ?? 1} bar(s) of ${bpb} beats`)
        } else checkPat(where, lane.pat, lane.prob)
      })
    }
    for (const tier of d.tiers ?? []) if (!grooves[tier.groove]) err(`drums.tiers: unknown groove "${tier.groove}"`)
    if (!d.tiers?.length) warn('drums.tiers missing — the first groove is always used')
  }

  // ── pattern pools ──
  const checkPool = (where, pool) => {
    if (!Array.isArray(pool) || !pool.length) { err(`${where}: empty pattern pool`); return }
    pool.forEach((e, i) => checkPat(`${where}[${i}]`, e.pat, e.opt))
    if (!pool.some(e => !e.turn)) err(`${where}: needs at least one non-turn pattern`)
  }
  const eachTier = (cfg, fn) => { if (cfg.tiers?.length) cfg.tiers.forEach((t, i) => fn({ ...cfg, ...t }, `tiers[${i}]`)); else fn(cfg, '') }

  if (!style.bass) warn('No bass')
  else eachTier(style.bass, (cfg, where) => {
    const gen = cfg.gen
    if (!BASS_GENS.includes(gen)) err(`bass.${where}: gen must be one of ${BASS_GENS.join('/')} (got ${gen})`)
    if (gen === 'pattern') checkPool(`bass.${where}.patterns`, cfg.patterns)
    const r = cfg.range ?? [28, 55]
    if (!(r[0] >= 23 && r[1] <= 67 && r[1] - r[0] >= 12)) err(`bass.${where}: range ${r} is not a bass range`)
  })
  for (const part of ['keys', 'guitar']) {
    const cfg = style[part]
    if (!cfg) continue
    eachTier(cfg, (c, where) => {
      checkPool(`${part}.${where}.patterns`, c.patterns)
      if (part === 'guitar' && c.shape && !GUITAR_SHAPES.includes(c.shape)) err(`guitar.${where}: unknown shape "${c.shape}"`)
      if (part === 'keys' && c.voicing?.type && !VOICINGS.includes(c.voicing.type)) err(`keys.${where}: unknown voicing "${c.voicing.type}"`)
    })
  }
  if (style.pad?.voicing && !VOICINGS.includes(style.pad.voicing)) err(`pad: unknown voicing "${style.pad.voicing}"`)
  if (!style.keys && !style.guitar) warn('No comping instrument (keys/guitar)')

  // ── arrangement defaults ──
  for (const [type, conf] of Object.entries(style.sections ?? {})) {
    if (conf.energy != null && !(conf.energy >= 0 && conf.energy <= 1)) err(`sections.${type}.energy must be 0–1`)
    if (conf.transform && !TRANSFORMS.includes(conf.transform)) err(`sections.${type}.transform: unknown "${conf.transform}"`)
    if (conf.groove && !style.drums?.grooves?.[conf.groove]) err(`sections.${type}.groove: unknown "${conf.groove}"`)
  }
  for (const t of style.arrange?.transforms ?? []) if (!TRANSFORMS.includes(t)) err(`arrange.transforms: unknown "${t}"`)

  return { valid: errors.length === 0, errors, warnings }
}

/** Channels (SoundFontPlayer indices) a generative style can sound on. */
export function genStyleChannels(style) {
  const out = []
  if (style.drums) out.push(9)
  if (style.bass) out.push(1)
  if (style.keys) out.push(0)
  if (style.guitar) out.push(2)
  if (style.pad) out.push(3)
  return out
}
