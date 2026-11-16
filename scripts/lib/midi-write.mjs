/**
 * midi-write.mjs — Standard MIDI File (format 1) writer for rendered performances.
 * Times are seconds from the offline clock; they are mapped to ticks through the
 * recorded beat grid, so tempo changes (ritardando) are written as tempo events
 * and the file stays bar-aligned in a DAW.
 */

const PPQ = 480

function vlq(n) {
  const out = [n & 0x7f]
  while ((n >>= 7) > 0) out.unshift((n & 0x7f) | 0x80)
  return out
}

function trackChunk(events) {
  // events: [{ tick, bytes: number[] , order }]
  events.sort((a, b) => a.tick - b.tick || (a.order ?? 5) - (b.order ?? 5))
  const data = []
  let last = 0
  for (const ev of events) {
    data.push(...vlq(Math.max(0, ev.tick - last)), ...ev.bytes)
    last = Math.max(last, ev.tick)
  }
  data.push(0, 0xff, 0x2f, 0)
  const len = data.length
  return [0x4d, 0x54, 0x72, 0x6b, (len >>> 24) & 255, (len >>> 16) & 255, (len >>> 8) & 255, len & 255, ...data]
}

const text = (type, str) => {
  const b = [...Buffer.from(str, 'utf8')]
  return [0xff, type, ...vlq(b.length), ...b]
}

/**
 * @param {object} perf      result of renderPerformance()
 * @param {object} o         { programs: { [channel]: program }, names: { [channel]: string } }
 * @returns {Buffer}
 */
export function performanceToMidi(perf, o = {}) {
  const { beats } = perf
  const toTick = sec => {
    if (!beats.length) return Math.round(sec * 2 * PPQ)
    // binary search for the beat containing `sec`
    let lo = 0, hi = beats.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (beats[mid].time <= sec) lo = mid
      else hi = mid - 1
    }
    const b = beats[lo]
    return Math.max(0, Math.round((lo + (sec - b.time) / b.dur) * PPQ))
  }

  // conductor track: time signature, tempo map, section markers
  const conductor = [{ tick: 0, order: 0, bytes: [0xff, 0x58, 4, perf.beatsPerBar, 2, 24, 8] }]
  let lastDur = null
  beats.forEach((b, i) => {
    if (lastDur == null || Math.abs(b.dur - lastDur) > 1e-9) {
      const us = Math.round(b.dur * 1e6)
      conductor.push({ tick: i * PPQ, order: 1, bytes: [0xff, 0x51, 3, (us >>> 16) & 255, (us >>> 8) & 255, us & 255] })
      lastDur = b.dur
    }
  })
  for (const s of perf.sections ?? []) {
    const label = s.transform && s.transform !== 'none' ? `${s.label} (${s.transform})` : s.label
    conductor.push({ tick: toTick(s.time), order: 2, bytes: text(0x06, label) })
  }

  const byChannel = new Map()
  for (const ev of perf.events) {
    if (!byChannel.has(ev.ch)) byChannel.set(ev.ch, [])
    byChannel.get(ev.ch).push(ev)
  }
  const tracks = [trackChunk(conductor)]
  const channels = [...byChannel.keys()].sort((a, b) => a - b)
  for (const ch of channels) {
    const evs = []
    const name = o.names?.[ch] ?? `Channel ${ch + 1}`
    evs.push({ tick: 0, order: 0, bytes: text(0x03, name) })
    if (ch !== 9 && o.programs?.[ch] != null) evs.push({ tick: 0, order: 1, bytes: [0xc0 | ch, o.programs[ch] & 127] })
    for (const ev of byChannel.get(ch)) {
      const on = toTick(ev.on)
      const off = Math.max(on + 1, toTick(ev.off))
      evs.push({ tick: on, order: 4, bytes: [0x90 | ch, ev.pitch & 127, Math.max(1, Math.min(127, ev.vel))] })
      evs.push({ tick: off, order: 3, bytes: [0x80 | ch, ev.pitch & 127, 0] })
    }
    tracks.push(trackChunk(evs))
  }

  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, (tracks.length >> 8) & 255, tracks.length & 255, (PPQ >> 8) & 255, PPQ & 255]
  return Buffer.from([...header, ...tracks.flat()])
}
