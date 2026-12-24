import { drumCountIn, KIT } from '../gen-engine/drums.js'
import { clamp, rngFor } from '../gen-engine/rng.js'
import { mod12, nearestPitch, parseChord } from '../gen-engine/theory.js'

// Brush kit taps, stirs and slaps use the recording library's dedicated keys.
const DRUMS = {
  p: ['hatPedal', 73], w: [26, 45], b: [28, 54], v: [26, 37],
  K: ['kick', 104], k: ['kick', 88], S: ['snare', 101], g: ['snare', 44], s: ['snare', 72], i: ['rim', 85],
  H: ['hat', 77], h: ['hat', 58], o: ['hatOpen', 75], R: ['ride', 84], r: ['ride', 64],
}
const GATES = { X: 0.42, J: 0.32, j: 0.65, x: 0.44, m: 0.44, u: 0.61 }
const FILL = { i: 'rim', s: 'snare', S: 'snare', g: 'snare', H: 'tomH', M: 'tomM', L: 'tomF' }

// Keep the guide tones in a compact register. Try each inversion and prefer
// the smallest movement of the outer voices over the last grip.
function grip(c, previous, center, jazz) {
  const intervals = [c.i3, c.i7 ?? c.i6].filter(i => i != null)
  // Keep the written alteration in a three-note shell. Don't let the default
  // ninth displace a specified 13th or #11, or erase a diminished fifth.
  const colour = jazz && /13/.test(c.symbol) ? c.t13
    : jazz && /11/.test(c.symbol) ? c.t11
    : jazz && c.i5 !== 7 && !c.altered && c.i7 != null ? c.i5
    : c.explicit9 ? c.t9 : null
  if (colour != null) intervals.push(colour)
  if (intervals.length < 3) intervals.push(c.i5)
  if (intervals.length < 3) intervals.push(0)
  const pcs = [...new Set(intervals.map(i => mod12(i + c.root)))].sort((a, b) => a - b)
  let best, min = Infinity
  for (let i = 0; i < pcs.length; i++) {
    const low = nearestPitch(pcs[i], center - 4, 48, 65)
    const voicing = pcs.map(pc => low + mod12(pc - low)).sort((a, b) => a - b)
    const high = voicing.at(-1)
    const travel = previous ? Math.abs(previous[0] - low) + Math.abs(previous.at(-1) - high) : 0
    const score = travel + Math.abs((low + high) / 2 - center) * 1.6 + Math.max(0, high - low - 9) * 2
    if (score < min) { min = score; best = voicing }
  }
  return best
}

// Numbers are relative to the *written* harmony. In particular a boogie
// figure must not impose major sixths or flat sevenths on every chord.
function pitches(mark, tr, c, next, shape, blues) {
  const bass = tr.group === 'bass'
  const root = nearestPitch(c.root, bass ? 34 : 46, bass ? 28 : 40, bass ? 39 : 51)
  const third = c.i3 ?? 0
  const fifth = c.i5
  const boogie = blues && (c.quality === 'dom' || c.quality === 'maj') && fifth === 7 && !c.altered
  const sixth = c.i6 ?? (boogie ? 9 : fifth)
  const seventh = c.i7 ?? (boogie ? 10 : 12)
  const bottom = bass && c.hasSlash ? nearestPitch(c.bass, 34, 28, 39) : root
  switch (mark) {
    case '1': return [bottom]
    case '3': return [root + third]
    case '4': return [root + (c.quality === 'sus' ? third : 5)]
    // Three adjacent strings and the high thumb. Inversions keep all four
    // strings close to the same register even on remote key changes.
    case 'L': return [shape[0]]
    case 'M': return [shape[1]]
    case 'U': return [shape.at(-1)]
    case 'D': return [shape[0] + 12]
    case 'F': { // alternating thumb: nearest fifth, or root under a fifth-in-bass chord
      const fifthPc = mod12(c.root + fifth)
      const pc = bass && c.bass === fifthPc ? c.root : fifthPc
      return [nearestPitch(pc, bottom, bass ? 28 : 40, bass ? 44 : 56)]
    }
    case 'X': // choked accent across all strings
    case 'j': return shape // short four-to-the-bar rhythm guitar
    case 'J': return shape.slice(-2).map(n => n + 12) // high backbeat chop
    case 'h': return [root + fifth, root + 12 + third] // upper sixth, down to e
    case 'y': return [root + 12, root + 12 + (third === 4 ? 5 : third)] // hold the root
    case 'z': return [root + 12, root + 12 + (third || fifth)]
    case 'r': return [root + 12 + (third === 4 ? 2 : third), root + 12 + fifth]
    case 'Z': return [root + 12 + (third || fifth), root + 12 + fifth]
    case '5': return [root + fifth]
    case '6': return [root + sixth]
    case '7': return [root + seventh]
    case 'f': return [root + 8] // chromatic descent to the V
    case '8': return [bottom + 12]
    case 'V': return [root + 12 + fifth]
    case 'T': return [root + 12 + (c.i3 ?? fifth)]
    case 'a': { // short chromatic pickup, always resolves into the next bass
      const goal = nearestPitch(next.bass, 34, 28, 39)
      return [goal + (goal <= bottom ? 1 : -1)]
    }
    case 'P': return [root, root + fifth, root + 12]
    case 'p': return [root, root + fifth]
    case 'q': return [root, root + sixth]
    case 'b': return [root, root + seventh]
    case 'm': return [root] // short, palm-damped
    case 'E': return [root + fifth, root + 12, root + 12 + third]
    case 's': return [root + fifth, root + 12, root + 12 + (third === 4 ? 5 : third)]
    case 'd': return [root + (third === 4 ? 5 : third), root + 14]
    case 'e': return [root + third, root + 12]
    case 'W': return [root, ...shape.filter(n => n > root + 3)]
    case 'C': case 'x': case 'u': return shape
    default: throw new Error('Unknown band articulation ' + mark)
  }
}

function stepTime(step, length, swing, beatsPerBar) {
  const straight = step * beatsPerBar / length
  if (length % (beatsPerBar * 2) !== 0 || !swing) return straight
  const fraction = straight % 1
  return straight + (swing - 0.5) * 2 * Math.min(fraction, 1 - fraction)
}

function pattern(bars, role, recorded) {
  // Recorded parts retain the order of the take, even on a one-chord loop.
  if (recorded) return bars[role % bars.length]
  return bars[role] ?? bars[role % 2] ?? bars[0]
}

function drums(tr, ctx) {
  const { role, swing, rng, lift, start, turn, ms } = ctx
  const notes = []
  const hit = (name, pos, v) => {
    const delay = name === 'snare' || name === 'rim' ? 10 : 3
    notes.push({ pitch: typeof name === 'number' ? name : KIT[name], position: pos + Math.max(0, delay + rng.gauss() * 2) * ms,
      duration: 0.1, velocity: Math.round(v + rng.gauss() * 3 + (lift ? 3 : 0)) })
  }
  const fill = ctx.pickup ? tr.pickup ?? 'S.gH' : tr.fill
  const fillStart = ctx.beatsPerBar - (!fill ? 0 : fill.length === 6 ? 2 : 1)
  const crash = start && tr.crash !== false
  if (crash) hit('crash', 0, lift ? 97 : 83)
  tr.lanes.forEach((bars, lane) => {
    const line = pattern(bars, role, ctx.jazz)
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '.') continue
      const pos = stepTime(i, line.length, swing, ctx.beatsPerBar)
      if ((turn || ctx.pickup) && pos >= fillStart && lane !== 0) continue
      if (crash && lane === 2 && !i) continue
      const [name, v] = DRUMS[line[i]]
      hit(name, pos, v)
    }
  })
  if (fill && (turn || ctx.pickup)) {
    for (let i = 0; i < fill.length; i++) {
      if (fill[i] === '.') continue
      hit(FILL[fill[i]], fillStart + i * (ctx.beatsPerBar - fillStart) / fill.length, ({ g: 58, s: 73, i: 80 })[fill[i]] ?? 90 + i * 3)
    }
  }
  return notes.sort((a, b) => a.position - b.position)
}

function playPart(tr, ctx, memory) {
  const { role, spans, swing, rng, ms, lift } = ctx
  const line = ctx.walkDown && tr.group === 'bass' ? '1-7-6f5-' : pattern(tr.bars, role, ctx.jazz)
  const notes = []
  const isBass = tr.group === 'bass'
  const isSteel = tr.instrument === 'steel'
  const isGuitar = tr.group === 'guitar' || tr.instrument === 'electric' || isSteel
  // A short return stroke belongs to the following downstroke. Shift the
  // guitar only, leaving the bass, chord boundaries and quarter notes intact.
  const feel = tr.straightBars?.includes(role % tr.bars.length) ? 0.5 : swing
  const time = i => stepTime(i, line.length, feel, ctx.beatsPerBar)
  for (const { chord, next, from, to } of spans) {
    const shape = isBass ? null : grip(chord, memory.get(tr.channel), tr.instrument === 'banjo' ? 65 : isGuitar ? 60 : 62, ctx.jazz)
    memory.set(tr.channel, shape)
    function strike(mark, pos, end) {
      const up = mark === 'u' || (isGuitar && pos % 1 >= 0.5 && mark !== 'P')
      const octave = isSteel ? 12 : 0                      // a steel answers above the guitars
      const tones = [...new Set(pitches(mark, tr, chord, next, shape, ctx.blues))].map(n => n + octave)
      if (up) tones.reverse()
      // A soft answer on the grand still gets the full pedal release.
      const soft = tr.softAnswers && mark === 'x'
      const muted = mark === 'x' || mark === 'm'
      const lag = (isBass ? 3 : tr.channel === 5 ? 13 : 7) + rng.gauss() * 3
      const accent = mark === 'X' ? 11 : mark === 'j' ? (pos % 2 ? 4 : -4) : mark === 'D' ? 5 : 0
      const velocity = tr.velocity + accent + (pos % 1 === 0 ? 4 : -4) + (lift ? 3 : 0)
        - (soft ? 13 : mark === 'x' ? 27 : muted ? 12 : up ? 6 : 0) + rng.gauss() * 3
      const gate = soft ? 0.97 : GATES[mark] ?? (end - pos >= 1 ? 0.97 : 0.84)
      const spread = (up && tr.upstroke ? tr.upstroke.spread : tr.spread) ?? ((ctx.country && /[JheyrZz]/.test(mark)) ? 2 : isGuitar ? (up ? 5 : 8) : 2)
      // A steel player picks once: the common string rings on, and a pedal bends the other one onto the new note.
      const held = isSteel && mark === 'z' ? notes.filter(n => n.position >= from && n.position < pos && pos - n.position - n.duration < 0.2) : []
      tones.forEach((pitch, i) => {
        const same = held.find(n => n.pitch === pitch)
        const bent = !same && held.find(n => n.pitch - pitch === 1 || n.pitch - pitch === -2)
        if (same || bent) {
          const until = pos + (end - pos) * gate
          if (same) same.duration = until - same.position
          else {
            bent.duration = pos - bent.position
            notes.push({ pitch, slide: bent.pitch - pitch, position: pos, duration: until - pos, velocity: bent.velocity })
          }
          return
        }
        const position = pos + Math.max(0, lag + i * spread) * ms
        const ring = (tr.letRing || (isGuitar && tr.program === 27)) && /[158TVF]/.test(mark)
        const release = ring ? Math.min(to, pos + 1.42) : pos + (end - pos) * gate
        if (release - position < 0.02) return
        if (tr.letRing) {
          const previous = notes.findLast(n => n.pitch === pitch)
          if (previous && previous.position + previous.duration > position) previous.duration = position - previous.position
        }
        notes.push({ pitch, position, duration: release - position,
          velocity: clamp(Math.round(velocity - i * 3 + rng.gauss() * 2), 1, 124) })
      })
    }
    // Keep the groove anchored to the bar when a chord changes mid-riff.
    // Re-strike a tied chord, and land the bass on every new slash/root.
    for (let i = 0; i < line.length; i++) {
      const pos = tr.upstroke && line[i] === 'x' ? stepTime(i, line.length, tr.upstroke.fraction, ctx.beatsPerBar) : time(i)
      if (pos < from || pos >= to) continue
      let mark = line[i]
      if (pos === from && isBass && (from || !ctx.continuation)) mark = '1'
      else if (from && pos === from && mark === '-') {
        const attack = line.slice(0, i).replace(/-+$/, '').at(-1)
        if (attack) mark = attack
      }
      if (mark === '.' || mark === '-') continue
      let j = i + 1
      while (line[j] === '-') j++
      strike(mark, pos, Math.min(to, time(j)))
    }
  }
  return notes
}

// Same transport contract as GenSession. Form advances in musical time even
// when the player loops just one chord. A 12-bar chart gets its own turnaround.
export class BandSession {
  constructor({ style, progression, tempo, passes = 0, seed = 1 }) {
    this.style = style
    this.beatsPerBar = parseInt(style.timeSignature) || 4
    this.seed = seed
    this.passes = passes
    this.t = this.pass = this.bar = 0
    this.memory = new Map()
    this.setTempo(tempo ?? style.tempo)
    this.setProgression(progression)
  }

  setTempo(tempo) { this.ms = tempo / 60000 }
  setProgression(progression) {
    const chart = progression?.length ? progression : this.style.chart
    this.beats = chart.flatMap(c => Array(c.beats ?? this.beatsPerBar).fill(parseChord(c.symbol)))
    this.length = Math.ceil(this.beats.length / this.beatsPerBar)
    this.bar %= this.length
  }
  requestEnd() { this.endRequested = true }

  /** Another number of rounds. The one that is playing is always finished. */
  setPasses(n) { this.passes = n }

  /** Number of the round that the next bar opens, or null (first round, middle of a round, ending). */
  nextPass() {
    const ending = (this.passes > 0 && this.pass >= this.passes) || this.endRequested || this.ended
    return this.bar === 0 && this.pass > 0 && !ending ? this.pass : null
  }

  countIn() {
    return { notes: { ch9: drumCountIn(this.beatsPerBar) }, meta: { phase: 'intro', t: -1, srcBar: -1, section: null } }
  }

  nextBar() {
    if (this.ended) return null
    const { style, bar, t, pass, length, beats, ms, beatsPerBar } = this
    const ending = !bar && t > 0 && (this.endRequested || (this.passes > 0 && pass >= this.passes))
    const form = length % 12 === 0 ? 12 : 8
    const index = t % form
    const turn = index === form - 1
    const cycle = Math.floor(t / form)
    const lift = index >= form - 4 || (cycle % 3 === 1 && index < 4)
    // Leave a hole for the soloist in the second cycle before the band returns.
    const jazz = style.family === 'jazz'
    const country = style.family === 'country'
    const stopTime = cycle % 3 === 1 && index === form - 4 && (country || length % 4 === 0)
    const role = jazz ? index : turn ? 3 : lift && t % 2 === 0 ? 2 : t % 2
    const spans = []
    for (let i = 0; i < beatsPerBar; i++) {
      const chord = beats[(bar * beatsPerBar + i) % beats.length]
      const next = beats[(bar * beatsPerBar + i + 1) % beats.length]
      const last = spans.at(-1)
      if (last?.chord === chord) { last.to++; last.next = next }
      else spans.push({ chord, next, from: i, to: i + 1 })
    }
    const notes = {}
    const blues = style.family === 'blues'
    const { chord, next } = spans[0]
    // Only descend chromatically when bar 11 really leads from I7 to V.
    const walkDown = blues && style.swing && form === 12 && index === 10 && spans.length === 1
      && chord.quality === 'dom' && mod12(next.bass - chord.root) === 7
    const start = !index || index === form - 4 || (cycle % 3 === 1 && index === form - 3)
    const continuation = bar > 0 && beats[bar * beatsPerBar - 1] === beats[bar * beatsPerBar]
    const pickup = (style.family === 'rock' || country) && index === form - 5
    const strip = !ending && stopTime && style.breakType === 'strip'
    for (const tr of style.tracks) {
      const ctx = {
        spans, beatsPerBar, country, jazz, role: country && pickup ? 4 : role, continuation, ms, lift, turn, start, blues, walkDown, pickup,
        swing: style.swing, rng: rngFor(this.seed, style.id, t, tr.channel),
      }
      if (!ending && (tr.enter ?? 0) > t) continue
      if (strip && tr.channel !== 1 && tr.channel !== 2) continue
      if (jazz && !ending && stopTime && spans.length === 1 && tr.group === 'piano' && !style.keepComp) continue
      if (ending || (!jazz && !strip && stopTime && spans.length === 1)) {
        ctx.walkDown = false
        if (tr.group === 'drums') {
          if (jazz) {
            // Release on the downbeat of the recorded take, without a rock crash.
            notes.ch9 = drums(tr, { ...ctx, role: 0, turn: false }).filter(n => n.position < 0.1)
            continue
          }
          const kit = tr.crash === false ? [KIT.kick, KIT.rim] : [KIT.kick, KIT.crash]
          notes.ch9 = kit.map(pitch => ({ pitch, velocity: tr.crash === false ? 82 : 100, position: 0, duration: 0.1 }))
          continue
        }
        if (country && tr.channel === 5) continue
        const hit = tr.group === 'bass' ? '1' : tr.program >= 29 && tr.group === 'guitar' ? 'P' : 'C'
        ctx.spans = [{ chord: ending ? beats[0] : spans[0].chord, from: 0, to: beatsPerBar }]
        const sustain = !ending ? '.'.repeat(beatsPerBar - 1) : style.breakType === 'hit' ? '-..' : '-'.repeat(beatsPerBar - 1)
        notes['ch' + tr.channel] = playPart({ ...tr, bars: [hit + sustain] }, ctx, this.memory)
      } else {
        notes['ch' + tr.channel] = tr.group === 'drums' ? drums(tr, ctx) : playPart(tr, ctx, this.memory)
      }
    }
    const type = ending ? 'ending' : lift ? 'chorus' : 'verse'
    const section = { index: Math.floor(t / 4), type, label: type, id: type }
    this.t++
    if (++this.bar === length) { this.bar = 0; this.pass++ }
    this.ended = ending
    return { notes, meta: { t, srcBar: bar, pass, section, phase: ending ? 'ending' : 'main', last: ending } }
  }
}
