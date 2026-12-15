/**
 * analyze.js — MIDI performance + its chord chart → template style JSON.
 *
 * Every pitched note is stored with its pitch AND its relation to the chord it
 * sounds over (see harmony.js). Three relations are detected:
 *   - regular  : measured from the chord the note belongs to (anticipations
 *                included: a note pushed an eighth early belongs to the next chord)
 *   - pedal    : the part ignores a chord change (a drone, a pedal bass, a
 *                repeated muted riff) → measured from the chord it is pedalling
 *   - approach : a bass note that leads by step into the note on the next chord
 *                change → stored as an interval to that note
 * Drums are stored as they are.
 */
import { parseChord, mod12 } from '../gen-engine/theory.js'
import { chartSpans, chartKey, Timeline, refAndSlots, encodePitch } from './harmony.js'
import { playableProgram, groupOf, TEMPLATE_SCHEMA, DRUM_CHANNEL } from './schema.js'

const MAX_PEDAL_DEPTH = 3

/** Guess what a track does from its program, name and notes. */
export function guessRole(track) {
  if (track.notes.some(n => n.ch === DRUM_CHANNEL)) return 'drums'
  const prog = track.programs[0]?.program ?? 0
  if (/bass/i.test(track.name) || (prog >= 32 && prog <= 39)) return 'bass'
  if (/fill|lead|solo|melod|vocal|hook|line/i.test(track.name)) return 'lead'
  return 'harmony'
}

const ccValue = (track, cc, dflt) => track.cc.find(c => c.cc === cc && c.tick === 0)?.value ?? track.cc.find(c => c.cc === cc)?.value ?? dflt

/**
 * @param {object} midi    readMidi() result
 * @param {object} spec
 *   chart       Array<{symbol, beats}> covering the whole MIDI (cyclic: the bar after the last is bar 1)
 *   id, name, family, tempo
 *   sections    [{ name, startBar, bars, role? }]   (1 bar = 1 row in the UI; roles: main | ending)
 *   ending      { bars: [0-based source bars to play as the ending] }
 *   roles       { [trackName]: 'bass'|'harmony'|'lead'|'drums' } overrides
 *   provenance  free object
 */
export function buildTemplate(midi, spec) {
  const ppq = midi.ppq
  const ts = midi.timeSigs[0] ?? { num: 4, den: 4 }
  const bpb = ts.num * (4 / ts.den)
  const barTicks = ppq * bpb
  const chart = chartSpans(spec.chart)
  const bars = Math.round(chart.total / bpb)
  if (Math.abs(bars * bpb - chart.total) > 1e-6) throw new Error(`Chart length ${chart.total} beats is not a whole number of ${bpb}-beat bars`)
  const key = chartKey(chart.spans)
  const tl = new Timeline(chart, { key })
  const tempo = spec.tempo ?? Math.round((midi.tempos[0]?.bpm ?? 120) * 100) / 100

  const lastTick = Math.max(0, ...midi.tracks.flatMap(t => t.notes.map(n => n.tick)))
  if (lastTick >= bars * barTicks) throw new Error(`MIDI has notes in bar ${Math.floor(lastTick / barTicks) + 1}, the chart covers ${bars} bars`)

  // channels: bass on 1, drums on 9, the rest in order (skipping 1 and 9)
  const free = [0, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15]
  const tracks = []
  for (const src of midi.tracks) {
    if (!src.notes.length) continue
    const role = spec.roles?.[src.name] ?? guessRole(src)
    const sourceProgram = src.programs[0]?.program ?? 0
    let channel
    if (role === 'drums') channel = DRUM_CHANNEL
    else if (role === 'bass' && !tracks.some(t => t.channel === 1)) channel = 1
    else channel = free.shift()
    if (channel === undefined) throw new Error('More than 15 pitched tracks')
    const track = {
      name: src.name || `Track ${tracks.length + 1}`,
      role, channel,
      program: role === 'drums' ? 0 : playableProgram(sourceProgram),
      sourceProgram,
      volume: ccValue(src, 7, 100), pan: ccValue(src, 10, 64),
      reverb: ccValue(src, 91, 40), chorus: ccValue(src, 93, 0),
    }
    track.group = groupOf(track)
    if (role === 'drums') {
      track.notes = src.notes.map(n => [Math.floor(n.tick / barTicks), n.tick % barTicks, n.dur, n.vel, n.pitch])
    } else {
      const pitches = src.notes.map(n => n.pitch)
      track.range = [Math.min(...pitches), Math.max(...pitches)]
      track.notes = encodeTrack(src.notes, { tl, key, role, ppq, barTicks })
    }
    tracks.push(track)
  }

  const sections = (spec.sections ?? [{ name: 'A', startBar: 0, bars }]).map(s => ({ role: 'main', ...s }))
  return {
    kind: 'template',
    schema: TEMPLATE_SCHEMA,
    id: spec.id,
    name: spec.name ?? spec.id,
    family: spec.family ?? 'rock',
    tempo, timeSignature: `${ts.num}/${ts.den}`,
    ppq, bars,
    key,
    chart: spec.chart.map(c => ({ symbol: c.symbol, beats: c.beats })),
    sections,
    ending: spec.ending ?? null,
    provenance: spec.provenance ?? {},
    tracks,
  }
}

/**
 * Encode the notes of one pitched track.
 * Row: [bar, tick, dur, vel, pitch, mode, k, alt, extra]
 *   mode 0 regular → k/alt measured from the note's chord
 *   mode n>0 pedal → measured from the chord n changes back
 *   mode -1 approach → extra = [offset, nextOnsetBeatsFromThisNote, nextDur, nextMode, nextK, nextAlt]
 */
function encodeTrack(notes, { tl, key, role, ppq, barTicks }) {
  const beat = t => t / ppq
  const rows = notes.map(n => ({ n, start: beat(n.tick), dur: beat(n.dur) }))
  for (const r of rows) r.inst = tl.noteSpan(r.start, r.dur)

  // pedal detection, span instance by span instance
  const byInst = new Map()
  for (const r of rows) {
    if (!byInst.has(r.inst.id)) byInst.set(r.inst.id, { inst: r.inst, rows: [] })
    byInst.get(r.inst.id).rows.push(r)
  }
  const depthOf = new Map()
  const groups = [...byInst.values()].sort((a, b) => a.inst.start - b.inst.start)
  for (const g of groups) {
    const prevInst = tl.prev(g.inst)
    const prev = byInst.get(prevInst.id)
    let depth = 0
    if (prev && prev.inst.start < g.inst.start) {
      const cur = new Set(g.rows.map(r => mod12(r.n.pitch)))
      const before = new Set(prev.rows.map(r => mod12(r.n.pitch)))
      const tones = new Set(g.inst.chord.tones.map(t => mod12(t + g.inst.chord.root)))
      tones.add(g.inst.chord.bass)
      const subset = [...cur].every(pc => before.has(pc))
      const foreign = [...cur].some(pc => !tones.has(pc))
      if (subset && foreign) depth = Math.min(MAX_PEDAL_DEPTH, (depthOf.get(prev.inst.id) ?? 0) + 1)
    }
    depthOf.set(g.inst.id, depth)
  }

  const enc = (pitch, inst, depth) => {
    const anchor = depth > 0 ? tl.prev(inst, depth) : inst
    const { ref, slots } = refAndSlots(anchor.chord, key, role)
    return encodePitch(pitch, ref, slots)
  }

  const out = []
  rows.forEach((r, i) => {
    const depth = depthOf.get(r.inst.id) ?? 0
    const e = enc(r.n.pitch, r.inst, depth)
    let mode = depth, extra = null
    // bass approach note: steps into the next note, which lands on a chord change
    const nx = rows[i + 1]
    if (role === 'bass' && depth === 0 && nx) {
      const step = r.n.pitch - nx.n.pitch
      const gap = nx.start - r.start
      if (step !== 0 && Math.abs(step) <= 2 && gap > 0 && gap <= 1 + 1e-9 && r.start + r.dur <= nx.start + 0.05 &&
          tl.changeAt(nx.start) && nx.inst.start === nx.start) {
        const nd = depthOf.get(nx.inst.id) ?? 0
        const ne = enc(nx.n.pitch, nx.inst, nd)
        mode = -1
        extra = [step, +gap.toFixed(6), +nx.dur.toFixed(6), nd, ne.k, ne.alt]
      }
    }
    const row = [Math.floor(r.n.tick / barTicks), r.n.tick % barTicks, r.n.dur, r.n.vel, r.n.pitch, mode, e.k, e.alt]
    if (extra) row.push(extra)
    out.push(row)
  })
  return out
}

/** Parse a chart text "D C | C | D | % …" into a progression (half-bar chords allowed). */
export function parseChartText(text, bpb = 4) {
  const out = []
  let prev = null
  for (const raw of String(text).split('|').map(s => s.trim()).filter(Boolean)) {
    const syms = raw === '%' && prev ? prev : raw.split(/\s+/)
    prev = syms
    for (const symbol of syms) {
      parseChord(symbol) // throws nothing; normalises unknown spellings to C — check by eye
      out.push({ symbol, beats: bpb / syms.length })
    }
  }
  return out
}
