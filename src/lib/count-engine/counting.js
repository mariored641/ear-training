/**
 * counting.mjs — a groove that follows the way the bar is COUNTED.
 * 11 as 3+3+3+2 and 11 as 4+4+3 are two different bars here, and 10 as 2+3 | 2+3
 * (five, twice) is not 10 as 3+3+3+1 (a waltz with a stumble).
 *
 *   countGroove({ count: '3+3+3+1', feel: 'waltz' })  -> { bars: [A, B], ... }  feels: COUNT_FEELS
 *   countFill(result)                                 -> bar B with a fill that keeps the count
 *   countings(11)                                     -> ways to count 11, with their character
 *
 * Rules marked (data) were measured in the corpus, rules marked (taste) are musical
 * convention chosen here. See RULES.md.
 */

const sum = list => list.reduce((a, b) => a + b, 0)
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])

// ─── The count ────────────────────────────────────────────────────────────────

const IN_THREES = new Set(['slowblues', 'afro', 'waltz'])

/**
 * How to count a bare number when nobody said how. (taste) Fours with the rest in threes:
 * 7 = 4+3, 10 = 4+3+3, 11 = 4+4+3. Styles that walk in threes fill with threes: 11 = 3+3+3+2.
 */
export function defaultCount(n, feel) {
  if (!Number.isInteger(n) || n < 1) throw new Error(`cannot count ${n}`)
  if (n <= 4) return [n]
  if (n === 5) return [3, 2]
  if (IN_THREES.has(feel)) return [...Array(Math.floor(n / 3)).fill(3), ...(n % 3 ? [n % 3] : [])]
  const threes = (4 - (n % 4)) % 4
  return [...Array((n - 3 * threes) / 4).fill(4), ...Array(threes).fill(3)]
}

/** What the user typed: 11, '11/8', '4+4+3', '4+4+3/8', '2+3 | 2+3'. -> { count, denom } */
function readMeter(input, feel, denom) {
  if (Array.isArray(input)) return { count: input, denom }
  const [text, below] = String(input).split('/')
  const bare = /^\s*\d+\s*$/.test(text)
  return { count: bare ? defaultCount(Number(text), feel) : text, denom: below ? Number(below) : denom }
}

/** '3+3+3+2', '2+3 | 2+3' (phrases), or an array. A repeated half is found by itself. */
export function parseCount(count) {
  const phrases = Array.isArray(count) ? [count.map(Number)] : String(count).split('|').map(p => p.split('+').map(s => Number(s.trim())))
  const groups = phrases.flat()
  if (!groups.length || groups.some(g => !Number.isInteger(g) || g < 1 || g > 9)) throw new Error(`cannot read the count "${count}"`)
  if (phrases.length > 1) return { groups, phrases }
  for (let len = 1; len <= groups.length / 2; len++) {
    if (groups.length % len || len === 1) continue
    const first = groups.slice(0, len)
    const all = Array.from({ length: groups.length / len }, (_, i) => groups.slice(i * len, (i + 1) * len))
    if (all.every(p => same(p, first))) return { groups, phrases: all }
  }
  return { groups, phrases }
}

/** Weight of every unit: 3 bar, 2 phrase, 1 group, 0 inside a group. */
export function accents({ groups, phrases }) {
  const w = groups.flatMap(g => [1, ...Array(g - 1).fill(0)])
  let at = 0
  for (const p of phrases) { w[at] = 2; at += sum(p) }
  w[0] = 3
  return w
}

export function character({ groups, phrases }) {
  const n = sum(groups)
  const threes = 3 * groups.filter(g => g === 3).length
  const evens = sum(groups.filter(g => g % 2 === 0))
  if (groups.every(g => g === groups[0])) return 'even'
  if (phrases.length > 1 && phrases.every(p => same(p, phrases[0]))) return `${sum(phrases[0])} x${phrases.length}`
  if (threes / n >= 0.6 && groups[0] === 3 && groups.at(-1) < 3) return 'broken waltz'
  if (evens / n >= 0.6 && groups.filter(g => g % 2).length === 1) return 'broken march'
  return 'limping'
}

/** Ways to count n with groups of 2, 3 and 4 (and one leftover 1 after threes). */
export function countings(n) {
  const out = []
  const walk = (left, groups) => {
    if (!left) return out.push(groups)
    for (const g of [4, 3, 2]) if (g <= left) walk(left - g, [...groups, g])
  }
  walk(n, [])
  if (n % 3 === 1 && n > 4) out.push([...Array((n - 1) / 3).fill(3), 1])
  // fours meet a two only as the tail of 4+4+2; elsewhere the ear splits the four
  return out.filter(g => !(g.includes(4) && g.includes(2)) || (g.at(-1) === 2 && g.slice(0, -1).every(x => x === 4)))
    .map(groups => ({ count: groups.join('+'), character: character(parseCount(groups)), changes: groups.filter((g, i) => i && g !== groups[i - 1]).length }))
    .sort((a, b) => a.changes - b.changes)
}

// ─── Timelines (the clave / bell line) ────────────────────────────────────────

/**
 * Bossa rim, two bars. Bar A opens every group; a four also gets its last unit, and a
 * start that would touch the previous hit moves two units on. (data) This one rule gives
 * iReal's 4/4 (0 3 6), 7/8 (0 3 6) and 5/4 as 4+4+2 (0 3 6 8).
 * Bar B answers off the count: every third unit from 2, never on a group start.
 */
export function clave(groups) {
  const n = sum(groups)
  const starts = groups.map((_, i) => sum(groups.slice(0, i)))
  const a = []
  groups.forEach((g, i) => {
    let at = starts[i]
    if (a.length && at - a.at(-1) < 2) at += 2
    if (at >= starts[i] + g && g > 1) return
    if (at < n) a.push(at)
    if (at === starts[i] && g >= 4 && at + 3 < n - 1) a.push(at + 3)
  })
  const b = []
  for (let at = 2; at <= n - 2; at += 3) {
    if (starts.includes(at)) at++
    if (at <= n - 1) b.push(at)
  }
  return [a, b]
}

/**
 * African bell: 7 strokes spread as evenly as possible over 12, (data) BIAB plays
 * x.x.xx.x.x.x. For any n: the same density, turned so that it lands on the start of the
 * last group and leads back to one, and floats over the groups in between, as that bell does.
 */
export function bell(groups) {
  const n = sum(groups)
  const k = Math.max(2, Math.round((n * 7) / 12))
  const starts = groups.map((_, i) => sum(groups.slice(0, i)))
  const middle = new Set(starts.slice(1, -1))
  let best = null
  for (let turn = 0; turn < n; turn++) {
    const hits = Array.from({ length: k }, (_, i) => (Math.floor((i * n) / k) + turn) % n).sort((x, y) => x - y)
    if (hits[0] !== 0) continue
    const score = (hits.includes(starts.at(-1)) ? 2 : 0) + (hits.includes(n - 1) ? 1 : 0) - 0.4 * hits.filter(h => middle.has(h)).length
    if (!best || score > best.score) best = { hits, score }
  }
  return best.hits
}

// ─── Feels ────────────────────────────────────────────────────────────────────

const FEELS = {
  /** Shaker states the units, kick walks on the groups, rim floats above them. */
  bossa({ groups, starts, weight, n }, add) {
    const [a, b] = clave(groups)
    for (const bar of [0, 1]) {
      weight.forEach((w, u) => add(bar, 'shaker', u, w ? 0.75 : u % 2 ? 0.4 : 0.5))
      for (const u of bar ? b : a) add(bar, 'rim', u, 0.9)
      groups.forEach((g, i) => {
        add(bar, 'kick', starts[i], i ? 0.7 : 0.9) // (data) bossa: start of the group…
        if (g >= 4 || (g === 3 && i === groups.length - 1)) add(bar, 'kick', starts[i] + g - 1, 0.5) // …and the unit that leads to the next
        if (g >= 3) add(bar, 'hatPedal', starts[i] + 2, 0.5)
        else if (g === 2) add(bar, 'hatPedal', starts[i] + 1, 0.5)
        else { add(bar, 'congaSlap', starts[i], 1); add(bar, 'snare', starts[i], 0.7) } // (taste) the extra count
      })
      add(bar, 'congaLo', n - 2, 0.6)
      add(bar, 'congaLo', n - 1, bar ? 0.75 : 0.5)
      if (bar) add(bar, 'congaHi', starts[groups.length >> 1] + 1, 0.55)
    }
  },
  /** Bell on top, open congas closing the long groups, slap on their inside. */
  afro({ groups, starts, weight }, add) {
    const line = bell(groups)
    const long = Math.max(...groups)
    for (const bar of [0, 1]) {
      for (const u of line) add(bar, 'cowbell', u, weight[u] ? 0.9 : 0.65)
      weight.forEach((w, u) => { if (!w) add(bar, 'shaker', u, 0.35) })
      groups.forEach((g, i) => {
        const s = starts[i]
        add(bar, 'hatPedal', s, 0.55)
        if (i % 2 === 0 || g !== long) add(bar, 'kick', s, i ? 0.7 : 1)
        else add(bar, 'tomL', s, 0.7)
        if (g === 1) return add(bar, 'congaSlap', s, 0.9)
        // (data) the low conga plays the last two units of the figure, never its start
        if (g >= 3 && (i % 2 || g > 3 || i === groups.length - 1)) { add(bar, 'congaLo', s + g - 2, 0.75); add(bar, 'congaLo', s + g - 1, 0.85) }
        else if (g >= 3) { add(bar, 'congaSlap', s + 1, 0.7); add(bar, 'congaHi', s + 2, 0.6) }
        else add(bar, 'congaHi', s + 1, bar ? 0.75 : 0.6)
      })
      if (bar) add(bar, 'rim', starts.at(-1), 0.9)
    }
  },
  /** Boom-chick-chick. A group of 2 loses a chick; a group of 1 is the stumble. */
  waltz({ groups, starts, weight, phrases }, add) {
    for (const bar of [0, 1]) {
      groups.forEach((g, i) => {
        const s = starts[i]
        if (g === 1) { // (taste) the extra count: everything stops on one short hit
          add(bar, 'snare', s, 0.95); add(bar, 'hatOpen', s, 0.8)
          return
        }
        add(bar, 'kick', s, weight[s] > 1 ? 1 : 0.65)
        add(bar, 'ride', s, weight[s] > 1 ? 0.95 : 0.7)
        for (let u = 1; u < g; u++) {
          add(bar, 'ride', s + u, 0.45)
          add(bar, 'hatPedal', s + u, 0.6)
          if (u === g - 1) add(bar, 'rim', s + u, 0.75) // (data) jazz waltz: rim on the last beat
          else add(bar, 'snare', s + u, 0.3)
        }
      })
      if (bar && phrases.length === 1 && groups[0] > 2) add(bar, 'kick', groups[0] - 1, 0.5)
    }
  },
  /** (taste) Dance in 2s and 3s: short groups are kicks, the long one takes the backbeat. */
  limping({ groups, starts, weight }, add) {
    const long = Math.max(...groups)
    const mixed = groups.some(g => g !== long)
    for (const bar of [0, 1]) {
      let lastLong = false
      weight.forEach((w, u) => add(bar, 'hat', u, w ? 0.8 : 0.5))
      groups.forEach((g, i) => {
        const s = starts[i]
        const snare = i > 0 && g > 1 && (mixed ? g === long && !lastLong : i % 2 === 1)
        lastLong = snare
        add(bar, snare ? 'snare' : 'kick', s, i ? 0.9 : 1)
        if (g === 1) add(bar, 'hatOpen', s, 0.9)
        if (g >= 3 && !snare) add(bar, g === 4 ? 'snare' : 'kick', s + 2, g === 4 ? 0.85 : 0.6)
        if (g >= 3 && snare) add(bar, 'kick', s + g - 1, 0.65)
        if (g === 2 && bar) add(bar, 'snare', s + 1, 0.3)
      })
    }
  },
  /** Kick and backbeat take turns on the groups; a 3 or a 4 that opens on a kick answers itself. */
  rock({ groups, starts, phrases, n }, add) {
    const phraseStarts = new Set(phrases.map((_, i) => phrases.slice(0, i).flat().length))
    for (const bar of [0, 1]) {
      let kickNext = true
      let fours = 0
      groups.forEach((g, i) => {
        const s = starts[i]
        if (phraseStarts.has(i)) kickNext = true
        if (g === 1) { // the extra count
          add(bar, 'snare', s, 1); add(bar, 'hatOpen', s, 0.9); add(bar, 'kick', s, 0.7)
          return
        }
        for (let u = 0; u < g; u++) add(bar, 'hat', s + u, u ? 0.55 : 0.9)
        if (g >= 4) {
          add(bar, 'kick', s, fours ? 0.9 : 1); add(bar, 'snare', s + 2, 1)
          add(bar, 'kick', s + (fours % 2 ? 1 : 3), 0.75) // (data) rock kicks on the "and" around the backbeat
          fours++
          kickNext = true
        } else if (kickNext) {
          add(bar, 'kick', s, i ? 0.9 : 1)
          if (g === 3) add(bar, 'snare', s + 2, 0.95)
          else kickNext = false
          if (g === 2 && bar) add(bar, 'kick', s + 1.5, 0.5)
        } else {
          add(bar, 'snare', s, 1)
          if (g === 3) add(bar, 'kick', s + 2, 0.75) // the stretched backbeat leads on with a kick
          else if (bar) add(bar, 'snare', s + 1.5, 0.25)
          kickNext = true
        }
      })
      if (bar && groups.at(-1) > 1) add(bar, 'hatOpen', n - 1, 0.7)
    }
  },
  /**
   * Every unit is a swung beat. (data) BIAB 5/4 swing: ride skip on the second beat of a
   * group, stick on the last beat of a group, kick on its start. In 4/4 that is the stick on 4.
   */
  jazz({ groups, starts, weight }, add) {
    for (const bar of [0, 1]) {
      groups.forEach((g, i) => {
        const s = starts[i]
        if (g === 1) { add(bar, 'snare', s, 0.8); add(bar, 'kick', s, 0.8); add(bar, 'hatOpen', s, 0.5); return }
        add(bar, 'kick', s, weight[s] > 1 ? 0.75 : 0.5)
        for (let u = 0; u < g; u++) {
          add(bar, 'ride', s + u, u ? 0.7 : 0.95)
          if (u % 2 === 1) { add(bar, 'ride', s + u + SKIP, 0.55); add(bar, 'hatPedal', s + u, 0.9) }
        }
        if (g > 2 || i % 2) add(bar, 'rim', s + g - 1, 0.7)
        if (g === 3) add(bar, bar ? 'snare' : 'kick', s + 1 + SKIP, 0.4)
        if (g === 4) add(bar, 'snare', s + (bar ? 1 : 2) + SKIP, 0.38)
        if (g === 2 && bar) add(bar, 'snare', s + SKIP, 0.35)
      })
    }
  },
  /**
   * Boom-chick. (data) kick opens, snare on the chicks; the country waltz chicks twice.
   * The snare keeps a soft train of sixteenths under it.
   */
  country({ groups, starts, weight, n }, add) {
    for (const bar of [0, 1]) {
      groups.forEach((g, i) => {
        const s = starts[i]
        if (g === 1) { add(bar, 'kick', s, 0.9); add(bar, 'rim', s, 1); return }
        for (let u = 0; u < g; u++) {
          const chick = g === 3 ? u > 0 : u % 2 === 1
          if (!chick) add(bar, 'kick', s + u, u ? 0.75 : weight[s] > 1 ? 1 : 0.85)
          add(bar, 'snare', s + u, chick ? (g === 3 && u === 1 ? 0.75 : 0.9) : 0.33)
          add(bar, 'snare', s + u + 0.5, chick && bar && s + u === n - 1 ? 0.7 : 0.33)
          if (chick) add(bar, 'hatPedal', s + u, 0.9)
        }
      })
    }
  },
  /** Shuffle, every unit a beat. (data) kick on the beats with its pickup, backbeat on the second beat. */
  blues({ groups, starts, weight, n }, add) {
    for (const bar of [0, 1]) {
      groups.forEach((g, i) => {
        const s = starts[i]
        if (g === 1) { add(bar, 'snare', s, 1); add(bar, 'kick', s, 0.8); add(bar, 'hatOpen', s, 0.8); return }
        for (let u = 0; u < g; u++) {
          const back = u % 2 === 1
          add(bar, 'hat', s + u, u ? 0.75 : 0.95); add(bar, 'hat', s + u + SKIP, 0.55)
          add(bar, back ? 'snare' : 'kick', s + u, back ? 1 : u ? 0.7 : weight[s] > 1 ? 1 : 0.9)
          if (back && s + u < n - 1) add(bar, 'kick', s + u + SKIP, 0.65)
          if (g === 3 && u === 2) add(bar, 'snare', s + u + SKIP, bar ? 0.6 : 0.35) // the odd beat leans into the next group
        }
      })
    }
  },
  /** Slow 12/8 blues counted in its small notes: a 3 is a whole beat, a 2 is a beat cut short. */
  slowblues({ groups, starts }, add) {
    for (const bar of [0, 1]) {
      groups.forEach((g, i) => {
        const s = starts[i]
        const back = i % 2 === 1
        if (g === 1) { add(bar, 'snare', s, 0.9); add(bar, 'kick', s, 0.9); add(bar, 'hatOpen', s, 0.6); return }
        for (let u = 0; u < g; u++) add(bar, 'ride', s + u, u ? 0.5 : 0.9)
        add(bar, back ? 'snare' : 'kick', s, 1)
        // (data) the last small note of the backbeat kicks into the next beat
        if (back) add(bar, 'kick', s + g - 1, 0.7)
        else if (g >= 3) add(bar, bar ? 'snare' : 'kick', s + g - 1, bar ? 0.3 : 0.6)
      })
    }
  },
}
/** Slots per counted unit: rock and country need sixteenths, jazz and shuffle triplets. */
const SUB = { rock: 2, country: 2, jazz: 3, blues: 3 }
const SKIP = 2 / 3
export const COUNT_FEELS = Object.keys(FEELS)

// ─── Ghost notes and double kicks ─────────────────────────────────────────────

/** (data) share of ghosts by distance in slots from the nearest backbeat. Most come right after it. */
const GHOST_AT = {
  straight: { '-3': 0.08, '-2': 0.05, '-1': 0.08, 1: 0.16, 2: 0.15, 3: 0.21 },
  triplet: { '-3': 0.12, '-2': 0.03, '-1': 0.04, 1: 0.23, 2: 0.08, 3: 0.05 },
}

/**
 * Fills the holes of a bar without hiding its count.
 * Double kick: a short, softer stroke right before a kick that opens a group. (data)
 * Ghost: a quiet snare where nothing else plays, never on a group start, mostly after a backbeat. (data)
 * A group of 1 stays empty, so the stumble is still heard.
 */
function ornament(bar, index, { ghosts, doubles }) {
  const { size, sub, pulses } = bar
  const starts = new Set(pulses.map(p => p.start))
  const at = (inst, min) => new Set(bar.hits.filter(h => h.inst === inst && h.v >= min).map(h => h.slot))
  const back = new Set([...at('snare', 0.7), ...at('rim', 0.7)]) // jazz answers on the stick
  const groupOf = slot => pulses.findLast(p => p.start <= slot)
  const stumble = slot => groupOf(slot).len === sub
  const free = slot => !stumble(slot) && !starts.has(slot)
  const kicks = at('kick', 0)

  // the second bar answers with more
  const targets = pulses
    .filter(p => p.len > sub && at('kick', 0.5).has(p.start))
    .map(p => ({ slot: p.start, room: groupOf((p.start + size - 1) % size).len + (p.start === 0 ? (index ? 9 : -9) : 0) }))
    .filter(t => { const s = (t.slot + size - 1) % size; return free(s) && !back.has(s) && !kicks.has(s) })
    .sort((a, b) => b.room - a.room || (index ? b.slot - a.slot : a.slot - b.slot))
  const strokes = doubles ? Math.max(1, Math.round(doubles * targets.length * (index ? 1 : 0.6))) : 0
  for (const t of targets.slice(0, strokes)) {
    const s = (t.slot + size - 1) % size
    bar.hits.push({ inst: 'kick', slot: s, v: 0.68 })
    kicks.add(s)
    const first = s - 1 // at full strength the way back to one is a run of three
    if (doubles >= 0.9 && index && t.slot === 0 && sub === 2 && free(first) && !back.has(first) && !kicks.has(first)) {
      bar.hits.push({ inst: 'kick', slot: first, v: 0.55 })
      kicks.add(first)
    }
  }

  if (!ghosts || !back.size) return
  const taken = new Set([...at('snare', 0), ...at('rim', 0), ...kicks])
  const table = GHOST_AT[sub === 3 ? 'triplet' : 'straight']
  const each = ghosts * (index ? 2 : 1.2)
  for (const p of pulses) {
    const spots = []
    for (let slot = p.start; slot < p.start + p.len; slot++) {
      if (!free(slot) || taken.has(slot)) continue
      const d = [...back].map(q => ((slot - q + size + (size >> 1)) % size) - (size >> 1)).sort((a, b) => Math.abs(a) - Math.abs(b))[0]
      const weight = (table[d] ?? 0.02) * (slot % sub ? 1.5 : 1)
      spots.push({ slot, weight, v: d === 1 ? 0.34 : 0.42 })
    }
    spots.sort((a, b) => b.weight - a.weight)
    // a long group has room for more than a short one
    for (const g of spots.slice(0, Math.round((each * p.len) / (3 * sub)))) bar.hits.push({ inst: 'snare', slot: g.slot, v: g.v, ghost: true })
  }
}

/** `count`: a number (11), a meter ('11/8') or a way to count it ('4+4+3', '2+3 | 2+3'). `ghosts` and `doubles` run from 0 (off) to 1 (busy). */
export function countGroove({ count, denom = 8, feel = 'bossa', ghosts = 0, doubles = 0 }) {
  if (!FEELS[feel]) throw new Error(`unknown feel ${feel}`)
  const read = readMeter(count, feel, denom)
  const meter = parseCount(read.count)
  denom = read.denom
  const { groups, phrases } = meter
  const n = sum(groups)
  const starts = groups.map((_, i) => sum(groups.slice(0, i)))
  const hits = [new Map(), new Map()]
  const sub = SUB[feel] ?? 1
  const add = (bar, inst, unit, v) => {
    const slot = Math.round(unit * sub)
    if (slot < 0 || slot >= n * sub) return
    const key = `${inst}|${slot}`
    if ((hits[bar].get(key)?.v ?? 0) < v) hits[bar].set(key, { inst, slot, v })
  }
  FEELS[feel]({ groups, phrases, starts, weight: accents(meter), n }, add)
  const pulses = groups.map((len, i) => ({ start: starts[i] * sub, len: len * sub, beat: i ? 1 : 0 }))
  const bars = hits.map(m => ({ size: n * sub, sub, groups, denom, pulses, spb: sub === 3 ? 3 : 4, hits: [...m.values()] }))
  if (ghosts || doubles) bars.forEach((bar, i) => ornament(bar, i, { ghosts, doubles }))
  return { feel, groups, phrases, denom, character: character(meter), bars }
}

const FILL_VOICES = { bossa: ['timbHi', 'timbLo', 'congaLo'], afro: ['timbHi', 'timbLo', 'congaLo'], country: ['snare', 'snare', 'tomF'] }

/** Fill over the last groups. It spells the count: accent on each group start, then down the drums. */
export function countFill(groove) {
  const bar = groove.bars[1]
  const { groups, size, sub } = bar
  let from = groups.length - 1
  while (from > 0 && size - bar.pulses[from].start < 3 * sub) from--
  const start = bar.pulses[from].start
  const voices = FILL_VOICES[groove.feel] ?? ['snare', 'tomM', 'tomF']
  const open = new Set(bar.pulses.map(p => p.start))
  const keep = bar.hits.filter(h => h.slot < start || ['shaker', 'ride', 'hat', 'cowbell', 'hatPedal'].includes(h.inst) || (h.inst === 'kick' && open.has(h.slot)))
  const played = []
  const soft = groove.feel === 'jazz' ? 0.8 : 1
  for (let slot = start; slot < size; slot++) {
    const inside = slot % sub
    const late = (slot - start) / (size - start)
    // between the counted units: the swung note always, the straight ones only towards the end (data: fills thicken)
    if (inside && !(sub === 3 ? inside === 2 || late > 0.7 : late > 0.5)) continue
    const inst = voices[Math.min(2, Math.floor(late * 3))]
    played.push({ inst, slot, v: soft * (open.has(slot) ? 1 : inside ? 0.6 : 0.75), fill: true })
  }
  return { ...bar, hits: [...keep, ...played], fillStart: start, crashNext: true }
}
