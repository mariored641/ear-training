/**
 * Meters, without any UI or audio. A meter is { beats, denom, groups }: 7/8 counted 4+3 is
 * { beats: 7, denom: 8, groups: [4, 3] }. A "beat" is one unit of the denominator, and it is also what the band's
 * clock ticks, so a chord's `beats` in 7/8 are eighths. Functions take a plain number too (4 = four quarters).
 */
import { defaultCount } from './count-engine/counting.js'

const sum = list => list.reduce((a, b) => a + b, 0)
const starts = groups => groups.map((_, i) => sum(groups.slice(0, i)))

export const METER_MAX_BEATS = 15

export function makeMeter(groups, denom = 4) {
  return { beats: sum(groups), denom, groups: [...groups] }
}

/** Number or meter → meter. */
export function asMeter(m = 4) {
  if (m && typeof m === 'object') return m
  const n = Number(m) || 4
  return makeMeter(n === 4 ? [2, 2] : defaultCount(n), 4)
}

/** '7/8' (counted the usual way), '4+3/8', '2+2+3/8' → meter, or null. */
export function parseMeter(text) {
  const m = String(text ?? '').replace(/\s/g, '').match(/^(\d+(?:\+\d+)*)\/(2|4|8)$/)
  if (!m) return null
  let groups = m[1].split('+').map(Number)
  let denom = Number(m[2])
  if (denom === 2) { groups = groups.map(g => g * 2); denom = 4 }          // 2/2 is played as 4/4
  const n = sum(groups)
  if (n < 2 || n > METER_MAX_BEATS) return null
  if (groups.length === 1) groups = denom === 8 && n % 3 === 0 ? Array(n / 3).fill(3) : n === 4 ? [2, 2] : defaultCount(n)
  if (groups.some(g => g < 1 || g > 9)) return null
  return makeMeter(groups, denom)
}

/** { beats: 7, denom: 8, groups: [4, 3] } → '4+3/8', which parseMeter reads back. */
export const meterId = m => `${m.groups.join('+')}/${m.denom}`
export const meterName = m => `${m.beats}/${m.denom}`
export const sameMeter = (a, b) => (!a && !b) || (!!a && !!b && meterId(a) === meterId(b))

/** The beats of the bar that open a group. */
export const groupStarts = m => new Set(starts(asMeter(m).groups))
/** Beats of the clock in one beat of the metronome (a quarter): the clock of 7/8 ticks eighths. */
export const clockRate = m => (asMeter(m).denom === 8 ? 2 : 1)

/** The most chords the pad puts in one bar. */
export const MAX_CHORDS_IN_BAR = 4

const weight = parts => sum(parts.map(p => p * p))

/** Neighbouring groups joined into n parts, as even as the count allows; on a tie the longer part comes first. */
function joined(groups, n) {
  if (n === 1) return [sum(groups)]
  let best = null
  for (let k = 1; k <= groups.length - n + 1; k++) {
    const parts = [sum(groups.slice(0, k)), ...joined(groups.slice(k), n - 1)]
    if (!best || weight(parts) <= weight(best)) best = parts
  }
  return best
}

/** The lengths of n chords in a bar counted as `groups`: cut at the groups, halving the longest when there are too few. */
function lengths(groups, n) {
  if (groups.length >= n) return joined(groups, n)
  const parts = [...groups]
  while (parts.length < n) {
    const longest = parts.lastIndexOf(Math.max(...parts))
    const len = parts[longest]
    parts.splice(longest, 1, Math.ceil(len / 2), Math.floor(len / 2))
  }
  return parts
}

/**
 * Where the chords start when a bar has 1, 2, 3 or 4 of them (index 0 = one chord). The cuts follow the count:
 * 7 as 4+3 takes two chords as 4+3 and four as 2+2+2+1, and counted 3+2+2 takes two as 3+4.
 */
export function barGrids(meter) {
  const { beats, groups } = asMeter(meter)
  return Array.from({ length: Math.min(MAX_CHORDS_IN_BAR, beats) }, (_, i) => starts(lengths(groups, i + 1)))
}

/**
 * Two rows for a bar whose chords change inside its halves: [{ from, to }]. The chart writes them under each other,
 * so four chords stay readable in the width of a bar on a phone.
 */
export function barRows(meter) {
  const { beats } = asMeter(meter)
  const middle = barGrids(meter)[1]?.[1]
  return middle ? [{ from: 0, to: middle }, { from: middle, to: beats }] : [{ from: 0, to: beats }]
}
