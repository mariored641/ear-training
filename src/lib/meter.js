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

/**
 * The places where a chord may start, from coarse to fine: the bar, its two halves, its beats. Halves follow the
 * count: 7 as 4+3 splits after four. In eighths the finest places are the groups (a group of four gives two).
 */
export function barGrids(meter) {
  const { beats, denom, groups } = asMeter(meter)
  const grids = [[0]]
  const at = starts(groups)
  const middle = beats === 3 ? 2 : at.slice(1).sort((a, b) => Math.abs(a - beats / 2) - Math.abs(b - beats / 2) || b - a)[0] ?? (beats > 1 ? Math.ceil(beats / 2) : null)
  if (middle) grids.push([0, middle])
  const fine = denom === 4 && beats <= 7
    ? Array.from({ length: beats }, (_, i) => i)
    : groups.flatMap((g, i) => (g === 4 ? [at[i], at[i] + 2] : [at[i]]))
  if (fine.length > (grids.at(-1).length)) grids.push(fine)
  return grids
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
