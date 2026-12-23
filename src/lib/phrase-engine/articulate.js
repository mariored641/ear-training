/**
 * articulate.js — from pitches to a guitar part: strings, frets, bends, slides, slurs, vibrato.
 *
 * Output note: {
 *   t, d, g      ticks, length, grid (triplet grids are not swung)
 *   m            sounding pitch (the pitch a bend arrives at)
 *   s, f         string / fret under the finger
 *   v            velocity
 *   bend?        { type: 'up' | 'curl', semis }          up: from the fretted note into m
 *   link?        'h' | 'p' | 's' | 'r'                    how it is reached from the previous note (r = bend released)
 *   grace?       semitones slid in from below · fall? · vib? 0–1 · short?
 *   x?           { s, f, m }                              second voice
 *   kind, strength, fig?                                  why it is there (tests, lab)
 * }
 */
import { fingering, midiAt } from './neck.js'
import { TPB } from './rhythm.js'
import { mod12, clamp } from './util.js'

const SAFE_BASE = new Set(['root', 'guide', 'fifth', 'color', 'scale', 'avoid'])

export function articulate(line, o) {
  const { map, fam, mood, secBeat, rng, cells } = o
  const sax = o.voice === 'sax'
  const sec = n => n.d * secBeat / TPB
  const cellAt = new Map(cells.map(c => [`${c.s}-${c.f}`, c]))
  let sinceBend = 99

  // 1. Which notes are bent into?
  const plan = line.map((n, i) => {
    const slot = map.get(n.m)
    const art = n.art ?? ''
    let semis = 0
    if (!sax && art.startsWith('b')) semis = Number(art[1])
    const real = slot.bend.filter(b => (semis ? b.semis === semis : true))
    if (semis && !real.length) semis = 0
    if (!slot.cells.length && !semis) {
      const b = slot.bend.find(x => SAFE_BASE.has(n.kinds[mod12(x.cell.m)])) ?? slot.bend[0]
      if (!b) return null
      semis = b.semis
    }
    sinceBend++
    if (!semis && !sax && !n.fig && n.canBend && ['root', 'guide', 'fifth'].includes(n.kind) && sinceBend > 3 && line[i - 1]?.m !== n.m) {
      const opts = real.filter(b => SAFE_BASE.has(n.kinds[mod12(b.cell.m)]) && b.cell.f >= 4)
      const p = fam.bend * mood.bend * (o.level === 1 ? 0.6 : 1) * (n.strength < 2 ? 0.8 : 0.4)
      if (opts.length && rng.chance(p)) semis = (opts.find(b => b.semis === 2) ?? opts[0]).semis
    }
    if (semis) sinceBend = 0
    const cellsFor = semis ? slot.bend.filter(b => b.semis === semis).map(b => b.cell) : slot.cells
    return { semis, cells: cellsFor }
  })
  if (plan.some(p => !p || !p.cells.length)) return null

  // 2. Fingering.
  const hand = fingering(plan.map(p => p.cells), line.map(n => n.t))

  // 3. Techniques and dynamics.
  const out = []
  line.forEach((n, i) => {
    const prev = out[i - 1], c = hand[i], art = n.art ?? ''
    const next = line[i + 1]
    const note = { t: n.t, d: n.d, g: n.g, m: n.m, s: c.s, f: c.f, kind: n.kind, strength: n.strength, chord: n.chord, seg: n.seg }
    if (n.fig) note.fig = n.fig
    if (n.breath) note.breath = true
    if (n.approach) note.approach = true
    const legato = prev && prev.t + prev.d >= n.t - 1
    const gap = prev ? (n.t - prev.t) * secBeat / TPB : 9
    if (plan[i].semis) {
      note.bend = { type: 'up', semis: plan[i].semis }
    } else if (!sax && legato && prev.s === c.s) {
      const df = c.f - prev.f
      if (prev.bend?.type === 'up' && df === 0 && (art === 'r' || rng.chance(0.75))) note.link = 'r'
      else if (!prev.bend && df !== 0) {
        if (art === 'h' || art === 'p') note.link = df > 0 ? 'h' : 'p'
        else if (art === 's' && Math.abs(df) <= 5) note.link = 's'
        else if (!n.fig && Math.abs(df) <= 4 && prev.link !== 's') {
          const slur = fam.slur * mood.slur * (gap < 0.3 ? 1 : 0.4) * (prev.link ? 0.5 : 1)
          if (Math.abs(df) >= 2 && sec(n) > 0.2 && rng.chance(fam.slide * 0.6)) note.link = 's'
          else if (Math.abs(df) <= 3 && rng.chance(slur)) note.link = df > 0 ? 'h' : 'p'
        }
      }
    }
    if (!sax && (art === 'c' || (!n.fig && !note.bend && !note.link && fam.curl && isBlueThird(n, o) && n.d >= 4 && rng.chance(fam.curl)))) {
      note.bend = { type: 'curl', semis: 0.5 }
    }
    const lead = !prev || n.breath
    if (!note.link && !note.bend && sec(n) > 0.18) {
      const reach = [1, 2].filter(k => cellAt.has(`${c.s}-${c.f - k}`) || (o.freeSlide && c.f - k >= 0))
      if (art === 'g' && c.f > 0) note.grace = 1
      else if (reach.length && rng.chance(fam.grace * (lead ? 1.8 : n.strength < 2 ? 0.7 : 0.2) * (sax ? 1.5 : 1))) note.grace = sax ? 1 : rng.pick(reach)
    }
    const ends = !next || next.breath
    if (art.endsWith('v') || (sec(n) >= 0.42 && rng.chance(fam.vib * (ends ? 1.15 : 0.7)))) note.vib = clamp(rng.range(0.45, 0.9) + (mood.vel > 5 ? 0.15 : 0), 0, 1)
    if (art === '.' || (o.family === 'funk' && !n.fig && n.d <= 6 && !note.link && rng.chance(0.4))) note.short = true
    if (ends && sec(n) > 0.3 && !note.vib && !note.bend && rng.chance(0.08)) note.fall = true
    if (n.x !== undefined && !sax) {
      const second = secondVoice(n.m + n.x, c, cells)
      if (second) note.x = second
    }
    // Dynamics: the beat, the contour, and slurred notes lighter than picked ones.
    const high = (n.m - 64) * 0.5
    note.v = Math.round(clamp(86 + mood.vel + (n.strength === 0 ? 7 : n.strength === 1 ? 2 : -3) + high
      + (note.link === 'h' || note.link === 'p' ? -14 : 0) + (lead ? 3 : 0) + (n.approach ? -4 : 0) + rng.gauss() * 3, 42, 120))
    out.push(note)
  })
  return out
}

const isBlueThird = (n, o) => mod12(n.m - o.ton.tonic) === 3 && (o.ton.mode === 'blues' || o.family === 'funk')

function secondVoice(m, c, cells) {
  const opts = cells.filter(k => k.m === m && k.s !== c.s && Math.abs(k.s - c.s) <= 2 && Math.abs(k.f - c.f) <= 4)
    .sort((a, b) => Math.abs(a.s - c.s) - Math.abs(b.s - c.s) || Math.abs(a.f - c.f) - Math.abs(b.f - c.f))
  return opts.length ? { s: opts[0].s, f: opts[0].f, m: midiAt(opts[0].s, opts[0].f) } : null
}
