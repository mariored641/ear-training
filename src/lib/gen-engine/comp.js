/**
 * comp.js — comping generators: keys, guitar and pad.
 *
 * Rhythm comes from role patterns (patterns.js); harmony from voicing.js with
 * voice leading carried across bars in ctx.state. A syncopated hit just before
 * a chord change anticipates the new chord and ties over; the next bar then
 * drops its downbeat attack.
 *
 * Keys roles:   C chord · c soft · S staccato · s soft staccato · F chord + low root
 *               L low root · O low octave · H top three · T top note · 1-6 single
 *               voicing notes from the bottom (above the size → an octave up)
 * Guitar roles: D down-strum · d soft down · U up-strum · u soft up · x muted strum
 *               P low-string chug · C pluck · S staccato pluck · 1-6 single strings · B bass string · T top string
 */

import { rngFor, clamp, lerp } from './rng.js'
import { mod12, sameChord } from './theory.js'
import { stepBeat, msToBeats } from './drums.js'
import { pickPattern, activeEvents } from './patterns.js'
import { chooseKeysVoicing, chooseGuitarShape } from './voicing.js'
import { pickTier } from './bass.js'

const isUpper = ch => ch >= 'A' && ch <= 'Z'

/** Position of the next chord change after beat p (may be ≥ bpb). */
function nextChange(ctx, p) {
  const here = ctx.chordAt(p + 0.001)
  for (const seg of ctx.segs) if (seg.start > p + 0.01 && !sameChord(seg.chord, here)) return seg.start
  for (const seg of ctx.nextSegs) if (!sameChord(seg.chord, here)) return seg.start
  return Infinity
}

/** Resolve the rhythm of one bar into hits: [{ p, ch, dur, chord, antic }]. */
function planHits(ctx, cfg, roleKey, st) {
  const bpb = ctx.bpb
  st.mem ??= {}
  const { entry, parsed, barIdx } = pickPattern(ctx, cfg.patterns, roleKey, cfg.select ?? 'section', st.mem)
  const steps = parsed.stepsPerBar
  const stepLen = bpb / steps
  const pos = s => stepBeat(s, steps, bpb, ctx.feel)
  let evs = activeEvents(ctx, parsed, barIdx, roleKey).map(e => ({ ...e }))

  // the previous bar already played this chord early
  if (st.anticipated && evs[0]?.step === 0 && sameChord(st.anticipated, ctx.segs[0].chord)) evs.shift()
  if (ctx.flags.pushedIn && evs[0]?.step === 0) evs.shift()
  st.anticipated = null

  // a held chord must move when the harmony does
  const raw = parsed.rawBars[barIdx]
  if (cfg.reattack !== false) {
    for (let k = 1; k < ctx.segs.length; k++) {
      const seg = ctx.segs[k]
      if (sameChord(seg.chord, ctx.segs[k - 1].chord)) continue
      const s = Math.round(seg.start / stepLen)
      if (evs.some(e => e.step === s)) continue
      if (raw[s] !== '-' && cfg.reattack !== 'always') continue
      let len = 1
      while (s + len < steps && raw[s + len] === '-') len++
      evs.push({ step: s, ch: cfg.reattackCh ?? 'c', len, p: 1 })
    }
    evs.sort((a, b) => a.step - b.step)
  }

  const antWin = cfg.antWindow ?? 0.5
  const hits = evs.map((ev, i) => {
    const p = pos(ev.step)
    const nextPos = i + 1 < evs.length ? pos(evs[i + 1].step) : bpb
    let chord = ctx.chordAt(p + 0.001)
    let dur = Math.min(ev.len * stepLen, nextPos - p + (i + 1 < evs.length ? 0 : 4))
    const change = nextChange(ctx, p)
    let antic = false
    const offbeat = Math.abs(p - Math.round(p)) > 0.05
    // 'always' (jazz): any off-beat hit just before a change plays the new chord.
    // true / 'sync' (grooves): only a genuinely syncopated hit does — not the last
    // note of a steady pulse.
    const prevPos = i > 0 ? pos(evs[i - 1].step) : -9
    const syncopated = cfg.anticipate === 'always' || p - prevPos >= 0.99
    if (cfg.anticipate && offbeat && syncopated && change - p <= antWin + 1e-6 && change <= nextPos + 1e-6) {
      chord = ctx.chordAt(change + 0.001)
      antic = true
      dur = Math.max(dur, change - p + (cfg.anticHold ?? 0.6))
      if (change >= bpb - 1e-6) st.anticipated = chord
    } else if (p + dur > change) {
      dur = change - p
    }
    return { p, ch: ev.ch, dur, chord, antic }
  })
  return { hits, entry }
}

function humanize(ctx, cfg, roleKey) {
  const jit = rngFor(ctx.seed, 'cj', roleKey, ctx.t)
  const push = msToBeats(cfg.pushMs ?? 5, ctx.tempo)
  const ms = cfg.timingMs ?? 4
  return {
    jit,
    at: p => Math.max(0, p + push + msToBeats(jit.gauss() * ms, ctx.tempo)),
    vel: (level, extra = 0) => clamp(Math.round((cfg.vel ?? 76) * level * lerp(0.78, 1.12, ctx.energy) + extra + jit.gauss() * 3.5), 1, 127),
  }
}

// ─── Keys ─────────────────────────────────────────────────────────────────────

function keysVoicing(ctx, cfg, st, chord) {
  const key = `${ctx.t}:${chord.key}`
  if (st.cacheKey === key && st.cached) return st.cached
  const v = cfg.voicing ?? {}
  const E = ctx.energy
  const lo = v.lo ?? 50, hi = v.hi ?? 72
  let type = v.type ?? 'rootless'
  if (v.quartal && (chord.quality === 'min' || chord.quality === 'sus') && ctx.chordSpanBars >= 2) {
    type = rngFor(ctx.seed, 'kq', ctx.t).chance(v.quartal) ? 'quartal' : type
  }
  const size = v.size ?? (E < 0.35 ? 3 : 4)
  const pitches = chooseKeysVoicing(chord, {
    type, size, lo, hi,
    center: (lo + hi) / 2 + (E - 0.5) * (v.lift ?? 4),
    prev: st.prev, rng: rngFor(ctx.seed, 'kv', ctx.t, chord.key),
  })
  st.prev = pitches
  st.cacheKey = key
  st.cached = pitches
  return pitches
}

function lowRoot(chord, lo = 36) {
  return lo + mod12(chord.bass - lo)
}

function keysNotesFor(ch, voicing, chord, cfg) {
  const n = voicing.length
  switch (ch) {
    case 'C': case 'c': case 'S': case 's': return voicing.slice()
    case 'F': case 'f': return [lowRoot(chord, cfg.lowLo ?? 36), ...voicing]
    case 'L': case 'l': return [lowRoot(chord, cfg.lowLo ?? 36)]
    case 'O': case 'o': { const r = lowRoot(chord, cfg.lowLo ?? 36); return [r, r + 12] }
    case 'H': case 'h': return voicing.slice(-3)
    case 'T': case 't': return [voicing[n - 1]]
    default: {
      if (ch >= '1' && ch <= '9') {
        const idx = Number(ch) - 1
        return [voicing[idx % n] + 12 * Math.floor(idx / n)]
      }
      return voicing.slice()
    }
  }
}

export function genKeys(ctx) {
  const cfg = pickTier(ctx.style.keys, ctx.secEnergy)
  const st = ctx.state.keys
  const { hits, entry } = planHits(ctx, cfg, 'keys', st)
  const h = humanize(ctx, cfg, 'keys')
  const notes = []
  const rollMs = cfg.rollMs ?? 3
  for (const hit of hits) {
    const voicing = keysVoicing(ctx, cfg, st, hit.chord)
    const pitches = keysNotesFor(hit.ch, voicing, hit.chord, cfg)
    const stacc = hit.ch === 'S' || hit.ch === 's'
    const single = hit.ch >= '1' && hit.ch <= '9'
    const level = single ? 0.9 : isUpper(hit.ch) ? 1.08 : 0.84
    let dur = stacc ? Math.min(hit.dur, cfg.stab ?? 0.24) : hit.dur * (cfg.gate ?? 0.92)
    if (entry.pedal && !stacc) {
      // sustain pedal: ring until the harmony changes (or the bar ends)
      const change = Math.min(nextChange(ctx, hit.p), ctx.bpb + (hit.antic ? 1 : 0))
      dur = Math.max(dur, change - hit.p - 0.03)
    }
    const at = h.at(hit.p)
    const top = Math.max(...pitches)
    pitches.forEach((pitch, i) => {
      notes.push({
        pitch, position: at + msToBeats(i * rollMs, ctx.tempo),
        duration: Math.max(0.06, dur),
        velocity: h.vel(level * (hit.antic ? 1.04 : 1), pitch === top && pitches.length > 1 ? 4 : pitches.length > 1 ? -2 : 0),
        role: hit.antic ? 'antic' : 'comp',
      })
    })
  }
  return notes
}

// ─── Guitar ───────────────────────────────────────────────────────────────────

function guitarShape(ctx, cfg, st, chord) {
  const key = `${ctx.t}:${chord.key}`
  if (st.cacheKey === key && st.cached) return st.cached
  const shape = chooseGuitarShape(chord, {
    style: cfg.shape ?? 'strum', prev: st.prev, center: cfg.fret,
    rng: rngFor(ctx.seed, 'gv', ctx.t, chord.key),
  })
  st.prev = shape
  st.cacheKey = key
  st.cached = shape
  return shape
}

export function genGuitar(ctx) {
  const cfg = pickTier(ctx.style.guitar, ctx.secEnergy)
  const st = ctx.state.guitar
  const { hits, entry } = planHits(ctx, cfg, 'guitar', st)
  const h = humanize(ctx, cfg, 'guitar')
  const notes = []
  const strumMs = cfg.strumMs ?? 11
  for (const hit of hits) {
    const shape = guitarShape(ctx, cfg, st, hit.chord)
    if (!shape) continue
    const all = shape.pitches
    const n = all.length
    let pitches, order = 'down', level = 1, dur = hit.dur * (cfg.gate ?? 0.9), gap = strumMs
    switch (hit.ch) {
      case 'D': pitches = all; level = 1.08; break
      case 'd': pitches = all; level = 0.86; break
      case 'U': pitches = all.slice(-Math.min(4, n)); order = 'up'; level = 0.92; gap = strumMs * 0.8; break
      case 'u': pitches = all.slice(-Math.min(3, n)); order = 'up'; level = 0.74; gap = strumMs * 0.8; break
      case 'x': pitches = all.slice(-Math.min(4, n)); level = 0.5; dur = 0.05; gap = strumMs * 0.6; break
      case 'P': pitches = all.slice(0, Math.min(3, n)); level = 1.06; gap = 4; break
      case 'p': pitches = all.slice(0, Math.min(3, n)); level = 0.86; gap = 4; break
      case 'C': pitches = all; level = 1.06; gap = 3; break
      case 'c': pitches = all; level = 0.84; gap = 3; break
      case 'S': pitches = all; level = 1.06; gap = 3; dur = Math.min(dur, cfg.stab ?? 0.2); break
      case 's': pitches = all; level = 0.82; gap = 3; dur = Math.min(dur, cfg.stab ?? 0.2); break
      case 'B': pitches = [all[0]]; level = 1.0; break
      case 'T': pitches = [all[n - 1]]; level = 0.95; break
      default:
        if (hit.ch >= '1' && hit.ch <= '6') { pitches = [all[Math.min(n - 1, Number(hit.ch) - 1)]]; level = 0.92 }
        else pitches = all
    }
    if (entry.ring && hit.ch !== 'x' && hit.ch !== 'S' && hit.ch !== 's') {
      const change = Math.min(nextChange(ctx, hit.p), ctx.bpb + (hit.antic ? 1 : 0))
      dur = Math.max(dur, change - hit.p - 0.03)
    }
    const at = h.at(hit.p)
    const seq = order === 'up' ? pitches.slice().reverse() : pitches
    seq.forEach((pitch, i) => {
      notes.push({
        pitch, position: at + msToBeats(i * gap, ctx.tempo),
        duration: Math.max(0.04, dur),
        velocity: h.vel(level * (1 - 0.035 * i) * (hit.antic ? 1.04 : 1)),
        role: hit.antic ? 'antic' : 'comp',
      })
    })
  }
  return notes
}

// ─── Pad ──────────────────────────────────────────────────────────────────────

export function genPad(ctx) {
  const cfg = ctx.style.pad
  if (!cfg) return []
  const st = ctx.state.pad
  const E = ctx.energy
  const build = ctx.flags.build
  const lo = cfg.lo ?? 55, hi = cfg.hi ?? 79
  const notes = []
  const spans = []
  for (const seg of ctx.segs) {
    if (build && seg.end - seg.start > ctx.bpb / 2 + 0.01) {
      // riser: re-bow every half bar
      const half = (seg.end - seg.start) / 2
      spans.push({ chord: seg.chord, start: seg.start, end: seg.start + half }, { chord: seg.chord, start: seg.start + half, end: seg.end })
    } else spans.push(seg)
  }
  spans.forEach((seg, i) => {
    const g = build ? clamp(build.progress + ((seg.start / ctx.bpb) / build.n), 0, 1) : 0
    const pitches = chooseKeysVoicing(seg.chord, {
      type: cfg.voicing ?? 'triad', size: cfg.size ?? 3, lo: lo + Math.round(g * 5), hi: hi + Math.round(g * 7),
      center: (lo + hi) / 2 + (E - 0.5) * 4 + g * 9,
      prev: st.prev, rng: rngFor(ctx.seed, 'pv', ctx.t, i),
    })
    st.prev = pitches
    const v = clamp(Math.round((cfg.vel ?? 56) * lerp(0.8, 1.12, E) * (1 + g * 0.3)), 1, 127)
    for (const pitch of pitches) {
      notes.push({ pitch, position: seg.start, duration: seg.end - seg.start - 0.02, velocity: v, role: 'pad' })
    }
  })
  return notes
}

// ─── Ensemble hits and endings ────────────────────────────────────────────────

/** Chord stabs at the given beat positions (stop-time, synchronised hits). */
export function compHits(ctx, part, positions, dur = 0.3) {
  const cfg = pickTier(ctx.style[part], ctx.secEnergy)
  const st = ctx.state[part]
  const h = humanize(ctx, { ...cfg, pushMs: 0 }, part)
  const notes = []
  for (const p of positions) {
    const chord = ctx.chordAt(Math.abs(p - Math.round(p)) > 0.05 ? p + 0.51 : p + 0.001)
    let pitches
    if (part === 'guitar') {
      st.cacheKey = null
      pitches = guitarShape(ctx, cfg, st, chord)?.pitches ?? []
    } else {
      st.cacheKey = null
      pitches = [lowRoot(chord, cfg.lowLo ?? 36), ...keysVoicing(ctx, cfg, st, chord)]
    }
    const at = h.at(p)
    pitches.forEach((pitch, i) => {
      notes.push({ pitch, position: at + msToBeats(i * 3, ctx.tempo), duration: dur, velocity: h.vel(1.14), role: 'hit' })
    })
  }
  st.anticipated = null
  return notes
}

/** Final chord: rolled upward and held. */
export function compEnding(ctx, part, holdBeats) {
  const cfg = pickTier(ctx.style[part], ctx.secEnergy)
  const st = ctx.state[part]
  const chord = ctx.segs[0].chord
  const h = humanize(ctx, { ...cfg, pushMs: 0 }, part)
  st.cacheKey = null
  let pitches
  if (part === 'guitar') pitches = guitarShape(ctx, cfg, st, chord)?.pitches ?? []
  else {
    const v = keysVoicing(ctx, cfg, st, chord)
    pitches = [lowRoot(chord, cfg.lowLo ?? 36), ...v]
    const top = v[v.length - 1]
    if (top + 12 <= 88 && cfg.endingSparkle !== false) pitches.push(v[0] + 12 > top ? v[0] + 12 : top + (v[1] - v[0] > 0 ? 12 - (top - v[0]) : 12))
  }
  const rollMs = ctx.style.ending?.rollMs ?? (part === 'guitar' ? 26 : 34)
  return pitches.map((pitch, i) => ({
    pitch, position: msToBeats(i * rollMs, ctx.tempo), duration: holdBeats,
    velocity: h.vel(1.1), role: 'ending',
  }))
}
