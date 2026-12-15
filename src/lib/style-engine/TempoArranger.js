/**
 * Native styles store positions and gates in quarter notes. Arrange the source
 * channels BEFORE chord fitting so pickups, repeats and held notes still go
 * through their own Yamaha chord rules, including split bars and muted chords.
 */
const PULSE = new Set([25, 27, 42, 44, 46, 51, 53, 54, 59, 69, 70, 73, 82])
const clamp01 = x => Math.max(0, Math.min(1, x))
const byTime = (a, b) => a.position - b.position

function feelOf({ id, division }) {
  if (id === 'jazz_gypsy') return 'pompe'
  if (id === 'reggae') return 'reggae'
  if (id === 'latin_54' || id?.startsWith('jazz_')) return 'swing'
  // The Latin source files sometimes label straight syncopations as shuffle.
  if (id?.startsWith('latin_')) return 'latin'
  if (division === 'EIGHTH_TRIPLET' || division === 'EIGHTH_SHUFFLE') return 'shuffle'
  if (id === 'blues_funk') return 'funk'
  if (id?.startsWith('country_')) return 'country'
  return 'straight'
}

// Play complete cycles inside the same window. This also works in 3/4 and
// 5/4. The student's beat, chord boundaries and number of bars never change.
function subdivide(notes, length, cycles) {
  if (cycles === 1) return notes
  const result = []
  for (let i = 0; i < cycles; i++) {
    for (const n of notes) {
      if (n.position >= length) continue
      result.push({
        ...n, position: (i * length + n.position) / cycles,
        duration: Math.min(n.duration, length - n.position) / cycles,
      })
    }
  }
  return result
}

// One decision per stroke, even when the strings are slightly staggered.
function strokes(notes) {
  const groups = []
  for (const n of [...notes].sort(byTime)) {
    const group = groups.at(-1)
    if (group && n.position - group[0].position < 0.085) group.push(n)
    else groups.push([n])
  }
  return groups
}

// A muted chop should still release quickly at practice speed. Let bass
// notes breathe longer and leave sustained pads / legato lines intact.
function articulate(notes, role, ratio, feel) {
  if (role === 'PAD' || role.includes('RHYTHM')) return notes
  if (ratio > 1) {
    // Keep short, distinct attacks audible as the beat contracts. Stop
    // before the next stroke, including the next skank on reggae offbeats.
    const groups = strokes(notes)
    return groups.flatMap((group, i) => group.map(n => {
      if (n.duration >= 0.55) return n
      const space = (groups[i + 1]?.[0].position ?? Math.floor(n.position) + 1) - n.position
      const gate = Math.min(n.duration * Math.sqrt(ratio), 0.85 * space)
      return { ...n, duration: Math.max(n.duration, gate) }
    }))
  }
  const bass = role === 'BASS'
  const tight = feel === 'pompe' || feel === 'reggae' || feel === 'funk'
  const gate = ratio ** (bass ? 0.32 : tight ? 0.83 : 0.57)
  return strokes(notes).flatMap(group => group.map(n => {
    const start = group[0].position
    const short = n.duration <= (bass ? 1.25 : tight ? 1 : 0.75)
    return {
      ...n,
      position: start + (n.position - start) * ratio,
      duration: short ? n.duration * gate : n.duration,
    }
  }))
}

// Main D sustains the nylon guitar across several beats. At slow practice
// speeds, re-strike that same voicing lightly underneath the syncopated lead.
function pompeSustains(notes, ratio) {
  if (ratio >= 0.65) return notes
  return notes.flatMap(n => {
    if (n.duration < 1.8 || n.position % 1 > 0.08) return [n]
    const result = []
    for (let i = 0; i < n.duration - 0.2; i++) {
      const accent = Math.floor(n.position + i) % 2 === 1
      result.push({
        ...n, position: n.position + i,
        duration: Math.min(n.duration - i, accent ? 0.28 : 0.7),
        velocity: i === 0 ? n.velocity : Math.max(1, Math.round(n.velocity * (accent ? 0.9 : 0.65))),
      })
    }
    return result
  })
}

// Use the light swung return stroke heard in Gypsy Swing Main C. Reverse
// the rake, leave the strong 2 and 4 alone and never double an existing pickup.
function pompeReturns(notes, part, ratio, length) {
  const strength = clamp01((0.82 - ratio) / 0.32)
  if (!strength) return notes
  const pickups = new Set()
  for (const { ctab, notes: line } of Object.values(part.channels)) {
    if (!ctab.accType.startsWith('CHORD')) continue
    for (const n of line) {
      if (n.position % 1 > 0.42 && n.position % 1 < 0.9) pickups.add(Math.floor(n.position))
    }
  }
  const result = [...notes]
  for (const group of strokes(notes)) {
    const first = group[0]
    const beat = Math.round(first.position)
    if (Math.abs(first.position - beat) > 0.07 || beat >= length || pickups.has(beat)) continue
    if (first.duration > 0.65 || (beat % 2 === 0 && ratio > 0.56)) continue
    const last = group.at(-1).position
    for (const n of group) {
      result.push({
        ...n, position: beat + 2 / 3 + last - n.position,
        duration: 0.18 * ratio ** 0.6,
        velocity: Math.max(1, Math.round(n.velocity * strength * (beat % 2 ? 0.48 : 0.62))),
      })
    }
  }
  return result.sort(byTime)
}

// Borrow a timekeeping sound already present in the part. Never echo a
// kick, snare, crash or clave, or replace the written accents.
function addPulse(notes, length, ratio, feel, meter) {
  const counts = new Map()
  for (const n of notes) {
    if (PULSE.has(n.pitch)) counts.set(n.pitch, (counts.get(n.pitch) ?? 0) + 1)
  }
  const pitch = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0]
  if (pitch == null) return notes
  const source = notes.filter(n => n.pitch === pitch)
  const occupied = notes.filter(n => PULSE.has(n.pitch))
  const swing = feel === 'swing' || feel === 'shuffle'
  const dense = occupied.length >= length * 1.7
  const result = [...notes]
  const strength = clamp01((0.86 - ratio) / 0.32)
  for (let b = 0; b < length; b++) {
    const backbeat = (b % meter) % 2 === 1
    if (!backbeat && ratio > 0.68) continue
    const offsets = swing ? [2 / 3] : dense ? [0.25, 0.75] : [0.5]
    for (const offset of offsets) {
      const position = b + offset
      if (occupied.some(n => Math.abs(n.position - position) < 0.19)) continue
      const n = source[b % source.length]
      result.push({
        ...n, position, duration: Math.min(0.1, n.duration),
        velocity: Math.max(1, Math.round(n.velocity * strength * (backbeat ? 0.62 : 0.48))),
      })
    }
  }
  return result.sort(byTime)
}

// The playback kit has left/right brush taps on 25/28. Give each quarter
// and each late swung eighth a clear attack over the original brush sweeps.
function waltzBrushes(notes, length, ratio) {
  const isBrushTap = n => n.pitch === 25 || n.pitch === 28
  const tap = notes.find(isBrushTap)
  if (!tap) return addPulse(notes, length, ratio, 'swing', 3)
  const strength = clamp01((0.86 - ratio) / 0.24)
  const taps = new Set(notes.filter(isBrushTap))
  const result = notes.filter(n => !taps.has(n))
  const onBeat = [86, 74, 72]
  const upbeat = [65, 63, 67]
  for (let beat = 0; beat < length; beat++) {
    const inBar = beat % 3
    for (const [offset, pitch, target] of [[0, 25, onBeat[inBar]], [2 / 3, 28, upbeat[inBar]]]) {
      const position = beat + offset
      let marked = 0
      for (const stroke of taps) {
        if (Math.abs(stroke.position - position) >= 0.085) continue
        marked = Math.max(marked, stroke.velocity)
        taps.delete(stroke)
      }
      const velocity = marked + Math.round(Math.max(0, target - marked) * strength)
      result.push({ ...tap, pitch, position, velocity: Math.max(1, velocity) })
    }
  }
  result.push(...taps)
  return result.sort(byTime)
}

// At high speed thin busy figures by musical subdivision. Keep the first
// attack in a beat, syncopated entrances, and the last third of a shuffle.
function simplify(notes, role, feel, ratio, bpm) {
  const drums = role.includes('RHYTHM')
  const swing = feel === 'swing' || feel === 'shuffle' || feel === 'pompe'
  // Bring the swung upbeat closer to a straight eighth at high speeds.
  // The whole band moves together. A triplet roll retains its inner third.
  if (swing && bpm > 150) {
    const advance = 0.085 * clamp01((bpm - 150) / 120) * clamp01((ratio - 1.15) / 0.55)
    notes = notes.map(n => Math.abs(n.position % 1 - 2 / 3) < 0.085
      ? { ...n, position: n.position - advance }
      : n)
  }
  if (ratio <= 1.45 || bpm < 125) return notes
  const keep = []
  const lanes = new Map()
  for (const n of notes) {
    // Preserve the backbeat, kick pattern and hand percussion.
    if (drums && !PULSE.has(n.pitch) && !(n.pitch === 40 && role === 'SUBRHYTHM')) {
      keep.push(n)
      continue
    }
    const lane = drums ? n.pitch : role
    if (!lanes.has(lane)) lanes.set(lane, [])
    lanes.get(lane).push(n)
  }
  for (const lane of lanes.values()) {
    const attacks = strokes(lane)
    const beats = new Set()
    for (const group of attacks) {
      const pos = group[0].position
      const beat = Math.floor(pos + 0.07)
      const fraction = pos - beat
      const first = !beats.has(beat)
      beats.add(beat)
      const syncopated = swing ? fraction > 0.5 && fraction < 0.77 : Math.abs(fraction - 0.5) < 0.11
      const sparse = ratio > 2.15 && bpm >= 190 && !swing &&
        feel !== 'latin' && feel !== 'reggae' && role !== 'BASS'
      if (first || (syncopated && (!sparse || beat % 2 === 1))) keep.push(...group)
    }
  }
  return keep.sort(byTime)
}

export function arrangeForTempo(style, partName, bpm) {
  const part = style.parts?.[partName]
  const ratio = bpm / style.tempo
  if (!part || !Number.isFinite(ratio) || !(ratio > 0) || (ratio >= 0.86 && ratio <= 1.25)) return style
  const main = partName.startsWith('Main_')
  const feel = feelOf(style)
  const meter = parseInt(style.timeSignature) || 4
  const jazzWaltz = style.id === 'jazz_waltz' && meter === 3
  const length = part.sizeInBeats
  // Very slow practice: let the band subdivide while the chart stays put.
  // Keep the pompe on the student's quarters down to 60 BPM.
  let cycles = 1
  while (main && !jazzWaltz && cycles < 4 && ratio * cycles < 0.53 && bpm * cycles < (feel === 'pompe' ? 60 : 76)) cycles *= 2
  const pace = ratio * cycles
  const channels = {}
  for (const [key, channel] of Object.entries(part.channels)) {
    const role = channel.ctab.accType
    const source = channel.notes
    channels[key] = channel
    if (!source?.length || role === 'PAD') continue
    let notes = main && ratio > 1 ? simplify(source, role, feel, ratio, bpm) : source
    if (main && feel === 'pompe' && role === 'CHORD2') notes = pompeSustains(notes, pace)
    notes = articulate(notes, role, pace, feel)
    if (main && pace < 0.86) {
      if (feel === 'pompe' && role === 'CHORD1') {
        notes = pompeReturns(notes, part, pace, length)
      } else if (role === 'RHYTHM' && feel !== 'pompe') {
        notes = jazzWaltz
          ? waltzBrushes(notes, length, pace)
          : addPulse(notes, length, pace, feel, meter)
      } else if (role === 'BASS' && (feel === 'pompe' || feel === 'swing') &&
                 pace < 0.61 && source.length <= length * 0.55) {
        notes = subdivide(source, length, 2)
      }
    }
    channels[key] = { ...channel, notes: subdivide(notes, length, cycles) }
  }
  return { ...style, parts: { ...style.parts, [partName]: { ...part, channels } } }
}
