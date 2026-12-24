// Four bar roles per part: statement, reply, lift, turnaround. A space separates
// beats. Each part can use its own subdivision (eighths, triplets, sixteenths).
// '-' ties, '.' rests, | separates alternatives. See session.js for the notes.
const part = (group, channel, program, volume, pan, velocity, bars, reverb = 26) => ({
  group, channel, program, volume, pan, velocity, reverb, bars: bars.split('|').map(b => b.replaceAll(' ', '')),
})
const bass = (p, v, bars) => part('bass', 1, p, v, 64, 94, bars, 8)
const guitar = (ch, p, v, pan, vel, bars) => part('guitar', ch, p, v, pan, vel, bars)
const reply = (program, volume, pan, velocity, bars, reverb = 22) => ({
  ...part('melody', 4, program, volume, pan, velocity, bars, reverb),
  instrument: { 105: 'banjo', 107: 'steel' }[program] ?? 'electric',
})
const keys = (p, v, bars) => part('piano', 0, p, v, 77, 76, bars, 42)
const kit = (kick, snare, top, fill) => ({
  channel: 9, group: 'drums', volume: 94,
  lanes: [kick, snare, top].map(l => l.split('|').map(b => b.replaceAll(' ', ''))), fill,
})
const blues = {
  A: 'A7 D7 A7 A7 D7 D7 A7 A7 E7 D7 A7 E7',
  E: 'E7 E7 E7 E7 A7 A7 E7 E7 B7 A7 E7 B7',
  G: 'G7 C7 G7 G7 C7 C7 G7 G7 D7 C7 G7 D7',
}

// Quantised transcriptions of the Sound takes. The four bars stay in recorded
// order, including the drummer's pickups. See docs/re-imagining/jazz-sessions.md.
// Example charts are the app's practice changes (see tools/usage-live.mjs).
const takeKit = (volume, ...lanes) => ({
  group: 'drums', channel: 9, volume, crash: false,
  lanes: lanes.map(l => l.split('|').map(b => b.replaceAll(' ', ''))),
})
const upright = (volume, bars) => ({ ...bass(32, volume, bars), instrument: 'upright' })
const jazzTakes = [
  {
    id: 'jazz_medium', label: 'Medium Swing', tempo: 144, swing: 2 / 3,
    chart: 'Dm7 G7 Cmaj7 Am7 Dm7 G7 Cmaj7 Cmaj7',
    // The second four bars use the faster trio take at the same clock rate.
    tracks: [
      takeKit(102, 'R. Rr Rr Rr|R. Rr Rr Rr|Rr Rr Rr Rr|Rr Rr Rr Rr|R. Rr R. R.|R. Rr R. R.|R. Rr R. R.|R. Rr R. R.',
        '.. p. .. p.', '.... ....|.... ....|.... ...s|.... ...s|.... ....|.... .. .i|.... ....|.... .. .i'),
      upright(83, '1-3-5-1-|1-5-4-3-|1-3-5-1-|1-5-4-3-|1-3-5-a-|1-7-5-a-|1-3-5-a-|1-5-4-a-'),
      keys(0, 91, 'C. .C .. ..|C. .C .. ..|C. .C .. ..|C. .C .. ..|C. .. C. ..|.. .. .. ..|C. .. C. ..|.. .. .. ..'),
    ],
  },
  {
    id: 'jazz_brushes', label: 'Jazz Ballad', tempo: 64, swing: 2 / 3,
    chart: 'Dm7 G7 Cmaj7 Cmaj7', keepComp: true,
    tracks: [
      // Second Sound take, 15 s at 64. The piano's reply in bar two
      // falls halfway through the beat, while the brushes lean into the swing.
      takeKit(78, 'v. b. v. b.',
        '.. .v .. .v|.. .v .. .w|.v .v .. .v|.. .v .v .v'),
      { ...upright(93, '1---4--.|1--F1-1-|1---4--F|1--F8-1-'), velocity: 80 },
      { ...keys(0, 111, 'C--- Cx--|C--C -C--|C--- Cx--|C--- Cx--'), velocity: 71, reverb: 58,
        straightBars: [1], softAnswers: true },
    ],
  },
  {
    id: 'jazz_trio_waltz', label: 'Jazz Waltz Trio', tempo: 126, timeSignature: '3/4', swing: 2 / 3,
    chart: 'Dm7 G7 Cmaj7 A7 Dm7 G7 Cmaj7 Cmaj7',
    // The trio take has eight bars in three. Keep its offbeat piano
    // entrances distinct from the bass downbeat and the ride's skip.
    tracks: [
      takeKit(86, 'r. Rr r.', '.. p. ..'),
      { ...upright(87, '1-----|1-.F--|1--...|1-----|1--1--|1-.F--|1--...|1---F-'), velocity: 86 },
      keys(0, 93, '.C .x C.|C. C. .C'),
    ],
  },
  {
    id: 'jazz_hot_club', label: 'Gypsy Swing · Hot Club', tempo: 192, breakType: 'hit',
    chart: 'Dm Dm A7 A7 Dm Dm A7 Dm',
    // No kit beyond the count. The bass moves into four only at the end of the take.
    tracks: [
      upright(92, '1--- F--.|1--- F--.|1--- F--.|1-F- 1-a-'),
      { ...guitar(2, 25, 95, 52, 84, 'j. X. j. X.|j. Xx j. X.|j. X. j. Xx|j. X. j. Xx'),
        instrument: 'steelString', spread: 10, upstroke: { fraction: 0.72, spread: 3 } },
    ],
  },
  {
    id: 'jazz_organ', label: 'Soul Jazz Organ', tempo: 92, swing: 2 / 3,
    chart: 'C F C C7 F Fm C G7',
    tracks: [
      takeKit(83, 'k. .k k. .k', '.. S. .. S.', '.h .. .h ..|h. .h h. .h|h. .h h. ..|h. .h h. .h'),
      { ...bass(33, 82, '1--5 1--5|1..5 1--.|1..5 1--5|1..5 1--.'), instrument: 'fingerBass' },
      { ...keys(16, 92, 'C--- ----|C--- ----|C--- --.C|.C.. .C.C'), instrument: 'organ', reverb: 38 },
    ],
  },
  {
    id: 'jazz_funk', label: 'Jazz Funk', tempo: 112, breakType: 'hit',
    chart: 'Em7 Em7 A7 A7 Em7 Em7 A7 A7',
    // Bass/drums and the isolated tine piano were recorded separately.
    tracks: [
      takeKit(94, 'K... ..K. .... ..k.|K... ..K. .... ..k.|K... ..K. .... ..k.|K... ..K. .... ..kk',
        '.... S..s .... S...', 'H... ..h. ..H. ...h|H.h. ..h. ..H. ...h|H... ..h. h.H. ..hh|H.h. ..h. ..H. ..hh'),
      { ...bass(33, 97, '1-.1 ..4. .... ..13|1-.5 ..1. .... ..3.|1-.1 ..3. .... ..13|1-.1 ..3. .... 5.5.'), instrument: 'fingerBass' },
      { ...keys(4, 112, '.C-x C..C -... ....|.C-. C.xC ...C -...|.C-x C.xC .... ...C|.xC. C..C -..C -...'),
        instrument: 'tines', reverb: 23 },
    ],
  },
]

export const BAND_STYLES = [
  {
    id: 'rock_power_ballad', label: 'Power Ballad', tempo: 72, chart: 'G D Em C G D C D',
    // Clean broken chords over piano, opening into wide sustained fifths.
    tracks: [
      kit('K... ..k. K.k. ....|K... ...k ..K. ..k.|K..k ..K. K... ..k.', '.... S... ...g S...', 'Hh Hh Hh Hh|Hh Hh Hh Ho|Rr Rr Rr Rr', 'SgML'),
      bass(33, 86, '1--- 5-1-|1--5 8--5|1-15 1-58|1--5 8-5a'),
      guitar(2, 27, 96, 34, 82, '15 8T VT 85|15 T8 V- T5|C- -- .. u-|15 8T V- --'),
      { ...guitar(5, 30, 76, 90, 87, '.... ....|.... P---|P--- --P-|P--- ----'), enter: 3 },
      keys(0, 86, 'W--- --u-|W--- ----|W--u --C-|W--- C---'),
      part('pad', 3, 48, 78, 57, 71, '.... ....|C--- ----|C--- ----|C--- ----', 49),
    ],
  },
  {
    id: 'rock_strip', label: 'Sunset Strip Hard Rock', tempo: 128, chart: 'A G D A A G D E',
    // Open accents answer the palm-muted low string. The other guitar
    // punches the upper inversion, leaving the snare exposed.
    tracks: [
      kit('K..k ..K. K... ..k.|K... ..K. ..Kk ..K.|K.k. ..K. K..k ..K.', '.... S... ...g S...|.... S..g .... S...', 'Hh Hh Hh Ho|Hh Hh Ho Hh|Rr Rr Rr Ro', 'SSML'),
      bass(34, 86, '1--1 ..1- 1-15 ..1-|1-11 ..1- ..55 ..8-|1-15 ..1- 1--1 ..5-|1-11 ..5- 8-75 3-a-'),
      guitar(2, 30, 79, 31, 95, 'P--m ..P- m.m. ..P-|P-mm ..P- ..mm ..P-|P--- ..P- P--m ..P-|P-mm ..P- P--- ....'),
      guitar(5, 29, 80, 98, 84, 'C- .u .. .C|.. .C -u .u|C- .C C- .u|C- .u C- ..'),
    ],
  },
  {
    id: 'rock_classic', label: 'Classic Rock', tempo: 108, chart: 'D C G D D C G A',
    // Suspended chord releases and short organ answers behind a straight backbeat.
    tracks: [
      kit('K. .K K. ..|K. .k .K .k|Kk .K K. .k', '.... S... ...g S...|.... S..g .... S...', 'Hh Hh Hh Hh|Hh Hh Hh Ho|Rr Rr Rr Rr', 'S.ML'),
      bass(34, 85, '1--1 1-55|1-35 -8-5|1151 1-58|1--5 8-3a'),
      guitar(2, 29, 81, 37, 89, 'P- .P -m P.|P. .P -. .m|P- .P P- .P|P- .P P- ..'),
      guitar(5, 27, 92, 94, 82, 'C- sE -. .u|C. .u sE .u|C- .C sE -u|C- sE -. ..'),
      keys(18, 78, '.... C---|C--- --u-|C--- C---|..C- --..'),
    ],
  },
  {
    id: 'rock_southern', label: 'Southern Rock', tempo: 96, chart: 'G F C G G F C C', swing: 0.55,
    // Acoustic push against a relaxed bass. Electric sixths move into the chord.
    tracks: [
      kit('K... ...k K.k. ....|K... ..k. ..K. ...k|K.k. ...k K... ..k.', '.... S..g .... S...|...g S... ...g S...', 'H.h. H.hh H.h. H.hh|H.hh H.h. H.hh H.o.|R.r. R.r. R.rr R.r.', 'Sg.L'),
      bass(33, 83, '1--5 1-35|1-35 -8-5|1-18 5-35|1--5 3-5a'),
      guitar(2, 25, 96, 35, 89, '1... C-.u .uC- ..u.|1.u. C-.u ..C. C-.u|C-.u ..C. .uC- ..Cu|1... C-.u C--- ....'),
      guitar(5, 29, 84, 95, 82, '.. .d e- ..|e- .. .d e-|e- .u .. e-|.. de -- ..'),
      keys(0, 81, 'C--- ....|..u- ....|C-.. C-..|C--- .u..'),
    ],
  },
  {
    id: 'rock_gallop', label: 'Heavy Rock Gallop', tempo: 152, chart: 'Em Em C D Em G C D',
    tracks: [
      kit('K.kk ..k. K.kk ..k.|K.kk .... K.k. ..kk|K.k. ..k. K.kk ..k.', '.... S... .... S...', 'Hh Hh Hh Ho|Hh Hh Hh Hh|Rr Rr Rr Rr', 'SHML'),
      bass(34, 77, '1-11 1-11 1-11 5-11|1-11 1-15 8-88 5-55|1-11 1-11 8-55 1-11|1-11 1-11 5-8- 5-a-'),
      guitar(2, 30, 74, 33, 97, 'P-mm m.mm P-mm m.mm|P-mm m.mm P--- P-mm|P-mm m.mm P-mm P-mm|P-mm m.mm P-P- ....'),
      guitar(5, 29, 73, 96, 89, 'P- .. e- ..|P- .. C- P.|P- -P e- P.|P- .. PP ..'),
    ],
  },
  {
    id: 'blues_chicago', label: 'Chicago Shuffle', tempo: 106, chart: blues.A, swing: 2/3,
    tracks: [
      kit('K. k. K. k.|K. .k K. k.', '... S.. ..g S..|..g S.. ... S.g', 'Hh Hh Hh Hh|Hh Hh Hh Ho|R. Rr R. Rr', 'SgL'),
      bass(33, 80, '1-3- 5-6-|7-6- 5-3-|1-35 6-53|1-3- 5-6a'),
      guitar(2, 27, 86, 36, 91, 'pp qq pp qq|pp qq bb qq|pp qq bp qp|pp qq p- ..'),
      keys(3, 92, '...u ..C.|.u.. .u..|.u.C .u.C|C-.. .u..'),
    ],
  },
  {
    id: 'blues_twelve', label: 'Slow Blues 12/8', tempo: 58, chart: blues.G,
    // All twelve subdivisions audible, with triplet piano answers in the gaps.
    tracks: [
      kit('K.. ..k K.. ...|K.. ... K.k ..k|K.k ..k K.. ..k', '... S.. ..g S..|... S.. ... S..', 'Hhh Hhh Hhh Hhh|Hhh Hhh Hhh Hho|Rrr Rrr Rrr Rrr', 'SgHMLL'),
      bass(33, 85, '1-- --5 1-- --3|1-- --3 5-- 6-5|1-- 3-5 6-- 5-3|1-- --3 5-6 7-a'),
      guitar(2, 27, 93, 32, 87, 'C-- ... ..u ...|..u ... C-- ...|C-- ..u ... C-.|C-- ... .u. ...'),
      keys(3, 83, 'W-- ... .u. .uT|W-- .uT ... u--|W-u .u. C-- .uT|W-- .uT C-- ...'),
      part('pad', 3, 18, 83, 86, 76, '... ... C-- ---|C-- --- --- ---|C-- --- C-- ---|C-- --- --- ...', 42),
    ],
  },
  {
    id: 'blues_texas', label: 'Texas Shuffle', tempo: 136, chart: blues.E, swing: 0.62,
    // Double shuffle: the left hand shadows the hat, punctuated by hard 2 & 4.
    tracks: [
      kit('K. k. Kk k.|Kk k. K. .k|Kk k. Kk k.', 'gg Sg gg Sg|.g Sg gg S.|gg Sg .g Sg', 'Hh Hh Hh Hh|Hh Hh Hh Ho|Rr Rr Rr Rr', 'SML'),
      bass(34, 82, '11 55 66 55|11 35 65 35|11 55 68 65|11 35 68 5a'),
      guitar(2, 29, 82, 38, 90, '1x Cu 1x Cu|1u xC 5x Cu|1u Cu 5u Cu|1x Cu C- ..'),
      guitar(5, 28, 98, 88, 88, '.5 .6 .5 .6|.5 .6 .7 .6|.5 .6 .7 .8|.5 .6 .. ..'),
    ],
  },
  {
    id: 'blues_minor', label: 'Minor Soul Blues', tempo: 78, chart: 'Am7 Dm7 Am7 Am7 Dm7 Dm7 Am7 Am7 F7 E7 Am7 E7',
    tracks: [
      kit('K... ...k ..K. ....|K... ..k. .... ..K.|K..k .... ..K. ..k.', '.... i... ...g i...|.... i... .g.. i...|.... S... ...g S...', 'H.h. H.hh H.h. H.h.|H.hh H.h. H.h. H..h|R.r. R.r. R.rr R.r.', 'S.gM'),
      bass(33, 90, '1--- ---5 ..8- --5.|1--- ..5- --3. ..5-|1--5 ..8- --7- ..5-|1--- ..5- --3- 5-a-'),
      guitar(2, 27, 108, 31, 83, '.... ..u. .... .xC.|..u. .... ..C. ...x|.xC. ..u. ...x ..C.|.... ..u. C--- ....'),
      keys(4, 106, 'W--- --u-|W--- .u--|W--u --C-|W--- C---'),
      part('pad', 3, 48, 78, 82, 72, '........|....C---|C-------|C-----..', 47),
    ],
  },
  {
    id: 'blues_british', label: 'British Blues Rock', tempo: 92, chart: blues.A,
    // Straight, riff-led, with space after beat three for a soloist to answer.
    tracks: [
      kit('K..k ..K. K... ....|K... ..K. .kK. ..k.|K..k ..K. K.k. ..k.', '.... S... ...g S...|.... S..g .... S...', 'Hh Hh Hh Hh|Hh Hh Hh Ho|Rr Rr Rr Rr', 'SgML'),
      bass(34, 88, '1--1 ..5- 7--- ..5-|1-1. ..3- .45- ..3-|1--1 ..5- 7-8- ..5-|1--1 ..3- 5-7- 5-a-'),
      guitar(2, 29, 85, 35, 95, 'P--1 ..5- b--- ..5-|P-1. ..3- .4p- ..3-|P--1 ..5- b-P- ..5-|P--1 ..3- p-b- ....'),
      keys(18, 88, 'C--- .u..|C--- ..u-|C--u C-..|C-.. C-..'),
    ],
  },
  // Country parts have a fifth slot: pickup into the second half. The rhythm
  // section keeps playing under the (independently mixed) short answers.
  {
    id: 'country_freight', label: 'Freight Train', tempo: 94, chart: 'E E A E B7 A E B7',
    // Double time. The snare accents the AND of each beat between the bass
    // notes; the muted electric doubles the bass then snaps up on the offbeat.
    breakType: 'hit',
    tracks: [
      { ...kit('K. k. K. k.', 'ggSg ggSg ggSg ggSg|ggSg ggSg ggSg g.Sg|ggSg ggSg ggSg gsSg',
        'h. .h h. .h|h. .h h. ..', 'SgSg'), pickup: 'ggSs', crash: false, volume: 82 },
      bass(32, 90, '1. F. 1. F.|1. F. 1. Fa|1. F. 1. 35|1. F. 1. 3a|1. F. 35 Fa'),
      guitar(2, 25, 98, 36, 91, '..C. ..Cu ..C. ..C.|..C. ..C. ..C. ..Cu|..Cu ..C. ..Cu ..C.|..C. ..Cu ..C. ....'),
      guitar(5, 28, 98, 82, 89, 'm.5. F.8. m.5. F.8.|m.5. F.8. m.5. F...|m.5. F.8. m.5. F.58|m.5. F.8. m... ....'),
      reply(27, 101, 96, 84, '.... ....|.... ....|.... ..he|.... h-e.|.... .he.'),
    ],
  },
  {
    id: 'country_western', label: 'Western Swing', tempo: 144, chart: 'A A7 D D A F#7 Bm7 E7', swing: 0.64,
    // Four to the floor on the archtop. The bass walks through the changes,
    // the piano pushes against that pulse and the electric answers in sixths.
    breakType: 'hit',
    tracks: [
      { ...kit('k. .. k. ..', '.. i. .. i.|.. i. .g i.|.. S. .. i.', 'R. Rr R. Rr|R. Rr R. R.|R. Rr R. Rr',
        'S.g'), pickup: 'i.g', crash: false, volume: 96 },
      bass(32, 78, '1-3- 5-a-|1-F- 3-a-|1-3- 5-7-|1-5- 3-a-|1-3- 5-3a'),
      guitar(2, 26, 73, 35, 85, 'j. j. j. j.|j. j. j. j.|j. j. j. ju|j. j. j. ..'),
      keys(3, 89, '.u -. .. C.|.. .u -. ..|.u .C .. .u|C- .. .C ..|.. .u -. u.'),
      reply(27, 104, 92, 85, '.... ....|.... .h e-|.... ....|.h e- ....|.... h-e-'),
    ],
  },
  {
    id: 'country_bluegrass', label: 'Bluegrass Breakdown', tempo: 164, chart: 'G C G D G C D D7',
    // String band, no drum kit after the count. A mandolin chops the off-beats;
    // the banjo alternates forward and reverse three-finger rolls.
    breakType: 'strip',
    tracks: [
      bass(32, 84, '1--. F--.|1--. F-5a|1--. F-3-|1-.3 5-3a|1--. F-5a'),
      guitar(2, 25, 103, 35, 92, '1. Cu F. C.|1. C. F. Cu|1. Cu F. Cu|1. C. 53 1.|1. Cu F. 35'),
      { ...guitar(5, 106, 92, 92, 98, '.. J. .. J.|.. J. .. J.|.. J. .. J.|.. J. .. ..'), reverb: 18 },
      reply(105, 111, 78, 89, 'LMU DMU LM|DUM LMU D.|LMD UMD LU|DUM L-- ..|LMU DML UM'),
    ],
  },
  {
    id: 'country_nashville', label: 'Nashville Ballad', tempo: 72, chart: 'D A/C# Bm G D/F# G Em7 A7',
    // Four slow dotted pulses. Thumb and fingers overlap, then leave the
    // fourth pulse free. The pedal steel answers: a suspended note is bent onto
    // the third (y-z) while the other string rings on.
    breakType: 'strip',
    tracks: [
      { ...kit('k.. ... k.. ...|k.. ..k ... ...|K.. ... k.k ...', '... i.. ... i..|... i.. ... i..|... S.. ... i..',
        'H.h h.h H.h h..|H.h h.. H.h h.h|R.r r.r R.r r.r', 'S.M'), pickup: 'i.g', crash: false, volume: 95 },
      bass(33, 84, '1-- --- F-- --.|1-- --- --5 3--|1-- --5 8-- --3|1-- --- F-- .a-|1-- --- 5-- 3-a'),
      { ...guitar(2, 25, 105, 36, 84, '1.5 8.T V.8 ...|1.5 T.8 5.. ..8|1.5 C.u F.8 C..|1.5 T.8 C-- ...|1.5 8.T V.T 8..'), letRing: true },
      keys(0, 82, 'W-- --- ... ...|... ... C-- ---|W-- --- C-- ---|W-- --- ... ...|... ... C-- ---'),
      reply(107, 100, 91, 82, '... ... ... ...|... ... e-- ---|... ... ... ...|... ... y-z ---|... y-z --- ---', 60),
    ],
  },
  {
    id: 'country_highway', label: '90s Country Rock', tempo: 98, chart: 'G D C G Em C G D',
    // Anticipated backbeat strums over a syncopated picked bass. The piano
    // waits for the lift. The clean electric snaps against damped low strings.
    breakType: 'strip',
    tracks: [
      { ...kit('K... ..k. K... ..k.|K... ..K. ..k. ...k|K.k. ..K. K... ..k.', '.... S... ...g S...|.... S..g .... S...',
        'H.h. H.hh H.h. H.h.|H.hh H.h. H.h. H.o.|R.r. R.r. R.r. R.r.', 'SgML'), pickup: 'S..g', volume: 91 },
      bass(34, 85, '1--5 1--5|1--1 --58|1-15 8--5|1--5 1-3a|1--5 8-5a'),
      guitar(2, 25, 98, 32, 92, 'W--u x.C- --.u C-.u|1..u C-.u .uC- x.u.|W--u C.C- --Cu C-.u|W-.u x.C- C--- ....|1..u C-.u .uC- ....'),
      reply(27, 114, 92, 90, 'm..m ..Z- .m.. ....|m... ..m. rZ-. ..x.|Z... ..m. .Z-. ....|m..m ..Z- .... he..|m... ..m. .Z-. ....'),
      keys(0, 82, '.... ....|.... ....|C--- ..u-|C--- ....|.... .u..'),
    ],
  },
  ...jazzTakes,
].map(style => ({
  timeSignature: '4/4', ...style, kind: 'band',
  family: style.id.split('_')[0],
  chart: style.chart.split(' ').map(symbol => ({ symbol, beats: parseInt(style.timeSignature) || 4 })),
}))

export const bandStyle = id => BAND_STYLES.find(s => s.id === id)
