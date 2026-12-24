/** Which band plays a song from the bank or from iReal Pro, in which meter and how fast. */
import { CATALOG_BY_ID } from '../../data/backingStyleCatalog.js'
import { normalMeter } from '../../data/styleMeters.js'
import { parseMeter, meterId } from '../meter.js'

/** Style names as they are written in charts → a feel. The first match counts. */
const FEELS = [
  [/ballad(?!.*swing)|slow(?!.*(blues|rock|swing|bossa|funk))/i, 'ballad'], [/waltz/i, 'waltz'], [/bossa/i, 'bossa'], [/samba|baiao|choro/i, 'samba'],
  [/latin|afro|cuban|salsa|mambo|bolero|cha.?cha|calypso|rumba|songo|montuno|tango/i, 'latin'], [/funk|r ?& ?b|soul|hip|groove|even 16/i, 'funk'],
  [/reggae|ska/i, 'reggae'], [/country|bluegrass|folk/i, 'country'], [/shuffle|blues/i, 'blues'], [/rock|pop|disco|slow rock/i, 'rock'], [/even|ecm|straight/i, 'even8'], [/swing|bop|jazz|up|medium|fast/i, 'swing'],
]
export const feelOf = style => FEELS.find(([re]) => re.test(style ?? ''))?.[1] ?? 'swing'

const TEMPO = { ballad: 66, waltz: 140, bossa: 132, samba: 100, latin: 120, funk: 98, reggae: 84, country: 110, blues: 110, rock: 110, even8: 120, swing: 140 }

const swing = tempo => (tempo > 215 ? 'jazz_bebop' : tempo > 155 ? 'jazz_swing' : 'jazz_cool')
const BAND = {
  swing, ballad: () => 'jazz_cool', waltz: () => 'jazz_waltz', even8: () => 'latin_bossa', latin: () => 'latin_chacha', funk: () => 'gen_funk',
  bossa: tempo => (tempo > 170 ? 'latin_fastbossa' : 'latin_bossa'), samba: () => 'latin_samba', reggae: () => 'reggae',
  country: () => 'country_highway', blues: tempo => (tempo < 80 ? 'blues_twelve' : 'blues_chicago'), rock: tempo => (tempo < 85 ? 'rock_power_ballad' : 'rock_classic'),
}
/** Styles that suit a feel: the one the student already plays stays when it is one of them. */
const SUITS = {
  swing: ['jazz_medium', 'jazz_hot_club', 'jazz_organ', 'jazz_swing', 'jazz_cool', 'jazz_bebop', 'jazz_gypsy', 'gen_jazz_swing'], ballad: ['jazz_brushes', 'jazz_cool', 'gen_jazz_swing'], waltz: ['jazz_waltz', 'jazz_trio_waltz'],
  bossa: ['latin_bossa', 'latin_fastbossa', 'gen_bossa'], samba: ['latin_samba', 'latin_samba2'], latin: ['latin_chacha', 'latin_mambo', 'latin_salsa', 'latin_bossa'],
  even8: ['latin_bossa', 'gen_bossa', 'gen_pop_ballad'], funk: ['jazz_funk', 'jazz_organ', 'gen_funk'], blues: ['blues_chicago', 'blues_texas', 'blues_twelve', 'blues_british'],
  rock: ['rock_classic', 'rock_southern', 'rock_strip', 'rock_power_ballad', 'gen_pop_ballad'],
}

/** @returns {{ genre: string, meter: string|null, tempo: number }}  meter null: the one the style is written in */
export function playSong(song, current) {
  const feel = song.feel ?? feelOf(song.style)
  const tempo = song.tempo || TEMPO[feel]
  const parsed = parseMeter(song.timeSignature ?? '4/4') ?? parseMeter('4/4')
  let genre = song.genre
  if (!genre || !CATALOG_BY_ID[genre]) {
    if (parsed.denom === 4 && parsed.beats === 3 && !['rock', 'country', 'funk'].includes(feel)) genre = current === 'jazz_trio_waltz' ? current : 'jazz_waltz'
    else if (parsed.denom === 4 && parsed.beats === 5 && ['swing', 'even8', 'waltz'].includes(feel)) genre = 'latin_54'
    else if (SUITS[feel]?.includes(current)) genre = current
    else genre = (feel === 'waltz' ? swing : BAND[feel])(tempo)
  }
  return { genre, meter: normalMeter(genre, meterId(parsed)), tempo }
}
