/**
 * chordSymbol.js — chord-object → symbol conversion, shared by the app and the
 * Node tools (scripts/render-style.mjs reads the Preset Library with it).
 *
 * Old format: { root: 'D', quality: 'minor', extensions: ['7'] }  → 'Dm7'
 */

export function oldChordToSymbol(chord) {
  const root    = chord.root    || 'C'
  const quality = chord.quality || 'major'
  const exts    = chord.extensions || []

  const has7       = exts.includes('7')
  const hasMaj7    = exts.includes('maj7')
  const has9       = exts.includes('9')
  const has11      = exts.includes('11')
  const has13      = exts.includes('13')
  const hasSharp11 = exts.includes('#11')
  const hasSharp9  = exts.includes('#9')
  const hasFlat9   = exts.includes('b9')
  const hasAdd9    = exts.includes('add9')

  const has6       = exts.includes('6')

  let suffix
  switch (quality) {
    case 'major':
      if      (hasMaj7 && hasSharp11) suffix = 'maj7#11'
      else if (hasMaj7 && has9)       suffix = 'maj9'
      else if (hasMaj7)               suffix = 'maj7'
      else if (has7 && hasSharp9)     suffix = '7#9'
      else if (has7 && hasFlat9)      suffix = '7b9'
      else if (has7 && exts.includes('alt')) suffix = '7alt'
      else if (has7 && exts.includes('b5'))  suffix = '7b5'
      else if (has7 && exts.includes('b13')) suffix = '7b13'
      else if (has7 && has13)         suffix = '13'
      else if (has7 && hasSharp11)    suffix = '7#11'
      else if (has7 && has9)          suffix = '9'
      else if (has7)                  suffix = '7'
      else if (has6)                  suffix = has9 ? '69' : '6'
      else if (has9 || hasAdd9)       suffix = 'add9'
      else                            suffix = ''
      break
    case 'minor':
      if      (hasMaj7 && has9)  suffix = 'mmaj9'
      else if (hasMaj7)          suffix = 'mmaj7'
      else if (has7 && has11)    suffix = 'min11'
      else if (has7 && has9)     suffix = 'm9'
      else if (has7)             suffix = 'm7'
      else if (has6)             suffix = 'm6'
      else if (has9 || hasAdd9)  suffix = 'madd9'
      else                       suffix = 'm'
      break
    case 'augmented':
      if      (hasMaj7) suffix = 'maj7aug'
      else if (has7)    suffix = '7#5'
      else              suffix = 'aug'
      break
    case 'diminished':
      suffix = has7 ? 'dim7' : 'dim'
      break
    case 'halfDim':
      suffix = 'm7b5'
      break
    case 'minMaj7':
      suffix = has9 ? 'mmaj9' : 'mmaj7'
      break
    case 'power':
      suffix = '5'
      break
    case 'sus2':
      suffix = 'sus2'
      break
    case 'sus4':
      suffix = has7 ? '7sus4' : 'sus4'
      break
    default:
      suffix = ''
  }
  return `${root}${suffix}${chord.bassNote ? '/' + chord.bassNote : ''}`
}
