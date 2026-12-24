/**
 * compose.js — one turn of the improviser.
 *
 * draft():  form → rhythm → vocabulary figures → approaches into targets → sampled line
 * phrase(): writes several drafts, lets the critic (critic.js) score them, and keeps a good one.
 */
import { mod12 } from '../gen-engine/theory.js'
import { palette } from './harmony.js'
import { pitchMap } from './neck.js'
import { TPB, sameSizeRhythm, sentenceRhythm, closeRhythm, turnForm } from './rhythm.js'
import { VOCABULARY } from './vocabulary.js'
import { FAMILIES, MOODS, LEVELS } from './profiles.js'
import { samplePath } from './line.js'
import { articulate } from './articulate.js'
import { critique } from './critic.js'

/** Aim a retold note at the note it comes from (once that one has a pitch). */
function follow(n) {
  if (n.from.m === undefined) return
  n.target = n.from.m + n.move
  n.sigma = 1.5
}

const SHAPES = {
  arch:    t => Math.sin(Math.PI * Math.min(1, t * 1.05)) * 1.6 - 0.7,
  fall:    t => 0.9 - 1.8 * t,
  rise:    t => -0.8 + 1.7 * t,
  dip:     t => 0.6 - Math.sin(Math.PI * t) * 1.5,
  wave:    t => Math.sin(2 * Math.PI * t + 0.4) * 0.8,
  lateTop: t => (t < 0.7 ? -0.6 + (t / 0.7) * 1.6 : 1 - ((t - 0.7) / 0.3) * 1.3),
}

const GOALS = {
  close: { root: 1, guide: 0.8, fifth: 0.45, color: 0.12, scale: 0.02 },
  open:  { root: 0.25, guide: 0.9, fifth: 1, color: 0.6, scale: 0.08 },
}

/** Chord sounding at a tick. A note held over a change belongs to the chord it lands in. */
export function chordAt(lane, tick, until = tick) {
  let i = 0
  while (i + 1 < lane.length && lane[i + 1].t <= tick) i++
  const next = lane[i + 1]
  if (next && next.t - tick <= 6 && until > next.t + 3) i++
  return i
}

const strengthOf = (tick, dur, bar) => {
  const inBeat = tick % TPB, beat = Math.floor((tick % bar) / TPB)
  const s = inBeat !== 0 ? 2 : beat % 2 === 0 ? 0 : 1
  return dur >= 9 ? Math.min(s, 1) : s
}

function makeKinds(o, flavour) {
  const cache = new Map()
  return (idx, lane) => {
    const chord = lane[idx].chord
    const k = chord.key + chord.quality
    if (!cache.has(k)) cache.set(k, palette(chord, o.ton, o.family, flavour))
    return cache.get(k)
  }
}

/** Put a figure on the neck: every octave that fits, closest to where the line wants to be. */
function placeFigure(fig, { strict, root, map, target, kindsAt, start, nextRoot, rng }) {
  const options = []
  for (let base = root + 24; base <= 88; base += 12) {
    const midis = fig.d.map(d => base + d)
    const ok = midis.every((m, i) => {
      const slot = map.get(m)
      if (!slot) return false
      const art = fig.a[i] ?? ''
      return slot.cells.length > 0 || (art.startsWith('b') && slot.bend.some(b => b.semis === Number(art[1])))
    })
    if (!ok) continue
    // Notes outside the harmony are fine only on their way somewhere, a semitone off.
    const clash = midis.some((m, i) => {
      const kind = kindsAt(start + fig.notes[i].t)[mod12(m)]
      if (kind !== 'chrom' && kind !== 'avoid') return false
      if (strict && kind === 'chrom') return true
      const next = midis[i + 1]
      if (next === undefined) return !fig.resolves
      if (Math.abs(next - m) <= 2 && (fig.notes[i].d <= 6)) return false
      return !fig.resolves
    })
    if (clash) continue
    if (fig.resolves && nextRoot !== mod12(root + 5)) continue
    const mean = midis.reduce((a, b) => a + b, 0) / midis.length
    options.push({ midis, w: Math.exp(-((mean - target) ** 2) / 50) + 0.03 })
  }
  return options.length ? rng.weighted(options).midis : null
}

function chooseFigure({ o, lane, kindsOf, map, seg, flavour, targetAt, maxDensity, rng, used }) {
  const list = VOCABULARY[o.family] ?? []
  const feelOk = f => (o.feel === 'straight' ? f.g !== 3 || o.family === 'blues' ? true : rng.chance(0.25)
    : o.feel === 'triplet' ? f.g === 3 || f.g === 6 : f.g !== 4 || rng.chance(0.3))
  const pool = list.filter(f => f.ticks <= seg.ticks && f.notes.length / (f.ticks / TPB) <= maxDensity + 0.01 && feelOk(f)
    && (!f.fl || o.ton.mode !== 'blues' || f.fl.includes(flavour))
    && !(f.fl && o.ton.mode === 'minor'))
  for (let attempt = 0; attempt < 7 && pool.length; attempt++) {
    const fig = rng.weighted(pool, f => f.w * (used.has(f.id) ? 0.12 : 1))
    pool.splice(pool.indexOf(fig), 1)
    const room = seg.ticks - fig.ticks
    // Figures sit on the beat; usually they open or close the sentence.
    const beatAligned = []
    for (let t = (TPB - (seg.start % TPB)) % TPB; t <= room; t += TPB) beatAligned.push(t)
    if (!beatAligned.length) continue
    const at = rng.weighted(beatAligned.map(t => ({ t, w: t === beatAligned[0] ? 1.3 : t === beatAligned[beatAligned.length - 1] ? 1.6 : 0.6 }))).t
    const start = seg.start + at
    const ci = chordAt(lane, start), chord = lane[ci].chord
    const changeAt = lane[ci + 1]?.t ?? Infinity
    if (fig.on === 'chord') {
      const q = chord.quality === 'sus' ? 'dom' : chord.quality === 'pow' ? 'maj' : chord.quality
      if (!fig.q.includes(q) || start + fig.ticks > changeAt) continue
    }
    if (fig.need !== undefined && !chord.tones.includes(mod12(o.ton.tonic + fig.need - chord.root))) continue
    const root = fig.on === 'key' ? o.ton.tonic : fig.on === 'pent' ? o.ton.pentRoot : chord.root
    const midis = placeFigure(fig, {
      strict: Boolean(o.ton.student), root, map, target: targetAt(start + fig.ticks / 2), start, rng,
      kindsAt: t => kindsOf(chordAt(lane, t), lane), nextRoot: lane[ci + 1]?.chord.root,
    })
    if (midis) return { fig, at, midis }
  }
  return null
}

/** A triplet figure over a straight groove: short-short-long instead of three equal notes. */
function straighten(notes, ticks) {
  const at = t => { const b = Math.floor(t / TPB), f = t % TPB; return b * TPB + (f === 4 ? 3 : f === 8 ? 6 : f) }
  const moved = notes.map(n => ({ ...n, t: at(n.t) }))
  return moved.map((n, i) => {
    const next = moved[i + 1]?.t ?? ticks
    return { ...n, d: notes[i].t + notes[i].d >= (notes[i + 1]?.t ?? ticks) ? next - n.t : Math.max(3, Math.min(n.d, next - n.t)) }
  })
}

/** Nobody plays a figure the same way twice: another rhythm, a note left out, the tail left to the line. */
function retell({ fig, midis }, kindAt, rng) {
  let notes = fig.notes.map((n, i) => ({ ...n, m: midis[i], art: fig.a[i], x: fig.x[i] }))
  if (rng.chance(0.3)) {
    const other = sameSizeRhythm(notes.length, fig.ticks, fig.g, rng)
    if (other) notes = notes.map((n, i) => ({ ...n, t: other[i].t, d: other[i].d }))
  }
  const tied = n => ['r', 'h', 'p', 's'].includes(n?.art)
  if (notes.length >= 5 && rng.chance(0.3)) {
    const k = rng.int(1, notes.length - 2), a = notes[k - 1], b = notes[k + 1]
    if (!tied(b) && Math.abs(b.m - a.m) <= 5 && !['chrom', 'avoid'].includes(kindAt(a))) { a.d = b.t - a.t; notes.splice(k, 1) }
  }
  if (notes.length >= 5 && !fig.resolves && rng.chance(0.25)) {
    const last = notes[notes.length - 2]
    if (!['chrom', 'avoid'].includes(kindAt(last)) && !['b1', 'b2'].includes(last.art)) notes.pop()
  }
  return notes
}

/** Chromatic and enclosing approaches into the strong targets of a free line. */
function addApproaches(notes, { o, map, prob, lane, kindsOf, rng }) {
  const list = [...map.keys()].filter(m => map.get(m).cells.length)
  const has = new Set(list)
  for (let i = 2; i < notes.length; i++) {
    const n = notes[i]
    if (n.fixed !== undefined || n.echo || n.strength === 2 || !rng.chance(prob * (n.newChord ? 1.4 : 0.6))) continue
    const free = k => notes[i - k]?.fixed === undefined && !notes[i - k]?.echo && notes[i - k]?.d <= 6 && !notes[i - k + 1].breath
    if (!free(1) || !free(2)) continue
    const goals = list.filter(m => ['guide', 'root', 'fifth'].includes(n.kinds[mod12(m)]))
      .map(m => ({ m, w: Math.exp(-((m - n.target) ** 2) / 30) * (n.kinds[mod12(m)] === 'guide' ? 1.6 : 0.8) }))
    if (!goals.length) continue
    const goal = rng.weighted(goals).m
    const above = list.find(m => m > goal && ['root', 'guide', 'fifth', 'color', 'scale', 'avoid'].includes(n.kinds[mod12(m)]))
    const shapes = [
      { p: [above, goal - 1], w: 1.4 },                     // enclosure from above
      { p: [goal - 1, above], w: 0.7 },                     // … from below
      { p: [goal - 2, goal - 1], w: o.family === 'country' ? 1.6 : 0.8 },
      { p: [goal + 2, goal + 1], w: 0.6 },
    ]
    if (free(3) && i >= 3) shapes.push({ p: [above, goal - 2, goal - 1], w: 0.7 }, { p: [above + 1, above, goal - 1], w: 0.4 })
    const ok = shapes.filter(s => s.p.every(m => m !== undefined && has.has(m)))
    if (!ok.length) continue
    const { p } = rng.weighted(ok)
    n.fixed = goal
    p.forEach((m, k) => { const t = notes[i - p.length + k]; t.fixed = m; t.approach = true })
    i += 2
  }
}

/** Runs of the pentatonic / scale in groups of three or four — the "exercise" that sounds like a player warming up. */
function addSequence(notes, { map, rng, boostSet }) {
  let a = 0
  while (a < notes.length) {
    let b = a
    while (b < notes.length && notes[b].fixed === undefined && !notes[b].echo && notes[b].d <= 4 && (b === a || !notes[b].breath)) b++
    const len = Math.min(b - a, 8)                 // a run is a gesture; longer than this it is an exercise
    if (len >= 6 && rng.chance(0.55)) {
      const kinds = notes[a].kinds
      const scale = [...map.keys()].filter(m => map.get(m).cells.length && (boostSet ? boostSet.has(mod12(m)) : !['chrom', 'blue', 'avoid'].includes(kinds[mod12(m)])))
      const group = rng.pick([3, 4]), down = rng.chance(0.65) ? -1 : 1
      const steps = Math.ceil(len / group)
      const need = group - 1 + steps - 1
      if (scale.length > need + 1) {
        const s0 = down < 0 ? rng.int(need, scale.length - 1) : rng.int(0, scale.length - 1 - need)
        for (let k = 0; k < len; k++) notes[a + k].fixed = scale[s0 + down * (Math.floor(k / group) + (k % group))]
      }
    }
    a = b + 1
  }
}

function draft(o, rng, flavour) {
  const fam = FAMILIES[o.family], mood = MOODS[o.mood] ?? MOODS.sing, level = LEVELS[o.level] ?? LEVELS[2]
  const bar = o.bpb * TPB, ticks = o.beats * TPB
  const secBeat = 60 / o.tempo
  const map = o.map
  const pitches = [...map.keys()]
  const plain = pitches.filter(p => map.get(p).cells.length)
  const lo = plain[0], hi = plain[plain.length - 1]
  const maxDensity = Math.max(1, Math.min(6, level.nps * secBeat))
  const energy = o.energy ?? 0.5
  const density = Math.max(0.8, Math.min(maxDensity * 0.85, fam.density * mood.density * level.density * (0.75 + energy * 0.5) * (secBeat > 0.75 ? 1.35 : 1)))

  // Lead lines live in the upper two thirds of whatever space there is.
  const lead = Math.max(lo + (hi - lo) * 0.5, hi - 9)
  const mid = Math.min(hi - 3, lead + (hi - lead) * (mood.reg * 0.8 + (energy - 0.5) * 0.5 + rng.range(-0.3, 0.25)))
  const span = Math.min((hi - lo) * 0.42, 6.5 * mood.span)
  const kindsOf = makeKinds(o, flavour)
  const kindsOf2 = o.lane2 ? makeKinds(o, flavour) : null
  const form = turnForm({ beats: o.beats, bpb: o.bpb, family: o.family, rng, energy })
  const used = new Set(o.memory?.figures ?? [])
  const out = [], segNotes = [], shapes = []

  form.segs.forEach((seg, si) => {
    if (seg.ticks < 9) { segNotes.push([]); shapes.push(null); return }
    const last = si === form.segs.length - 1
    const shape = SHAPES[rng.pick(last ? ['arch', 'fall', 'lateTop', 'wave', 'fall'] : ['arch', 'rise', 'wave', 'dip', 'lateTop'])]
    const centre = mid + (o.energy > 0.7 && last ? 1.5 : 0) + rng.range(-1.5, 1.5)
    const targetAt = t => centre + span * shape((t - seg.start) / seg.ticks)
    let notes = null
    const source = seg.rel === 'vary' ? segNotes[seg.of] : si === 0 && o.memory?.motif && rng.chance(o.memory.motifChance ?? 0) ? o.memory.motif : null

    if (source?.length) {
      // Develop an idea: its rhythm, its shape, moved to where the harmony is now.
      const base = source[0].t - (source[0].t % TPB)
      // Inside a turn it comes back at the same place in the bar; from an earlier turn, on this sentence's beat.
      const segBase = seg.rel === 'vary' ? base + seg.start - form.segs[seg.of].start : seg.start - (seg.start % TPB)
      // Sometimes only the rhythm comes back, with a new melody on it.
      const rhythmOnly = seg.rel !== 'vary' && rng.chance(0.4)
      const again = seg.rel === 'vary' && si > 1 && form.id === 'riff'      // twice is a riff, three times the same is a loop
      const shift = rng.weighted([{ v: 0, w: again ? 0 : 1.2 }, { v: 2, w: 0.8 }, { v: -2, w: 0.9 }, { v: 4, w: 0.4 }, { v: -4, w: 0.4 }]).v
      notes = source.map((n, i) => ({ t: segBase + n.t - base, d: n.d, g: n.g, ...(rhythmOnly ? {} : { from: n, move: shift * Math.min(1, i / 2 + 0.3) }), echo: true }))
        .filter(n => n.t + 3 <= seg.start + seg.ticks)
      if (notes.length > 3 && rng.chance(again ? 0.85 : 0.55)) notes = notes.slice(0, -rng.int(1, 2))   // … and end it differently
      const lastN = notes[notes.length - 1]
      if (lastN) {
        const from = lastN.t + lastN.d, room = seg.start + seg.ticks - from
        if (room >= 18 && last) {
          const align = (TPB - (from % TPB)) % TPB
          for (const n of sentenceRhythm({ ticks: room - align, family: o.family, feel: o.feel, density, maxDensity, long: mood.long, rng })) {
            notes.push({ ...n, t: from + align + n.t })
          }
        }
      }
    } else {
      const pFig = Math.min(0.95, fam.figure * mood.fig)
      const figure = rng.chance(pFig)
        ? chooseFigure({ o, lane: o.lane, kindsOf, map, seg, flavour, targetAt, maxDensity: Math.min(maxDensity, level.figMax * secBeat), rng, used }) : null
      const free = (from, len) => (len < 6 ? [] : sentenceRhythm({ ticks: len, family: o.family, feel: o.feel, density, maxDensity, long: mood.long, rng })
        .map(n => ({ ...n, t: seg.start + from + n.t })))
      if (figure) {
        used.add(figure.fig.id)
        const { fig, at } = figure
        const straight = o.feel === 'straight' && fig.g === 3 && rng.chance(0.7)
        const told = retell(figure, n => kindsOf(chordAt(o.lane, seg.start + at + n.t), o.lane)[mod12(n.m)], rng)
        const body = (straight ? straighten(told, fig.ticks) : told)
          .map(n => ({ t: seg.start + at + n.t, d: n.d, g: straight ? 4 : fig.g, fixed: n.m, art: n.art, x: n.x, fig: fig.id }))
        notes = [...free(0, at), ...body, ...free(at + fig.ticks, seg.ticks - at - fig.ticks)]
      } else notes = free(0, seg.ticks)
    }
    notes = notes.filter(n => n.t < ticks - 2)
    const local = notes.map(n => ({ ...n, t: n.t - seg.start }))
    closeRhythm(local, seg.ticks, { rng, long: mood.long })
    notes.forEach((n, i) => { n.d = local[i].d; n.seg = si; n.target = targetAt(n.t); n.sigma = 3.2 + mood.span; if (n.from) follow(n) })
    segNotes.push(notes)
    shapes.push(shape)
    out.push(...notes)
  })
  if (out.length < 2) return null
  out.sort((a, b) => a.t - b.t)

  // Harmony, strength and breathing points.
  let prevChord = -1
  out.forEach((n, i) => {
    const next = out[i + 1]
    if (next && n.t + n.d > next.t) n.d = Math.max(1, next.t - n.t)
    const ci = chordAt(o.lane, n.t, n.t + n.d)
    n.chord = ci
    n.kinds = kindsOf(ci, o.lane)
    n.kinds2 = kindsOf2 ? kindsOf2(chordAt(o.lane2, n.t, n.t + n.d), o.lane2) : null
    n.strength = strengthOf(n.t, n.d, bar)
    n.newChord = prevChord !== -1 && ci !== prevChord
    if (n.newChord) n.strength = 0
    prevChord = ci
    n.gap = i ? n.t - out[i - 1].t : 0
    n.breath = i > 0 && n.t - (out[i - 1].t + out[i - 1].d) >= 9
    n.canBend = fam.bend > 0.1 && o.voice !== 'sax' && n.d * secBeat / TPB > 0.26 && n.t > 0
  })
  const end = out[out.length - 1]
  if (end.fixed === undefined) { end.goal = GOALS[o.finish]; end.strength = 0; end.sigma += 1.5 }
  out.forEach((n, i) => {                          // the last note before a breath is heard as an ending too
    if (n !== end && out[i + 1]?.breath && n.fixed === undefined) n.goal = { ...GOALS.open, scale: 0.2, blue: 0.05 }
  })

  const pent = new Set([0, 3, 5, 7, 10].map(i => mod12(o.ton.pentRoot + i)))
  const usePent = o.pentatonic || ((o.family === 'rock' || o.family === 'funk') && !o.ton.student)
  const boost = usePent ? pc => (pent.has(pc) ? 1.25 : o.pentatonic ? 0.15 : 0.55) : null
  if (fam.approach) addApproaches(out, { o, map, prob: Math.min(0.9, fam.approach * level.approach * mood.chrom * (o.ton.student ? 0 : o.pentatonic ? 0.35 : 1)), lane: o.lane, kindsOf, rng })
  if (o.family === 'rock' || o.family === 'blues' || o.family === 'country') addSequence(out, { map, rng, boostSet: usePent ? pent : null })

  const bendOnly = new Set(pitches.filter(p => !map.get(p).cells.length))
  const usable = o.voice === 'sax' ? plain : pitches
  const opts = { pitches: usable, bendOnly, family: o.family, steps: fam.steps, chrom: mood.chrom * (o.ton.student ? 0 : o.pentatonic ? 0.25 : 1), boost, rng }
  // A sentence that develops another one of this turn needs that one first.
  const waiting = n => n.from && n.from.m === undefined
  while (out.some(waiting)) {
    const known = out.filter(n => !waiting(n))
    const pitched = samplePath(known, opts)
    if (!pitched) return null
    known.forEach((n, i) => { n.m = pitched[i]; n.fixed = pitched[i] })
    out.forEach(n => { if (n.from && n.fixed === undefined) follow(n) })
  }
  let path = samplePath(out, opts)
  if (!path) {
    out.forEach(n => { n.sigma += 4; if (n.approach) { delete n.fixed; n.approach = false } })
    path = samplePath(out, { ...opts, steps: fam.steps.map(s => s + 0.03) })
  }
  if (!path) return null
  out.forEach((n, i) => {
    n.m = path[i]
    n.kind = n.kinds[mod12(path[i])]
    if (n.from?.art && (n.from.m === n.m || (n.from.art.startsWith('b') && o.map.get(n.m).bend.some(b => b.semis === Number(n.from.art[1]))))) n.art = n.from.art   // same gesture again
    if (n.from && n.from.m === n.m) n.x = n.from.x
  })

  const notes = articulate(out, { ...o, map, fam, mood, secBeat, rng })
  return notes && { form: form.id, flavour, notes, density, lead, figures: [...new Set(out.map(n => n.fig).filter(Boolean))] }
}

/** Identity of a phrase: same notes at the same places. */
export const phraseKey = notes => notes.map(n => `${n.t}:${n.m}`).join()

/**
 * @param {object} o
 *   cells      hand area for this phrase (neck.js)
 *   ton        tonality()
 *   lane       [{ t, chord }] chords under the phrase, ticks from its start
 *   lane2      same for the bars where the student repeats it (echo mode) — strong notes must fit both
 *   beats, bpb, family, feel, tempo, level 1–3, mood, energy 0–1, finish 'open' | 'close'
 *   voice 'guitar' | 'sax', pentatonic boolean
 *   memory     { motif, motifChance, figures, prints, said: Set of phraseKey() — never repeated }
 * @returns {{ notes: object[], beats, form, flavour, finish, mood, score }|null}
 */
export function phrase(o, rng, options) {
  const steps = phraseSteps(o, rng, options)
  let step = steps.next()
  while (!step.done) step = steps.next()
  return step.value
}

/** The same, pausing after every draft, so a phone can write a phrase between other work. */
export function* phraseSteps(o, rng, { drafts = 14 } = {}) {
  const map = pitchMap(o.cells, { bends: o.voice !== 'sax' })
  const ctx = { ...o, map }
  const flavours = o.ton.mode === 'blues' ? [{ v: 'minor', w: 1 }, { v: 'major', w: 0.7 }, { v: 'mix', w: 1.1 }] : [{ v: 'minor', w: 1 }]
  const flavour = o.flavour ?? rng.weighted(flavours).v
  const made = []
  for (let k = 0; k < drafts * 2 && made.length < drafts; k++) {
    if (k) yield
    const d = draft(ctx, rng, flavour)
    if (d && !o.memory?.said?.has(phraseKey(d.notes))) made.push({ ...d, ...critique(d.notes, { ...ctx, density: d.density, lead: d.lead }) })
  }
  if (!made.length) return null
  // Not always the top one: a player who only plays the "best" line plays the same line.
  made.sort((a, b) => b.score - a.score)
  const top = made.slice(0, 4).filter(d => d.score > made[0].score - 1.2)
  const best = rng.weighted(top, d => Math.exp((d.score - made[0].score) * 2))
  return { ...best, beats: o.beats, finish: o.finish, mood: o.mood }
}
