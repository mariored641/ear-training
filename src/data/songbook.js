/**
 * The bank's own chord progressions: blues forms, blues turnarounds and sectioned rock charts.
 * (The jazz standards are in public/data/jazz-standards.json.)
 *
 * Chart text: bars between '|', chords of a bar one after the other. They share the bar evenly (one, two, or one on each beat);
 * otherwise a dot holds the chord before it for one more beat: 'C . F G' is two beats of C, one of F, one of G.
 * '%' repeats the bar before. `style` is a style of the app; `meter` only when it is not 4/4.
 */
const turn = (title, he, chart, key = 'A', style = 'blues_chicago', tempo = 96) => ({ group: 'turnaround', title, he, key, chart, style, tempo })
const form = (title, he, key, chart, style, tempo, by = '') => ({ group: 'form', title, he, by, key, chart, style, tempo })
const song = (title, by, he, key, chart, style, tempo, extra = {}) => ({ group: 'song', title, by, he, key, chart, style, tempo, ...extra })

export const BLUES = [
  // ── Twelve bars and their variations ──
  form('12-bar blues: slow change', 'הבסיס: ארבע תיבות על I', 'A', 'A7 | % | % | % | D7 | % | A7 | % | E7 | D7 | A7 | E7', 'blues_chicago', 106),
  form('12-bar blues: quick change', 'IV כבר בתיבה השנייה', 'E', 'E7 | A7 | E7 | % | A7 | % | E7 | % | B7 | A7 | E7 A7 | E7 B7', 'blues_texas', 124),
  form('Slow blues 12/8', 'בלוז איטי עם טרנאראונד', 'G', 'G7 | C7 | G7 | % | C7 | % | G7 | % | D7 | C7 | G7 C7 | G7 D7', 'blues_twelve', 58),
  form('Slow blues with a passing diminished', 'אקורד מוקטן בין IV ל־I', 'C', 'C7 | F7 | C7 | % | F7 | F#dim7 | C7/G | A7 | D7 | G7 | C7 F7 | C7 G7', 'blues_twelve', 60),
  form('Minor blues', 'בלוז מינורי', 'Am', 'Am7 | % | % | % | Dm7 | % | Am7 | % | F7 | E7 | Am7 | E7', 'blues_minor', 78),
  form('Minor blues, jazz changes', 'בלוז מינורי עם ii-V', 'Cm', 'Cm7 | Fm7 | Cm7 | C7b9 | Fm7 | % | Cm7 | % | Ab7 | G7#9 | Cm7 Ab7 | Dm7b5 G7b9', 'jazz_medium', 126),
  form('Jazz blues', 'בלוז ג׳אזי', 'Bb', 'Bb7 | Eb7 | Bb7 | Fm7 Bb7 | Eb7 | Edim7 | Bb7 | Dm7b5 G7b9 | Cm7 | F7 | Bb7 G7 | Cm7 F7', 'jazz_medium', 130),
  form('Bird blues', 'בלוז של צ׳ארלי פרקר: שרשרת ii-V', 'F', 'Fmaj7 | Em7b5 A7b9 | Dm7 G7 | Cm7 F7 | Bb7 | Bbm7 Eb7 | Am7 D7 | Abm7 Db7 | Gm7 | C7 | Fmaj7 D7 | Gm7 C7', 'jazz_medium', 160),
  form('8-bar blues', 'שמונה תיבות', 'A', 'A7 | E7 | D7 | % | A7 | E7 | A7 D7 | A7 E7', 'blues_chicago', 100),
  form('16-bar blues', 'שש עשרה תיבות', 'A', 'A7 | % | % | % | A7 | % | % | % | D7 | % | A7 | % | E7 | D7 | A7 | E7', 'blues_chicago', 100),
  form('Funk blues with a #9', 'בלוז פאנקי', 'E', 'E7#9 | % | % | % | A9 | % | E7#9 | % | B7#9 | A9 | E7#9 | B7#9', 'gen_funk', 100),
  // ── Songs ──
  song('The Thrill Is Gone', 'B.B. King', 'בלוז מינורי', 'Bm', 'Bm7 | % | % | % | Em7 | % | Bm7 | % | Gmaj7 | F#7 | Bm7 | %', 'blues_minor', 90),
  song('Stormy Monday', 'T-Bone Walker / Allman Brothers', 'ירידה כרומטית בתיבות 7–8', 'G', 'G7 | C9 | G7 | % | C9 | % | G7 Am7 | Bm7 Bbm7 | Am7 | Cm7 | G7 C9 | G7 D7#5', 'blues_twelve', 62),
  song('Pride and Joy', 'Stevie Ray Vaughan', 'שאפל טקסני', 'E', 'E7 | % | % | % | A7 | % | E7 | % | B7 | A7 | E7 | B7', 'blues_texas', 124),
  song('Sweet Home Chicago', 'Robert Johnson', 'שאפל', 'E', 'E7 | A7 | E7 | % | A7 | % | E7 | % | B7 | A7 | E7 A7 | E7 B7', 'blues_chicago', 118),
  song('Crossroads', 'Cream', 'בלוז רוק מהיר', 'A', 'A7 | D7 | A7 | % | D7 | % | A7 | % | E7 | D7 | A7 | %', 'blues_british', 132),
  song('Red House', 'Jimi Hendrix', 'בלוז איטי', 'B', 'B7 | E7 | B7 | % | E7 | % | B7 | % | F#7 | E7 | B7 | F#7', 'blues_twelve', 66),
  song('Key to the Highway', 'Big Bill Broonzy', 'שמונה תיבות', 'A', 'A7 | E7 | D7 | % | A7 | E7 | A7 D7 | A7 E7', 'blues_chicago', 92),
  song('Hoochie Coochie Man', 'Muddy Waters', 'שש עשרה תיבות', 'A', 'A7 | % | % | % | A7 | % | % | % | D7 | % | A7 | % | E7 | D7 | A7 | E7', 'blues_twelve', 76),
  song('Still Got the Blues', 'Gary Moore', 'מעגל קווינטות במינור', 'Am', 'Dm7 | G7 | Cmaj7 | Fmaj7 | Bm7b5 | E7 | Am | %', 'blues_twelve', 54),
  song('Black Magic Woman', 'Santana / Peter Green', 'בלוז לטיני', 'Dm', 'Dm7 | % | Am7 | % | Dm7 | % | Gm7 | % | Dm7 | Am7 | Dm7 | %', 'latin_chacha', 122),
  // ── The last four bars, each with another turnaround ──
  turn('Turnaround I IV I V', 'הקלאסי', 'E7 | D7 | A7 D7 | A7 E7'),
  turn('Turnaround: descending bass', 'בס יורד, סגנון רוברט ג׳ונסון', 'E7 | D7 | A A7/G D/F# Dm/F | A/E E7'),
  turn('Turnaround: climbing bass', 'בס עולה עם אקורד מוקטן', 'E7 | D7 | A A7/C# D7 D#dim7 | A/E . F7 E7'),
  turn('Turnaround with a diminished', 'מוקטן שיורד ל־ii', 'E7 | D7 | A7/C# Cdim7 | Bm7 E7'),
  turn('Turnaround from above', '♭VI ואז V', 'E7 | D7 | A7 | F7 E7'),
  turn('Ragtime turnaround', 'שרשרת דומיננטות', 'E7 | D7 | A7 F#7 | B7 E7'),
  turn('Jazz turnaround I VI ii V', 'ג׳אזי, עם אלטרציות', 'Bm7 | E7 | A7 F#7#9 | Bm7 E7#9', 'A', 'jazz_medium', 116),
  turn('Tritone turnaround', 'תחליפי טריטון, ירידה כרומטית', 'Bm7 | E7 | A7 C7 | B7 Bb7', 'A', 'jazz_medium', 116),
  turn('Gospel turnaround', 'גוספל', 'D7 | C7 | G G7/B C C#dim7 | G/D Em7 A7 D7', 'G', 'jazz_organ', 84),
  turn('Minor turnaround', 'מינורי, בס יורד', 'F7 | E7 | Am Am/G F7 E7 | Am E7#9', 'Am', 'blues_minor', 78),
]

// Each part is a continuous span of real bars. Repeats belong to that span,
// so a split bar never consumes an extra bar or starts another section.
// Sources and the cuts in these practice editions are in docs/rock-songbook.md.
const part = (type, chart, repeat = 1) => ({ type, chart, repeat })
const rock = (title, by, key, style, tempo, parts, group = 'song', meter = '4/4') =>
  ({ title, by, key, style, tempo, parts, group, meter })

const hotelVerse = 'Bm | F#7 | A | E | G | D | Em | F#7'
const hotelChorus = 'G | D | F# | Bm | G | D | Em | F#7'
const childVerse = 'Db | % | B | % | Gb | % | Db | %'
const childChorus = 'Ab | B | Db | %'
const birdVerse = 'G | D/F# | Em | % | F | C | D | %'
const stairOpening = 'Am Ammaj7/G# | Am/G D/F# | Fmaj7 | G Am . .'
const stairVerse = 'C D | Fmaj7 Am | C G | D | C D | Fmaj7 Am | C D | Fmaj7'
const timeVerse = 'F#m | A | E | F#m'
const timeBridge = 'Dmaj7 | Amaj7 | Dmaj7 | Amaj7 | Dmaj7 | C#m7 | Bm7 | E'
const wishIntro = 'Em7 | G | Em7 | G | Em7 | A7sus4 | Em7 | A7sus4 | G'
const wishVerse = 'C | D | Am | G | D | C | Am | G'
const moneyVerse = 'Bm7 | % | % | % | % | % | % | % | F#m7 | Em7 | Bm7 | %'
const wing = 'Em | G | Am | Em | Bm Bb | Am C | G Fadd9 | C | D | %'
const weeps = 'Am | Am/G | D9/F# | Fmaj7 | Am | G | D | E'
const weepsVerse = weeps + ' | Am | Am/G | D9/F# | Fmaj7 | Am | G | C | E'
const weepsBridge = 'A | C#m | F#m | C#m | Bm | % | E | %'
const letVerse = 'C G | Am Fmaj7 | C G | F C'
const letChorus = 'Am C/G | F C | C G | F C'
const sultansVerse = 'Dm | C Bb | A | % | Dm | C Bb | A | % | F | % | C | % | Bb | % | Dm | Dm Bb | C | %'
const sultansTurn = 'Dm | Bb | C | %'
const alabama = 'D C | G'
const knock = 'G D | Am7 | G D | C'
const rainVerse = 'Bb | Gm7 | F | Eb | Bb | Gm7 | F | %'
const caliPair = 'Am | Fmaj7'
const caliVerse = [caliPair, caliPair, caliPair, caliPair, 'C G | F Dm'].join(' | ')
const caliChorus = 'C G | Dm Am | C G | Dm'
const caliSolo = 'F#m | Dmaj7 | F#m | Dmaj7 | Bm D | A E'
const nothingVerse = 'Em | D C | Em | D C | Em | D C | G B7 | Em'
const nothingChorus = 'C A | D | C A | D | C A | D | B7 | %'

export const ROCK = [
  rock("Sweet Child O' Mine", "Guns N' Roses", 'Db', 'rock_strip', 125, [
    part('intro', childVerse, 2), part('verse', childVerse, 2), part('chorus', childChorus, 2),
    part('interlude', childVerse), part('verse', childVerse, 2), part('chorus', childChorus, 2),
    part('solo', childVerse, 2), part('chorus', childChorus, 4),
    part('solo', 'Ebm | B | Bb7 | Abm', 4), part('interlude', 'Abm'),
    part('outro', 'Eb5 | Gb5 | Ab5 | B5 Db5', 4),
  ]),
  rock('Hotel California', 'Eagles', 'Bm', 'rock_power_ballad', 74, [
    part('intro', hotelVerse, 2), part('verse', hotelVerse, 2), part('chorus', hotelChorus),
    part('verse', hotelVerse, 2), part('chorus', hotelChorus), part('verse', hotelVerse, 2), part('solo', hotelVerse, 4),
  ]),
  rock('Free Bird', 'Lynyrd Skynyrd', 'G', 'rock_southern', 118, [
    part('intro', birdVerse, 4), part('verse', birdVerse, 4), part('chorus', 'F | C | D | %', 3),
    part('interlude', birdVerse, 2), part('verse', birdVerse, 4), part('chorus', 'F | C | D | %', 4),
    part('solo', 'G5 | Bb5 | C5 | %', 8),
  ]),
  rock('Stairway to Heaven', 'Led Zeppelin', 'Am', 'rock_classic', 78, [
    part('intro', [stairOpening, stairOpening, stairVerse].join(' | ')),
    part('verse', [stairOpening, stairOpening, stairVerse].join(' | ')),
    part('interlude', 'Am7 . . G | D | Am7 . . Em/D | D C/D D .', 2),
    part('verse', 'C G/B | Am | C G/B | Fmaj7 Am | C G/B | Am | C G/B | Fmaj7 Am | C G/B'),
    part('solo', 'Am G | F . . G', 10),
  ]),
  rock('Time', 'Pink Floyd', 'F#m', 'rock_power_ballad', 63, [
    part('verse', timeVerse, 2), part('bridge', timeBridge),
    part('solo', timeVerse, 4), part('bridge', timeBridge),
    part('verse', timeVerse, 2), part('bridge', 'Dmaj7 | Amaj7 | Dmaj7 | Amaj7 | Dmaj7 | C#m7 | Bm7 | %'),
  ]),
  rock('Wish You Were Here', 'Pink Floyd', 'G', 'rock_southern', 60, [
    part('intro', wishIntro + ' | %'), part('verse', wishVerse, 2),
    part('solo', wishIntro), part('verse', wishVerse), part('outro', wishIntro + ' | %'),
  ]),
  rock('Money', 'Pink Floyd', 'Bm', 'blues_british', 122, [
    part('verse', moneyVerse), part('verse', moneyVerse),
    part('solo', 'Bm7 | % | % | % | % | % | % | % | Em7 | % | % | % | Bm7 | % | % | % | F#m7 | Em7 | Bm7 | %'),
  ], 'song', '7/4'),
  rock('Little Wing', 'Jimi Hendrix', 'Em', 'rock_power_ballad', 70, [
    part('intro', wing), part('verse', wing, 2), part('solo', wing, 2),
  ]),
  rock('While My Guitar Gently Weeps', 'The Beatles', 'Am', 'rock_classic', 114, [
    part('intro', weeps), part('verse', weepsVerse), part('bridge', weepsBridge, 2), part('verse', weepsVerse),
    part('solo', weepsVerse), part('bridge', weepsBridge, 2), part('verse', weepsVerse), part('outro', weeps),
  ]),
  rock('Let It Be', 'The Beatles', 'C', 'rock_power_ballad', 72, [
    part('intro', letVerse), part('verse', letVerse, 2), part('chorus', letChorus),
    part('verse', letVerse, 2), part('chorus', letChorus, 2), part('interlude', 'F C | Bb F | C G | F C', 2),
    part('solo', 'C G | Am F | C G | F C', 2), part('chorus', letChorus),
    part('verse', letVerse, 2), part('chorus', letChorus, 3), part('outro', 'F C | Bb F | C G | F C'),
  ]),
  rock('Sultans of Swing', 'Dire Straits', 'Dm', 'rock_classic', 148, [
    part('intro', 'Dm', 8), part('verse', sultansVerse), part('verse', sultansVerse),
    part('interlude', 'Bb | C'), part('chorus', sultansTurn, 2),
    part('verse', sultansVerse), part('solo', sultansVerse), part('outro', sultansTurn, 8),
  ]),
  rock('Sunshine of Your Love', 'Cream', 'D', 'blues_british', 114, [
    part('verse', 'D7 | % | % | % | D7 | % | % | % | G7 | % | % | % | D7 | % | % | %'),
    part('chorus', 'A | C G | A | C G | A | C G | A | %'),
  ]),
  rock('Sweet Home Alabama', 'Lynyrd Skynyrd', 'D', 'rock_southern', 98, [
    part('intro', alabama, 4), part('verse', alabama, 8), part('chorus', alabama, 4),
    part('interlude', alabama, 2), part('verse', alabama, 4), part('chorus', alabama, 4),
    part('solo', alabama, 8),
  ]),
  rock("Knockin' on Heaven's Door", 'Bob Dylan', 'G', 'rock_power_ballad', 68, [
    part('intro', knock), part('verse', knock, 2), part('chorus', knock, 2),
    part('verse', knock, 2), part('chorus', knock, 2), part('outro', knock),
  ]),
  rock('Purple Rain', 'Prince', 'Bb', 'rock_power_ballad', 57, [
    part('intro', rainVerse), part('verse', rainVerse),
    part('chorus', 'Eb | % | Bb | Gm7 | F | % | % | %'), part('solo', 'Bb | Gm7 | F | Eb', 4),
  ]),
  rock('Californication', 'Red Hot Chili Peppers', 'Am', 'rock_classic', 97, [
    part('intro', caliPair, 2), part('verse', caliVerse, 2), part('prechorus', caliPair, 6),
    part('chorus', caliChorus), part('interlude', caliPair, 2), part('verse', caliVerse, 2),
    part('prechorus', caliPair, 4), part('chorus', caliChorus, 2),
    part('solo', [caliSolo, caliSolo, 'Bm D | A E | Bm D | A E'].join(' | ')),
    part('verse', caliVerse), part('prechorus', caliPair, 6), part('chorus', caliChorus, 2),
  ]),
  rock('Nothing Else Matters', 'Metallica', 'Em', 'rock_power_ballad', 69, [
    part('verse', nothingVerse, 3), part('chorus', nothingChorus), part('verse', nothingVerse),
    part('chorus', nothingChorus), part('solo', nothingVerse),
  ], 'song', '6/8'),
  rock('Europa', 'Santana', 'Cm', 'latin_bossa', 80, [
    part('intro', 'Cm7'), part('A', 'Fm7/Bb | Bb7 | Ebmaj7 . . A7 | Abmaj7 | Dm7b5/G | G7b9 | Cm7 | %', 2),
    part('solo', 'Fm7 | Bb7 | Ebmaj7 | Abmaj7 | Dm7b5 | G7 | Cm7 | C7', 4),
  ]),

  // A single recurring change. The practice length is explicit, without implying new sections.
  rock('All Along the Watchtower', 'Jimi Hendrix', 'C#m', 'rock_classic', 113, [part('cycle', 'C#m B | A B', 16)], 'cycle'),
  rock('Hey Joe', 'Jimi Hendrix', 'E', 'blues_british', 82, [part('cycle', 'C G | D A | E | %', 8)], 'cycle'),
  rock('Zombie', 'The Cranberries', 'Em', 'rock_classic', 84, [part('cycle', 'Em C | G D/F#', 16)], 'cycle'),
  rock('Oye Como Va', 'Santana', 'Am', 'latin_chacha', 126, [part('cycle', 'Am7 | D9', 16)], 'cycle'),

  // No other sections in the supplied material. Keep these searchable and clearly labelled.
  rock('Comfortably Numb', 'Pink Floyd', 'Bm', 'rock_power_ballad', 64, [part('solo', 'Bm | A | G Em | Bm')], 'excerpt'),
  rock('Layla', 'Derek and the Dominos', 'Dm', 'rock_classic', 116, [part('riff', 'Dm Bb | C Dm')], 'excerpt'),
  rock('Smells Like Teen Spirit', 'Nirvana', 'Fm', 'rock_strip', 116, [part('solo', 'F5 Bb5 | Ab5 Db5')], 'excerpt'),
  rock('Alive', 'Pearl Jam', 'E', 'rock_strip', 75, [part('outro', 'E5 G5 | D5 A5')], 'excerpt'),
]
