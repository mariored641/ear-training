/**
 * session.js — the improviser across a whole practice session.
 *
 * It remembers what it played: ideas come back changed, the same lick does not come back at all,
 * the energy rises and falls over several turns, and questions tend to be followed by answers.
 */
import { parseChord } from '../gen-engine/theory.js'
import { Rng, rngFor } from '../gen-engine/rng.js'
import { tonality } from './harmony.js'
import { areaCells, handArea } from './neck.js'
import { TPB } from './rhythm.js'
import { phraseSteps, phraseKey } from './compose.js'
import { fingerprint } from './critic.js'
import { MOOD_IDS } from './profiles.js'

const REMEMBER = 48

/** Beat position of every chord in the progression. chords: [{ symbol, beats }] */
export function chart(chords) {
  let t = 0
  const items = chords.map(c => { const it = { t, chord: parseChord(c.symbol) }; t += c.beats; return it })
  return { items, beats: t }
}

/** Chords under `beats` beats from `from` (wraps around the form). Repeated chords are merged. */
export function laneAt({ items, beats: total }, from, beats) {
  const out = []
  for (let b = 0; b < beats; b += 0.5) {
    const at = (((from + b) % total) + total) % total
    let i = items.length - 1
    while (i > 0 && items[i].t > at) i--
    if (!out.length || out[out.length - 1].chord !== items[i].chord) out.push({ t: b * TPB, chord: items[i].chord })
  }
  return out
}

export class PhraseSession {
  /**
   * @param {object} o
   *   chords [{ symbol, beats }], key { root, type }, beatsPerBar, tempo
   *   family, feel (profiles.js styleProfile), level 1–3, mood id | 'auto', voice
   *   area: areaCells() input, scale: pitch classes chosen by the student | null, pentatonic: boolean
   *   echo: the student repeats the phrase, so it must fit the following bars as well
   */
  constructor(o, seed = 1) {
    this.seed = seed
    this.turn = 0
    this.prints = []
    this.said = new Set()
    this.figures = []
    this.motif = null
    this.peaks = []
    this.last = null           // where the last phrase ended
    this.near = null
    this.open = false
    this.set(o)
  }

  /** Any setting can change between phrases; the memory stays. */
  set(o) {
    this.o = { ...this.o, ...o }
    this.chart = chart(this.o.chords)
    this.ton = tonality({ symbols: this.o.chords.map(c => c.symbol), key: this.o.key, family: this.o.family, scale: this.o.scale })
    this.cells = areaCells(this.o.area)
  }

  /** @returns next phrase, `fromBeat` = where in the progression it starts. */
  next(where) {
    const steps = this.nextSteps(where)
    let step = steps.next()
    while (!step.done) step = steps.next()
    return step.value
  }

  /** next(), one draft at a time. Nothing is remembered until the last step. */
  * nextSteps({ fromBeat = 0, beats }) {
    const o = this.o, turn = this.turn++
    const rng = rngFor(this.seed, 'phrase', turn)
    // Energy breathes over eight turns; mood 'auto' follows it.
    const arc = [0.3, 0.45, 0.55, 0.7, 0.9, 0.75, 0.5, 0.35][turn % 8]
    const energy = Math.max(0, Math.min(1, arc + rng.range(-0.1, 0.1)))
    const mood = MOOD_IDS.includes(o.mood) ? o.mood
      : rng.weighted([
        { id: 'calm', w: 1.2 - energy }, { id: 'sing', w: 1.1 }, { id: 'groove', w: 0.9 },
        { id: 'fire', w: energy * energy * 1.4 }, { id: 'tense', w: 0.18 },
      ]).id
    const finish = this.open ? (rng.chance(0.75) ? 'close' : 'open') : rng.chance(0.55) ? 'open' : 'close'
    const cells = handArea(this.cells, rng, this.near)
    if (!cells.length) return null
    const result = yield* phraseSteps({
      ...o, beats, mood, energy, finish, cells, ton: this.ton,
      bpb: o.beatsPerBar,
      lane: laneAt(this.chart, fromBeat, beats),
      lane2: o.echo ? laneAt(this.chart, fromBeat + beats, beats) : null,
      memory: { said: this.said, prints: this.prints, figures: this.figures, motif: this.motif, motifChance: turn % 4 === 0 ? 0.05 : 0.3, peaks: this.peaks, last: this.last },
    }, new Rng(rng.int(1, 2 ** 31 - 1)))
    if (!result) return null
    this.open = finish === 'open'
    this.remember(result)
    const frets = cells.map(c => c.f)
    this.near = Math.min(...frets)
    return { ...result, turn, energy, fromBeat, hand: { from: this.near, to: Math.max(...frets) } }
  }

  remember({ notes, figures = [] }) {
    this.said.add(phraseKey(notes))
    this.prints = [...this.prints, fingerprint(notes)].slice(-REMEMBER)
    this.figures = [...this.figures, ...figures].slice(-7)
    this.last = notes[notes.length - 1].m
    const top = notes.reduce((a, n) => (n.m > a.m ? n : a))
    this.peaks = [...this.peaks, { m: top.m, bent: top.bend?.type === 'up' }].slice(-3)
    const first = notes.filter(n => n.seg === notes[0].seg).slice(0, 8)
    this.motif = first.length >= 3 ? first : null
  }

  /** Give the improviser something to answer (e.g. what the student just played): [{ t, d, m }]. */
  hear(notes) {
    if (notes.length >= 3) this.motif = notes.slice(0, 8).map(n => ({ g: 4, seg: 0, ...n }))
  }
}
