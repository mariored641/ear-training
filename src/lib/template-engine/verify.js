/**
 * verify.js — the round-trip guarantee: playing a template over its own chart
 * gives back the source MIDI, note for note (pitch, onset, length, velocity).
 */
import { TemplateSession } from './session.js'
import { DRUM_CHANNEL } from './schema.js'

/**
 * @param {object} style  template style
 * @param {object} midi   readMidi() result of the source
 * @returns {{ total:number, matched:number, mismatches:object[] }}
 */
export function roundTrip(style, midi) {
  const bpb = parseInt(style.timeSignature) || 4
  const s = new TemplateSession({ style, progression: style.chart, beatsPerBar: bpb, passes: 1 })
  const ppq = style.ppq
  const played = new Map() // channel → Set(key)
  for (let b = 0; b < style.bars; b++) {
    const bar = s.nextBar()
    for (const [k, notes] of Object.entries(bar.notes)) {
      const ch = Number(k.slice(2))
      if (!played.has(ch)) played.set(ch, new Map())
      for (const n of notes) {
        const key = `${Math.round((b * bpb + n.position) * ppq)}|${n.pitch}`
        played.get(ch).set(key, n)
      }
    }
  }
  const named = new Map(style.tracks.map(t => [t.name, t]))
  let total = 0, matched = 0
  const mismatches = []
  for (const src of midi.tracks) {
    const tr = named.get(src.name)
    if (!tr || !src.notes.length) continue
    const got = played.get(tr.channel) ?? new Map()
    for (const n of src.notes) {
      total++
      const g = got.get(`${n.tick}|${n.pitch}`)
      const dur = g ? Math.round(g.duration * ppq) : null
      if (g && g.velocity === n.vel && (tr.channel === DRUM_CHANNEL || dur === n.dur)) { matched++; got.delete(`${n.tick}|${n.pitch}`) }
      else mismatches.push({ track: src.name, bar: Math.floor(n.tick / (ppq * bpb)) + 1, tick: n.tick, pitch: n.pitch, dur: n.dur, vel: n.vel, got: g ? { dur, vel: g.velocity } : null })
    }
    for (const [key, g] of got) mismatches.push({ track: src.name, extra: key, vel: g.velocity })
  }
  return { total, matched, mismatches }
}
