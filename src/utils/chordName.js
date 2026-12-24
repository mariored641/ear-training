/** Chord object → the name shown on screen (ASCII; prettify for ♭ and ♯). */
const QUALITY_SYMBOL = { major: '', minor: 'm', diminished: 'dim', augmented: 'aug', halfDim: 'ø', minMaj7: 'mmaj7', sus2: 'sus2', sus4: 'sus4', power: '5' }
const NATURAL = ['6', '9', '11', '13']

/**
 * Extensions as musicians write them: the highest natural one names the chord, the altered ones follow.
 * C7 with a 9 is C9 and not C79, C7 with a b9 and a 13 is C13b9.
 */
function extensionText(exts) {
  if (exts.length < 2) return exts.join('')
  const seventh = exts.find(e => e === '7' || e === 'maj7')
  if (!seventh) return exts.join('')                                        // 69
  const top = exts.filter(e => NATURAL.includes(e)).at(-1)
  const rest = exts.filter(e => e !== seventh && !NATURAL.includes(e))
  return (seventh === 'maj7' ? 'maj' : '') + (top ?? '7') + rest.join('')
}

export function chordDisplayName(chord) {
  const exts = chord.extensions || []
  let suffix = (QUALITY_SYMBOL[chord.quality] || '') + extensionText(exts)
  if (chord.quality === 'sus4' && exts.includes('7')) suffix = `${extensionText(exts.filter(e => e !== 'b9'))}sus4${exts.includes('b9') ? 'b9' : ''}`
  if (chord.quality === 'augmented' && exts.length) suffix = `${extensionText(exts)}#5`
  if (chord.quality === 'minMaj7' && exts.includes('9')) suffix = 'mmaj9'
  const name = `${chord.root}${suffix}`
  return chord.bassNote ? `${name}/${chord.bassNote}` : name
}
