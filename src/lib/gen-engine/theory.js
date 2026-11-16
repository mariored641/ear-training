/**
 * theory.js — chord model for the generative engine.
 *
 * parseChord('Bbm7b5/E') → a rich chord object: root/bass pitch classes,
 * guide tones, available tensions and a chord scale. It is deliberately
 * independent of the Yamaha chord table (YamChordMap) because the generators
 * need more than "nearest Yamaha type": slash basses, altered tensions and
 * iReal-style spellings (C^7, C-7, Ch7, Co7, C7alt …).
 */

export const NOTE_PC = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4, 'E#': 5, F: 5,
  'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11, Cb: 11, 'B#': 0,
}
const PC_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']

export const mod12 = n => ((n % 12) + 12) % 12
export const pcName = pc => PC_NAMES[mod12(pc)]
export const noteName = midi => `${PC_NAMES[mod12(midi)]}${Math.floor(midi / 12) - 1}`

const cache = new Map()

/**
 * @returns {{
 *   symbol: string, root: number, bass: number, hasSlash: boolean,
 *   quality: 'maj'|'min'|'dom'|'dim'|'hdim'|'aug'|'sus'|'pow',
 *   i3: number|null, i5: number, i7: number|null, i6: number|null,
 *   t9: number|null, t11: number|null, t13: number|null,
 *   altered: boolean, tones: number[], scale: number[], key: string
 * }}
 */
export function parseChord(symbol) {
  const hit = cache.get(symbol)
  if (hit) return hit
  const chord = parseChordUncached(symbol)
  cache.set(symbol, chord)
  return chord
}

function parseChordUncached(symbolIn) {
  const symbol = String(symbolIn ?? 'C').trim() || 'C'
  const m = symbol.match(/^([A-G][b#]?)([^/]*)(?:\/([A-G][b#]?))?$/)
  if (!m) return parseChordUncached('C')
  const root = NOTE_PC[m[1]] ?? 0
  const bass = m[3] != null ? (NOTE_PC[m[3]] ?? root) : root
  let s = m[2] || ''

  // ── normalise spellings ──
  s = s.replace(/\s+/g, '')
    .replace(/Δ|\^/g, 'maj')
    .replace(/ø7?|^h7?/, 'm7b5')
    .replace(/^°7|^o7/, 'dim7').replace(/^°|^o(?!n)/, 'dim')
    .replace(/^M(?=7|9|11|13)/, 'maj')
    .replace(/^M$/, '')
    .replace(/^(min|mi(?!n)|-)/, 'm')
    .replace(/^maj$/, '')
    .replace(/6\/9/, '69')
    .replace(/^\+/, 'aug').replace(/7\+/, '7#5').replace(/\+$/, '#5')

  const isMinor = /^m(?!aj)/.test(s)
  const isDim   = /^dim/.test(s)
  const isAug   = /^aug/.test(s)
  const sus     = s.match(/sus(2|4)?/)
  const isPow   = /^5$/.test(s)
  const hasMaj7 = /maj(7|9|11|13)|mmaj|mM7|m7M/.test(s) || /^maj/.test(s) && /(7|9|11|13)/.test(s)
  const alt     = /alt/.test(s)
  const body    = s.replace(/maj|mmaj|dim|aug|sus[24]?|alt|add\d+/g, ' ')
  const hasAdd9 = /add(9|2)/.test(s)
  const has69   = /69/.test(body)
  const has6    = !has69 && /(^|[^b#\d])6/.test(body)
  // highest plain extension digit (not preceded by b/#)
  const plain   = [...body.matchAll(/(^|[^b#\d])(13|11|9|7)/g)].map(x => Number(x[2]))
  const topExt  = plain.length ? Math.max(...plain) : 0
  const b5  = /b5/.test(s), s5 = /#5/.test(s) || isAug
  const b9  = /b9/.test(s), s9 = /#9/.test(s)
  const s11 = /#11/.test(s) || (/#4/.test(s))
  const b13 = /b13/.test(s) || /b6/.test(s)

  let quality, i3, i5 = 7, i7 = null, i6 = null
  if (isPow) { quality = 'pow'; i3 = null }
  else if (isDim) { quality = 'dim'; i3 = 3; i5 = 6; if (/7/.test(s)) i7 = 9 }
  else if (sus) { quality = 'sus'; i3 = sus[1] === '2' ? 2 : 5 }
  else if (isMinor) { quality = 'min'; i3 = 3 }
  else { quality = 'maj'; i3 = 4 }

  if (b5) i5 = 6
  if (s5) i5 = 8

  if (quality !== 'dim') {
    if (hasMaj7) i7 = 11
    else if (topExt >= 7 || alt) i7 = 10
    else if (/sus/.test(s) && /7|9|13/.test(body)) i7 = 10
  }
  if (has6 || has69) i6 = 9

  if (quality === 'min' && i5 === 6 && i7 === 10) quality = 'hdim'
  if (quality === 'maj' && i7 === 10) quality = 'dom'
  if (quality === 'maj' && i5 === 8 && i7 == null) quality = 'aug'
  const isDomLike = i7 === 10 && (quality === 'dom' || quality === 'sus')

  // ── tensions: explicit ones win, otherwise the conventional available ones ──
  let t9 = null, t11 = null, t13 = null
  if (alt) { t9 = 1; t13 = 8; i5 = 8 }
  if (b9) t9 = 1
  else if (s9) t9 = 3
  else if (!alt) {
    if (quality === 'hdim' || quality === 'dim') t9 = null
    else t9 = 2
  }
  if (s11) t11 = 6
  else if (quality === 'min' || quality === 'hdim') t11 = 5
  if (b13) t13 = 8
  else if (!alt && (isDomLike || (quality === 'maj' && i7 === 11))) t13 = 9

  const explicit9 = topExt >= 9 || hasAdd9 || has69 || b9 || s9 || alt

  // ── chord tones (pitch classes relative to root, ascending) ──
  const tones = [0]
  if (i3 != null) tones.push(i3)
  tones.push(i5)
  if (i6 != null) tones.push(i6)
  if (i7 != null) tones.push(i7)
  const uniq = [...new Set(tones)].sort((a, b) => a - b)

  // ── chord scale ──
  let scale
  if (alt) scale = [0, 1, 3, 4, 6, 8, 10]
  else if (quality === 'dim') scale = [0, 2, 3, 5, 6, 8, 9, 11]
  else if (quality === 'hdim') scale = [0, 1, 3, 5, 6, 8, 10]
  else if (quality === 'aug') scale = i7 === 10 ? [0, 2, 4, 6, 8, 10] : [0, 2, 4, 6, 8, 9, 11]
  else if (quality === 'min') scale = i7 === 11 ? [0, 2, 3, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 9, 10]
  else if (quality === 'pow') scale = [0, 2, 3, 5, 7, 10]
  else if (isDomLike) {
    scale = [0, t9 === 1 ? 1 : 2, quality === 'sus' ? 5 : 4, s11 ? 6 : 5, i5 === 6 ? 6 : 7, t13 === 8 ? 8 : 9, 10]
    if (t9 === 3 || (b9 && s9)) scale = [0, 1, 3, 4, s11 ? 6 : 5, 7, t13 === 8 ? 8 : 9, 10]
  }
  else scale = [0, 2, i3 === 5 ? 5 : (i3 === 2 ? 2 : 4), s11 ? 6 : 5, i5 === 8 ? 8 : 7, 9, i7 === 10 ? 10 : 11]
  scale = [...new Set(scale)].sort((a, b) => a - b)

  return Object.freeze({
    symbol, root, bass, hasSlash: bass !== root,
    quality, i3, i5, i7, i6, t9, t11, t13,
    explicit9, altered: alt || b9 || s9 || b13,
    tones: uniq, scale,
    key: `${root}:${uniq.join('.')}:${bass}:${t9 ?? ''}${t11 ?? ''}${t13 ?? ''}`,
  })
}

export const sameChord = (a, b) => !!a && !!b && a.key === b.key

/** Pitch of pitch-class `pc` nearest to `target`, kept inside [lo, hi]. */
export function nearestPitch(pc, target, lo = 0, hi = 127) {
  let p = target - mod12(target - pc)
  if (target - p > 6) p += 12
  while (p < lo) p += 12
  while (p > hi) p -= 12
  if (p < lo) p += 12 // range narrower than an octave: prefer staying above lo
  return p
}

/** All pitches in [lo, hi] whose pitch class (relative to root) is in `intervals`. */
export function pitchesIn(root, intervals, lo, hi) {
  const set = new Set(intervals.map(i => mod12(root + i)))
  const out = []
  for (let p = lo; p <= hi; p++) if (set.has(mod12(p))) out.push(p)
  return out
}

/** Interval class of `pitch` relative to chord root (0..11). */
export const degreeOf = (chord, pitch) => mod12(pitch - chord.root)

export const isChordTone = (chord, pitch) => chord.tones.includes(degreeOf(chord, pitch))
export const isScaleTone = (chord, pitch) => chord.scale.includes(degreeOf(chord, pitch))

/**
 * Rough key estimate of a progression (for diatonic decisions): scores the 12
 * major scales by how many chord tones they contain, weighting the first and
 * last chord. Returns { tonic, mode } where mode is 'major' | 'minor'.
 */
export function estimateKey(chords) {
  if (!chords.length) return { tonic: 0, mode: 'major' }
  const MAJOR = [0, 2, 4, 5, 7, 9, 11]
  let best = null
  for (let tonic = 0; tonic < 12; tonic++) {
    const set = new Set(MAJOR.map(i => mod12(tonic + i)))
    let score = 0
    chords.forEach((c, idx) => {
      const w = idx === 0 || idx === chords.length - 1 ? 2 : 1
      for (const t of c.tones) score += set.has(mod12(c.root + t)) ? w : -w
    })
    const last = chords[chords.length - 1], first = chords[0]
    for (const c of [first, last]) {
      if (c.root === tonic && c.quality !== 'min') score += 4
      if (c.root === mod12(tonic + 9) && c.quality === 'min') score += 3
    }
    if (!best || score > best.score) best = { tonic, score }
  }
  const rel = mod12(best.tonic + 9)
  const minorVotes = chords.filter(c => c.root === rel && c.quality === 'min').length
  const majorVotes = chords.filter(c => c.root === best.tonic && (c.quality === 'maj')).length
  const first = chords[0], last = chords[chords.length - 1]
  const minor = (first.root === rel && first.quality === 'min' && minorVotes >= majorVotes) ||
                (last.root === rel && last.quality === 'min' && minorVotes > majorVotes)
  return minor ? { tonic: rel, mode: 'minor' } : { tonic: best.tonic, mode: 'major' }
}
