/**
 * perform.js — a phrase as timed synth events: swing, slurs, slides, bends and vibrato.
 *
 * Every attack takes the next voice (channel) in rotation, so bending one note never drags the
 * ringing tail of the note before it. Slides, bends and releases stay on their voice and move the
 * pitch wheel. Only gesture and timing live here; the sound itself is whatever preset is on the channels.
 *
 * Events (times in beats from the start of the phrase, sorted):
 *   { at, type:'on',  voice, midi, vel } · { at, type:'off', voice, midi } · { at, type:'bend', voice, semis }
 */
import { TPB } from './rhythm.js'
import { Rng, hashKey } from '../gen-engine/rng.js'

/** Pitch-wheel range the voices must be set to (semitones). */
export const BEND_RANGE = 12
export const VOICES = 3

/** Tick → beat, with the first eighth of a swung beat taking `swing` of it. Triplet grids stay as written. */
export function tickToBeat(tick, swing, grid = 2) {
  const beat = Math.floor(tick / TPB), f = (tick % TPB) / TPB
  if (swing <= 0.5 || grid === 3 || grid === 6) return beat + f
  return beat + (f < 0.5 ? f * 2 * swing : swing + (f - 0.5) * 2 * (1 - swing))
}

const ease = x => x * x * (3 - 2 * x)

/**
 * @param {object[]} notes  phrase().notes
 * @param {{ tempo:number, swing?:number, laidBack?:number, seed?:number }} o  laidBack: seconds behind the beat
 */
export function perform(notes, { tempo, swing = 0.5, laidBack = 0.008, seed = 1 }) {
  const sec = tempo / 60                                   // beats per second: s * sec = beats
  const rng = new Rng(hashKey(seed, 'perform'))
  const ev = []
  let voice = -1
  let ringing = null                                       // { voice, midi, xVoice, xMidi }
  const push = (at, type, rest) => ev.push({ at: Math.max(0, at), type, ...rest })
  const curve = (v, from, to, a, b) => {                   // wheel from a to b, one step every ~12 ms
    const steps = Math.max(2, Math.round((b - a) / sec / 0.012))
    for (let k = 1; k <= steps; k++) push(a + (b - a) * (k / steps), 'bend', { voice: v, semis: from + (to - from) * ease(k / steps) })
  }
  const stop = at => {
    if (!ringing) return
    push(at, 'off', { voice: ringing.voice, midi: ringing.midi })
    if (ringing.x) push(at, 'off', ringing.x)
    ringing = null
  }

  notes.forEach((n, i) => {
    const next = notes[i + 1]
    const jitter = (rng.next() - 0.5) * 0.012 * sec
    const on = tickToBeat(n.t, swing, n.g) + laidBack * sec * (n.strength === 2 ? 0.6 : 1.2) + (n.link ? 0 : jitter)
    let off = tickToBeat(n.t + n.d, swing, n.g) + laidBack * sec
    const len = off - on
    if (n.short) off = on + Math.min(len, Math.max(0.09 * sec, len * 0.45))
    else if (!next || next.t > n.t + n.d) off = on + len * 0.96

    let wheel = 0
    const glued = (n.link === 's' || n.link === 'r') && ringing
    if (glued) {
      // Same string, no new attack: the finger slides, or the string comes back down.
      const target = n.m - ringing.midi
      const time = Math.min(n.link === 's' ? 0.07 * sec : 0.09 * sec, len * 0.4)
      if (Math.abs(target) <= BEND_RANGE) {
        curve(ringing.voice, ringing.wheel, target, on - time * 0.5, on + time * 0.5)
        wheel = target
        ringing.wheel = target
      }
    } else {
      const slur = n.link === 'h' || n.link === 'p'
      stop(slur ? on + 0.012 * sec : Math.min(on, ringing?.until ?? on))
      voice = (voice + 1) % VOICES
      const base = n.m - (n.bend?.type === 'up' ? n.bend.semis : 0)
      const start = n.grace ? -n.grace : 0
      push(on - 0.004 * sec, 'bend', { voice, semis: start })
      push(on, 'on', { voice, midi: base, vel: n.v })
      ringing = { voice, midi: base, wheel: 0 }
      if (n.grace) curve(voice, start, 0, on + 0.015 * sec, on + Math.min(0.075 * sec, len * 0.4))
      if (n.bend?.type === 'up') {
        const rise = Math.min(Math.max(0.085, 0.05 * n.bend.semis + 0.03) * sec, len * 0.5)
        const wait = Math.min(0.03 * sec, len * 0.1)
        curve(voice, 0, n.bend.semis, on + wait, on + wait + rise)
        wheel = ringing.wheel = n.bend.semis
      }
      if (n.x) {
        const v2 = (voice + 1) % VOICES
        voice = v2
        push(on - 0.004 * sec, 'bend', { voice: v2, semis: 0 })
        push(on + 0.006 * sec, 'on', { voice: v2, midi: n.x.m, vel: Math.max(30, n.v - 8) })
        ringing.x = { voice: v2, midi: n.x.m }
      }
    }
    if (n.bend?.type === 'curl') curve(ringing.voice, wheel, wheel + 0.45, on + len * 0.25, on + Math.min(len * 0.9, len * 0.25 + 0.25 * sec))
    if (n.vib && !n.short) {
      const from = on + Math.max(len * 0.3, 0.14 * sec), rate = 5.2 + rng.next() * 0.7
      const depth = 0.16 + n.vib * 0.2
      for (let t = from; t < off; t += 0.014 * sec) {
        const s = (t - from) / sec
        // A guitarist can only push the string sharp: vibrato sits above the pitch.
        push(t, 'bend', { voice: ringing.voice, semis: wheel + depth * Math.min(1, s / 0.25) * (0.5 - 0.5 * Math.cos(2 * Math.PI * rate * s)) })
      }
    }
    if (n.fall) curve(ringing.voice, wheel, wheel - 4, off - Math.min(0.13 * sec, len * 0.4), off)
    ringing.until = off
    const glueNext = next && (next.link === 's' || next.link === 'r' || next.link === 'h' || next.link === 'p')
    if (!next || (!glueNext && next.t > n.t + n.d) || n.short) stop(off)
  })
  stop(ringing?.until ?? 0)
  const order = { off: 0, bend: 1, on: 2 }
  return ev.sort((a, b) => a.at - b.at || order[a.type] - order[b.type])
}
