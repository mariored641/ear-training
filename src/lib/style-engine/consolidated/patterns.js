/**
 * Hand-arranged consolidated styles.
 * Each genre's Main A drum grid is a different groove, not the same beat at
 * another tempo. Mains B–D are the arrangement getting bigger, not a copy
 * with more notes of the same kind.
 *
 * Pitches are C-major (or C7) chord tones so Transposer can retarget them.
 */
import { buildStyle, collect } from './buildStyle.js'
import { RHYTHM_STYLES } from './meta.js'

const KICK = 36
const SNARE = 38
const STICK = 37
const HAT = 42
const OPEN = 46
const RIDE = 51
const CRASH = 49
const PEDAL = 44
const TAMB = 54
const COWBELL = 56
const CABASA = 69

function N(pitch, beat, vel, dur = 0.08) {
  return { pitch, velocity: vel, position: beat, duration: dur }
}

function chord(beat, vel, dur, intervals, octave = 4) {
  const base = 60 + (octave - 4) * 12
  return intervals.map(interval => N(base + interval, beat, vel, dur))
}

function hats8(vel, { openOff = false } = {}) {
  const notes = []
  for (let i = 0; i < 8; i++) {
    const off = i % 2 === 1
    notes.push(N(openOff && off ? OPEN : HAT, i * 0.5, off ? vel : vel - 24, openOff && off ? 0.2 : 0.05))
  }
  return notes
}

function hats16(vel) {
  const notes = []
  for (let i = 0; i < 16; i++) {
    const accent = i % 4 === 0 ? vel : i % 2 === 0 ? vel - 16 : vel - 30
    notes.push(N(HAT, i * 0.25, accent, 0.04))
  }
  return notes
}

function tripletHats(vel) {
  const notes = []
  for (let beat = 0; beat < 4; beat++) {
    for (let step = 0; step < 3; step++) {
      notes.push(N(HAT, beat + step / 3, step === 0 ? vel : vel - 22, 0.05))
    }
  }
  return notes
}

function swingHats(vel) {
  const notes = []
  for (let beat = 0; beat < 4; beat++) {
    notes.push(N(HAT, beat, vel - 8, 0.06))
    notes.push(N(HAT, beat + 2 / 3, vel - 24, 0.05))
  }
  return notes
}

function chicks(vel = 56) {
  return [N(PEDAL, 1, vel, 0.05), N(PEDAL, 3, vel, 0.05)]
}

function spang(vel) {
  return [
    N(RIDE, 0, vel, 0.18),
    N(RIDE, 1, vel - 8, 0.1),
    N(RIDE, 1 + 2 / 3, vel - 22, 0.07),
    N(RIDE, 2, vel, 0.18),
    N(RIDE, 3, vel - 8, 0.1),
    N(RIDE, 3 + 2 / 3, vel - 22, 0.07),
  ]
}

function twoFeel(vel = 96) {
  return [N(36, 0, vel, 1.65), N(43, 2, vel - 8, 1.65)]
}

function walk(bar) {
  const lines = [
    [36, 40, 43, 40],
    [36, 43, 48, 43],
  ]
  return lines[bar % 2].map((pitch, beat) => N(pitch, beat, beat === 0 ? 98 : 84, 0.9))
}

function snareBack(vel) {
  return [N(SNARE, 1, vel, 0.08), N(SNARE, 3, vel, 0.08)]
}

function stickBack(vel) {
  return [N(STICK, 1, vel, 0.06), N(STICK, 3, vel, 0.06)]
}

function roll(start) {
  return [0, 0.25, 0.5, 0.75].map((step, i) => N(SNARE, start + step, 72 + i * 14, 0.05))
}

function hit(beat, intervals = [0, 4, 7]) {
  return {
    drums: [N(KICK, beat, 120, 0.12), N(SNARE, beat, 116, 0.12), N(CRASH, beat, 102, 0.7)],
    bass: [N(36, beat, 110, 0.85)],
    keys: chord(beat, 94, 0.85, intervals),
    guitar: chord(beat, 104, 0.85, [0, 7], 3),
  }
}

function merge(...pieces) {
  const out = { drums: [], perc: [], bass: [], keys: [], guitar: [], pad: [] }
  for (const piece of pieces) {
    if (!piece) continue
    for (const key of Object.keys(out)) out[key].push(...(piece[key] || []))
  }
  return out
}

function keepBefore(piece, cut) {
  const out = {}
  for (const key of ['drums', 'perc', 'bass', 'keys', 'guitar', 'pad']) {
    out[key] = (piece[key] || []).filter(note => note.position < cut - 0.001)
  }
  return out
}

function assemble(meta, main, extras = {}) {
  const bpb = Number(meta.meter.split('/')[0])
  const parts = {}
  const put = (name, bars, fn) => {
    parts[name] = { size: bpb * bars, ...collect(bpb, bars, fn) }
  }

  for (const letter of ['A', 'B', 'C', 'D']) {
    put(`Main_${letter}`, 2, bar => main(letter, bar))
  }

  const fillOf = (letter) => {
    if (extras.fill) {
      const custom = extras.fill(letter, bpb)
      if (custom) return custom
    }
    const groove = main(letter, 0)
    const cut = bpb - 1
    return merge(keepBefore(groove, cut), {
      drums: [...roll(cut), N(KICK, cut, 104, 0.08)],
      bass: [N(36, cut + 0.5, 96, 0.4)],
    })
  }

  for (const [suffix, letter] of [['AA', 'A'], ['BB', 'B'], ['CC', 'C'], ['DD', 'D'], ['AB', 'A'], ['BC', 'B'], ['CD', 'C'], ['DA', 'D']]) {
    put(`Fill_In_${suffix}`, 1, () => fillOf(letter))
  }

  put('Intro_A', 1, () => {
    const groove = main('A', 0)
    return { drums: groove.drums, perc: groove.perc }
  })
  put('Intro_B', 2, bar => (bar === 0
    ? { drums: main('A', 0).drums, perc: main('A', 0).perc }
    : main('A', 0)))
  put('Intro_C', 4, bar => {
    const groove = main('B', bar % 2)
    if (bar === 0) return { drums: groove.drums, perc: groove.perc }
    if (bar === 1) return { drums: groove.drums, perc: groove.perc, bass: groove.bass }
    if (bar === 2) return { drums: groove.drums, perc: groove.perc, bass: groove.bass, keys: groove.keys }
    return groove
  })

  const button = (barCount, letter) => (bar) => {
    if (bar < barCount - 1) return main(letter, bar % 2)
    const groove = main(letter, 0)
    const cut = bpb - 1
    return merge(keepBefore(groove, cut), hit(cut, meta.source === '7th' ? [0, 4, 7, 10] : [0, 4, 7]))
  }
  put('Ending_A', 1, button(1, 'A'))
  put('Ending_B', 2, button(2, 'B'))
  put('Ending_C', 2, button(2, 'D'))

  return buildStyle({
    name: meta.label,
    tempo: meta.bpm,
    timeSignature: meta.meter,
    division: meta.division,
    sourceChordType: meta.source,
    parts,
  })
}

function byId(id) {
  return RHYTHM_STYLES.find(style => style.id === id)
}

const BUILDERS = {
  jazz_cx_ballad: () => assemble(byId('jazz_cx_ballad'), (letter, bar) => {
    const pad = bar === 0 ? { pad: chord(0, 36, 3.6, [0, 4, 7]) } : {}
    if (letter === 'A') {
      return merge({
        drums: [...chicks(42), ...stickBack(46), N(KICK, 0, 38), N(KICK, 2, 34)],
        bass: twoFeel(78),
        keys: chord(0, 62, 3.5, [0, 4, 7, 11]),
      }, pad)
    }
    if (letter === 'B') {
      return {
        drums: [...spang(58), ...chicks(50), N(KICK, 0, 48), N(KICK, 2, 42)],
        bass: walk(bar),
        keys: [...chord(0, 70, 1.2, [0, 4, 7, 11]), ...chord(1 + 2 / 3, 58, 0.35, [4, 7, 11])],
      }
    }
    if (letter === 'C') {
      return {
        drums: [...spang(78), ...chicks(64), N(KICK, 0, 62), N(KICK, 2, 54)],
        bass: walk(bar),
        keys: [...chord(0, 74, 0.9, [0, 4, 11]), ...chord(2 + 2 / 3, 60, 0.4, [4, 7])],
        guitar: [...chord(1, 64, 0.18, [0, 4, 7]), ...chord(3, 60, 0.16, [4, 7, 11])],
      }
    }
    return {
      drums: [...spang(86), ...chicks(70), N(KICK, 0, 70), N(KICK, 2, 60), N(SNARE, 3 + 2 / 3, 48, 0.05)],
      bass: walk(bar),
      keys: [0, 1, 2, 3].flatMap(beat => chord(beat + (beat === 0 ? 0 : 2 / 3), beat === 0 ? 78 : 56, 0.28, [0, 4, 7])),
      guitar: [...chord(1, 70, 0.16, [0, 4, 7]), ...chord(3, 66, 0.16, [4, 7, 11])],
    }
  }),

  jazz_cx_swing: () => assemble(byId('jazz_cx_swing'), (letter, bar) => {
    if (letter === 'A') {
      return {
        drums: [...spang(74), ...chicks(60)],
        bass: twoFeel(100),
        keys: [...chord(0, 72, 1.3, [0, 4, 7, 11]), ...chord(1 + 2 / 3, 54, 0.3, [4, 7])],
      }
    }
    if (letter === 'B') {
      return {
        drums: [...spang(82), ...chicks(64)],
        bass: walk(bar),
        keys: [...chord(0, 68, 0.7, [0, 4, 11]), ...chord(2 + 2 / 3, 58, 0.35, [4, 7, 11])],
        guitar: [...chord(0, 50, 0.2, [0, 4, 7]), ...chord(1 + 2 / 3, 62, 0.16, [4, 7, 11])],
      }
    }
    if (letter === 'C') {
      return {
        drums: [...spang(90), ...chicks(70), N(KICK, 0, 55), N(KICK, 2, 48)],
        bass: walk(bar),
        keys: [0, 2].flatMap(beat => chord(beat, 76, 0.45, [0, 4, 7, 11])),
        guitar: [...chord(1, 68, 0.14, [0, 4, 7]), ...chord(1 + 2 / 3, 58, 0.12, [4, 11]), ...chord(3, 66, 0.14, [0, 7])],
      }
    }
    return {
      drums: [...spang(96), ...chicks(74), N(KICK, 0, 64), N(KICK, 1 + 2 / 3, 40), N(KICK, 2, 58), N(SNARE, 3 + 2 / 3, 70, 0.06)],
      bass: walk(bar),
      keys: [...chord(0, 80, 0.4, [0, 4, 7, 11]), ...chord(1 + 2 / 3, 64, 0.25, [4, 7]), ...chord(2 + 2 / 3, 70, 0.3, [0, 11])],
      guitar: [...chord(1, 72, 0.12, [0, 4, 7]), ...chord(3, 70, 0.12, [4, 7, 11])],
    }
  }),

  jazz_cx_gypsy: () => assemble(byId('jazz_cx_gypsy'), (letter, bar) => {
    const pompe = [...chord(1, 88, 0.12, [0, 4, 7]), ...chord(3, 92, 0.14, [0, 4, 7])]
    const up = [...chord(2 / 3, 48, 0.08, [4, 7]), ...chord(2 + 2 / 3, 50, 0.08, [0, 4])]
    if (letter === 'A') {
      return { drums: stickBack(70), bass: twoFeel(102), guitar: pompe }
    }
    if (letter === 'B') {
      return { drums: [...stickBack(78), N(STICK, 2 / 3, 36), N(STICK, 2 + 2 / 3, 38)], bass: twoFeel(104), guitar: [...pompe, ...up] }
    }
    if (letter === 'C') {
      return {
        drums: [...stickBack(84), ...chicks(48)],
        bass: [N(36, 0, 100, 0.9), N(43, 1, 88, 0.9), N(36, 2, 96, 0.9), N(43, 3, 86, 0.9)],
        guitar: [...pompe, ...up],
      }
    }
    return {
      drums: [...stickBack(90), N(KICK, 0, 50), ...chicks(54)],
      bass: walk(bar),
      guitar: [...pompe, ...chord(1.0, 96, 0.1, [0, 7]), ...up],
      keys: bar === 1 ? chord(3 + 2 / 3, 60, 0.25, [0, 4, 11]) : [],
    }
  }),

  jazz_cx_waltz: () => assemble(byId('jazz_cx_waltz'), (letter, bar) => {
    const ride3 = [N(RIDE, 0, 70, 0.16), N(RIDE, 1, 58, 0.1), N(RIDE, 2, 64, 0.12)]
    if (letter === 'A') {
      return {
        drums: [N(KICK, 0, 52), N(PEDAL, 1, 48), N(PEDAL, 2, 46)],
        bass: [N(36, 0, 90, 2.4)],
        keys: chord(0, 66, 2.5, [0, 4, 7, 11]),
      }
    }
    if (letter === 'B') {
      return {
        drums: [N(KICK, 0, 60), N(PEDAL, 1, 54), N(HAT, 2, 50)],
        bass: [N(36, 0, 94, 1.8), N(43, 2, 80, 0.8)],
        keys: chord(0, 70, 1.4, [0, 4, 7, 11]),
        guitar: chord(1, 72, 0.25, [0, 4, 7]),
      }
    }
    if (letter === 'C') {
      return {
        drums: [...ride3, N(KICK, 0, 66)],
        bass: [N(36, 0, 98, 0.9), N(40, 1, 84, 0.8), N(43, 2, 88, 0.8)],
        guitar: [...chord(1, 76, 0.2, [0, 4, 7]), ...chord(2, 70, 0.18, [4, 7, 11])],
        keys: chord(0, 60, 0.8, [0, 11]),
      }
    }
    return {
      drums: [...ride3, N(RIDE, 1 + 2 / 3, 48, 0.08), N(KICK, 0, 72), ...(bar === 1 ? [N(SNARE, 2, 64)] : [])],
      bass: [N(36, 0, 100, 0.7), N(43, 1, 86, 0.7), N(48, 2, 90, 0.7)],
      guitar: [...chord(1, 80, 0.16, [0, 4, 7]), ...chord(2, 74, 0.16, [4, 11])],
      keys: chord(0, 72, 0.5, [0, 4, 7, 11]),
    }
  }),

  rock_cx_ballad: () => assemble(byId('rock_cx_ballad'), (letter, bar) => {
    const pad = bar === 0 ? { pad: chord(0, 40, 3.7, [0, 4, 7]) } : {}
    if (letter === 'A') {
      return merge({
        drums: [...hats8(48), ...stickBack(62), N(KICK, 0, 70), N(KICK, 2, 58)],
        bass: [N(36, 0, 88, 3.4)],
        keys: chord(0, 64, 3.5, [0, 4, 7]),
      }, pad)
    }
    if (letter === 'B') {
      return merge({
        drums: [...hats8(62), ...snareBack(96), N(KICK, 0, 90), N(KICK, 2, 78)],
        bass: [N(36, 0, 94, 1.7), N(43, 2, 86, 1.5)],
        keys: [...chord(0, 70, 1.6, [0, 4, 7]), ...chord(2, 60, 1.4, [4, 7])],
        guitar: chord(0, 58, 1.8, [0, 4, 7], 3),
      }, pad)
    }
    if (letter === 'C') {
      return {
        drums: [...hats16(70), ...snareBack(108), N(KICK, 0, 104), N(KICK, 2, 92), N(KICK, 2.5, 80)],
        bass: [N(36, 0, 100, 0.9), N(40, 1.5, 82, 0.4), N(43, 2, 96, 0.7), N(36, 3.5, 84, 0.35)],
        keys: [...chord(0, 74, 0.8, [0, 4, 7]), ...chord(2, 68, 0.7, [0, 7])],
        guitar: [0, 1, 2, 3].flatMap(beat => chord(beat, beat % 2 ? 62 : 78, 0.28, [0, 4, 7], 3)),
      }
    }
    return {
      drums: [N(HAT, 0, 60), N(HAT, 2, 66), N(KICK, 0, 112), N(KICK, 2, 80), N(SNARE, 2, 114), N(CRASH, 0, 78, 1)],
      bass: [N(36, 0, 108, 1.8), N(43, 2, 96, 1.6)],
      keys: chord(0, 80, 3.4, [0, 4, 7]),
      guitar: chord(0, 96, 3.2, [0, 7], 3),
      pad: bar === 0 ? chord(0, 48, 3.6, [0, 4]) : [],
    }
  }),

  rock_cx_hard: () => assemble(byId('rock_cx_hard'), (letter, bar) => {
    const quarters = [0, 1, 2, 3].map(beat => N(KICK, beat, beat % 2 === 0 ? 116 : 100))
    const chug = (vel, step = 0.5) => {
      const notes = []
      for (let beat = 0; beat < 4; beat += step) notes.push(...chord(beat, vel - (beat % 1 ? 14 : 0), 0.12, [0, 7], 3))
      return notes
    }
    if (letter === 'A') {
      return {
        drums: [...quarters, ...snareBack(118), ...hats8(78, { openOff: true })],
        bass: [0, 1, 2, 3].map(beat => N(bar === 0 ? 36 : [36, 48, 36, 43][beat], beat, 108, 0.42)),
        guitar: chug(100),
      }
    }
    if (letter === 'B') {
      return {
        drums: [...quarters, N(KICK, 2.5, 96), ...snareBack(120), ...hats8(86, { openOff: true }), N(CRASH, 0, 90, 0.6)],
        bass: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((beat, i) => N(i % 2 ? 43 : 36, beat, 104, 0.22)),
        guitar: chug(108),
        keys: chord(0, 50, 1.5, [0, 7]),
      }
    }
    if (letter === 'C') {
      return {
        drums: [...quarters, N(KICK, 2.5, 108), N(KICK, 3.5, 90), ...snareBack(122), ...hats8(92, { openOff: true }), N(CRASH, 0, 110, 0.8)],
        bass: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((beat, i) => N([36, 36, 43, 43, 48, 43, 40, 36][i], beat, 110, 0.2)),
        guitar: chug(116, 0.5),
      }
    }
    return {
      drums: [...quarters, N(KICK, 1.5, 88), N(KICK, 3.5, 100), ...snareBack(124), N(SNARE, 1.75, 50), N(SNARE, 3.75, 54), ...hats8(96, { openOff: true }), N(CRASH, 0, 114, 0.8)],
      bass: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((beat, i) => N(i % 4 === 3 ? 43 : 36, beat, 112, 0.18)),
      guitar: chug(120),
      keys: [...chord(0, 60, 0.4, [0, 7]), ...chord(2, 54, 0.3, [0, 7])],
    }
  }, {
    fill: (letter, bpb) => {
      if (letter !== 'C' && letter !== 'D') return null
      const cut = bpb - 1
      return merge(
        { drums: [N(KICK, 0, 116), N(SNARE, 1, 118), N(OPEN, 0.5, 80, 0.2), N(OPEN, 1.5, 70, 0.15)] },
        hit(cut),
      )
    },
  }),

  rock_cx_pop: () => assemble(byId('rock_cx_pop'), (letter, bar) => {
    const mute = (vel) => [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map(beat => (
      chord(beat, beat % 1 ? vel - 18 : vel, 0.09, [0, 4, 7], 3)
    )).flat()
    if (letter === 'A') {
      return {
        drums: [...hats8(64), ...snareBack(100), N(KICK, 0, 96), N(KICK, 2, 84)],
        bass: [N(36, 0, 96, 1.5), N(43, 2, 88, 1.4)],
        guitar: mute(72),
        keys: [...chord(0, 68, 0.45, [0, 4, 7]), ...chord(1.5, 54, 0.25, [4, 7])],
      }
    }
    if (letter === 'B') {
      return {
        drums: [...hats8(70), ...snareBack(104), N(KICK, 0, 100), N(KICK, 2, 88), N(KICK, 3.5, 70)],
        bass: [N(36, 0, 100, 1.2), N(40, 1.5, 78, 0.35), N(43, 2, 92, 1.1), N(36, 3.5, 80, 0.3)],
        guitar: mute(78),
        keys: [...chord(0, 72, 0.4, [0, 4, 7]), ...chord(2, 60, 0.5, [0, 7])],
      }
    }
    if (letter === 'C') {
      return {
        drums: [...hats8(76), ...snareBack(108), N(KICK, 0, 104), N(KICK, 2, 92), N(CRASH, 0, 72, 0.5)],
        bass: [N(36, 0, 102, 0.9), N(43, 1, 84, 0.7), N(48, 2, 96, 0.8), N(43, 3, 82, 0.7)],
        guitar: [0, 1, 2, 3].flatMap(beat => chord(beat, 84, 0.38, [0, 4, 7], 3)),
        keys: chord(0, 64, 1.8, [0, 4, 7]),
      }
    }
    return {
      drums: [...hats8(80), ...snareBack(112), N(KICK, 0, 108), N(KICK, 2, 96), N(KICK, 2.5, 78)],
      bass: [N(36, 0, 104, 0.7), N(43, 1, 90, 0.5), N(40, 2, 94, 0.5), N(36, 3, 88, 0.6)],
      guitar: mute(88),
      keys: [...chord(0, 76, 0.35, [0, 4, 7]), ...chord(1.5, 62, 0.25, [4, 7]), ...chord(3, 70, 0.4, [0, 7])],
      perc: [N(TAMB, 0.5, 70), N(TAMB, 1.5, 74), N(TAMB, 2.5, 68), N(TAMB, 3.5, 76)],
    }
  }),

  rock_cx_funk: () => assemble(byId('rock_cx_funk'), (letter, _bar) => {
    const sixteenths = () => {
      const notes = []
      for (let i = 0; i < 16; i++) {
        if (i % 2 === 0) continue
        notes.push(...chord(i * 0.25, 78 - (i % 4 === 3 ? 0 : 12), 0.06, [0, 7], 3))
      }
      return notes
    }
    const ghosts = [N(SNARE, 1.25, 42), N(SNARE, 2.75, 46), N(SNARE, 3.25, 40)]
    if (letter === 'A') {
      return {
        drums: [...hats16(72), ...snareBack(108), ...ghosts, N(KICK, 0, 112), N(KICK, 1.5, 96), N(KICK, 3.5, 100)],
        bass: [N(36, 0, 108, 0.3), N(43, 0.75, 90, 0.25), N(36, 2, 100, 0.28), N(40, 2.5, 88, 0.22), N(43, 3.5, 96, 0.28)],
        guitar: sixteenths(),
      }
    }
    if (letter === 'B') {
      return {
        drums: [...hats16(80), ...snareBack(112), ...ghosts, N(SNARE, 0.75, 38), N(KICK, 0, 114), N(KICK, 1.5, 100), N(KICK, 3.5, 104)],
        bass: [N(36, 0, 110, 0.25), N(36, 0.5, 80, 0.15), N(43, 0.75, 96, 0.22), N(48, 2, 104, 0.25), N(43, 2.75, 88, 0.18), N(40, 3.5, 98, 0.28)],
        guitar: sixteenths(),
        keys: [...chord(0.5, 64, 0.18, [0, 4, 7]), ...chord(2.5, 60, 0.18, [4, 7])],
      }
    }
    if (letter === 'C') {
      return {
        drums: [...hats16(86), ...snareBack(116), ...ghosts, N(KICK, 0, 116), N(KICK, 1.5, 104), N(KICK, 2.5, 90), N(KICK, 3.5, 108)],
        bass: [N(36, 0, 112, 0.22), N(43, 0.75, 98, 0.2), N(36, 1.5, 90, 0.18), N(48, 2, 108, 0.22), N(43, 2.5, 92, 0.18), N(40, 3.5, 100, 0.25)],
        guitar: sixteenths(),
        keys: [0.5, 1.5, 2.5, 3.5].flatMap(beat => chord(beat, 70, 0.14, [0, 4, 7])),
      }
    }
    return {
      drums: [...hats16(92), ...snareBack(120), ...ghosts, N(KICK, 0, 120), N(KICK, 0.75, 80), N(KICK, 1.5, 108), N(KICK, 2.5, 96), N(KICK, 3.5, 112), N(CRASH, 0, 80, 0.4)],
      bass: [N(36, 0, 114, 0.18), N(43, 0.5, 96, 0.16), N(48, 1, 100, 0.16), N(43, 1.5, 92, 0.16), N(36, 2, 108, 0.18), N(40, 2.75, 90, 0.14), N(43, 3.5, 104, 0.24)],
      guitar: sixteenths(),
      keys: [...chord(0, 74, 0.2, [0, 4, 7]), ...chord(2.5, 66, 0.16, [0, 7])],
    }
  }),

  blues_cx_slow: () => assemble(byId('blues_cx_slow'), (letter, bar) => {
    const pianoShuffle = [
      ...chord(0, 70, 0.28, [0, 4, 10]),
      ...chord(2 / 3, 48, 0.16, [7]),
      ...chord(2, 64, 0.3, [0, 4, 7, 10]),
      ...chord(2 + 2 / 3, 46, 0.14, [4]),
    ]
    if (letter === 'C' && bar === 0) {
      return {
        drums: [N(KICK, 0, 116), N(SNARE, 0, 110), N(HAT, 0, 40)],
        bass: [N(36, 0, 108, 0.4)],
        keys: chord(0, 96, 0.45, [0, 4, 10, 7]),
        guitar: chord(0, 80, 0.3, [0, 7], 3),
      }
    }
    if (letter === 'A') {
      return {
        drums: [...tripletHats(52), ...stickBack(70), N(KICK, 0, 88)],
        bass: [N(36, 0, 96, 3.2)],
        keys: pianoShuffle,
      }
    }
    if (letter === 'B') {
      return {
        drums: [...tripletHats(64), ...stickBack(78), N(KICK, 0, 100), N(KICK, 1 + 2 / 3, 78), N(KICK, 2, 90)],
        bass: [N(36, 0, 100, 1.4), N(43, 1 + 2 / 3, 86, 0.5), N(36, 2, 94, 1.5)],
        keys: pianoShuffle,
        guitar: [...chord(3, 60, 0.35, [0, 4, 10], 3)],
      }
    }
    if (letter === 'C') {
      return {
        drums: [...tripletHats(70), ...snareBack(104), N(KICK, 0, 108), N(KICK, 1 + 2 / 3, 84), N(KICK, 2, 96)],
        bass: [N(36, 0, 104, 0.7), N(40, 1, 88, 0.55), N(43, 2, 96, 0.6), N(36, 3, 90, 0.6)],
        keys: pianoShuffle,
        guitar: [...chord(1, 72, 0.25, [0, 10], 3), ...chord(3, 76, 0.3, [0, 4, 7], 3)],
      }
    }
    return {
      drums: [...tripletHats(78), ...snareBack(112), N(SNARE, 1 + 1 / 3, 40), N(SNARE, 3 + 1 / 3, 44), N(KICK, 0, 112), N(KICK, 1 + 2 / 3, 90), N(KICK, 2, 100), N(KICK, 3 + 2 / 3, 70)],
      bass: [N(36, 0, 108, 0.55), N(40, 2 / 3, 86, 0.4), N(43, 1 + 2 / 3, 92, 0.4), N(36, 2, 100, 0.5), N(43, 3, 88, 0.45)],
      keys: pianoShuffle,
      guitar: [...chord(1, 80, 0.22, [0, 4, 10], 3), ...chord(3, 84, 0.28, [0, 7], 3)],
    }
  }, {
    fill: () => merge(
      { drums: [...tripletHats(60).filter(note => note.position < 2.9), ...snareBack(90).filter(note => note.position < 3)] },
      hit(3 + 2 / 3, [0, 4, 10]),
    ),
  }),

  blues_cx_shuffle: () => assemble(byId('blues_cx_shuffle'), (letter, bar) => {
    const kick = [N(KICK, 0, 108), N(KICK, 1 + 2 / 3, 90), N(KICK, 2, 100)]
    const chop = [...chord(1, 86, 0.16, [0, 4, 10], 3), ...chord(3, 90, 0.18, [0, 7], 3)]
    if (letter === 'A') {
      return {
        drums: [...tripletHats(66), ...snareBack(110), ...kick],
        bass: [N(36, 0, 102, 0.55), N(43, 2 / 3, 84, 0.4), N(36, 2, 96, 0.5), N(40, 3 + 2 / 3, 80, 0.25)],
        guitar: chop,
        keys: chord(0, 58, 1.2, [0, 4, 10]),
      }
    }
    if (letter === 'B') {
      return {
        drums: [...tripletHats(74), ...snareBack(114), ...kick, N(SNARE, 3 + 2 / 3, 50)],
        bass: [N(36, 0, 104, 0.4), N(43, 2 / 3, 88, 0.35), N(40, 1 + 2 / 3, 86, 0.3), N(36, 2, 98, 0.4), N(43, 3, 84, 0.4)],
        guitar: [...chop, ...chord(1 + 2 / 3, 64, 0.1, [4, 10], 3)],
        keys: [...chord(0, 64, 0.6, [0, 4, 10]), ...chord(2, 56, 0.5, [0, 7])],
      }
    }
    if (letter === 'C') {
      return {
        drums: [...tripletHats(80), ...snareBack(118), ...kick, N(KICK, 3 + 2 / 3, 72), N(CRASH, 0, 70, 0.4)],
        bass: walk(bar).map(note => ({ ...note, pitch: note.pitch === 48 ? 48 : note.pitch })),
        guitar: [...chop, ...chord(2 + 2 / 3, 70, 0.12, [0, 10], 3)],
        keys: pianoTriplets(),
      }
    }
    return {
      drums: [...tripletHats(86), ...snareBack(120), ...kick, N(SNARE, 0 + 2 / 3, 42), N(SNARE, 2 + 2 / 3, 48)],
      bass: [N(36, 0, 108, 0.4), N(40, 1, 90, 0.4), N(43, 2, 100, 0.4), N(46, 3, 92, 0.45)],
      guitar: [...chop, ...chord(0.0, 60, 0.12, [0, 7], 3), ...chord(2, 64, 0.12, [0, 4], 3)],
      keys: pianoTriplets(),
    }
  }),

  blues_cx_fast: () => assemble(byId('blues_cx_fast'), (letter, bar) => {
    const boogie = [36, 36, 43, 43, 36, 36, 43, 40]
    const beats = [0, 2 / 3, 1, 1 + 2 / 3, 2, 2 + 2 / 3, 3, 3 + 2 / 3]
    const bass = beats.map((beat, i) => N(boogie[i], beat, i % 2 ? 90 : 108, 0.22))
    const guitar = [0, 1, 2, 3].flatMap(beat => chord(beat, 96, 0.16, beat % 2 ? [7] : [0, 7], 3))
    if (letter === 'A') {
      return {
        drums: [...swingHats(80), ...snareBack(114), N(KICK, 0, 112), N(KICK, 2, 104)],
        bass, guitar,
      }
    }
    if (letter === 'B') {
      return {
        drums: [...swingHats(88), ...snareBack(118), N(KICK, 0, 116), N(KICK, 2, 108), N(KICK, 3 + 2 / 3, 70)],
        bass, guitar,
        keys: chord(0, 60, 0.4, [0, 4, 10]),
      }
    }
    if (letter === 'C') {
      return {
        drums: [...swingHats(94), ...snareBack(122), N(KICK, 0, 118), N(KICK, 1 + 2 / 3, 80), N(KICK, 2, 110), N(CRASH, 0, 84, 0.4)],
        bass: beats.map((beat, i) => N([36, 40, 43, 36, 48, 43, 40, 36][i], beat, 108, 0.18)),
        guitar: beats.filter((_, i) => i % 2 === 0).flatMap(beat => chord(beat, 104, 0.14, [0, 7], 3)),
      }
    }
    return {
      drums: [...swingHats(100), ...snareBack(124), N(KICK, 0, 120), N(KICK, 2, 112), N(SNARE, 3 + 2 / 3, 90), N(CRASH, 0, 90, 0.35)],
      bass, guitar,
      keys: [...chord(2, 70, 0.3, [0, 4, 10]), ...chord(3 + 2 / 3, 64, 0.2, [7, 10])],
    }
  }),

  blues_cx_soul: () => assemble(byId('blues_cx_soul'), (letter, _bar) => {
    const chuck = [0.5, 1.5, 2.5, 3.5].flatMap(beat => chord(beat, 82, 0.1, [0, 4, 10], 3))
    if (letter === 'A') {
      return {
        drums: [...hats16(64), ...snareBack(106), N(KICK, 0, 104), N(KICK, 2.5, 92)],
        bass: [N(36, 0, 104, 0.7), N(43, 1.5, 88, 0.35), N(36, 2.5, 96, 0.4)],
        guitar: chuck,
        keys: [...chord(0, 66, 0.7, [0, 4, 10]), ...chord(2, 58, 0.6, [0, 7])],
      }
    }
    if (letter === 'B') {
      return {
        drums: [...hats16(72), ...snareBack(110), N(KICK, 0, 108), N(KICK, 2, 80), N(KICK, 2.5, 96)],
        bass: [N(36, 0, 106, 0.45), N(40, 1, 84, 0.3), N(43, 1.5, 92, 0.3), N(36, 2.5, 98, 0.4), N(46, 3.5, 86, 0.28)],
        guitar: chuck,
        keys: [...chord(0, 70, 0.4, [0, 4, 10]), ...chord(1.5, 56, 0.25, [4, 10]), ...chord(3, 64, 0.4, [0, 7])],
      }
    }
    if (letter === 'C') {
      return {
        drums: [...hats16(80), ...snareBack(114), N(KICK, 0, 112), N(KICK, 1.5, 78), N(KICK, 2.5, 100), N(CRASH, 0, 64, 0.35)],
        bass: [N(36, 0, 110, 0.35), N(43, 0.75, 90, 0.25), N(48, 2, 100, 0.3), N(46, 2.75, 88, 0.22), N(36, 3.5, 94, 0.28)],
        guitar: [...chuck, ...chord(0, 70, 0.2, [0, 7], 3)],
        keys: [0, 1.5, 2.5].flatMap(beat => chord(beat, 72, 0.28, [0, 4, 10])),
      }
    }
    return {
      drums: [...hats16(86), ...snareBack(118), N(KICK, 0, 116), N(KICK, 2, 88), N(KICK, 2.5, 104), N(KICK, 3.75, 76), N(SNARE, 3.75, 60)],
      bass: [N(36, 0, 112, 0.3), N(40, 1, 92, 0.25), N(43, 1.75, 96, 0.22), N(48, 2.5, 100, 0.25), N(46, 3.25, 90, 0.2)],
      guitar: chuck,
      keys: [...chord(0, 78, 0.35, [0, 4, 10]), ...chord(2, 68, 0.4, [0, 10, 7])],
    }
  }),

  latin_cx_bossa: () => assemble(byId('latin_cx_bossa'), (letter, bar) => {
    const clave = bar % 2 === 0
      ? [N(STICK, 0, 78), N(STICK, 1.5, 70), N(STICK, 3, 84)]
      : [N(STICK, 1, 80), N(STICK, 2.5, 86)]
    const guitarAt = bar % 2 === 0 ? [0, 1.5, 3] : [1, 2.5]
    const pianoAt = bar % 2 === 0 ? [0.5, 2.5] : [0.5, 3.5]
    const vel = letter === 'A' ? 70 : letter === 'B' ? 78 : letter === 'C' ? 86 : 92
    return {
      drums: [...clave, ...hats8(letter === 'A' ? 40 : 52)],
      perc: [0.5, 1.5, 2.5, 3.5].map(beat => N(CABASA, beat, 48 + (letter === 'D' ? 16 : 0), 0.05)),
      bass: [N(36, 0, vel + 16, 0.55), N(43, 1.5, vel, 0.35), N(36, 2, vel + 8, 0.4), N(40, 3.5, vel, 0.3)],
      guitar: guitarAt.flatMap(beat => chord(beat, vel, 0.18, [0, 4, 7, 11], 4)),
      keys: pianoAt.flatMap(beat => chord(beat, vel - 12, 0.22, [0, 4, 11])),
    }
  }),

  latin_cx_samba: () => assemble(byId('latin_cx_samba'), (letter, _bar) => {
    const surdo = [N(KICK, 0, 90), N(KICK, 1, 114), N(KICK, 1.5, 72), N(KICK, 2, 96), N(KICK, 3, 100)]
    const partido = [N(STICK, 0.75, 80), N(STICK, 1.75, 70), N(STICK, 2.5, 88), N(STICK, 3.5, 76)]
    const energy = letter === 'A' ? 0 : letter === 'B' ? 8 : letter === 'C' ? 14 : 20
    return {
      drums: [...surdo.map(note => ({ ...note, velocity: note.velocity + energy })), ...partido, ...(letter === 'A' ? hats8(50) : hats16(58 + energy))],
      perc: [0.25, 0.75, 1.25, 1.75, 2.25, 2.75, 3.25, 3.75].map(beat => N(TAMB, beat, 40 + energy, 0.04)),
      bass: [N(36, 0, 100 + energy, 0.4), N(43, 1.5, 90, 0.3), N(36, 2, 96, 0.35), N(43, 3.5, 84, 0.25)],
      guitar: [0.5, 1.5, 2.5, 3.5].flatMap(beat => chord(beat, 74 + energy, 0.12, [0, 4, 7], 4)),
      keys: letter === 'A' ? [] : [0, 2].flatMap(beat => chord(beat, 60 + energy, 0.35, [0, 4, 7])),
    }
  }),

  latin_cx_chacha: () => assemble(byId('latin_cx_chacha'), (letter, _bar) => {
    const energy = letter === 'A' ? 0 : letter === 'B' ? 6 : letter === 'C' ? 12 : 18
    return {
      drums: [
        N(KICK, 0, 100 + energy), N(KICK, 2, 92 + energy),
        N(SNARE, 1, 104 + energy), N(STICK, 1.5, 96 + energy),
        ...hats8(56 + energy),
      ],
      perc: [0, 1, 1.5, 2, 3].map(beat => N(COWBELL, beat, (beat === 1.5 ? 100 : 78) + energy, 0.08)),
      bass: [N(36, 0, 106, 0.35), N(36, 1, 90, 0.18), N(43, 1.5, 100, 0.32), N(36, 2, 102, 0.4), N(43, 3.5, 92, 0.28)],
      guitar: [0.5, 1.5, 2.5, 3.5].flatMap(beat => chord(beat, 80 + energy, 0.14, [0, 4, 7], 4)),
      keys: [...chord(0, 68 + energy, 0.4, [0, 4, 7]), ...chord(2, 62 + energy, 0.35, [0, 7]), ...(letter === 'D' ? chord(3, 74, 0.3, [0, 4]) : [])],
    }
  }),

  country_cx_train: () => assemble(byId('country_cx_train'), (letter, bar) => {
    const snare = []
    for (let i = 0; i < 16; i++) {
      const accent = i % 4 === 0 ? 102 : i % 2 === 0 ? 78 : 46
      snare.push(N(SNARE, i * 0.25, accent, 0.04))
    }
    const chick = [...chord(1, 90, 0.12, [0, 7], 4), ...chord(3, 94, 0.12, [0, 7], 4)]
    const pick = letter === 'C' || letter === 'D'
      ? [0.25, 0.75, 1.25, 1.75, 2.25, 2.75, 3.25, 3.75].flatMap(beat => chord(beat, 52, 0.05, [4], 5))
      : []
    return {
      drums: [...snare, N(KICK, 0, 108), N(KICK, 2, 96), ...(letter === 'D' ? [N(KICK, 3.5, 70)] : [])],
      bass: [N(36, 0, 104, 1.6), N(43, 2, 96, 1.5)],
      guitar: [...chick, ...pick],
      keys: letter === 'A' ? [] : chord(0, 48, 0.6, [0, 4, 7]),
    }
  }),

  country_cx_finger: () => assemble(byId('country_cx_finger'), (letter, _bar) => {
    const travis = [
      ...chord(0.5, 72, 0.4, [4], 4),
      ...chord(1.5, 64, 0.35, [0], 4),
      ...chord(2.5, 76, 0.4, [7], 4),
      ...chord(3.5, 60, 0.3, [4], 4),
    ]
    const drums = [N(KICK, 0, letter === 'A' ? 48 : 70)]
    if (letter === 'B' || letter === 'C' || letter === 'D') drums.push(...hats8(letter === 'B' ? 40 : 55))
    if (letter === 'C' || letter === 'D') drums.push(...stickBack(letter === 'D' ? 78 : 60))
    if (letter === 'D') drums.push(N(SNARE, 3, 70))
    return {
      drums,
      bass: [N(36, 0, 90, 1.45), N(43, 2, 82, 1.4)],
      guitar: [...travis, ...(letter === 'D' ? chord(1, 80, 0.25, [0, 4, 7], 4) : [])],
      keys: letter === 'D' ? chord(0, 50, 2.2, [0, 4, 7]) : [],
    }
  }),

  country_cx_shuffle: () => assemble(byId('country_cx_shuffle'), (letter, _bar) => {
    const chop = [...chord(1, 92, 0.16, [0, 4, 7], 4), ...chord(3, 96, 0.18, [0, 7], 4)]
    const extra = letter === 'C' || letter === 'D'
      ? [...chord(1 + 2 / 3, 60, 0.1, [4], 4), ...chord(3 + 2 / 3, 64, 0.1, [7], 4)]
      : []
    return {
      drums: [
        N(KICK, 0, 104), N(KICK, 2, 96),
        ...stickBack(88),
        N(HAT, 1, 60), N(HAT, 3, 64),
        ...(letter === 'D' ? [N(RIDE, 0, 70, 0.2), N(RIDE, 2, 66, 0.16), N(KICK, 1 + 2 / 3, 60)] : []),
      ],
      bass: letter === 'A'
        ? twoFeel(100)
        : [N(36, 0, 102, 0.7), N(43, 1 + 2 / 3, 86, 0.4), N(36, 2, 96, 0.6), N(40, 3 + 2 / 3, 80, 0.25)],
      guitar: [...chop, ...extra],
    }
  }),

  country_cx_waltz: () => assemble(byId('country_cx_waltz'), (letter, _bar) => {
    const guitar = [...chord(1, 84, 0.22, [0, 4, 7], 4), ...chord(2, 78, 0.2, [0, 7], 4)]
    if (letter === 'A') {
      return {
        drums: [N(KICK, 0, 80), N(HAT, 1, 58), N(HAT, 2, 54)],
        bass: [N(36, 0, 96, 2.3)],
        guitar,
      }
    }
    if (letter === 'B') {
      return {
        drums: [N(KICK, 0, 90), N(HAT, 1, 64), N(HAT, 2, 60)],
        bass: [N(36, 0, 100, 1.6), N(43, 2, 86, 0.7)],
        guitar,
        keys: chord(0, 52, 1.8, [0, 4, 7]),
      }
    }
    if (letter === 'C') {
      return {
        drums: [N(KICK, 0, 98), N(STICK, 1, 70), N(HAT, 2, 66)],
        bass: [N(36, 0, 102, 0.8), N(40, 1, 84, 0.6), N(43, 2, 90, 0.7)],
        guitar: [...guitar, ...chord(0, 60, 0.2, [0], 3)],
      }
    }
    return {
      drums: [N(KICK, 0, 104), N(SNARE, 2, 88), N(HAT, 1, 70), N(RIDE, 0, 64, 0.2)],
      bass: [N(36, 0, 106, 0.7), N(43, 1, 90, 0.55), N(48, 2, 94, 0.6)],
      guitar,
      keys: chord(0, 64, 1.2, [0, 4, 7]),
    }
  }),
}

function pianoTriplets() {
  return [
    ...chord(0, 68, 0.22, [0, 4, 10]),
    ...chord(2 / 3, 46, 0.12, [7]),
    ...chord(4 / 3, 50, 0.12, [4]),
    ...chord(2, 64, 0.22, [0, 10, 7]),
    ...chord(2 + 2 / 3, 48, 0.12, [4]),
  ]
}

export function buildConsolidatedStyles() {
  return RHYTHM_STYLES.map(meta => {
    const build = BUILDERS[meta.id]
    if (!build) throw new Error(`No pattern for ${meta.id}`)
    return { meta, style: build() }
  })
}
