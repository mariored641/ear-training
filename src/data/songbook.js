/**
 * The bank's own chord progressions: blues forms, blues turnarounds and the solos of well-known rock songs.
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

export const ROCK = [
  song('Hotel California', 'Eagles', 'הסולו', 'Bm', 'Bm | F#7 | A | E | G | D | Em | F#7', 'rock_power_ballad', 74),
  song("Sweet Child O' Mine", "Guns N' Roses", 'הסולו, חלק ראשון', 'Em', 'Em | C | B7 | Am', 'rock_classic', 125),
  song("Sweet Child O' Mine: ending", "Guns N' Roses", 'הסולו, חלק שני', 'Em', 'E5 | G5 | A5 | C5 D5', 'rock_strip', 125),
  song('Free Bird', 'Lynyrd Skynyrd', 'הסולו המהיר', 'G', 'G5 | Bb5 | C5 | %', 'rock_strip', 150),
  song('Free Bird: verse', 'Lynyrd Skynyrd', 'הבית', 'G', 'G D/F# | Em | F C | D', 'rock_power_ballad', 60),
  song('Stairway to Heaven', 'Led Zeppelin', 'הסולו', 'Am', 'Am G | F . . G', 'rock_classic', 100),
  song('Comfortably Numb', 'Pink Floyd', 'הסולו השני', 'Bm', 'Bm | A | G Em | Bm', 'rock_power_ballad', 64),
  song('Time', 'Pink Floyd', 'הסולו', 'F#m', 'F#m | % | A | % | E | % | F#m | % | Dmaj7 | Amaj7 | Dmaj7 | Amaj7 | Dmaj7 | C#m7 | Bm7 | E', 'rock_power_ballad', 62),
  song('Wish You Were Here', 'Pink Floyd', 'הפתיחה', 'G', 'Em7 | G | Em7 | G | Em7 | A7sus4 | Em7 | A7sus4 | G | %', 'rock_southern', 62),
  song('Money', 'Pink Floyd', 'הבית, ב־7/4', 'Bm', 'Bm7 | % | % | % | Bm7 | % | % | % | F#m7 | Em7 | Bm7 | %', 'blues_british', 122, { meter: '7/4' }),
  song('Little Wing', 'Jimi Hendrix', 'כל השיר', 'Em', 'Em | G | Am | Em | Bm Bb | Am C | G Fadd9 | C | D | %', 'rock_power_ballad', 70),
  song('All Along the Watchtower', 'Jimi Hendrix', 'כל השיר', 'C#m', 'C#m B | A B', 'rock_classic', 113),
  song('Hey Joe', 'Jimi Hendrix', 'כל השיר', 'E', 'C G | D A | E | %', 'blues_british', 82),
  song('While My Guitar Gently Weeps', 'The Beatles', 'הבית והסולו', 'Am', 'Am | Am/G | D9/F# | Fmaj7 | Am | G | D | E | Am | Am/G | D9/F# | Fmaj7 | Am | G | C | E', 'rock_classic', 114),
  song('Let It Be', 'The Beatles', 'הסולו', 'C', 'C G | Am F | C G | F C', 'gen_pop_ballad', 72),
  song('Sultans of Swing', 'Dire Straits', 'הסולו האחרון', 'Dm', 'Dm | C | Bb | C', 'rock_classic', 148),
  song('Layla', 'Derek and the Dominos', 'הריף והסולו', 'Dm', 'Dm Bb | C Dm', 'rock_classic', 116),
  song('Sunshine of Your Love', 'Cream', 'עשרים וארבע תיבות', 'D', 'D7 | % | % | % | D7 | % | % | % | G7 | % | % | % | D7 | % | % | % | A | C G | A | C G | A | C G | A | %', 'blues_british', 114),
  song('Sweet Home Alabama', 'Lynyrd Skynyrd', 'כל השיר', 'D', 'D C | G', 'rock_southern', 98),
  song("Knockin' on Heaven's Door", 'Bob Dylan', 'כל השיר', 'G', 'G D | Am7 | G D | C', 'rock_power_ballad', 68),
  song('Purple Rain', 'Prince', 'הסולו', 'Bb', 'Bb | Gm7 | F | Eb', 'rock_power_ballad', 57),
  song('Smells Like Teen Spirit', 'Nirvana', 'הסולו', 'Fm', 'F5 Bb5 | Ab5 Db5', 'rock_strip', 116),
  song('Alive', 'Pearl Jam', 'סולו הסיום', 'E', 'E5 G5 | D5 A5', 'rock_strip', 75),
  song('Zombie', 'The Cranberries', 'כל השיר', 'Em', 'Em C | G D/F#', 'rock_classic', 84),
  song('Californication', 'Red Hot Chili Peppers', 'הסולו', 'F#m', 'F#m | Dmaj7 | F#m | Dmaj7 | Bm D | A E', 'rock_classic', 96),
  song('Nothing Else Matters', 'Metallica', 'הבית, ב־6/8', 'Em', 'Em | D C | Em | D C | Em | D C | G B7 | Em', 'rock_power_ballad', 69, { meter: '6/8' }),
  song('Oye Como Va', 'Santana', 'כל השיר', 'Am', 'Am7 | D9', 'latin_chacha', 126),
  song('Europa', 'Santana', 'הנושא והסולו', 'Cm', 'Fm7 | Bb7 | Ebmaj7 | Abmaj7 | Dm7b5 | G7 | Cm7 | C7', 'latin_bossa', 76),
]
