/**
 * bass.js — bass generators.
 *
 *   walking  — quarter-note lines: chord tone on every chord change, an
 *              approach note (chromatic / scale / dominant) before it, and a
 *              smooth, mostly stepwise fill in between (small exhaustive search).
 *   twofeel  — root + fifth half notes with optional pick-ups.
 *   pattern  — rhythmic role patterns (see patterns.js) for bossa, pop, rock,
 *              funk, country…:  R root · 8 octave · 5 fifth (f = fifth below)
 *              3 third · 7 seventh · a approach to the next root · A anticipate
 *              the next root and tie over · x dead note · p passing tone.
 *
 * Cross-bar state (ctx.state.bass): { last, target, tied, mem }.
 */

import { rngFor, clamp, lerp } from './rng.js'
import { mod12, sameChord, isChordTone } from './theory.js'
import { stepBeat, msToBeats } from './drums.js'
import { pickPattern, activeEvents } from './patterns.js'

export function pickTier(cfg, E) {
  const tiers = cfg.tiers
  if (!tiers?.length) return cfg
  for (const t of tiers) if (E <= (t.maxE ?? 1)) return { ...cfg, ...t, tiers: undefined }
  return { ...cfg, ...tiers[tiers.length - 1], tiers: undefined }
}

const home = (pc, lo) => lo + mod12(pc - lo)

export function genBass(ctx) {
  const cfg = pickTier(ctx.style.bass, ctx.secEnergy)
  const st = ctx.state.bass
  let notes
  if (ctx.flags.pedal != null) notes = genPedal(ctx, cfg, st)
  else if (cfg.gen === 'walking') notes = genWalking(ctx, cfg, st)
  else if (cfg.gen === 'twofeel') notes = genTwoFeel(ctx, cfg, st)
  else notes = genPattern(ctx, cfg, st)
  return finish(ctx, cfg, notes)
}

function finish(ctx, cfg, notes) {
  const [lo, hi] = cfg.range ?? [28, 55]
  const push = msToBeats(cfg.pushMs ?? -4, ctx.tempo)
  const jit = rngFor(ctx.seed, 'bj', ctx.t)
  const E = ctx.energy
  const base = cfg.vel ?? 94
  return notes.map(n => {
    let pitch = n.pitch
    while (pitch < lo) pitch += 12
    while (pitch > hi) pitch -= 12
    const pos = Math.max(0, n.position + push + msToBeats(jit.gauss() * 2.5, ctx.tempo))
    const v = n.ghost ? 40 + jit.gauss() * 3 : base * (n.level ?? 1) * lerp(0.8, 1.1, E) + jit.gauss() * 4
    return { pitch, velocity: clamp(Math.round(v), 1, 127), position: pos, duration: Math.max(0.05, n.duration), role: n.role }
  })
}

// ─── Line solver (shared by walking, pick-ups and fills) ──────────────────────

function transCost(a, b) {
  const d = Math.abs(a - b)
  if (d === 0) return 5
  if (d <= 2) return 0
  if (d <= 4) return 0.8
  if (d === 5) return 1.5
  if (d === 6) return 3
  if (d === 7) return 2
  if (d <= 9) return 3.5
  if (d === 12) return 2.8
  return 6
}

/** The "seventh" a bass line can lean on: the chord's own, else 6 for major triads, b7 otherwise. */
const colourSeventh = chord => chord.i7 ?? chord.i6 ?? (chord.quality === 'maj' ? 9 : 10)

function approachOptions(target, chord, from, lo, hi, mode = 'chromatic') {
  const inScale = p => chord.scale.includes(mod12(p - chord.root))
  if (mode === 'diatonic') {
    const d = []
    for (const off of [-2, -1, 1, 2]) if (inScale(target + off)) d.push({ pitch: target + off, w: off < 0 ? 2.4 : 1.8 })
    d.push({ pitch: target - 5, w: 1.0 }, { pitch: target + 7, w: 0.7 })
    const ok = d.filter(o => o.pitch >= lo && o.pitch <= hi && o.pitch !== from)
    if (ok.length) return ok.map(o => ({ pitch: o.pitch, w: o.w / (1 + Math.max(0, Math.abs(o.pitch - from) - 4) / 4) }))
  }
  const opts = [
    { pitch: target - 1, w: 3.0 },
    { pitch: target + 1, w: 2.4 },
    { pitch: target + 7, w: 0.9 },
    { pitch: target - 5, w: 1.2 },
  ]
  if (inScale(target - 2)) opts.push({ pitch: target - 2, w: 2.0 })
  if (inScale(target + 2)) opts.push({ pitch: target + 2, w: 1.8 })
  if (inScale(target - 1)) opts[0].w += 0.8
  if (inScale(target + 1)) opts[1].w += 0.6
  return opts
    .filter(o => o.pitch >= lo && o.pitch <= hi && o.pitch !== from)
    .map(o => ({ pitch: o.pitch, w: o.w / (1 + Math.max(0, Math.abs(o.pitch - from) - 4) / 4) }))
}

/**
 * Fill the slots between `from` and `target`; the last slot is the approach.
 * @param {object} a { from, target, slots: [{ chord, strong }], lo, hi, center, rng, avoidRoot }
 * @returns {number[]} one pitch per slot
 */
export function solveLine({ from, target, slots, lo, hi, center, rng, avoidRoot = false }) {
  const n = slots.length
  if (n === 0) return []
  const lastChord = slots[n - 1].chord
  let approaches = approachOptions(target, lastChord, n === 1 ? from : -1, lo, hi)
  if (!approaches.length) approaches = [{ pitch: clamp(target + 2, lo, hi), w: 1 }]
  const wMax = Math.max(...approaches.map(o => o.w))
  if (n === 1) {
    for (const o of approaches) o.c = -Math.log(o.w / wMax) * 0.8 + transCost(from, o.pitch) * 0.6 + rng.next() * 1.2
    return [approaches.reduce((b, o) => (o.c < b.c ? o : b)).pitch]
  }

  const minP = Math.max(lo, Math.min(from, target) - 9)
  const maxP = Math.min(hi, Math.max(from, target) + 9)
  const cands = []
  for (let i = 0; i < n - 1; i++) {
    const { chord, strong } = slots[i]
    const list = []
    for (let p = minP; p <= maxP; p++) {
      const deg = mod12(p - chord.root)
      const ct = chord.tones.includes(deg)
      if (!ct && !chord.scale.includes(deg)) continue
      let c = strong ? (ct ? 0 : 2.5) : (ct ? 0.3 : 0)
      if (strong && avoidRoot && deg === 0) c += 1.0
      c += Math.max(0, Math.abs(p - center) - 9) * 0.25
      c += rng.next() * 1.3
      list.push({ p, c })
    }
    if (!list.length) list.push({ p: clamp(from, minP, maxP), c: 3 })
    cands.push(list)
  }

  let best = null
  const cur = new Array(n)
  const search = (i, prev, cost) => {
    if (best && cost >= best.cost) return
    if (i === n - 1) {
      for (const o of approaches) {
        if (o.pitch === prev) continue
        let c = cost + transCost(prev, o.pitch) - Math.log(o.w / wMax) * 0.8
        // monotonic contour into the target reads as a "line"
        const dirs = []
        let q = from
        for (let k = 0; k < n - 1; k++) { dirs.push(Math.sign(cur[k] - q)); q = cur[k] }
        dirs.push(Math.sign(o.pitch - q)); dirs.push(Math.sign(target - o.pitch))
        if (dirs.every(d => d === dirs[0])) c -= 0.7
        if (cur.slice(0, n - 1).includes(target)) c += 1.5
        if (!best || c < best.cost) best = { cost: c, line: [...cur.slice(0, n - 1), o.pitch] }
      }
      return
    }
    for (const cand of cands[i]) {
      cur[i] = cand.p
      search(i + 1, cand.p, cost + cand.c + transCost(prev, cand.p))
    }
  }
  if (n - 1 <= 3) search(0, from, 0)
  else {
    // long gaps (odd meters): greedy forward, then solve the last three slots exactly
    let prev = from
    for (let i = 0; i < n - 4; i++) {
      let b = null
      for (const cand of cands[i]) {
        const c = cand.c + transCost(prev, cand.p)
        if (!b || c < b.c) b = { c, p: cand.p }
      }
      cur[i] = b.p; prev = b.p
    }
    const head = cur.slice(0, n - 4)
    const tail = solveLine({ from: prev, target, slots: slots.slice(n - 4), lo, hi, center, rng, avoidRoot })
    return [...head, ...tail]
  }
  return best ? best.line : slots.map(() => from)
}

/** Pitch for the next bar's first beat. */
function chooseTarget(ctx, cfg, st, from, rng) {
  const [lo, hi] = cfg.range ?? [28, 55]
  const center = cfg.center ?? 40
  const cur = ctx.chordAt(ctx.bpb - 0.01)
  const next = ctx.chordAt(ctx.bpb)
  let pc = next.bass
  const phraseStartsNext = (ctx.phrase.barIn + 1) % ctx.phrase.len === 0
  if (sameChord(cur, next) && !phraseStartsNext && !ctx.sec.isLast && cfg.gen === 'walking') {
    const r = rng.next()
    if (r > 0.5) pc = mod12(next.root + (r > 0.78 ? (next.i3 ?? next.i5) : next.i5))
  }
  let best = null
  for (let p = lo; p <= hi; p++) {
    if (mod12(p) !== pc) continue
    const c = Math.abs(p - from) * 0.3 + Math.max(0, Math.abs(p - center) - 5) * 0.35 + rng.next() * 2.5
    if (!best || c < best.c) best = { c, p }
  }
  return best ? best.p : home(pc, lo)
}

function firstPitch(ctx, cfg, st) {
  const [lo, hi] = cfg.range ?? [28, 55]
  const chord = ctx.segs[0].chord
  const center = cfg.center ?? 40
  if (st.target != null) {
    const deg = mod12(st.target - chord.root)
    const ok = mod12(st.target) === chord.bass || (!ctx.newChordAtStart && chord.tones.includes(deg))
    if (ok && st.target >= lo && st.target <= hi) return st.target
  }
  const ref = st.last ?? center
  let best = null
  for (let p = lo; p <= hi; p++) {
    if (mod12(p) !== chord.bass) continue
    const c = Math.abs(p - ref) + Math.max(0, Math.abs(p - center) - 5) * 0.5
    if (!best || c < best.c) best = { c, p }
  }
  return best ? best.p : home(chord.bass, lo)
}

// ─── Walking ──────────────────────────────────────────────────────────────────

function genWalking(ctx, cfg, st) {
  const [lo, hi] = cfg.range ?? [28, 55]
  const center = cfg.center ?? 40
  const bpb = ctx.bpb
  const rng = rngFor(ctx.seed, 'bass', ctx.t)
  const E = ctx.energy
  const chordOf = b => ctx.chordAt(b + 0.001)

  // anchors: beat 0 and every beat where a new chord starts
  const line = new Array(bpb).fill(null)
  line[0] = firstPitch(ctx, cfg, st)
  for (let b = 1; b < bpb; b++) {
    if (!sameChord(chordOf(b), chordOf(b - 1))) {
      const pc = chordOf(b).bass
      let best = null
      const ref = line[0]
      for (let p = lo; p <= hi; p++) {
        if (mod12(p) !== pc) continue
        const c = Math.abs(p - ref) + Math.max(0, Math.abs(p - center) - 6) * 0.4 + rng.next() * 2
        if (!best || c < best.c) best = { c, p }
      }
      line[b] = best.p
    }
  }
  const target = chooseTarget(ctx, cfg, st, line.filter(p => p != null).pop(), rng)
  const single = ctx.segs.length === 1

  // fill the gaps between anchors
  let i = 0
  while (i < bpb) {
    let j = i + 1
    while (j < bpb && line[j] == null) j++
    const tgt = j < bpb ? line[j] : target
    const slots = []
    for (let b = i + 1; b < j; b++) slots.push({ chord: chordOf(b), strong: bpb % 2 === 0 ? b % 2 === 0 : false })
    const pitches = solveLine({ from: line[i], target: tgt, slots, lo, hi, center, rng, avoidRoot: single })
    pitches.forEach((p, k) => { line[i + 1 + k] = p })
    i = j
  }

  const notes = []
  for (let b = 0; b < bpb; b++) {
    const accent = bpb === 4 ? (b % 2 === 1 ? 1.05 : b === 0 ? 1.03 : 0.98) : (b === 0 ? 1.06 : 0.98)
    notes.push({ pitch: line[b], position: b, duration: 0.92, level: accent, role: b === 0 ? 'root' : 'walk' })
  }

  // skips: a ghosted swung eighth that kicks into the next beat
  const skipP = (cfg.skip ?? 0.1) * (0.4 + E)
  for (let b = 1; b < bpb; b++) {
    if (!rng.chance(skipP)) continue
    const prev = notes.find(n => n.position === b - 1)
    prev.duration = ctx.feel.swing8 - 0.04
    const below = line[b] - (rng.chance(0.5) ? 12 : 0)
    const pitch = rng.chance(0.6) || below < lo ? line[b - 1] : below
    notes.push({ pitch, position: b - 1 + ctx.feel.swing8, duration: 0.22, level: 0.62, role: 'skip' })
  }

  st.last = line[bpb - 1]
  st.target = target
  return notes
}

// ─── Two-feel ─────────────────────────────────────────────────────────────────

function genTwoFeel(ctx, cfg, st) {
  const [lo, hi] = cfg.range ?? [28, 55]
  const center = cfg.center ?? 40
  const bpb = ctx.bpb
  const rng = rngFor(ctx.seed, 'bass', ctx.t)
  const E = ctx.energy
  const half = bpb % 2 === 0 ? bpb / 2 : null
  const chordOf = b => ctx.chordAt(b + 0.001)

  const p0 = firstPitch(ctx, cfg, st)
  const pts = [{ b: 0, pitch: p0 }]
  for (let b = 1; b < bpb; b++) {
    if (!sameChord(chordOf(b), chordOf(b - 1))) {
      pts.push({ b, pitch: nearestIn(chordOf(b).bass, pts[pts.length - 1].pitch, lo, hi, center) })
    }
  }
  if (pts.length === 1 && half != null) {
    const c = chordOf(half)
    const r = rng.next()
    const base = p0 - mod12(p0 - c.root) // root at/below p0
    let pitch
    if (r < 0.7) { pitch = base + c.i5; if (pitch - p0 > 7 || pitch > hi || p0 > center + 2) pitch -= 12; if (pitch < lo) pitch += 12 }
    else if (r < 0.85) pitch = base + (c.i3 ?? c.i5)
    else pitch = p0 + 12 <= hi ? p0 + 12 : p0 - 12
    if (pitch === p0) pitch = base + c.i5 <= hi ? base + c.i5 : base + c.i5 - 12
    pts.push({ b: half, pitch: clamp(pitch, lo, hi) })
  }
  const lastPt = pts[pts.length - 1]
  const target = chooseTarget(ctx, cfg, st, lastPt.pitch, rng)
  const newNext = !sameChord(chordOf(bpb - 1), ctx.chordAt(bpb))
  const pickupP = (cfg.pickup ?? 0.3) + 0.25 * E + (newNext && ctx.phrase.isEnd ? 0.3 : 0)
  if (lastPt.b < bpb - 1 && rng.chance(pickupP)) {
    const [ap] = solveLine({ from: lastPt.pitch, target, slots: [{ chord: chordOf(bpb - 1), strong: false }], lo, hi, center, rng })
    pts.push({ b: bpb - 1, pitch: ap, pickup: true })
  }

  const notes = pts.map((pt, idx) => {
    const end = idx + 1 < pts.length ? pts[idx + 1].b : bpb
    return {
      pitch: pt.pitch, position: pt.b,
      duration: (end - pt.b) * (cfg.gate ?? 0.93),
      level: pt.b === 0 ? 1.04 : pt.pickup ? 0.9 : 0.97,
      role: pt.b === 0 ? 'root' : pt.pickup ? 'pickup' : 'two',
    }
  })
  st.last = pts[pts.length - 1].pitch
  st.target = target
  return notes
}

function nearestIn(pc, ref, lo, hi, center) {
  let best = null
  for (let p = lo; p <= hi; p++) {
    if (mod12(p) !== pc) continue
    const c = Math.abs(p - ref) + Math.max(0, Math.abs(p - center) - 6) * 0.4
    if (!best || c < best.c) best = { c, p }
  }
  return best ? best.p : home(pc, lo)
}

// ─── Pattern bass ─────────────────────────────────────────────────────────────

function genPattern(ctx, cfg, st) {
  const [lo, hi] = cfg.range ?? [28, 52]
  const bpb = ctx.bpb
  const rng = rngFor(ctx.seed, 'bass', ctx.t)
  const E = ctx.energy
  st.mem ??= {}
  const { parsed, barIdx } = pickPattern(ctx, cfg.patterns, 'bass', cfg.select ?? 'section', st.mem)
  const steps = parsed.stepsPerBar
  const stepLen = bpb / steps
  const pos = s => stepBeat(s, steps, bpb, ctx.feel)

  let attacks = activeEvents(ctx, parsed, barIdx, 'bass').map(ev => ({ ...ev }))

  // a chord change with no attack on it gets a root (unless tied into)
  for (let k = 1; k < ctx.segs.length; k++) {
    const seg = ctx.segs[k]
    if (sameChord(seg.chord, ctx.segs[k - 1].chord)) continue
    const s = Math.round(seg.start / stepLen)
    if (attacks.some(a => a.step === s)) continue
    const before = attacks.filter(a => a.step < s).pop()
    if (before && before.ch === 'A' && before.step + before.len >= s) continue
    attacks.push({ step: s, ch: 'R', len: 1, p: 1, inserted: true })
  }
  if (!attacks.some(a => a.step === 0) && ctx.newChordAtStart && !st.tied) {
    attacks.push({ step: 0, ch: 'R', len: 1, p: 1, inserted: true })
  }
  attacks.sort((a, b) => a.step - b.step)
  // whatever the pattern says, the first note of a new chord is its root
  const changeSteps = new Set()
  for (let k = 1; k < ctx.segs.length; k++) {
    if (!sameChord(ctx.segs[k].chord, ctx.segs[k - 1].chord)) changeSteps.add(Math.round(ctx.segs[k].start / stepLen))
  }
  if (ctx.newChordAtStart) changeSteps.add(0)
  for (const a of attacks) if (changeSteps.has(a.step) && !'RrA'.includes(a.ch)) a.ch = 'R'
  attacks.forEach((a, i) => {
    const nextStep = i + 1 < attacks.length ? attacks[i + 1].step : steps
    if (a.inserted) {
      // sustain through whatever the pattern was holding here
      let len = 1
      const bar = parsed.rawBars?.[barIdx]
      while (bar && a.step + len < steps && bar[a.step + len] === '-') len++
      if (bar && bar[a.step] === '-' ) a.len = Math.max(len, 1)
      else a.len = len
    }
    a.len = Math.min(a.len, nextStep - a.step)
  })

  // phrase-end run: eighth notes walking into the next chord
  const nextBarChord = ctx.chordAt(bpb)
  const lastChord = ctx.chordAt(bpb - 0.01)
  let run = null
  if (ctx.fill && ctx.fill.size >= 2 && E >= 0.45 && bpb >= 4 && !sameChord(lastChord, nextBarChord) &&
      rng.chance(cfg.fillProb ?? 0.4)) {
    const startBeat = bpb - 2
    const fromPitch = home(ctx.chordAt(startBeat).bass, lo)
    const target = home(nextBarChord.bass, lo) + (rng.chance(0.3) && home(nextBarChord.bass, lo) + 12 <= hi ? 12 : 0)
    const slots = [0.5, 1, 1.5].map(o => ({ chord: ctx.chordAt(startBeat + o), strong: o === 1 }))
    const line = solveLine({ from: fromPitch, target, slots, lo, hi: Math.min(hi, lo + 26), center: lo + 10, rng })
    run = { startBeat, pitches: [fromPitch, ...line] }
    attacks = attacks.filter(a => pos(a.step) < startBeat - 0.01)
    const lastA = attacks[attacks.length - 1]
    if (lastA) lastA.len = Math.min(lastA.len, Math.round(startBeat / stepLen) - lastA.step)
  }

  const notes = []
  const resolved = []
  attacks.forEach((a, i) => {
    const p = pos(a.step)
    const chord = ctx.chordAt(p + 0.001)
    const nextAttackPos = i + 1 < attacks.length ? pos(attacks[i + 1].step) : bpb
    const chordAfter = ctx.chordAt(nextAttackPos + 0.001)
    const h = home(chord.bass, lo)
    const above = interval => h + (mod12(chord.root + interval - h) || 12)
    let pitch = h, ghost = false, tie = 0, role = 'pat'
    switch (a.ch) {
      case 'R': case 'r': pitch = h; role = 'root'; break
      case '8': pitch = h + 12 <= hi ? h + 12 : h; break
      case '5': pitch = above(chord.i5); if (pitch > hi) pitch -= 12; break
      case 'f': pitch = above(chord.i5) - 12; if (pitch < lo) pitch += 12; break
      case '3': pitch = above(chord.i3 ?? chord.i5); break
      case '7': pitch = above(colourSeventh(chord)); if (pitch > hi) pitch -= 12; break
      case '6': pitch = above(9); break
      case 'x': pitch = h; ghost = true; break
      case 'A':
        if (!sameChord(chord, chordAfter)) {
          pitch = home(chordAfter.bass, lo); role = 'antic'
          if (nextAttackPos >= bpb) {
            const nextBar = parsed.bars[(barIdx + 1) % parsed.nBars]
            const first = nextBar?.[0]
            tie = first && first.step === 0 ? first.len * stepLen : 0.5
            st.tiedNext = pitch
          }
        } else { pitch = h; role = 'root' }
        break
      case 'a': {
        if (!sameChord(chord, chordAfter)) {
          const t = home(chordAfter.bass, lo)
          const opts = approachOptions(t, chord, -1, lo, hi, cfg.approachMode).filter(o => Math.abs(o.pitch - t) <= 2)
          pitch = opts.length ? rng.weighted(opts).pitch : t + 2
          role = 'approach'
        } else {
          const b7 = h + 12 - (12 - colourSeventh(chord))
          pitch = rng.pick([above(chord.i5), b7 - 12 >= lo ? b7 - 12 : b7, h + 12 <= hi ? h + 12 : above(chord.i5)])
        }
        break
      }
      case 'p': pitch = null; role = 'pass'; break
      default: pitch = h
    }
    if (ctx.flags.pedal != null && a.ch !== 'x') pitch = home(ctx.flags.pedal, lo)
    resolved.push({ a, p, pitch, ghost, tie, role, chord })
  })
  // passing tones: scale step between neighbours
  resolved.forEach((r, i) => {
    if (r.pitch != null) return
    const prev = resolved[i - 1]?.pitch ?? home(r.chord.bass, lo)
    const next = resolved[i + 1]?.pitch ?? home(ctx.chordAt(bpb).bass, lo)
    const mid = (prev + next) / 2
    let best = null
    for (let p = Math.max(lo, Math.min(prev, next) - 2); p <= Math.min(hi, Math.max(prev, next) + 2); p++) {
      if (p === prev || p === next || !r.chord.scale.includes(mod12(p - r.chord.root))) continue
      const c = Math.abs(p - mid)
      if (!best || c < best.c) best = { c, p }
    }
    r.pitch = best ? best.p : prev + 2
  })

  const gate = cfg.gate ?? 0.9
  resolved.forEach((r, i) => {
    if (i === 0 && r.a.step === 0 && st.tied != null && mod12(st.tied) === mod12(r.pitch)) return // tied over the bar line
    const onBeat = Math.abs(r.p - Math.round(r.p)) < 0.01
    const dur = r.ghost ? 0.07 : r.a.len * stepLen * gate + r.tie
    notes.push({
      pitch: r.pitch, position: r.p, duration: dur, ghost: r.ghost,
      level: r.a.ch === 'r' ? 0.8 : onBeat ? 1.03 : 0.95, role: r.role,
    })
  })
  if (run) {
    run.pitches.forEach((pitch, k) => {
      notes.push({ pitch, position: run.startBeat + k * 0.5, duration: 0.46, level: lerp(0.92, 1.06, k / 3), role: k === 3 ? 'approach' : 'run' })
    })
  } else if (!sameChord(lastChord, nextBarChord) && !st.tiedNext) {
    // automatic approach note on the last eighth
    const lastOn = notes.length ? Math.max(...notes.map(n => n.position)) : 0
    const p = (cfg.approach ?? 0.2) * (0.5 + E) + (ctx.phrase.isEnd ? 0.25 : 0)
    if (lastOn < bpb - 0.6 && rng.chance(p)) {
      const t = home(nextBarChord.bass, lo)
      const opts = approachOptions(t, lastChord, -1, lo, hi, cfg.approachMode).filter(o => Math.abs(o.pitch - t) <= 2)
      if (opts.length) {
        const at = bpb - 1 + ctx.feel.swing8
        for (const n of notes) if (n.position < at && n.position + n.duration > at) n.duration = at - n.position - 0.02
        notes.push({ pitch: rng.weighted(opts).pitch, position: at, duration: 0.4, level: 0.9, role: 'approach' })
      }
    }
  }

  st.tied = st.tiedNext ?? null
  st.tiedNext = null
  st.last = notes.length ? notes[notes.length - 1].pitch : st.last
  st.target = null
  return notes
}

// ─── Pedal point, ensemble hits, ending ───────────────────────────────────────

function genPedal(ctx, cfg, st) {
  const [lo] = cfg.range ?? [28, 55]
  const pitch = home(ctx.flags.pedal, lo)
  const notes = []
  const E = ctx.energy
  if (cfg.gen === 'walking' || cfg.gen === 'twofeel') {
    // jazz pedal: long tones with a re-attack on the swung "and of 2"
    const rng = rngFor(ctx.seed, 'bass', ctx.t)
    const half = ctx.bpb / 2
    notes.push({ pitch, position: 0, duration: half - 0.1, level: 1.02, role: 'pedal' })
    notes.push({ pitch, position: half, duration: half - 0.15, level: 0.95, role: 'pedal' })
    if (rng.chance(0.3 + 0.4 * E)) {
      const at = ctx.bpb - 1 + ctx.feel.swing8
      notes[1].duration = Math.min(notes[1].duration, at - half - 0.06)
      notes.push({ pitch: pitch + 12, position: at, duration: 0.3, level: 0.8, role: 'pedal' })
    }
  } else {
    const div = E > 0.55 ? 2 : 1
    for (let b = 0; b < ctx.bpb * div; b++) {
      notes.push({ pitch, position: b / div, duration: 0.9 / div, level: b % div === 0 ? 1.02 : 0.9, role: 'pedal' })
    }
  }
  st.last = pitch; st.target = null; st.tied = null
  return notes
}

/**
 * Half-time feel, written natively in real time: the bass lays back on long
 * notes. Root on every chord change, held; on a chord that lasts the bar a
 * quiet answer (fifth / octave) late in the bar, and a step or chromatic
 * approach on the last eighth when the harmony moves at the bar line.
 * Walking / two-feel styles play half notes (two-feel).
 */
export function bassHalfTime(ctx) {
  const cfg = pickTier(ctx.style.bass, Math.min(ctx.secEnergy, 0.45))
  const st = ctx.state.bass
  if (ctx.flags.pedal != null) return finish(ctx, cfg, genPedal(ctx, cfg, st))
  if (cfg.gen === 'walking' || cfg.gen === 'twofeel') return finish(ctx, cfg, genTwoFeel(ctx, cfg, st))
  const [lo, hi] = cfg.range ?? [28, 52]
  const bpb = ctx.bpb, E = ctx.energy
  const rng = rngFor(ctx.seed, 'bassH', ctx.t)
  const gate = Math.max(cfg.gate ?? 0.9, 0.94)
  const second = ctx.flags.htBar === 1
  const notes = []
  ctx.segs.forEach((seg, k) => {
    const chord = seg.chord
    const h = home(chord.bass, lo)
    const len = seg.end - seg.start
    const fifth = () => { let p = h + chord.i5; if (p > hi) p -= 12; return p }
    const octave = () => (h + 12 <= hi ? h + 12 : fifth())
    const continues = k === 0 && !ctx.newChordAtStart
    if (k === 0 && st.tied != null && mod12(st.tied) === mod12(h)) {
      // tied over the bar line: only the answer note is played
      if (len >= bpb - 0.01 && bpb >= 4) notes.push({ pitch: fifth(), position: bpb / 2, duration: (bpb / 2) * gate, level: 0.9, role: 'two' })
      return
    }
    if (len < bpb - 0.01 || bpb < 4) {
      notes.push({ pitch: h, position: seg.start, duration: len * gate, level: k === 0 ? 1.04 : 0.98, role: 'root' })
      return
    }
    const half = bpb / 2
    if (second && continues) {
      // answer bar on the same chord: softer root, then fifth or octave on the backbeat
      notes.push({ pitch: h, position: 0, duration: half * gate, level: 0.94, role: 'root' })
      notes.push({ pitch: rng.chance(0.65) ? fifth() : octave(), position: half, duration: half * gate, level: 0.92, role: 'two' })
    } else if (E >= 0.5 && rng.chance(0.35 + 0.45 * E)) {
      // dotted-half root, quarter-note answer on the last beat
      notes.push({ pitch: h, position: 0, duration: (bpb - 1) * gate, level: 1.05, role: 'root' })
      notes.push({ pitch: rng.chance(0.6) ? fifth() : octave(), position: bpb - 1, duration: 0.9, level: 0.88, role: 'two' })
    } else {
      notes.push({ pitch: h, position: 0, duration: bpb * gate, level: 1.05, role: 'root' })
    }
  })
  // approach the next bar when the harmony moves
  const lastChord = ctx.chordAt(bpb - 0.01)
  const nextChord = ctx.chordAt(bpb)
  if (!sameChord(lastChord, nextChord) && rng.chance((ctx.phrase.isEnd ? 0.75 : 0.3) + 0.25 * E)) {
    const t = home(nextChord.bass, lo)
    const opts = approachOptions(t, lastChord, -1, lo, hi, cfg.approachMode).filter(o => Math.abs(o.pitch - t) <= 2)
    if (opts.length) {
      const at = bpb - 1 + ctx.feel.swing8
      for (const n of notes) if (n.position < at && n.position + n.duration > at - 0.03) n.duration = Math.max(0.1, at - n.position - 0.03)
      notes.push({ pitch: rng.weighted(opts).pitch, position: at, duration: (bpb - at) * 0.9, level: 0.9, role: 'approach' })
    }
  }
  st.last = notes.length ? notes[notes.length - 1].pitch : st.last
  st.target = null; st.tied = null; st.tiedNext = null
  return finish(ctx, cfg, notes)
}

/** Short roots on ensemble hits (stop-time, stabs). */
export function bassHits(ctx, positions, dur = 0.3) {
  const cfg = pickTier(ctx.style.bass, ctx.secEnergy)
  const [lo] = cfg.range ?? [28, 55]
  const notes = positions.map(p => {
    // an off-beat hit just before a change belongs to the new chord
    const chord = ctx.chordAt(Math.abs(p - Math.round(p)) > 0.05 ? p + 0.51 : p + 0.001)
    return { pitch: home(chord.bass, lo), position: p, duration: dur, level: 1.08, role: 'hit' }
  })
  ctx.state.bass.target = null; ctx.state.bass.tied = null
  return finish(ctx, cfg, notes)
}

/** Eighth-note pumping root for builds. */
export function bassPump(ctx, progress) {
  const cfg = pickTier(ctx.style.bass, ctx.secEnergy)
  const [lo] = cfg.range ?? [28, 55]
  const notes = []
  for (let b = 0; b < ctx.bpb * 2; b++) {
    const p = b / 2
    const chord = ctx.chordAt(p + 0.001)
    const g = progress + (p / ctx.bpb) * (1 / Math.max(1, ctx.flags.build?.n ?? 1))
    notes.push({ pitch: home(chord.bass, lo), position: p, duration: 0.42, level: lerp(0.8, 1.15, clamp(g, 0, 1)), role: 'pump' })
  }
  ctx.state.bass.target = null; ctx.state.bass.tied = null
  return finish(ctx, cfg, notes)
}

export function bassEnding(ctx, holdBeats, level = 1.06) {
  const cfg = pickTier(ctx.style.bass, ctx.secEnergy)
  const [lo] = cfg.range ?? [28, 55]
  const chord = ctx.segs[0].chord
  ctx.state.bass.target = null; ctx.state.bass.tied = null
  return finish(ctx, cfg, [{ pitch: home(chord.root, lo), position: 0, duration: holdBeats, level, role: 'ending' }])
}

export const __test = { approachOptions, transCost, isChordTone }
