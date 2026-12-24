/** Chord object → the name shown on screen (ASCII; prettify for ♭ and ♯). */
const QUALITY_SYMBOL = { major: '', minor: 'm', diminished: 'dim', augmented: 'aug', halfDim: 'ø', minMaj7: 'mmaj7', sus2: 'sus2', sus4: 'sus4' }
/** Stacked extensions as musicians write them: C7 with a 9 is C9, not C79. */
const STACKED = { 79: '9', 711: '11', 713: '13', maj79: 'maj9' }

export function chordDisplayName(chord) {
  const exts = (chord.extensions || []).join('')
  let suffix = (QUALITY_SYMBOL[chord.quality] || '') + (STACKED[exts] ?? exts)
  if (chord.quality === 'sus4' && exts === '7') suffix = '7sus4'
  if (chord.quality === 'augmented' && exts === '7') suffix = '7#5'
  const name = `${chord.root}${suffix}`
  return chord.bassNote ? `${name}/${chord.bassNote}` : name
}
