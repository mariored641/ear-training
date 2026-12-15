/**
 * midiWrite.js — write the bars a TemplateSession produced as a Standard MIDI
 * File (format 1, one track per part), so a re-harmonised performance can be
 * opened in a DAW or compared with its source.
 */

function vlq(n) {
  const out = [n & 0x7f]
  while ((n >>= 7) > 0) out.unshift((n & 0x7f) | 0x80)
  return out
}

function chunk(events) {
  events.sort((a, b) => a.tick - b.tick || a.order - b.order)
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

const textEv = (type, str) => {
  const b = [...new TextEncoder().encode(str)]
  return [0xff, type, ...vlq(b.length), ...b]
}

/**
 * @param {Array<{notes:object, meta:object}>} bars  nextBar() results (count-in excluded)
 * @param {object} style  the template style (track names, channels, programs, mix)
 * @param {object} o { tempo, ppq=480, beatsPerBar=4, title }
 * @returns {Uint8Array}
 */
export function barsToMidi(bars, style, o = {}) {
  const ppq = o.ppq ?? 480
  const bpb = o.beatsPerBar ?? 4
  const tempo = o.tempo ?? style.tempo ?? 120
  const usec = Math.round(60000000 / tempo)
  const conductor = [
    { tick: 0, order: 0, bytes: textEv(0x03, o.title ?? style.name ?? 'Template') },
    { tick: 0, order: 1, bytes: [0xff, 0x51, 0x03, (usec >> 16) & 255, (usec >> 8) & 255, usec & 255] },
    { tick: 0, order: 2, bytes: [0xff, 0x58, 0x04, bpb, 2, 24, 8] },
  ]
  const tracks = [chunk(conductor)]
  for (const tr of style.tracks) {
    const ch = tr.channel
    const ev = [{ tick: 0, order: 0, bytes: textEv(0x03, tr.name) }]
    if (ch !== 9) ev.push({ tick: 0, order: 1, bytes: [0xc0 | ch, (tr.sourceProgram ?? tr.program) & 127] })
    for (const [cc, v] of [[7, tr.volume], [10, tr.pan], [91, tr.reverb], [93, tr.chorus]]) {
      if (v != null) ev.push({ tick: 0, order: 2, bytes: [0xb0 | ch, cc, v & 127] })
    }
    bars.forEach((bar, i) => {
      for (const n of bar.notes[`ch${ch}`] ?? []) {
        const on = Math.round((i * bpb + n.position) * ppq)
        const off = on + Math.max(1, Math.round(n.duration * ppq))
        ev.push({ tick: on, order: 4, bytes: [0x90 | ch, n.pitch, n.velocity] })
        ev.push({ tick: off, order: 3, bytes: [0x80 | ch, n.pitch, 0] })
      }
    })
    tracks.push(chunk(ev))
  }
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, (tracks.length >> 8) & 255, tracks.length & 255, (ppq >> 8) & 255, ppq & 255]
  return Uint8Array.from([...head, ...tracks.flat()])
}
