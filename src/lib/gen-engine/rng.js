/**
 * rng.js — deterministic random numbers for the generative style engine.
 *
 * Every musical decision draws from an Rng keyed by (seed, bar, role, …), so
 * the same seed always renders the same arrangement — independent of timing,
 * of how many other decisions were made, and of the JS engine.
 */

/** FNV-1a style hash of any mix of strings/numbers → uint32. */
export function hashKey(...parts) {
  let h = 0x811c9dc5
  for (const part of parts) {
    const s = typeof part === 'string' ? part : String(part)
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i)
      h = Math.imul(h, 0x01000193)
    }
    h ^= 0x7c
    h = Math.imul(h, 0x01000193)
  }
  // final avalanche
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}

export class Rng {
  constructor(seed) {
    this._s = (seed >>> 0) || 0x9e3779b9
  }

  /** uniform [0, 1) — mulberry32 */
  next() {
    let t = (this._s += 0x6d2b79f5)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  range(a, b) { return a + (b - a) * this.next() }

  /** integer in [a, b] inclusive */
  int(a, b) { return a + Math.floor(this.next() * (b - a + 1)) }

  chance(p) { return p >= 1 ? true : p <= 0 ? false : this.next() < p }

  pick(arr) { return arr[Math.floor(this.next() * arr.length)] }

  /** pick by weight; weightFn defaults to item.w ?? 1 */
  weighted(items, weightFn = it => it.w ?? 1) {
    let total = 0
    const ws = items.map(it => { const w = Math.max(0, weightFn(it)); total += w; return w })
    if (total <= 0) return items[0]
    let x = this.next() * total
    for (let i = 0; i < items.length; i++) {
      x -= ws[i]
      if (x < 0) return items[i]
    }
    return items[items.length - 1]
  }

  /** approx. normal(0, 1), clipped to ±2.5 (sum of 3 uniforms) */
  gauss() {
    const g = (this.next() + this.next() + this.next() - 1.5) * 2
    return Math.max(-2.5, Math.min(2.5, g))
  }
}

/** Rng for a specific decision context. */
export function rngFor(seed, ...keys) {
  return new Rng(hashKey(seed, ...keys))
}

export const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x)
export const lerp = (a, b, t) => a + (b - a) * t
