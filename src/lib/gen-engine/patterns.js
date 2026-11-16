/**
 * patterns.js — the tiny pattern language shared by bass and comping.
 *
 *   pat: one char per step; '|' separates bars. A role char starts a note,
 *        '-' sustains it, '.' is silence. What the role chars mean is up to
 *        the generator (bass: R 5 8 3 7 a A x p …, keys: C c L H T 1-5 …).
 *   opt: optional, same shape; digit d = that attack only happens with
 *        probability d/10.
 *
 * Pools: [{ pat, opt?, w?, minE?, maxE?, turn? }] — `turn` patterns are used
 * on the last bar of a phrase.
 */

import { rngFor, clamp } from './rng.js'

const cache = new Map()

export function parsePattern(pat, opt) {
  const key = opt ? `${pat}\u0000${opt}` : pat
  let p = cache.get(key)
  if (p) return p
  const barsPat = String(pat).split('|')
  const barsOpt = opt ? String(opt).split('|') : []
  const stepsPerBar = barsPat[0].length
  const bars = barsPat.map((bp, bi) => {
    const events = []
    for (let i = 0; i < stepsPerBar; i++) {
      const ch = bp[i] ?? '.'
      if (ch === '.' || ch === '-') continue
      let len = 1
      while (i + len < stepsPerBar && bp[i + len] === '-') len++
      const oc = barsOpt[bi]?.[i]
      events.push({ step: i, ch, len, p: oc >= '0' && oc <= '9' ? Number(oc) / 10 : 1 })
    }
    return events
  })
  p = { stepsPerBar, bars, nBars: bars.length, rawBars: barsPat }
  cache.set(key, p)
  return p
}

function eligible(pool, E) {
  const ok = pool.filter(e => (e.minE == null || E >= e.minE) && (e.maxE == null || E <= e.maxE))
  return ok.length ? ok : pool
}

/**
 * Choose the pattern entry for this bar.
 * @param {object} ctx       bar context
 * @param {Array}  pool      pattern entries
 * @param {string} roleKey   e.g. 'bass', 'keys'
 * @param {'section'|'free'} select
 * @param {object} [memory]  mutable { last } for 'free' selection
 * @returns {{ entry, parsed, barIdx }}
 */
export function pickPattern(ctx, pool, roleKey, select = 'section', memory = null) {
  const E = ctx.secEnergy
  const mains = eligible(pool.filter(e => !e.turn), E)
  const turns = eligible(pool.filter(e => e.turn), E).filter(e => e.turn)
  let entry
  if (select === 'free') {
    const rng = rngFor(ctx.seed, 'pf', roleKey, ctx.t)
    let cands = mains
    if (memory?.last && cands.length > 2 && !rng.chance(0.2)) cands = cands.filter(e => e !== memory.last)
    if (ctx.phrase.isEnd && turns.length && rng.chance(0.6)) cands = turns
    entry = rng.weighted(cands)
    if (memory) memory.last = entry
  } else {
    entry = rngFor(ctx.seed, 'ps', roleKey, ctx.sec.key).weighted(mains)
    if (ctx.phrase.isEnd && turns.length && rngFor(ctx.seed, 'pt', roleKey, ctx.t).chance(0.75)) {
      entry = rngFor(ctx.seed, 'ptp', roleKey, ctx.t).weighted(turns)
    }
  }
  const parsed = parsePattern(entry.pat, entry.opt)
  return { entry, parsed, barIdx: ctx.sec.barIn % parsed.nBars }
}

/**
 * Resolve optional attacks. Coherent per section instance (like drum lanes).
 */
export function activeEvents(ctx, parsed, barIdx, roleKey) {
  const events = parsed.bars[barIdx] ?? []
  const E = ctx.energy
  return events.filter(ev => {
    if (ev.p >= 1) return true
    const p = clamp(ev.p + (E - 0.5) * 0.5, 0.03, 0.97)
    return rngFor(ctx.seed, 'po', roleKey, ctx.sec.key, barIdx, ev.step).next() < p
  })
}
