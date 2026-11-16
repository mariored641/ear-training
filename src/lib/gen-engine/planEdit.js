/**
 * planEdit.js — pure editing operations on an arrangement plan, for the UI.
 *
 * The editor always works on a fully resolved plan: sections cover every bar
 * of the chart, and `form` is an explicit list of occurrences
 * `{ id, …overrides }`. Section-level fields are type / label / startBar /
 * bars; everything about how a section is played (transform, energy,
 * buildBars, fill, drop, push, options) lives on the occurrence, so
 * "second chorus → half-time" is one edit.
 *
 * Every function returns a new plain-JSON plan and never mutates its input.
 */

import { barsFromProgression, normalizePlan, SECTION_TYPES, TRANSFORMS } from './arranger.js'

/** Fields that belong to one occurrence of a section in the form. */
export const OCCURRENCE_FIELDS = ['transform', 'energy', 'buildBars', 'fill', 'drop', 'push', 'options', 'label']

const TYPE_LABEL = {
  intro: 'Intro', verse: 'Verse', prechorus: 'Pre-chorus', chorus: 'Chorus', bridge: 'Bridge', solo: 'Solo',
  breakdown: 'Breakdown', interlude: 'Interlude', outro: 'Outro', A: 'A', B: 'B', C: 'C',
}
export const typeLabel = type => TYPE_LABEL[type] ?? type

function uniqueId(base, taken) {
  const stem = String(base).replace(/[^a-zA-Z0-9]+/g, '').toLowerCase() || 's'
  let id = stem, n = 2
  while (taken.has(id)) id = `${stem}${n++}`
  taken.add(id)
  return id
}

function clean(obj) {
  const out = {}
  for (const [k, v] of Object.entries(obj)) {
    if (v == null || v === false || v === 'auto') continue
    if (k === 'transform' && v === 'none') continue
    if (k === 'buildBars' && !v) continue
    if (k === 'options' && !Object.keys(v).length) continue
    out[k] = v
  }
  return out
}

/**
 * Resolve whatever is stored (null, partial, hand-edited) into an editable plan.
 * @param {object|null} arrangement
 * @param {Array<{symbol, beats}>} progression
 * @param {number} bpb
 * @param {object} [style]   generative style (for the default section types)
 */
export function resolvePlan(arrangement, progression, bpb, style) {
  const bars = barsFromProgression(progression, bpb)
  const norm = normalizePlan(arrangement, bars, style)
  const taken = new Set()
  const idMap = new Map()
  const sections = norm.sections.map((s, i) => {
    const id = uniqueId(s.id ?? s.type ?? `s${i + 1}`, taken)
    idMap.set(i, id)
    return { id, type: s.type, label: s.label ?? typeLabel(s.type), startBar: s.startBar, bars: s.bars }
  })
  const form = norm.form.map(({ si, over }) => {
    const base = norm.sections[si]
    const occ = { id: idMap.get(si) }
    // section-level play settings become the occurrence's, explicit overrides win
    for (const f of OCCURRENCE_FIELDS) {
      if (f === 'label') continue
      const v = over?.[f] ?? base[f]
      if (v != null) occ[f] = f === 'options' ? { ...(base.options ?? {}), ...(over?.options ?? {}) } : v
    }
    if (over?.label) occ.label = over.label
    return { id: occ.id, ...clean(occ) }
  })
  return {
    version: 1,
    sections,
    form,
    passes: norm.passes,
    ending: norm.ending,
    intro: norm.intro ?? null,
    auto: !(Array.isArray(arrangement?.sections) && arrangement.sections.length),
    totalBars: bars.length,
  }
}

/** The JSON that is stored and handed to the engine. */
export function toStoredPlan(plan) {
  return {
    version: 1,
    sections: plan.sections.map(s => ({ id: s.id, type: s.type, label: s.label, startBar: s.startBar, bars: s.bars })),
    form: plan.form.map(o => ({ ...o })),
    passes: plan.passes ?? 0,
    ending: plan.ending ?? 'auto',
    ...(plan.intro != null ? { intro: plan.intro } : {}),
  }
}

/** Choose what plays before the form: "auto", "none", or null for the style's default. */
export function setIntro(plan, value) {
  return { ...plan, intro: value ?? null }
}

/** Choose how the song ends: auto | hit | rit | tag | none. */
export function setEnding(plan, value) {
  return { ...plan, ending: value ?? 'auto' }
}

/** Index of the section that contains a bar. */
export function sectionAtBar(plan, bar) {
  return plan.sections.findIndex(s => bar >= s.startBar && bar < s.startBar + s.bars)
}

/**
 * Start a new section at `bar` — or, if a section already starts there, merge
 * it into the one before. Bar 0 always starts a section.
 */
export function toggleBoundary(plan, bar) {
  if (bar <= 0 || bar >= plan.totalBars) return plan
  const si = sectionAtBar(plan, bar)
  if (si < 0) return plan
  const sec = plan.sections[si]
  const sections = plan.sections.map(s => ({ ...s }))
  let form = plan.form.map(o => ({ ...o }))

  if (sec.startBar === bar) {
    // merge into the previous section
    const prev = sections[si - 1]
    prev.bars += sec.bars
    sections.splice(si, 1)
    form = form.filter(o => o.id !== sec.id)
    if (!form.length) form = sections.map(s => ({ id: s.id }))
  } else {
    // split: the new section takes the rest, with a fresh id and the same type
    const taken = new Set(sections.map(s => s.id))
    const head = sections[si]
    const tail = { ...head, id: uniqueId(head.type, taken), startBar: bar, bars: head.startBar + head.bars - bar }
    head.bars = bar - head.startBar
    sections.splice(si + 1, 0, tail)
    form = form.flatMap(o => (o.id === head.id ? [o, { ...o, id: tail.id, label: undefined }] : [o])).map(clean)
  }
  return { ...plan, sections, form, auto: false }
}

/** Change a section's type (and its label, unless the label was customised). */
export function setSectionType(plan, id, type) {
  if (!SECTION_TYPES.includes(type)) return plan
  const sections = plan.sections.map(s => {
    if (s.id !== id) return s
    const custom = s.label && s.label !== typeLabel(s.type) && s.label !== s.type
    return { ...s, type, label: custom ? s.label : typeLabel(type) }
  })
  return { ...plan, sections, auto: false }
}

/** Change how one occurrence in the form is played. */
export function patchOccurrence(plan, formIdx, patch) {
  if (formIdx < 0 || formIdx >= plan.form.length) return plan
  const safe = { ...patch }
  if (safe.transform != null && !TRANSFORMS.includes(safe.transform)) delete safe.transform
  if (safe.energy != null) safe.energy = Math.max(0.05, Math.min(1, Number(safe.energy)))
  const form = plan.form.map((o, i) => {
    if (i !== formIdx) return o
    const merged = { ...o, ...safe }
    for (const k of Object.keys(patch)) if (patch[k] == null) delete merged[k]
    return { id: o.id, ...clean(merged) }
  })
  return { ...plan, form, auto: false }
}

/** Play a section once more, right after this occurrence. */
export function duplicateOccurrence(plan, formIdx) {
  if (formIdx < 0 || formIdx >= plan.form.length) return plan
  const form = plan.form.map(o => ({ ...o }))
  form.splice(formIdx + 1, 0, { id: form[formIdx].id })
  return { ...plan, form, auto: false }
}

/** Remove one occurrence from the form (the last one of the song stays). */
export function removeOccurrence(plan, formIdx) {
  if (plan.form.length <= 1 || formIdx < 0 || formIdx >= plan.form.length) return plan
  const form = plan.form.filter((_, i) => i !== formIdx)
  return { ...plan, form, auto: false }
}

/** Move an occurrence one step earlier (-1) or later (+1) in the form. */
export function moveOccurrence(plan, formIdx, dir) {
  const to = formIdx + dir
  if (formIdx < 0 || formIdx >= plan.form.length || to < 0 || to >= plan.form.length) return plan
  const form = plan.form.map(o => ({ ...o }))
  ;[form[formIdx], form[to]] = [form[to], form[formIdx]]
  return { ...plan, form, auto: false }
}

/** Display rows for the form: one per occurrence, with its section and ordinal ("Chorus 2"). */
export function formRows(plan) {
  const byId = new Map(plan.sections.map(s => [s.id, s]))
  const perType = new Map()
  const totals = new Map()
  for (const o of plan.form) {
    const sec = byId.get(o.id)
    if (sec) totals.set(sec.type, (totals.get(sec.type) ?? 0) + 1)
  }
  return plan.form.map((o, index) => {
    const sec = byId.get(o.id)
    if (!sec) return null
    const n = (perType.get(sec.type) ?? 0) + 1
    perType.set(sec.type, n)
    return {
      index, id: o.id, type: sec.type, bars: sec.bars, startBar: sec.startBar,
      label: o.label ?? sec.label ?? typeLabel(sec.type),
      ordinal: totals.get(sec.type) > 1 ? n : 0,
      transform: o.transform ?? 'none',
      energy: o.energy ?? null,
      buildBars: o.buildBars ?? 0,
      fill: o.fill ?? 'auto',
      drop: !!o.drop, push: !!o.push,
    }
  }).filter(Boolean)
}
