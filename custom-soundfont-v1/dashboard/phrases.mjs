/** Test phrases per instrument role. Each returns [{on,off,pitch,vel}] in seconds; vel is written for "medium". */
const n = (on, dur, pitch, vel = 88) => ({ on, off: on + dur, pitch, vel })
const chord = (on, dur, ps, vel = 82, strum = 0) => ps.map((p, i) => n(on + i * strum, dur - i * strum, p, vel - (i % 2) * 5))
const seq = (ps, step, { start = 0, legato = 0.95, vel = 88, accent = 8 } = {}) =>
  ps.map((p, i) => p == null ? null : n(start + i * step, step * legato, p, vel + (i % 2 ? -accent / 2 : accent / 2))).filter(Boolean)
const range = (ps, step = 0.75) => seq(ps, step, { legato: 0.92, accent: 0 })
const dynamics = p => [30, 50, 70, 90, 108, 124].map((v, i) => ({ ...n(i * 0.8, 0.74, p, v), fixedVel: true }))

const bass = {
  walk: ['ווקינג', () => seq([36, 40, 43, 45, 46, 45, 43, 40, 41, 45, 48, 50, 43, 41, 40, 38, 36], 0.4)],
  groove: ['גרוב', () => [[0, .3, 36], [.5, .12, 36], [.75, .3, 43], [1.25, .2, 46], [1.5, .4, 48], [2, .3, 41], [2.5, .12, 41], [2.75, .3, 48], [3.25, .2, 46], [3.5, .4, 43], [4, 1.4, 36]].map(a => n(...a))],
  long: ['תווים ארוכים', () => [n(0, 2.2, 28), n(2.4, 2.2, 36), n(4.8, 2.6, 43)]],
  range: ['מנעד', () => range([28, 33, 36, 40, 43, 48, 52, 55])],
  dyn: ['רך עד חזק', () => dynamics(36)],
}
const ii_v_i = [[53, 57, 60, 64], [53, 59, 62, 64], [52, 55, 59, 62]]
const keys = {
  comp: ['ליווי אקורדים', () => [chord(0, .9, ii_v_i[0]), chord(1.35, .3, ii_v_i[0], 74), chord(2, .9, ii_v_i[1]), chord(3.35, .3, ii_v_i[1], 74), chord(4, 2.6, ii_v_i[2], 86)].flat()],
  melody: ['מלודיה', () => seq([64, 67, 71, 72, 74, 72, 71, 67, 69, 64, 67, 60], 0.36, { legato: 1.05 })],
  sustain: ['אקורד ארוך', () => chord(0, 5, [48, 55, 60, 64, 67], 88)],
  range: ['מנעד', () => range([36, 43, 48, 55, 60, 67, 72, 79, 84, 91], 0.65)],
  dyn: ['רך עד חזק', () => dynamics(60)],
}
const organ = { ...keys, skank: ['רגאיי בבל', () => [0, 1, 2, 3].flatMap(b => [chord(b + .25, .14, [57, 60, 64], 80), chord(b + .5, .2, [57, 60, 64], 90), chord(b + .75, .14, [57, 60, 64], 76)].flat())] }
const G = [43, 47, 50, 55, 59, 67], Em = [40, 47, 52, 55, 59, 64], C = [48, 52, 55, 60, 64], D = [50, 57, 62, 66]
const up = (a, k) => a.slice(-4).reverse().map((p, i) => n(k + i * .012, .22, p, 70))
const strumBar = (ch, t) => [...chord(t, .7, ch, 90, .014), ...chord(t + .75, .24, ch, 76, .01), ...up(ch, t + 1), ...chord(t + 1.5, .24, ch, 82, .01), ...up(ch, t + 1.75)]
const acoustic = {
  strum: ['סטראמינג', () => [G, Em, C, D].flatMap((c, i) => strumBar(c, i * 2))],
  arp: ['ארפג׳יו', () => [...seq([48, 55, 60, 64, 60, 55, 45, 52, 57, 60, 57, 52, 41, 53, 57, 60, 57, 53, 43, 50, 55, 59, 55, 50], .24, { legato: 2.6, vel: 80 }), ...chord(5.9, 2.4, [48, 52, 55, 60, 64], 84, .03)]],
  melody: ['מלודיה', () => seq([64, 67, 69, 72, 71, 69, 67, 64, 62, 64, 60], 0.36, { legato: 1.05 })],
  range: ['מנעד', () => range([40, 45, 50, 55, 59, 64, 69, 74, 79, 84], 0.7)],
  dyn: ['רך עד חזק', () => dynamics(59)],
}
const electric = {
  comp: ['ליווי אקורדים', () => [chord(0, .8, [50, 57, 60, 65], 84, .01), chord(1.25, .22, [50, 57, 60, 65], 76, .008), chord(2, .8, [43, 53, 59, 64], 84, .01), chord(3.25, .22, [43, 53, 59, 64], 76, .008), chord(4, 2.4, [48, 52, 59, 64], 88, .012)].flat()],
  lead: ['סולו', () => [...seq([57, 60, 62, 64, 67, 69, 67, 64], 0.22, { legato: 1.05, vel: 94 }), n(1.8, 1.8, 69, 104), ...seq([67, 64, 62, 60], .2, { start: 3.7 }), n(4.5, 2, 57, 100)]],
  range: ['מנעד', () => range([40, 45, 50, 55, 59, 64, 69, 74, 79], 0.75)],
  dyn: ['רך עד חזק', () => dynamics(57)],
}
const pw = r => [r, r + 7, r + 12]
const driven = {
  power: ['פאוור קורדס', () => [[0, .9, 40], [1, .2, 40], [1.25, .2, 40], [1.5, .45, 43], [2, .9, 45], [3, .2, 45], [3.25, .2, 45], [3.5, .45, 43], [4, 2.4, 40]].flatMap(([t, d, r]) => chord(t, d, pw(r), 100, .004))],
  lead: electric.lead, triads: ['טריאדות', () => [[52, 55, 60], [50, 55, 59], [48, 53, 57], [50, 55, 59]].flatMap((c, i) => chord(i * 1.2, 1.1, c, 92, .006))],
  range: electric.range, dyn: electric.dyn,
}
const muted = {
  skank: ['סקאנק / פאנק', () => [0, 1, 2, 3, 4, 5].flatMap(b => [chord(b + .25, .1, [57, 60, 64], 92, .004), chord(b + .5, .07, [57, 60, 64], 66, .004), chord(b + .75, .1, [57, 60, 64], 84, .004)].flat())],
  riff: ['ריף', () => seq([45, 45, 57, 45, 55, 45, 52, 48, 45, 45, 57, 45, 55, 52, 48, 45], .2, { legato: .6, vel: 95 })],
  range: electric.range, dyn: electric.dyn,
}
const banjo = { roll: ['רול', () => seq([55, 59, 62, 67, 59, 62, 67, 62, 60, 64, 67, 72, 64, 67, 72, 67, 55, 59, 62, 67, 59, 62, 67, 62, 67], .13, { legato: 2 })], melody: acoustic.melody, range: acoustic.range, dyn: acoustic.dyn }
const pads = {
  chords: ['מהלך אקורדים', () => [[45, 52, 60, 64], [41, 53, 57, 60], [48, 55, 60, 64], [43, 50, 59, 62]].flatMap((c, i) => chord(i * 2, 2, c, 80))],
  drone: ['צליל ארוך (12 שניות)', () => chord(0, 12, [48, 55, 64], 80)],
  melody: ['מלודיה', () => seq([64, 67, 72, 71, 67, 69, 64], 0.7, { legato: 1 })],
  range: ['מנעד', () => range([36, 43, 48, 55, 60, 67, 72, 79, 84], 1)],
  dyn: ['רך עד חזק', () => dynamics(60)],
}
const brass = { stabs: ['סטאבים', () => [[0, .16], [.5, .12], [.75, .5], [2, .16], [2.5, .12], [2.75, 1.4]].flatMap(([t, d]) => chord(t, d, [55, 60, 64, 70], 104))], ...pads }
const bell = { bell: ['פעמון סיום', () => [n(0, 4, 60, 90)]], range: ['מנעד', () => range([48, 55, 60, 67, 72, 79], 1.2)], dyn: keys.dyn }

// drums: tiny step-pattern player. 16 steps per bar.
const play = (bars, bpm, rows, sw = 0) => {
  const s = 60 / bpm / 4, out = []
  for (let b = 0; b < bars; b++) for (const [key, pat] of rows) [...pat.replace(/ /g, '')].forEach((c, i) => {
    if (c === '.') return
    const t = (b * pat.replace(/ /g, '').length + i + (i % 4 === 2 ? sw : 0)) * s
    out.push(n(t, .1, key, { x: 92, X: 112, o: 60, g: 38 }[c] ?? 90))
  })
  return out
}
const end = (t, ks) => ks.map(k => n(t, .1, k, 105))
const drums = {
  groove: ['גרוב רוק', () => [...play(3, 96, [[36, 'X.....x.X.......'], [38, '....X..g.g..X...'], [42, 'x.o.x.o.x.o.x...'], [46, '..............x.']]), ...end(3 * 2.5, [49, 36])]],
  swing: ['סווינג', () => [...play(3, 132, [[51, 'x...x.o.x...x.o.'], [44, '....x.......x...'], [36, 'o...g...o...g...'], [38, '......g.......o.']], .66), ...end(3 * 60 / 132 * 4, [51, 36])]],
  latin: ['בוסה', () => play(3, 130, [[42, 'x.o.x.o.x.o.x.o.'], [36, 'x.....o.x.....o.'], [37, 'x.....x.....x...'], [70, 'o.g.o.g.o.g.o.g.']])],
  fill: ['טומים ומצילות', () => [...seq([50, 50, 48, 48, 47, 47, 45, 45, 43, 43, 41, 41], .125, { vel: 100 }), n(1.5, .1, 49, 112), n(1.5, .1, 36, 110), n(3, .1, 57, 100), n(4.4, .1, 55, 95), n(5.2, .1, 52, 95)]],
  perc: ['כלי הקשה', () => [...play(2, 104, [[54, 'x.o.X.o.x.o.X.o.'], [82, 'oxoxoxoxoxoxoxox']]), ...play(2, 104, [[63, '..x...xx..x...x.'], [64, 'x.......x..x....'], [62, '....x.......x...'], [69, 'x.o.x.o.x.o.x.o.']]).map(e => ({ ...e, on: e.on + 4.8, off: e.off + 4.8 }))]],
  dyn: ['סנר רך עד חזק', () => dynamics(38)],
}
const brushes = { brush: ['מברשות', () => [...play(3, 108, [[40, 'x.......x.......'], [38, '....x.......x...'], [51, 'x...x.o.x...x.o.'], [36, 'o.......o.......'], [44, '....x.......x...']], .66)]], ...drums }

export const ROLES = { bass, keys, organ, acoustic, electric, driven, muted, banjo, pads, brass, bell, drums, brushes }
const BY_PRESET = { '0:14': 'bell', '0:16': 'organ', '0:18': 'organ', '0:24': 'acoustic', '0:25': 'acoustic', '0:105': 'banjo', '0:26': 'electric', '0:27': 'electric', '0:28': 'muted', '0:29': 'driven', '0:30': 'driven', '0:61': 'brass', '128:40': 'brushes' }
export function roleOf(key) {
  if (BY_PRESET[key]) return BY_PRESET[key]
  const [bank, p] = key.split(':').map(Number)
  if (bank === 128) return 'drums'
  if (p >= 32 && p <= 39) return 'bass'
  if (p < 24) return 'keys'
  return 'pads'
}
/** shift −1 / 0 / +1 = soft / medium / hard */
export function phraseEvents(role, id, shift = 0) {
  const ph = ROLES[role]?.[id]
  if (!ph) return null
  return ph[1]().map(({ fixedVel, ...e }) => ({ ...e, vel: fixedVel ? e.vel : Math.max(20, Math.min(127, Math.round(e.vel + (shift < 0 ? -34 : shift > 0 ? 24 : 0)))) }))
}
