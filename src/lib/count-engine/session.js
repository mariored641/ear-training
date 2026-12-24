/**
 * CountSession — any style of the app in any meter.
 *
 * The recorded and written patterns of the styles are made for one meter and stay as they are. When the student asks for
 * another one, this session plays instead, with the instruments of the style: the drums come from the counting rules
 * (counting.js: which stroke opens a group, which answers it), and bass and harmony are written around the same count.
 * The root opens a group, the last note of the bar leads on.
 *
 * Same contract as BandSession and GenSession: countIn(), nextBar(), nextPass(), setProgression(), requestEnd()…
 * Positions are in beats of the clock, which ticks the denominator: eighths in 7/8, quarters in 5/4.
 */
import { KIT } from '../gen-engine/drums.js'
import { clamp, rngFor } from '../gen-engine/rng.js'
import { mod12, nearestPitch, parseChord } from '../gen-engine/theory.js'
import { chooseKeysVoicing } from '../gen-engine/voicing.js'
import { asMeter, clockRate, meterName } from '../meter.js'
import { clave, countFill, countGroove } from './counting.js'

// ─── What a style becomes ─────────────────────────────────────────────────────

/** feel: the drums' rules; bass / comp: the rules below. ghosts and doubles: ornaments of the drums, 0 to 1. */
const BY_FAMILY = {
  jazz: { feel: 'jazz', bass: 'walk', comp: 'jazz', ghosts: 0.25 },
  latin: { feel: 'bossa', bass: 'latin', comp: 'latin' },
  blues: { feel: 'blues', bass: 'shuffle', comp: 'shuffle', ghosts: 0.3, crash: true },
  rock: { feel: 'rock', bass: 'lock', comp: 'rock', ghosts: 0.35, doubles: 0.3, crash: true },
  country: { feel: 'country', bass: 'country', comp: 'country' },
  reggae: { feel: 'rock', bass: 'lock', comp: 'skank', ghosts: 0.2 },
}
const BY_STYLE = {
  jazz_waltz: { feel: 'waltz' }, jazz_gypsy: { comp: 'chop' }, latin_54: { ...BY_FAMILY.jazz },
  latin_samba: { feel: 'afro' }, latin_samba2: { feel: 'afro' }, latin_mambo: { feel: 'afro' }, latin_salsa: { feel: 'afro' },
  blues_twelve: { feel: 'slowblues', bass: 'slow', comp: 'slow' },
  blues_minor: { feel: 'rock', bass: 'lock', comp: 'soft', crash: false }, blues_british: { feel: 'rock', bass: 'lock', comp: 'rock', doubles: 0.2 },
  rock_strip: { drive: true }, rock_gallop: { drive: true, doubles: 0.7 }, rock_power_ballad: { ghosts: 0.2, doubles: 0 },
  gen_jazz_swing: { ...BY_FAMILY.jazz }, gen_bossa: { ...BY_FAMILY.latin },
  gen_funk: { ...BY_FAMILY.rock, comp: 'funk', ghosts: 0.8, doubles: 0.5 }, gen_pop_ballad: { ...BY_FAMILY.rock, comp: 'soft', ghosts: 0.15, doubles: 0, crash: false },
}
const recipeOf = style => {
  const family = style.id?.split('_')[0]
  return { ...(BY_FAMILY[family] ?? BY_FAMILY.rock), ...(BY_STYLE[style.id] ?? {}) }
}

/** The style as the engine takes it: its own instruments, played by this session in `meter`. */
export const countedStyle = (style, meter) => ({
  ...style, kind: style.kind === 'band' || style.kind === 'template' ? style.kind : 'generative',
  counted: asMeter(meter), timeSignature: meterName(asMeter(meter)),
})

const DOUBLED = { 1: [2], 2: [4], 3: [4, 2], 4: [4, 4] }
const CLAVE = { 1: [2], 2: [4], 3: [3, 3], 4: [4, 4] }                     // 5/4 is 3+3+4 of eighths, as Latin players count it
const twice = (groups, table) => groups.flatMap(g => table[g] ?? [...Array(g >> 1).fill(4), ...(g % 2 ? [2] : [])])

/**
 * The drums count in small notes. Which ones depends on the style: jazz, country and shuffle count the beats and rock
 * counts eighths. So 5/4 is five beats for one and ten eighths for the other. `unit` is that note in beats of the clock.
 */
export function countFor(recipe, meter, tempo) {
  const { groups, denom } = asMeter(meter)
  const { feel } = recipe
  if (denom === 4) {
    if (feel === 'slowblues') return { feel, groups: groups.flatMap(g => Array(g).fill(3)), unit: 1 / 3 }
    if (feel === 'waltz') return { feel: groups.includes(3) && !groups.includes(4) ? feel : 'jazz', groups, unit: 1 }
    if (feel === 'jazz' || feel === 'blues' || feel === 'country') return { feel, groups, unit: 1 }
    return { feel, groups: twice(groups, feel === 'rock' ? DOUBLED : CLAVE), unit: 0.5 }
  }
  // Eighths. Threes throughout are compound beats: 6/8, 9/8, 12/8 roll instead of limping.
  if (groups.every(g => g === 3) && feel !== 'bossa' && feel !== 'afro') return feel === 'waltz' && tempo < 150 ? { feel, groups, unit: 1 } : { feel: 'slowblues', groups, unit: 1 }
  // A swung eighth is only possible while there is time for it.
  if ((feel === 'jazz' || feel === 'waltz') && tempo * 2 <= 260) return { feel: 'jazz', groups, unit: 1 }
  if (feel === 'jazz' || feel === 'waltz') return { feel: 'limping', groups, unit: 1, soft: true }
  if (feel === 'blues' || feel === 'country' || feel === 'slowblues') return { feel: 'rock', groups, unit: 1 }
  return { feel, groups, unit: 1 }
}

// ─── Drums ────────────────────────────────────────────────────────────────────

const LEVEL = {
  kick: 104, snare: 103, rim: 86, hat: 78, hatOpen: 82, hatPedal: 60, ride: 82, shaker: 62, cowbell: 70,
  congaHi: 80, congaLo: 82, congaSlap: 82, timbHi: 86, timbLo: 86, tomM: 98, tomF: 100, tomL: 96, tomH: 96,
}
const KEY = { ...KIT, congaSlap: KIT.congaMute }

function drumNotes(bar, { unit, soft }, { rng, ms, ride, crash, level }) {
  const slot = unit / bar.sub
  const notes = []
  for (const h of bar.hits) {
    let inst = h.inst
    if (ride && inst === 'hat') inst = 'ride'
    if (soft) inst = { hat: 'ride', snare: 'rim', hatOpen: 'hatPedal' }[inst] ?? inst
    if (crash && !h.slot && (inst === 'hat' || inst === 'ride')) continue
    const late = (inst === 'snare' || inst === 'rim' ? 7 : 2) + rng.gauss() * 2
    notes.push({
      pitch: KEY[inst] ?? KIT.snare, position: h.slot * slot + Math.max(0, late) * ms, duration: 0.1,
      velocity: Math.round(clamp(LEVEL[inst] * (0.42 + 0.62 * h.v) * level + rng.gauss() * 3, 12, 124)),
    })
  }
  if (crash) notes.push({ pitch: KIT.crash, position: 0, duration: 0.1, velocity: 92 })
  return notes
}

// ─── Bass ─────────────────────────────────────────────────────────────────────

const LOW = 28, HIGH = 50
const rootOf = (c, near = 36) => nearestPitch(c.bass, near, LOW, 41)
const toneAbove = (c, root, i) => root + mod12(c.root + i - root)
/** A step below or above the next root, from the side the line comes from. */
const leadTo = (goal, from) => goal + (goal < from || goal <= LOW ? 1 : -1)

/** Every beat a note: the root when the chord comes, tones of the chord, and a step into the next one. */
function walk(ctx, add) {
  const { chordAt, bpb, state, rng } = ctx
  let p = state.bass ?? 36, dir = state.dir ?? 1
  for (let b = 0; b < bpb; b++) {
    const c = chordAt(b), before = b ? chordAt(b - 1) : ctx.last, after = chordAt(b + 1)
    let next
    if (c !== before || (!b && ctx.top) || !state.bass) next = rootOf(c, p)
    else if (after !== c) next = leadTo(rootOf(after, p), p)
    else {
      if (p > 45) dir = -1
      if (p < 33) dir = 1
      const tones = []
      for (let n = LOW; n <= HIGH; n++) if ((ctx.scaleStep ? c.scale : c.tones).includes(mod12(n - c.root)) && (n - p) * dir > 0) tones.push(n)
      tones.sort((x, y) => Math.abs(x - p) - Math.abs(y - p))
      next = tones[rng.chance(0.75) ? 0 : 1] ?? tones[0] ?? rootOf(c, p)
      ctx.scaleStep = !ctx.scaleStep
    }
    add(b, 0.92, next, b in ctx.opens ? 4 : 0)
    p = next
  }
  state.bass = p
  state.dir = dir
}

function bassLine(kind, ctx, bar, plan) {
  const { chordAt, bpb, starts, groups, odd, state } = ctx
  const notes = []
  const add = (at, len, pitch, accent = 0) => { if (at < bpb - 1e-6) notes.push({ position: at, duration: Math.min(len, bpb + 0.02 - at), pitch, velocity: 90 + accent }) }
  const changes = at => at < 1e-6 || chordAt(at) !== chordAt(at - 0.02)
  if (kind === 'walk') { walk(ctx, add); return notes }

  // A list of attacks first: { at, tone }, then every note lasts until the next.
  const hits = new Map()
  const put = (at, tone) => { if (!hits.has(at) || tone === 0) hits.set(at, tone) }
  const end = bpb
  if (kind === 'lock') {
    // With the kick, and on every group. A driving style plays every small note.
    const slot = plan.unit / bar.sub
    for (const h of bar.hits) if (h.inst === 'kick' && h.v >= 0.5) put(h.slot * slot, 0)
    starts.forEach((s, i) => put(s * plan.unit, odd && i === starts.length - 1 && groups[i] > 1 ? 7 : 0))
    if (ctx.drive) for (let u = 0; u < bpb / plan.unit - 1e-6; u++) put(u * plan.unit, 0)
  } else if (kind === 'latin') {
    starts.forEach((s, i) => {
      put(s * plan.unit, i % 2 ? 7 : 0)
      if (groups[i] >= 3) put((s + groups[i] - 1) * plan.unit, i === starts.length - 1 ? 'next' : i % 2 ? 0 : 7)
    })
  } else if (kind === 'country') {
    starts.forEach((s, i) => {
      if (groups[i] === 3) { put(s, i % 2 ? 7 : 0); return }
      for (let u = 0; u < groups[i]; u += 2) put(s + u, (u / 2 + i) % 2 ? 7 : 0)
    })
    if (odd) put(end - 1, 'next')
  } else if (kind === 'shuffle') {
    const line = odd ? [0, 'third', 7, 'sixth', 'seventh', 'sixth', 7, 'third'] : [0, 'third', 7, 'sixth']
    for (let u = 0; u < bpb / plan.unit - 1e-6; u++) put(u * plan.unit, line[u % line.length])
    if (odd) put(end - plan.unit, 'next')
  } else if (kind === 'slow') {
    starts.forEach((s, i) => {
      put(s * plan.unit, i % 2 ? 7 : 0)
      if (groups[i] >= 3 && (i % 2 || odd)) put((s + groups[i] - 1) * plan.unit, i === starts.length - 1 ? 'next' : 7)
    })
  }
  // The bass never waits for a new chord.
  for (const s of ctx.spans) put(s.from, 0)
  const list = [...hits].sort((x, y) => x[0] - y[0])
  let near = state.bass ?? 36
  list.forEach(([at, tone], i) => {
    const c = chordAt(at)
    const root = rootOf(c, 35)
    const until = list[i + 1]?.[0] ?? end
    let pitch = root
    if (!changes(at)) {
      if (tone === 'next') { const goal = rootOf(chordAt(bpb), 35); pitch = goal === root ? toneAbove(c, root, c.i5) : leadTo(goal, near) }
      else if (tone === 'third') pitch = toneAbove(c, root, c.i3 ?? c.i5)
      else if (tone === 'sixth') pitch = toneAbove(c, root, c.quality === 'dom' || c.quality === 'maj' ? 9 : c.i7 ?? c.i5)
      else if (tone === 'seventh') pitch = c.i7 === 10 ? toneAbove(c, root, 10) : root + 12
      else if (tone === 7) { const f = toneAbove(c, root, c.i5); pitch = f - 12 >= LOW && kind !== 'lock' ? f - 12 : f }
    }
    near = pitch
    const short = kind === 'country' || (ctx.drive && until - at <= plan.unit + 1e-6)
    add(at, (until - at) * (short ? 0.78 : 0.94), pitch, ctx.opens[at] ? 5 : -4)
  })
  state.bass = near
  return notes
}

// ─── Harmony ──────────────────────────────────────────────────────────────────

const DIRTY = new Set([29, 30])

/** Where a part plays in the bar: [{ at, len, how }]. how: 'full' | 'short' | 'mute' | 'boogie5' | 'boogie6' */
function compHits(kind, ctx, plan, voice) {
  const { bpb, starts, groups, odd, spans } = ctx
  const { unit } = plan
  const out = []
  const at = i => starts[i] * unit
  const groupEnd = i => (starts[i] + groups[i]) * unit
  const swing = 2 / 3
  if (voice === 'pad') return spans.map(s => ({ at: s.from, len: s.to - s.from, how: 'full' }))
  switch (kind) {
    case 'rock':
      if (voice === 'keys') return spans.map(s => ({ at: s.from, len: s.to - s.from, how: 'full' }))
      if (voice === 'guitar2') {
        // Answers on the groups that the first guitar lets ring.
        starts.forEach((_, i) => { if (i % 2 || (odd && i === starts.length - 1)) out.push({ at: at(i), len: Math.min(unit * 1.6, groupEnd(i) - at(i)), how: 'short' }) })
        break
      }
      starts.forEach((s, i) => {
        if (!ctx.drive) { out.push({ at: at(i), len: groupEnd(i) - at(i), how: 'full' }); return }
        out.push({ at: at(i), len: unit * 0.9, how: 'full' })
        for (let u = 1; u < groups[i]; u++) out.push({ at: (s + u) * unit, len: unit * 0.45, how: 'mute' })
      })
      break
    case 'soft':
      if (voice === 'guitar') { starts.forEach((_, i) => { if (i % 2 || starts.length === 1) out.push({ at: at(i), len: unit * 0.8, how: 'short' }) }); break }
      starts.forEach((_, i) => out.push({ at: at(i), len: groupEnd(i) - at(i), how: 'full' }))
      break
    case 'funk':
      starts.forEach((s, i) => {
        if (voice === 'keys') { if (i === 0 || odd) out.push({ at: at(i), len: unit * 0.7, how: 'short' }); return }
        for (let u = 0; u < groups[i]; u++) out.push({ at: (s + u + (u % 2 ? 0.5 : 0)) * unit, len: unit * 0.35, how: u % 2 ? 'short' : 'mute' })
      })
      break
    case 'skank':
      for (let u = 1; u < bpb / unit - 1e-6; u += 2) out.push({ at: u * unit, len: unit * 0.45, how: 'short' })
      break
    case 'jazz': {
      // A stroke that opens the bar and one that comes before the last group; then the other way round.
      const tail = starts.length > 1 ? at(starts.length - 1) : bpb - 1
      if (voice === 'guitar' || voice === 'guitar2') { if (odd) out.push({ at: tail, len: 1.1, how: 'short' }); break }
      if (odd) out.push({ at: Math.min(bpb - 1, unit) + (unit === 1 ? swing : 0), len: 1.1, how: 'short' }, { at: tail, len: 0.9, how: 'short' })
      else out.push({ at: 0, len: 1.4, how: 'full' }, { at: Math.max(1, tail - 1) + (unit === 1 ? swing : 0), len: 0.8, how: 'short' })
      break
    }
    case 'chop':
      for (let b = 0; b < bpb; b++) out.push({ at: b, len: 0.5, how: 'short' })
      break
    case 'latin': {
      const [a, b] = clave(groups)
      if (voice !== 'keys') for (const u of odd ? b : a) out.push({ at: u * unit, len: unit * 1.5, how: 'short' })
      else starts.forEach((_, i) => { if (i % 2 === (odd ? 1 : 0)) out.push({ at: at(i), len: groupEnd(i) - at(i), how: 'full' }) })
      break
    }
    case 'country':
      if (voice === 'keys') return spans.map(s => ({ at: s.from, len: s.to - s.from, how: 'full' }))
      starts.forEach((s, i) => {
        for (let u = 0; u < groups[i]; u++) if (groups[i] === 3 ? u > 0 : u % 2) out.push({ at: (s + u) * unit, len: unit * 0.55, how: 'short' })
      })
      break
    case 'shuffle':
      if (voice === 'guitar') for (let u = 0; u < bpb / unit - 1e-6; u++) {
        out.push({ at: u * unit, len: 0.6 * unit, how: u % 2 ? 'boogie6' : 'boogie5' }, { at: (u + swing) * unit, len: 0.28 * unit, how: u % 2 ? 'boogie6' : 'boogie5' })
      }
      else for (let u = 1; u < bpb / unit - 1e-6; u += 2) out.push({ at: u * unit + (odd ? swing * unit : 0), len: 0.4 * unit, how: 'short' })
      break
    case 'slow':
      starts.forEach((s, i) => {
        if (voice === 'guitar') { if (i % 2 || starts.length === 1) out.push({ at: at(i), len: unit * 1.2, how: 'short' }); return }
        if (i % 2 === (odd ? 1 : 0)) for (let u = 1; u < groups[i]; u++) out.push({ at: (s + u) * unit, len: unit * 0.8, how: 'short' })
        else out.push({ at: at(i), len: groupEnd(i) - at(i), how: 'full' })
      })
      break
    default:
  }
  return out
}

function compNotes(kind, ctx, plan, part) {
  const { chordAt, spans, state, rng, ms, bpb } = ctx
  const guitar = part.voice.startsWith('guitar')
  const dirty = guitar && DIRTY.has(part.program)
  const hits = compHits(kind, ctx, plan, part.voice).filter(h => h.at < bpb - 1e-6)
  // A new chord is always heard: if nothing is struck while it lasts, it is struck when it comes.
  for (const s of spans) if (part.voice !== 'guitar2' && !hits.some(h => h.at >= s.from - 1e-6 && h.at < s.to - 1e-6)) hits.push({ at: s.from, len: Math.min(s.to - s.from, 1.5), how: 'short' })
  hits.sort((a, b) => a.at - b.at)
  const notes = []
  for (const h of hits) {
    const c = chordAt(h.at)
    const span = spans.findLast(s => s.from <= h.at + 1e-6)
    const len = Math.min(h.len, span.to - h.at) * (h.how === 'full' ? 0.97 : 0.9)
    if (len < 0.04) continue
    const root = nearestPitch(c.root, 45, 40, 51)
    let pitches
    if (h.how === 'mute') pitches = [root]
    else if (h.how === 'boogie5' || h.how === 'boogie6') {
      const plain = c.i5 === 7 && (c.quality === 'dom' || c.quality === 'maj')
      pitches = [root, root + (h.how === 'boogie6' && plain ? 9 : c.i5)]
    }
    else if (dirty) pitches = part.voice === 'guitar2' ? [root + 12, root + 12 + c.i5] : c.i5 === 7 ? [root, root + 7, root + 12] : [root, root + c.i5]
    else {
      if (state.voicedFor?.[part.key] !== c.key) {
        const jazzy = kind === 'jazz' || kind === 'latin' || kind === 'chop'
        const prev = state.voicing?.[part.key] ?? null
        const voicing = chooseKeysVoicing(c, { type: jazzy ? 'rootless' : 'triad', size: guitar || part.voice === 'pad' ? 3 : 4, lo: 50, hi: 74, prev, center: part.voice === 'pad' ? 64 : 61 })
        state.voicing = { ...state.voicing, [part.key]: voicing }
        state.voicedFor = { ...state.voicedFor, [part.key]: c.key }
      }
      pitches = state.voicing[part.key]
    }
    const up = guitar && Math.abs(h.at / plan.unit % 2 - 1) < 0.01
    const spread = guitar ? 7 : 2
    const velocity = part.velocity + (ctx.opens[h.at] ? 5 : -3) - (h.how === 'mute' ? 18 : 0) + rng.gauss() * 3
    const late = 5 + rng.gauss() * 3
    ;(up ? [...pitches].reverse() : pitches).forEach((pitch, i) => notes.push({
      pitch, position: h.at + Math.max(0, late + i * spread) * ms, duration: Math.max(0.05, len - i * spread * ms), velocity: Math.round(clamp(velocity - i * 2, 20, 120)),
    }))
  }
  return notes
}

// ─── Parts of a style ─────────────────────────────────────────────────────────

/** The instruments the style has, in the roles this session writes for. */
function partsOf(style) {
  if (style.kind !== 'band' && style.kind !== 'template') {
    const has = role => {
      if (style.parts) {
        const acc = { keys: 'CHORD1', guitar: 'CHORD2', pad: 'PAD' }[role]
        return Object.values(style.parts).some(p => Object.values(p?.channels ?? {}).some(ch => ch?.ctab?.accType === acc && ch.notes?.length))
      }
      return !!style[role]
    }
    return [
      { voice: 'bass', key: 'BASS' },
      ...(has('keys') || !has('guitar') ? [{ voice: 'keys', key: 'CHORD1', velocity: 74 }] : []),
      ...(has('guitar') ? [{ voice: 'guitar', key: 'CHORD2', velocity: 76 }] : []),
      ...(has('pad') ? [{ voice: 'pad', key: 'PAD', velocity: 58 }] : []),
    ]
  }
  const out = []
  const guitars = []
  for (const tr of style.tracks) {
    const key = `ch${tr.channel}`
    const velocity = Math.min(92, tr.velocity ?? 80)
    if (tr.group === 'bass' && !out.some(p => p.voice === 'bass')) out.push({ voice: 'bass', key })
    else if (tr.group === 'guitar' && guitars.length < 2 && tr.program < 104) guitars.push({ voice: guitars.length ? 'guitar2' : 'guitar', key, program: tr.program, velocity })
    else if (tr.group === 'piano' && !out.some(p => p.voice === 'keys')) out.push({ voice: 'keys', key, velocity: velocity - 4 })
    else if (tr.group === 'pad' && !out.some(p => p.voice === 'pad')) out.push({ voice: 'pad', key, velocity: velocity - 8 })
  }
  return [...out, ...guitars]
}

// ─── The session ──────────────────────────────────────────────────────────────

export class CountSession {
  constructor({ style, progression, tempo, passes = 0, seed = 1 }) {
    this.style = style
    this.meter = asMeter(style.counted)
    this.bpb = this.meter.beats
    this.recipe = recipeOf(style)
    this.parts = partsOf(style)
    this.drumKey = style.kind === 'generative' ? 'RHYTHM' : 'ch9'
    this.seed = seed
    this.passes = passes
    this.t = this.pass = this.bar = 0
    this.state = {}
    this.setTempo(tempo ?? style.tempo ?? 120)
    this.setProgression(progression)
  }

  setTempo(tempo) {
    this.ms = tempo * clockRate(this.meter) / 60000
    const plan = countFor(this.recipe, this.meter, tempo)
    if (this.plan && this.plan.feel === plan.feel) return
    this.plan = plan
    this.starts = plan.groups.map((_, i) => plan.groups.slice(0, i).reduce((a, b) => a + b, 0))
    this.groove = countGroove({ count: plan.groups.join('+'), feel: plan.feel, ghosts: this.recipe.ghosts ?? 0, doubles: this.recipe.doubles ?? 0 })
    this.fill = countFill(this.groove)
    this.opens = Object.fromEntries(this.starts.map(s => [s * plan.unit, true]))
  }

  setProgression(progression) {
    // One entry for each beat of the chart.
    this.beats = progression.flatMap(c => Array(Math.max(1, Math.round(c.beats ?? this.bpb))).fill(parseChord(c.symbol)))
    this.length = Math.max(1, Math.ceil(this.beats.length / this.bpb))
    this.bar %= this.length
  }

  requestEnd() { this.endRequested = true }
  setPasses(n) { this.passes = n }
  get _over() { return (this.passes > 0 && this.pass >= this.passes) || !!this.endRequested }
  /** Number of the round that the next bar opens, or null (first round, middle of a round, ending). */
  nextPass() { return this.bar === 0 && this.pass > 0 && !this._over && !this.ended ? this.pass : null }

  /** The count-in says the count: a stick on every group, the hat in between. */
  countIn() {
    const { groups } = this.meter
    const notes = []
    let at = 0
    for (const g of groups) for (let u = 0; u < g; u++, at++) notes.push({ pitch: u ? KIT.hat : KIT.rim, position: at, duration: 0.1, velocity: u ? 58 : at ? 96 : 108 })
    return { notes: { [this.drumKey]: notes }, meta: { phase: 'intro', t: -1, srcBar: -1, section: null } }
  }

  nextBar() {
    if (this.ended) return null
    const { bar, t, bpb, beats, plan, recipe, starts } = this
    const rng = rngFor(this.seed, this.style.id, t)
    const n = beats.length
    const base = bar * bpb
    const chordAt = at => beats[(base + Math.floor(at + 1e-6)) % n]
    if (!bar && t > 0 && this._over) return this._ending(beats[0], rng)

    const spans = []
    for (let b = 0; b < bpb; b++) {
      const chord = chordAt(b)
      if (spans.at(-1)?.chord === chord) spans.at(-1).to++
      else spans.push({ chord, from: b, to: b + 1 })
    }
    const phrase = this.length % 4 === 0 ? 4 : this.length
    const closes = bar === this.length - 1 || (bar + 1) % (phrase * 2) === 0
    const fill = closes && (this.length > 1 || t % 4 === 3)
    const crash = !!recipe.crash && this.filled === true
    const drumBar = fill ? this.fill : this.groove.bars[t % 2]
    const ctx = {
      chordAt, spans, bpb, rng, ms: this.ms, state: this.state, starts, groups: plan.groups, odd: t % 2 === 1, opens: this.opens,
      drive: recipe.drive, top: bar === 0, last: this.state.lastChord ?? null,
    }
    const notes = {}
    notes[this.drumKey] = drumNotes(drumBar, plan, {
      rng, ms: this.ms, crash, level: this.style.id === 'gen_pop_ballad' || recipe.comp === 'soft' ? 0.86 : 1,
      ride: plan.feel === 'rock' && this.length >= 8 && bar >= this.length / 2,
    })
    // In eighths a walking bass would run: it plays the groups instead.
    const bassKind = this.meter.denom === 8 && ['walk', 'shuffle', 'country'].includes(recipe.bass) ? (plan.feel === 'slowblues' ? 'slow' : 'lock') : plan.feel === 'slowblues' ? 'slow' : recipe.bass
    const comp = plan.feel === 'slowblues' && recipe.comp !== 'soft' && recipe.comp !== 'rock' ? 'slow' : this.meter.denom === 8 && ['shuffle', 'chop'].includes(recipe.comp) ? 'soft' : recipe.comp
    for (const part of this.parts) {
      notes[part.key] = part.voice === 'bass' ? bassLine(bassKind, ctx, drumBar, plan) : compNotes(comp, ctx, plan, part)
    }
    for (const n of notes[this.parts[0].key]) n.position += Math.max(0, 3 + rng.gauss() * 2) * this.ms

    this.state.lastChord = chordAt(bpb - 1)
    this.filled = fill
    this.t++
    if (++this.bar === this.length) { this.bar = 0; this.pass++ }
    const meta = { t, srcBar: bar, pass: Math.floor(t / this.length), section: { index: 0, id: 'form', type: 'A', label: 'Main' }, phase: fill ? 'fill' : 'main', last: false }
    return { notes, meta }
  }

  /** One chord for everybody on the first beat, held for the bar. */
  _ending(chord, rng) {
    this.ended = true
    const { bpb } = this
    const held = bpb * 0.95
    const quiet = !this.recipe.crash
    const notes = { [this.drumKey]: [
      { pitch: KIT.kick, position: 0, duration: 0.1, velocity: quiet ? 84 : 106 },
      { pitch: quiet ? KIT.ride : KIT.crash, position: 0, duration: 0.1, velocity: quiet ? 78 : 104 },
    ] }
    const ctx = { chordAt: () => chord, spans: [{ chord, from: 0, to: bpb }], bpb, rng, ms: this.ms, state: this.state, starts: [0], groups: [bpb / this.plan.unit], odd: false, opens: { 0: true } }
    for (const part of this.parts) {
      notes[part.key] = part.voice === 'bass'
        ? [{ position: 0, duration: held, pitch: rootOf(chord, 33), velocity: 96 }]
        : compNotes('soft', ctx, this.plan, { ...part, voice: part.voice === 'guitar2' ? 'pad' : part.voice === 'guitar' ? 'keys' : part.voice }).slice(0, 5)
    }
    return { notes, meta: { t: this.t++, srcBar: 0, pass: this.pass, section: { index: 1, id: 'ending', type: 'ending', label: 'Ending' }, phase: 'ending', last: true } }
  }
}
