/**
 * Chord text as musicians and iReal Pro write it → the app's chord object.
 * 'C^7' 'D-7b5' 'F#h7' 'Bb7#9b13' 'A7(b9)' 'G7sus' 'Ebo7/Gb' 'Dm7' 'Cmaj7' 'E5'
 */
const chord = (quality, ...extensions) => ({ quality, extensions })
const NATURAL = { 9: ['9'], 11: ['11'], 13: ['13'] }

/** 'b9#11' → ['b9', '#11']. A sharp or flat five is the same key on the piano as b13 / #11, but musicians hear it as the fifth. */
const ORDER = ['b5', 'b9', '#9', '#11', '#5', 'b13']
const altered = text => [...text.matchAll(/([b#+])(5|9|11|13)/g)].map(m => (m[1] === '+' ? '#' : m[1]) + m[2]).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))

function dominant(rest) {
  const top = rest.match(/^(7|9|11|13)/)?.[1]
  const tail = rest.slice(top?.length ?? 0)
  if (/sus/.test(tail)) return chord('sus4', '7', ...(top !== '7' && NATURAL[top === '11' ? 9 : top] || []), ...altered(tail).filter(e => e === 'b9'))
  if (/alt/.test(tail)) return chord('major', '7', 'alt')
  const alt = altered(tail.replace(/\d*sus\d*/, ''))
  const extra = [...(NATURAL[top] ?? []), ...(tail.match(/(?:^|add|[^b#+\d])(13|9)(?!\d)/g) ?? []).map(x => x.match(/\d+/)[0])]
  if (alt.includes('#5')) return alt.length === 1 && !extra.length ? chord('augmented', '7') : chord('major', '7', ...new Set([...extra, ...alt.map(e => (e === '#5' ? 'b13' : e))]))
  return chord('major', '7', ...new Set([...extra, ...alt]))
}

function quality(q) {
  if (q === '' || q === 'M') return chord('major')
  if (/^(\^|maj|Maj|M(?=7|9|13)|Δ|j7)/.test(q)) {
    const rest = q.replace(/^(\^|maj|Maj|M|Δ|j)/, '')
    if (/^6/.test(rest)) return quality(rest)
    if (/[#+]5/.test(rest)) return chord('augmented', 'maj7')
    if (/[#]11|b5|lyd/.test(rest)) return chord('major', 'maj7', '#11')
    return /^(9|13)/.test(rest) ? chord('major', 'maj7', '9') : chord('major', 'maj7')
  }
  if (/^(h|ø|Ø)/.test(q) || /^(-|m|min)(7|9|11)?b5/.test(q)) return chord('halfDim')
  if (/^(-|min|mi|m(?!aj))/.test(q)) {
    const rest = q.replace(/^(-|min|mi|m)/, '')
    if (/^(\^|maj|M|Δ)/.test(rest)) return /9/.test(rest) ? chord('minMaj7', '9') : chord('minMaj7')
    if (/sus/.test(rest)) return chord('sus4', '7')
    if (/^(69|6\/9)/.test(rest)) return chord('minor', '6', '9')
    if (/^6/.test(rest)) return chord('minor', '6')
    if (/^(b6|#5|b13)/.test(rest)) return chord('minor')
    if (/^11|^711|^7add11|^13/.test(rest)) return /^13/.test(rest) ? chord('minor', '7', '9') : chord('minor', '7', '11')
    if (/^9|^79/.test(rest)) return chord('minor', '7', '9')
    if (/^7/.test(rest)) return chord('minor', '7')
    if (/^add9|^2/.test(rest)) return chord('minor', 'add9')
    return rest === '' ? chord('minor') : null
  }
  if (/^(o|dim|°)/.test(q)) return /7|9/.test(q) ? chord('diminished', '7') : chord('diminished')
  if (/^(\+|aug)/.test(q)) {
    const rest = q.replace(/^(\+|aug)/, '')
    if (/^(\^|maj|M)/.test(rest)) return chord('augmented', 'maj7')
    return /^[79]/.test(rest) ? dominant(`7#5${rest.slice(1)}`) : chord('augmented')
  }
  if (/^sus2|^2$/.test(q)) return chord('sus2')
  if (/^sus/.test(q)) return chord('sus4')
  if (/^(69|6\/9)/.test(q)) return chord('major', '6', '9')
  if (/^6/.test(q)) return chord('major', '6')
  if (/^(7|9|11|13)/.test(q)) return dominant(q)
  if (/^add9|^addb9/.test(q)) return chord('major', 'add9')
  if (/^alt/.test(q)) return chord('major', '7', 'alt')
  if (/^lyd|^#11/.test(q)) return chord('major', 'maj7', '#11')
  if (q === '5') return chord('power')
  return null
}

const fixNote = n => ({ 'E#': 'F', 'B#': 'C', Cb: 'B', Fb: 'E' })[n] ?? n

/** → { root, quality, extensions, bassNote? }, or null when the text is not a chord we can play. */
export function chordFromText(text) {
  const clean = String(text ?? '').replace(/[()\s]/g, '').replace(/♭/g, 'b').replace(/♯/g, '#')
  const m = clean.match(/^([A-G][b#]?)(.*?)(?:\/([A-G][b#]?))?$/)
  if (!m) return null
  const q = quality(m[2])
  if (!q) return null
  const out = { root: fixNote(m[1]), ...q }
  const bass = m[3] && fixNote(m[3])
  return bass && bass !== out.root ? { ...out, bassNote: bass } : out
}

/** 'G-' 'Gm' 'Bb' → { root, type } */
export function keyFromText(text) {
  const m = String(text ?? '').trim().match(/^([A-G][b#]?)\s*(-|m(?!aj))?/)
  return m ? { root: fixNote(m[1]), type: m[2] ? 'minor' : 'major' } : null
}

/**
 * Bars of [{ text, at }] → the player's flat chord list. `size` is the length of a bar in beats and `at` where a chord
 * starts in it. A null bar, or an empty one, goes on with the chord before it. Returns { chords, bad: [texts] }.
 */
export function chordsFromBars(bars, size) {
  const chords = [], bad = []
  let last = null
  for (const bar of bars) {
    const written = []
    for (const { text, at } of bar ?? []) {
      const c = text === '%' ? last : chordFromText(text)
      if (!c) { bad.push(text); continue }
      last = c
      const beat = Math.min(size - 1, Math.max(0, Math.round(at)))
      const taken = written.at(-1)
      if (taken && taken.at >= beat) taken.c = c                                   // two chords in one beat: the later one stays
      else written.push({ c, at: beat })
    }
    if (!written.length) { if (last) chords.push(copy(last)); else bad.push('N.C.'); continue }
    if (written[0].at > 0) {
      const before = chords.at(-1)
      if (before) written.unshift({ c: strip(before), at: 0 })
      else written[0].at = 0
    }
    const joined = written.filter((w, i) => i === 0 || !same(w.c, written[i - 1].c))
    joined.forEach((w, i) => {
      const len = (joined[i + 1]?.at ?? size) - w.at
      chords.push(joined.length === 1 ? copy(w.c) : { ...copy(w.c), beats: len })
    })
  }
  return { chords, bad }
}
const copy = c => ({ ...c, extensions: [...c.extensions] })
const strip = ({ beats: _, ...c }) => c
const same = (a, b) => a.root === b.root && a.quality === b.quality && a.bassNote === b.bassNote && a.extensions.join() === b.extensions.join()
