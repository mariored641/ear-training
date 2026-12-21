// Four bar roles per part: statement, reply, lift, turnaround. A space separates
// beats. Each part can use its own subdivision (eighths, triplets, sixteenths).
// '-' ties, '.' rests, | separates alternatives. See session.js for the notes.
const part = (group, channel, program, volume, pan, velocity, bars, reverb = 26) => ({
  group, channel, program, volume, pan, velocity, reverb, bars: bars.split('|').map(b => b.replaceAll(' ', '')),
})
const bass = (p, v, bars) => part('bass', 1, p, v, 64, 94, bars, 8)
const guitar = (ch, p, v, pan, vel, bars) => part('guitar', ch, p, v, pan, vel, bars)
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
      keys(0, 92, '...u ..C.|.u.. .u..|.u.C .u.C|C-.. .u..'),
    ],
  },
  {
    id: 'blues_twelve', label: 'Slow Blues 12/8', tempo: 58, chart: blues.G,
    // All twelve subdivisions audible, with triplet piano answers in the gaps.
    tracks: [
      kit('K.. ..k K.. ...|K.. ... K.k ..k|K.k ..k K.. ..k', '... S.. ..g S..|... S.. ... S..', 'Hhh Hhh Hhh Hhh|Hhh Hhh Hhh Hho|Rrr Rrr Rrr Rrr', 'SgHMLL'),
      bass(33, 85, '1-- --5 1-- --3|1-- --3 5-- 6-5|1-- 3-5 6-- 5-3|1-- --3 5-6 7-a'),
      guitar(2, 27, 93, 32, 87, 'C-- ... ..u ...|..u ... C-- ...|C-- ..u ... C-.|C-- ... .u. ...'),
      keys(0, 83, 'W-- ... .u. .uT|W-- .uT ... u--|W-u .u. C-- .uT|W-- .uT C-- ...'),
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
].map(style => ({
  ...style, kind: 'band', timeSignature: '4/4',
  family: style.id.split('_')[0],
  chart: style.chart.split(' ').map(symbol => ({ symbol, beats: 4 })),
}))

export const bandStyle = id => BAND_STYLES.find(s => s.id === id)
