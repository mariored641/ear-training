/** notation.js — a phrase as guitar tab, for the screen (tabItems) and for reading in a terminal (tabText). */
import { TPB } from './rhythm.js'

const bendText = b => (b.type === 'curl' ? '¼' : b.semis === 1 ? '½' : 'full')

/** One entry per note: position in beats, string, fret and the technique marks around it. */
export function tabItems(notes) {
  return notes.map((n, i) => ({
    i, beat: n.t / TPB, len: n.d / TPB, s: n.s, f: n.f, x: n.x ? { s: n.x.s, f: n.x.f } : null,
    bend: n.bend ? bendText(n.bend) : null,
    link: n.link ?? null, grace: n.grace ?? 0, vib: Boolean(n.vib), fall: Boolean(n.fall), short: Boolean(n.short),
  }))
}

export function tabText(notes, beats, { bpb = 4 } = {}) {
  const rows = [1, 2, 3, 4, 5, 6].map(() => '')
  const sorted = [...notes].sort((a, b) => a.t - b.t)
  let idx = 0
  for (let t = 0; t < beats * TPB; t++) {
    if (t % (bpb * TPB) === 0) rows.forEach((_, r) => { rows[r] += '|' })
    const n = sorted[idx]?.t === t ? sorted[idx++] : null
    const keep = n || t % 3 === 0 || t % 4 === 0
    if (!keep) continue
    if (!n) { if (t % 6 === 0) rows.forEach((_, r) => { rows[r] += '-' }); continue }
    const text = `${n.link && n.link !== 'r' ? (n.link === 's' ? '/' : n.link) : ''}${n.grace ? '/' : ''}${n.link === 'r' ? `r(${n.f})` : n.f}${n.bend ? `b${{ '¼': '¼', '½': '½' }[bendText(n.bend)] ?? ''}` : ''}${n.vib ? '~' : ''}${n.short ? '.' : ''}${n.fall ? '\\' : ''}`
    const xt = n.x ? String(n.x.f) : ''
    const w = Math.max(text.length, xt.length) + 1
    rows.forEach((_, r) => { rows[r] += (r + 1 === n.s ? text : n.x && r + 1 === n.x.s ? xt : '').padEnd(w, '-') })
  }
  return rows.map((r, i) => `${'eBGDAE'[i]}${r}|`).join('\n')
}

const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']
const DEGREES = ['1', 'b9', '9', 'b3', '3', '4', 'b5', '5', 'b13', '6', 'b7', '7']

/** Reading view: every beat with its notes, their degree over the chord and their length. */
export function readable(notes, lane, bpb = 4) {
  const out = []
  let beat = -1
  for (const n of notes) {
    const b = Math.floor(n.t / TPB)
    while (beat < b) { beat++; out.push(beat % bpb === 0 ? `\n   |` : ' ·'); const c = lane.find(l => l.t === beat * TPB); if (c) out.push(` {${c.chord.symbol}}`) }
    const chord = lane[n.chord].chord
    const art = (n.link ?? '') + (n.grace ? '/' : '') + (n.bend ? (n.bend.type === 'curl' ? '~c' : `^${n.bend.semis}`) : '') + (n.vib ? '~' : '') + (n.fig ? '°' : '')
    out.push(` ${'+' + (n.t % TPB)}:${NAMES[n.m % 12]}${Math.floor(n.m / 12) - 1}(${DEGREES[(n.m - chord.root + 120) % 12]})${art}/${n.d}`)
  }
  return out.join('')
}
