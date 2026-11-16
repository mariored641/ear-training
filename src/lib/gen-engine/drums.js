/**
 * drums.js — drum generators: probabilistic groove lanes, algorithmic fills,
 * builds (snare rolls), crashes, ensemble hits and the count-in.
 *
 * A groove is a set of lanes. A lane is a step pattern for one kit piece:
 *   pat  — one char per step ('|' separates bars of a multi-bar groove)
 *          X accent · x normal · o soft · g ghost · . rest
 *   prob — optional, same length; digit d = probability d/10 for that step
 * Probabilistic steps are resolved once per (section instance, cell bar), so
 * a groove stays coherent inside a section and differs between sections; a
 * small per-bar mutation keeps it alive.
 */

import { rngFor, clamp, lerp } from './rng.js'

export const KIT = {
  kick: 36, snare: 38, rim: 37, clap: 39,
  hat: 42, hatPedal: 44, hatOpen: 46,
  ride: 51, rideBell: 53, crash: 49, crash2: 57, splash: 55, china: 52,
  tomH: 50, tomHM: 48, tomM: 47, tomL: 45, tomF: 43, tomFL: 41,
  tamb: 54, cowbell: 56, shaker: 70, cabasa: 69, clave: 75,
  congaMute: 62, congaHi: 63, congaLo: 64, bongoHi: 60, bongoLo: 61,
  timbHi: 65, timbLo: 66, agogoHi: 67, agogoLo: 68, triangle: 81, triangleMute: 80,
  woodHi: 76, woodLo: 77, guiro: 73,
}

const DEFAULT_VEL = {
  kick: 104, snare: 100, rim: 84, clap: 92, hat: 76, hatPedal: 62, hatOpen: 84,
  ride: 80, rideBell: 88, crash: 104, crash2: 100, splash: 92, china: 100,
  tomH: 96, tomHM: 96, tomM: 98, tomL: 98, tomF: 100, tomFL: 102,
  tamb: 70, cowbell: 78, shaker: 62, cabasa: 60, clave: 80,
  congaMute: 72, congaHi: 78, congaLo: 80, bongoHi: 72, bongoLo: 74,
  timbHi: 84, timbLo: 84, agogoHi: 70, agogoLo: 70, triangle: 60, triangleMute: 56,
  woodHi: 72, woodLo: 72, guiro: 64,
}

const LEVELS = { X: 1.18, x: 1.0, o: 0.74, g: 0.36 }
const DRUM_DUR = 0.1

const compiled = new WeakMap()

/** Parse a lane's pat/prob strings (or numeric `steps`) once. */
export function compileLane(lane) {
  let c = compiled.get(lane)
  if (c) return c
  if (Array.isArray(lane.steps)) {
    // numeric form (analyzer output): [{ p, v, t }] per step, `bars` bars long
    const bars = lane.bars ?? 1
    c = {
      bars,
      stepsPerBar: lane.steps.length / bars,
      steps: lane.steps.map(s => ({ level: s.p > 0 ? (s.v ?? 1) : 0, p: s.p ?? 1, t: s.t ?? 0, abs: s.vel ?? null })),
    }
  } else {
    const barsPat = String(lane.pat).split('|')
    const barsProb = lane.prob ? String(lane.prob).split('|') : []
    const stepsPerBar = barsPat[0].length
    const steps = []
    barsPat.forEach((bp, bi) => {
      for (let i = 0; i < stepsPerBar; i++) {
        const ch = bp[i] ?? '.'
        const pc = barsProb[bi]?.[i]
        steps.push({
          level: LEVELS[ch] ?? 0,
          p: pc >= '0' && pc <= '9' ? Number(pc) / 10 : 1,
          t: 0, abs: null,
        })
      }
    })
    c = { bars: barsPat.length, stepsPerBar, steps }
  }
  compiled.set(lane, c)
  return c
}

/**
 * Beat position (within the bar) of a pattern step, applying the feel.
 * feel = { swing8, swing16 } — fractions of the beat (0.5 = straight).
 */
export function stepBeat(step, stepsPerBar, bpb, feel) {
  const spb = stepsPerBar / bpb
  const beat = Math.floor(step / spb)
  const sub = step - beat * spb
  let frac
  if (spb === 2) frac = sub === 0 ? 0 : feel.swing8
  else if (spb === 4) {
    if (feel.swing8 !== 0.5) { const a = feel.swing8; frac = [0, a / 2, a, a + (1 - a) / 2][sub] }
    else { const a = feel.swing16; frac = [0, a * 0.5, 0.5, 0.5 + a * 0.5][sub] }
  } else frac = sub / spb
  return beat + frac
}

export const msToBeats = (ms, tempo) => (ms * tempo) / 60000

function baseVel(ctx, inst) {
  return ctx.style.drums.vel?.[inst] ?? DEFAULT_VEL[inst] ?? 90
}

function hit(notes, inst, position, velocity, extra) {
  const pitch = typeof inst === 'number' ? inst : KIT[inst]
  if (pitch == null) return
  notes.push({ pitch, velocity: clamp(Math.round(velocity), 1, 127), position, duration: DRUM_DUR, ...extra })
}

/** Pick the groove for this bar: explicit name, else the energy tier. */
export function pickGroove(ctx) {
  const d = ctx.style.drums
  if (ctx.grooveName && d.grooves[ctx.grooveName]) return d.grooves[ctx.grooveName]
  const tiers = d.tiers ?? []
  for (const tier of tiers) if (ctx.energy <= tier.maxE) return d.grooves[tier.groove]
  const last = tiers[tiers.length - 1]
  return d.grooves[last?.groove] ?? Object.values(d.grooves)[0]
}

/**
 * Realise the groove for one bar.
 * @param {object} ctx  bar context (see session.js)
 * @param {object} [opts] { only: role[] , except: role[] }
 */
export function drumGroove(ctx, opts = {}) {
  const groove = pickGroove(ctx)
  const notes = []
  if (!groove) return notes
  const d = ctx.style.drums
  const E = ctx.energy
  const timingMs = d.human?.timingMs ?? 3
  const velJit = d.human?.vel ?? 5
  const variation = d.variation ?? 0.05
  const timeOverride = ctx.time && ctx.time !== 'default' ? ctx.time : null
  let hasPedalLane = false

  groove.lanes.forEach((lane, li) => {
    const role = lane.role ?? 'perc'
    if (opts.only && !opts.only.includes(role)) return
    if (opts.except && opts.except.includes(role)) return
    if (lane.minE != null && E < lane.minE) return
    if (lane.maxE != null && E > lane.maxE) return
    if (lane.when === 'mid' && !ctx.phrase.isMid) return
    if (lane.when === 'end' && !ctx.phrase.isEnd) return
    if (lane.when === 'notEnd' && ctx.phrase.isEnd) return
    if (lane.inst === 'hatPedal') hasPedalLane = true

    const c = compileLane(lane)
    const cellBar = ctx.sec.barIn % c.bars
    const jit = rngFor(ctx.seed, 'dj', ctx.t, li)
    const push = msToBeats(lane.pushMs ?? 0, ctx.tempo)
    const spb = c.stepsPerBar / ctx.bpb

    for (let s = 0; s < c.stepsPerBar; s++) {
      const st = c.steps[cellBar * c.stepsPerBar + s]
      if (!st || !st.level) continue
      if (st.p < 1) {
        const p = clamp(st.p + (E - 0.5) * 0.5 * (lane.eScale ?? 1), 0.02, 0.98)
        // 'fresh' lanes (jazz comping) re-roll every bar; others stay coherent per section
        let on = (lane.fresh
          ? rngFor(ctx.seed, 'dl', ctx.t, li, s)
          : rngFor(ctx.seed, 'dl', ctx.sec.key, li, cellBar, s)).next() < p
        if (!lane.fresh && rngFor(ctx.seed, 'dm', ctx.t, li, s).next() < variation) on = !on
        if (!on) continue
      }
      let inst = lane.inst
      let level = st.level
      if (role === 'time' && timeOverride && timeOverride !== lane.inst) {
        const onBeat = s % spb === 0
        if (timeOverride === 'hatOpen') inst = (level > 1.1 || onBeat) ? 'hatOpen' : 'hat'
        else if (timeOverride === 'crash') { if (!onBeat) continue; inst = 'crash'; level *= 0.8 }
        else inst = timeOverride
      }
      const ghost = level < 0.5
      const eScale = ghost ? lerp(0.9, 1.06, E) : lerp(0.78, 1.12, E)
      const v = st.abs != null
        ? st.abs * lerp(0.85, 1.1, E)
        : (lane.vel ?? baseVel(ctx, inst)) * level * eScale
      const pos = stepBeat(s, c.stepsPerBar, ctx.bpb, ctx.feel) + push + st.t +
        msToBeats(jit.gauss() * timingMs, ctx.tempo)
      hit(notes, inst, Math.max(0, pos), v + jit.gauss() * velJit, { role })
    }
  })

  // Riding a cymbal frees the left foot: hi-hat pedal on the backbeats.
  if (timeOverride && /ride|crash/.test(timeOverride) && !hasPedalLane &&
      (!opts.only || opts.only.includes('time')) && d.pedalWithRide !== false) {
    for (let b = 1; b < ctx.bpb; b += 2) hit(notes, 'hatPedal', b, baseVel(ctx, 'hatPedal') * lerp(0.8, 1.05, E), { role: 'time' })
  }
  return notes
}

// ─── Fills ────────────────────────────────────────────────────────────────────

const CELLS16 = {
  dense:  ['xxxx', 'x.xx', 'xx.x', 'xxx.', 'xxxx'],
  mid:    ['x.xx', 'xx.x', 'x.x.', 'xxx.', '..xx', 'x..x'],
  sparse: ['x.x.', 'x...', 'x..x', '..x.', 'x.x.'],
}
const CELLS12 = {
  dense:  ['xxx', 'x.x', '.xx', 'xx.', 'xxx'],
  mid:    ['x.x', '..x', '.xx', 'x..', 'x.x'],
  sparse: ['..x', 'x..', 'x.x', '...'],
}
const CELLS8 = {
  dense:  ['xx', 'xx', 'x.', '.x'],
  mid:    ['xx', 'x.', '.x'],
  sparse: ['x.', '.x', '..'],
}
const TOM_PATH = ['tomH', 'tomM', 'tomL', 'tomF']

/**
 * Generate a fill at the end of the bar.
 * @param {number} size 1 = last beat, 2 = last two beats, 3 = (nearly) the whole bar
 * @returns {{ notes, start, keepTime }} — the groove is muted from `start`
 */
export function drumFill(ctx, size) {
  const d = ctx.style.drums
  const kind = d.fills?.feel ?? (ctx.feel.swing8 !== 0.5 ? 'triplet' : 'straight')
  const bpb = ctx.bpb
  const rng = rngFor(ctx.seed, 'fill', ctx.t)
  const E = ctx.energy
  const maxSize = d.fills?.maxSize ?? 3
  size = Math.min(size, maxSize)
  let beats = size >= 3 ? (rng.chance(0.45) ? bpb : bpb - 1) : size
  beats = Math.min(beats, bpb)
  const start = bpb - beats
  const notes = []
  const soft = kind === 'latin' || kind === 'ballad' || kind === 'brush'
  const velScale = lerp(0.7, 1.06, E) * (soft ? 0.82 : 1) * (d.fills?.vel ?? 1)

  const cells = kind === 'triplet' ? CELLS12 : kind === 'latin' ? CELLS8 : CELLS16
  const slots = kind === 'triplet' ? 3 : kind === 'latin' ? 2 : 4
  const tierName = E > 0.7 ? 'dense' : E > 0.4 ? 'mid' : 'sparse'
  const pool = kind === 'ballad'
    ? (E > 0.6 ? cells.mid : cells.sparse)
    : tierName === 'dense' ? cells.dense.concat(cells.mid) : cells[tierName]

  // how far the fill travels around the kit
  const useToms = kind === 'triplet' ? (size >= 3 && E > 0.55)
    : kind === 'latin' ? size >= 2
    : (size >= 2 || E > 0.6)
  const totalHitsEstimate = beats * slots
  let hitIdx = 0
  let lastWasRest = false

  for (let b = 0; b < beats; b++) {
    const beatPos = start + b
    let cell = rng.pick(pool)
    if (b === beats - 1 && cell.replace(/\./g, '').length === 0) cell = pool[0]
    // voice for this beat: snare first, then travel down the toms
    const progress = beats === 1 ? (useToms && rng.chance(0.5) ? 0.7 : 0) : b / (beats - 1)
    for (let i = 0; i < slots; i++) {
      hitIdx++
      if (cell[i] !== 'x') { lastWasRest = true; continue }
      const g = (b * slots + i) / Math.max(1, totalHitsEstimate - 1)
      let inst = 'snare'
      if (useToms && progress > 0.3) {
        const span = (progress - 0.3) / 0.7
        const ti = clamp(Math.floor(span * TOM_PATH.length + i / slots * 0.99), 0, TOM_PATH.length - 1)
        inst = TOM_PATH[ti]
      }
      if (kind === 'latin' && !useToms) inst = rng.chance(0.5) ? 'rim' : 'snare'
      const sub = kind === 'triplet' ? i / 3
        : kind === 'latin' ? (i === 0 ? 0 : ctx.feel.swing8)
        : [0, ctx.feel.swing16 * 0.5, 0.5, 0.5 + ctx.feel.swing16 * 0.5][i]
      const accent = (i === 0 || lastWasRest) ? 1.08 : 0.92
      const v = baseVel(ctx, inst) * velScale * lerp(0.82, 1.1, g) * accent
      hit(notes, inst, beatPos + sub + msToBeats(rng.gauss() * 3, ctx.tempo), v + rng.gauss() * 4, { fill: true, role: 'fill' })
      lastWasRest = false
    }
    // kick anchors the fill on the beat
    if (!soft && rng.chance(0.25 + 0.5 * E)) {
      hit(notes, 'kick', beatPos, baseVel(ctx, 'kick') * velScale * 0.92, { fill: true, role: 'fill' })
    }
  }
  if (!notes.length) {
    hit(notes, 'snare', bpb - (kind === 'triplet' ? 1 / 3 : 0.5), baseVel(ctx, 'snare') * velScale, { fill: true, role: 'fill' })
  }
  // In swing and latin feels the cymbal keeps time through small fills
  const keepTime = (kind === 'triplet' && size <= 2) || kind === 'latin' || (kind === 'ballad' && size === 1)
  return { notes, start, keepTime, size }
}

// ─── Crash, build, hits, count-in ─────────────────────────────────────────────

export function drumCrash(ctx, position = 0, strength = 1) {
  const notes = []
  const rng = rngFor(ctx.seed, 'crash', ctx.t, position)
  const E = Math.max(ctx.energy, 0.45)
  hit(notes, rng.chance(0.3) ? 'crash2' : 'crash', position, baseVel(ctx, 'crash') * lerp(0.8, 1.12, E) * strength, { role: 'crash' })
  hit(notes, 'kick', position, baseVel(ctx, 'kick') * lerp(0.85, 1.1, E) * strength, { role: 'crash' })
  return notes
}

/**
 * Snare-roll build: bar `i` of `n`. Returns the roll + four-on-the-floor kick;
 * the caller mutes the groove's kick/backbeat lanes for the bar.
 */
export function drumBuild(ctx, i, n) {
  const notes = []
  const bpb = ctx.bpb
  const rng = rngFor(ctx.seed, 'build', ctx.t)
  const triplet = ctx.feel.swing8 !== 0.5
  for (let b = 0; b < bpb; b++) {
    const g = (i * bpb + b) / (n * bpb)
    const div = g < 0.25 ? 1 : g < 0.62 ? 2 : (triplet ? 3 : 4)
    for (let k = 0; k < div; k++) {
      const gg = (i * bpb + b + k / div) / (n * bpb)
      const v = lerp(46, 120, Math.pow(gg, 0.85)) * (k === 0 ? 1.06 : 0.94)
      hit(notes, 'snare', b + k / div, v + rng.gauss() * 3, { role: 'build' })
      // the last beat of the build gets the floor tom under the roll
      if (i === n - 1 && b === bpb - 1 && n * bpb >= 4) hit(notes, 'tomF', b + k / div, v * 0.9, { role: 'build' })
    }
    hit(notes, 'kick', b, lerp(78, 116, g), { role: 'build' })
  }
  return notes
}

/** Ensemble hits: kick + snare (crash on accented ones) at the given beat positions. */
export function drumHits(ctx, positions, opts = {}) {
  const notes = []
  const E = Math.max(ctx.energy, 0.5)
  positions.forEach((pos, idx) => {
    const strong = opts.crashAll || (opts.crashFirst !== false && idx === 0)
    hit(notes, 'kick', pos, baseVel(ctx, 'kick') * lerp(0.9, 1.12, E), { role: 'hit' })
    if (strong) hit(notes, 'crash', pos, baseVel(ctx, 'crash') * lerp(0.8, 1.08, E), { role: 'hit' })
    else hit(notes, 'snare', pos, baseVel(ctx, 'snare') * lerp(0.85, 1.08, E), { role: 'hit' })
    if (opts.choke) hit(notes, 'hat', pos, 70, { role: 'hit' })
  })
  return notes
}

/** Soft timekeeping while the band is tacet (stop-time): hi-hat foot on 2 and 4. */
export function drumKeepTime(ctx) {
  const notes = []
  for (let b = 1; b < ctx.bpb; b += 2) hit(notes, 'hatPedal', b, 58, { role: 'time' })
  return notes
}

/** One bar of stick clicks. */
export function drumCountIn(bpb) {
  const notes = []
  for (let b = 0; b < bpb; b++) hit(notes, 'rim', b, b === 0 ? 108 : 92, { role: 'count' })
  return notes
}

/** A roll on one kit piece from beat `from` to `to`, `div` strokes per beat, velocity v0 → v1. */
export function drumRoll(ctx, inst, from, to, div, v0, v1, role = 'ending') {
  const notes = []
  const n = Math.max(1, Math.round((to - from) * div))
  const rng = rngFor(ctx.seed, 'roll', ctx.t, inst)
  for (let i = 0; i < n; i++) hit(notes, inst, from + i / div, lerp(v0, v1, i / Math.max(1, n - 1)) + rng.gauss() * 2, { role })
  return notes
}

/**
 * Final bar of the song.
 *   hit  — band hit: crash + kick (+ floor tom for weight), scaled by the energy the song ends at
 *   soft — after a ritardando: a cymbal swell that dies away under the held chord
 *   roll — jazz: hit, then a cymbal roll that swells through the fermata
 */
export function drumEnding(ctx, kind = 'hit') {
  const notes = []
  const d = ctx.style.drums
  const E = ctx.energy
  const latin = d.fills?.feel === 'latin'
  const lvl = (d.crashLevel ?? 1) < 1 ? lerp(d.crashLevel, 1, 0.5) : 1
  if (kind === 'soft') {
    const v = lerp(50, 88, E) * lvl
    hit(notes, 'crash', 0, v, { role: 'ending' })
    hit(notes, 'kick', 0, lerp(58, 96, E), { role: 'ending' })
    notes.push(...drumRoll(ctx, 'ride', 0.5, ctx.bpb, 2, v * 0.6, v * 0.28))
    return notes
  }
  const e = lerp(0.74, 1.04, clamp((E - 0.3) / 0.6, 0, 1))
  hit(notes, 'crash', 0, 110 * e * lvl, { role: 'ending' })
  hit(notes, 'crash2', 0.02, 94 * e * lvl, { role: 'ending' })
  hit(notes, 'kick', 0, 112 * e, { role: 'ending' })
  if (kind === 'roll') {
    const triplet = ctx.feel.swing8 !== 0.5
    const half = ctx.bpb / 2
    notes.push(...drumRoll(ctx, 'ride', triplet ? 1 / 3 : 0.25, half, triplet ? 3 : 4, 44 * e, 66 * e))
    notes.push(...drumRoll(ctx, 'ride', half, ctx.bpb, triplet ? 3 : 4, 66 * e, 84 * e))
    hit(notes, 'tomF', 0, 84 * e, { role: 'ending' })
  } else if (!latin) hit(notes, 'tomFL', 0, 100 * e, { role: 'ending' })
  return notes
}
