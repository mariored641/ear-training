/**
 * midiRead.js — minimal Standard MIDI File reader (format 0/1), no dependencies.
 * Works in Node and the browser (takes a Uint8Array / ArrayBuffer).
 *
 * Returns { format, ppq, tempos[{tick,bpm}], timeSigs[{tick,num,den}],
 *           tracks[{ name, notes[{tick,dur,pitch,vel,ch}], programs[{tick,ch,program}], cc[] }] }
 */
export function readMidi(input) {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input)
  let p = 0
  const u32 = () => { const v = (b[p] << 24 | b[p + 1] << 16 | b[p + 2] << 8 | b[p + 3]) >>> 0; p += 4; return v }
  const u16 = () => { const v = b[p] << 8 | b[p + 1]; p += 2; return v }
  const tag = () => { const s = String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]); p += 4; return s }
  const vlq = () => { let v = 0, c; do { c = b[p++]; v = (v << 7) | (c & 0x7f) } while (c & 0x80); return v }

  if (tag() !== 'MThd') throw new Error('Not a MIDI file')
  const hlen = u32()
  const format = u16(), ntracks = u16(), division = u16()
  p = 8 + hlen
  if (division & 0x8000) throw new Error('SMPTE time division is not supported')
  const out = { format, ppq: division, tempos: [], timeSigs: [], tracks: [] }

  for (let t = 0; t < ntracks && p < b.length; t++) {
    const id = tag(); const len = u32(); const end = p + len
    if (id !== 'MTrk') { p = end; continue }
    const track = { name: '', notes: [], programs: [], cc: [] }
    const open = new Map() // key ch*128+pitch → stack of {tick, vel}
    let tick = 0, status = 0
    while (p < end) {
      tick += vlq()
      let s = b[p]
      if (s & 0x80) { status = s; p++ } else s = status
      const type = s & 0xf0, ch = s & 0x0f
      if (s === 0xff) {
        const mt = b[p++]; const ml = vlq(); const d = b.subarray(p, p + ml); p += ml
        if (mt === 0x03) track.name = new TextDecoder().decode(d)
        else if (mt === 0x51) out.tempos.push({ tick, bpm: 60000000 / (d[0] << 16 | d[1] << 8 | d[2]) })
        else if (mt === 0x58) out.timeSigs.push({ tick, num: d[0], den: 2 ** d[1] })
        else if (mt === 0x2f) break
      } else if (s === 0xf0 || s === 0xf7) {
        p += vlq()
      } else if (type === 0x90 || type === 0x80) {
        const pitch = b[p++], vel = b[p++]
        const key = ch * 128 + pitch
        if (type === 0x90 && vel > 0) {
          if (!open.has(key)) open.set(key, [])
          open.get(key).push({ tick, vel })
        } else {
          const st = open.get(key)
          if (st && st.length) {
            const on = st.shift()
            track.notes.push({ tick: on.tick, dur: Math.max(1, tick - on.tick), pitch, vel: on.vel, ch })
          }
        }
      } else if (type === 0xc0) {
        track.programs.push({ tick, ch, program: b[p++] })
      } else if (type === 0xd0) {
        p++
      } else if (type === 0xb0) {
        track.cc.push({ tick, ch, cc: b[p], value: b[p + 1] }); p += 2
      } else {
        p += 2 // 0xa0 aftertouch, 0xe0 pitch bend
      }
    }
    for (const [key, st] of open) for (const on of st) {
      track.notes.push({ tick: on.tick, dur: Math.max(1, tick - on.tick), pitch: key % 128, vel: on.vel, ch: key >> 7 })
    }
    track.notes.sort((x, y) => x.tick - y.tick || x.pitch - y.pitch)
    out.tracks.push(track)
    p = end
  }
  return out
}
