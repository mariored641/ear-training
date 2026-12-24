/**
 * critic.js — listens to a finished draft and scores it.
 * Every item is something a teacher would say about a student's phrase.
 */
import { TPB } from './rhythm.js'

const TONES = new Set(['root', 'guide', 'fifth', 'color'])

/** Interval + rhythm n-grams: two phrases that share them sound like the same lick. */
export function fingerprint(notes, n = 4) {
  const grams = new Set()
  const step = notes.slice(1).map((x, i) => `${x.m - notes[i].m}:${Math.min(24, x.t - notes[i].t)}`)
  for (let i = 0; i + n <= step.length; i++) grams.add(step.slice(i, i + n).join(' '))
  if (!grams.size && step.length) grams.add(step.join(' '))
  return grams
}

export function similarity(a, b) {
  if (!a.size || !b.size) return 0
  let hit = 0
  for (const g of a) if (b.has(g)) hit++
  return hit / Math.min(a.size, b.size)
}

export function critique(notes, o) {
  const s = {}
  const N = notes.length
  const secBeat = 60 / o.tempo
  const m = notes.map(n => n.m)
  const ivs = m.slice(1).map((x, i) => x - m[i])
  const last = notes[N - 1]

  // Lands somewhere, and stays long enough to be heard landing.
  s.landing = ({ root: 1, guide: 0.95, fifth: o.finish === 'open' ? 0.9 : 0.55, color: 0.45 }[last.kind] ?? -1.2) + (last.d >= 9 ? 0.3 : -0.4) - (last.m === Math.max(...m) && N > 4 ? 0.3 : 0)
  // Outlines the harmony where the ear checks it.
  const strong = notes.filter(n => n.strength === 0)
  s.harmony = strong.length ? (strong.filter(n => TONES.has(n.kind)).length / strong.length - 0.7) * 2 : 0
  s.clash = -1.5 * notes.filter((n, i) => (n.kind === 'avoid' || n.kind === 'chrom') && n.d * secBeat / TPB > 0.35 && !(Math.abs((m[i + 1] ?? 99) - n.m) <= 1 && n.d <= 6)).length
  // One high point, reached once.
  const top = Math.max(...m), low = Math.min(...m)
  const peaks = notes.filter((n, i) => n.m === top && m[i - 1] !== top).length
  s.climax = peaks === 1 ? 0.35 : peaks === 2 ? 0.1 : -0.2 * (peaks - 2)
  const range = top - low
  s.range = range < 4 ? -0.8 : range <= 17 ? 0.25 : -0.3
  // Leaps are few and answered.
  const leaps = ivs.filter(i => Math.abs(i) >= 7).length
  s.leaps = -Math.max(0, leaps - Math.ceil(N / 6)) * 0.35
  ivs.forEach((iv, i) => { if (Math.abs(iv) >= 8 && ivs[i + 1] !== undefined && Math.sign(ivs[i + 1]) === Math.sign(iv) && Math.abs(ivs[i + 1]) > 4 && !notes[i + 1].breath) s.leaps -= 0.5 })
  // Going nowhere: a-b-a-b, or hammering one note.
  let stuck = 0
  for (let i = 3; i < N; i++) if (m[i] === m[i - 2] && m[i - 1] === m[i - 3] && !notes[i].fig) stuck++
  for (let i = 2; i < N; i++) if (m[i] === m[i - 1] && m[i] === m[i - 2] && !notes[i].fig) stuck++
  // a-b-a-b sounds like an algorithm even when a figure and its approach notes made it together.
  for (let i = 3; i < N; i++) if (m[i] === m[i - 2] && m[i - 1] === m[i - 3] && m[i] !== m[i - 1] && Math.abs(m[i] - m[i - 1]) <= 2 && notes[i].fig !== notes[i - 3].fig) stuck++
  s.stuck = -0.45 * stuck
  // The same four-note shape twice running, inside one sentence: a drill, unless it is meant as a riff.
  let drill = 0
  for (let i = 6; i < ivs.length; i++) {
    if (notes[i + 1].seg !== notes[i - 6].seg) continue
    if ([0, 1, 2].every(k => ivs[i - k] === ivs[i - k - 4]) && new Set(notes.slice(i - 6, i + 2).map(n => n.d)).size === 1) drill++
  }
  s.drill = o.family === 'jazz' || o.family === 'latin' ? -0.5 * drill : -0.15 * drill
  s.variety = N > 5 ? Math.min(0.3, (new Set(m).size / N - 0.35)) : 0
  // Rhythm: some push against the beat, not one value throughout, and air.
  const off = notes.filter(n => n.t % TPB !== 0).length / N
  const values = new Set(notes.map(n => n.d)).size
  s.rhythm = (off > 0.25 && off < 0.85 ? 0.25 : -0.2) + (values >= 3 ? 0.25 : values === 1 && N > 6 ? -0.4 : 0)
  const sounding = notes.reduce((a, n) => a + n.d, 0) / (o.beats * TPB)
  // Somewhere in the middle a singer would breathe: a rest, or a note long enough to be one.
  const breathes = notes.slice(1, -1).some((n, i) => n.t - (notes[i].t + notes[i].d) >= 5 || n.d * secBeat / TPB >= 0.45)
  s.air = (sounding > 0.88 ? -0.4 : sounding < 0.35 ? -0.4 : 0.15) + (o.beats >= 8 && o.family !== 'jazz' ? (breathes ? 0.2 : -0.4) : 0)
  // Up-down-up-down is an exercise, not a direction.
  const moves = ivs.filter(Boolean)
  const turns = moves.slice(1).filter((iv, i) => Math.sign(iv) !== Math.sign(moves[i])).length
  s.zigzag = moves.length > 5 ? -1.5 * Math.max(0, turns / (moves.length - 1) - 0.6) : 0
  // As busy as this player, mood and level mean to be (rests included, hence 0.75).
  s.density = -1.6 * Math.abs(Math.log(N / o.beats / (o.density * 0.75)))
  s.count = N < (o.beats >= 8 ? 5 : 3) ? -0.8 : 0
  // Hands: no string-skipping at speed, no bends that cannot be reached in time.
  let hard = 0
  for (let i = 1; i < N; i++) {
    const a = notes[i - 1], b = notes[i], sec = (b.t - a.t) * secBeat / TPB
    const skip = Math.abs(a.s - b.s), stretch = Math.abs(a.f - b.f)
    if (sec < 0.16 && skip > 1) hard += 0.4 * (skip - 1)
    if (sec < 0.25 && stretch > 4) hard += 0.3 * (stretch - 4)
    if (sec < 0.13 && skip === 1 && a.f !== b.f && !b.link) hard += 0.08
  }
  s.hands = -hard * (o.level === 1 ? 1.6 : 1)
  const bends = notes.filter(n => n.bend && n.bend.type !== 'curl').length
  s.bends = bends > 1 + o.beats / 3 ? -0.4 * (bends - 1 - o.beats / 3) : 0
  // The same high point (or the same bent high point) phrase after phrase is a habit, not a climax.
  const high = notes.find(n => n.m === top), before = o.memory?.peaks ?? []
  s.peak = -0.2 * before.filter(p => p.m === top).length - (high.bend?.type === 'up' ? 0.15 * before.filter(p => p.bent).length : 0)
  // A long stretch of one fast value has no shape: it needs a held note or a breath in it.
  let run = 1, flat = 0
  for (let i = 1; i < N; i++) {
    run = notes[i].d === notes[i - 1].d && notes[i].d * secBeat / TPB < 0.2 && !notes[i].breath ? run + 1 : 1
    if (run > 8) flat++
  }
  s.flat = -0.2 * flat
  // One player, one voice: lead register, and the next phrase starts near where the last one ended.
  const mean = m.reduce((a, b) => a + b, 0) / N
  s.register = -0.12 * Math.max(0, o.lead - 5 - mean)
  if (o.memory?.last) s.register -= 0.08 * Math.max(0, Math.abs(m[0] - o.memory.last) - 8)
  // A quick burst is only worth it if it arrives: on a beat, on a chord tone, and stays there.
  const quick = n => n.d * secBeat / TPB < 0.14
  s.bursts = -0.45 * notes.filter((n, i) => i > 1 && quick(notes[i - 1]) && quick(notes[i - 2]) && !quick(n)
    && !(TONES.has(n.kind) && n.strength < 2)).length - (quick(last) ? 0.5 : 0)
  // Speaks the language: a figure of the style somewhere in the sentence.
  s.idiom = notes.some(n => n.fig) ? ({ jazz: 0.45, latin: 0.35 }[o.family] ?? 0.8) : 0
  // … and a guitar in rock and blues that never touches the string is reading from a book.
  if (['rock', 'blues'].includes(o.family) && o.voice !== 'sax' && o.beats >= 6) {
    const touched = notes.filter(n => n.bend || n.link || n.grace || n.vib || n.x).length / N
    s.touch = touched < 0.25 ? -0.5 : bends ? 0.3 : 0
  }
  // Said before?
  const fp = fingerprint(notes)
  let seen = 0
  const prints = o.memory?.prints ?? []
  prints.forEach((p, i) => { seen = Math.max(seen, similarity(fp, p) * (i >= prints.length - 8 ? 1 : 0.7)) })
  s.fresh = -2.5 * Math.max(0, seen - 0.12)

  const score = Object.values(s).reduce((a, b) => a + b, 0)
  return { score, notesOnScore: s }
}
