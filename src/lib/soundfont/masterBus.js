/**
 * masterBus.js — the finishing stage of the backing tracks.
 *
 * The synth used to go straight to the speakers: dense styles peaked above full scale and clipped.
 * Everything now passes through one small mastering chain:
 *
 *   gain → rumble filter → gentle tone → glue compressor → look-ahead limiter (never above -1 dBFS)
 *
 * One implementation, three users, so they always sound the same:
 *   - live:   this file is also an AudioWorklet module (see the bottom); SoundFontPlayer loads it
 *             and sends { on, trimDb, warmDb } messages
 *   - export: offlineExport.js runs `new MasterBus(rate).render(left, right)` on the finished take
 *   - tools:  custom-soundfont-v1/tools/play-stems.mjs, for blind listening tests
 *
 * Keep this file free of imports: AudioWorklet loads it as it is.
 */

export const MASTER = Object.freeze({
  gainDb: 5.0,            // the instruments are mixed with 3.5 dB of headroom (custom-soundfont-v1/recorded/build.py)
  rumbleHz: 30,
  lowHz: 95, lowDb: 0.3,
  mudHz: 330, mudQ: 0.8, mudDb: -1.2,
  airHz: 6000, airDb: 2.6,
  warmHz: 2100, warmQ: 0.55, bodyHz: 190,        // `warmDb` of a style: less upper middle, a little more body
  threshold: -17, ratio: 2, knee: 8, attackMs: 22, releaseMs: 190, detectorHz: 110,
  ceilingDb: -1, lookaheadMs: 4, limitReleaseMs: 90,
})

/** RBJ biquad as [b0, b1, b2, a1, a2] */
function biquad(kind, f, q, db, rate) {
  const w = 2 * Math.PI * Math.min(f, rate * 0.49) / rate
  const c = Math.cos(w), s = Math.sin(w), a = s / (2 * q), A = 10 ** (db / 40)
  let b0, b1, b2, a0, a1, a2
  if (kind === 'highpass') {
    b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; a0 = 1 + a; a1 = -2 * c; a2 = 1 - a
  } else if (kind === 'bell') {
    b0 = 1 + a * A; b1 = -2 * c; b2 = 1 - a * A; a0 = 1 + a / A; a1 = -2 * c; a2 = 1 - a / A
  } else {
    const k = 2 * Math.sqrt(A) * a, z = kind === 'low' ? c : -c, sign = kind === 'low' ? 1 : -1
    b0 = A * ((A + 1) - (A - 1) * z + k); b1 = sign * 2 * A * ((A - 1) - (A + 1) * z); b2 = A * ((A + 1) - (A - 1) * z - k)
    a0 = (A + 1) + (A - 1) * z + k; a1 = sign * -2 * ((A - 1) + (A + 1) * z); a2 = (A + 1) + (A - 1) * z - k
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0]
}

export class MasterBus {
  constructor(rate, options = {}) {
    const o = { ...MASTER, ...options }
    this.rate = rate
    this.options = o
    this.gainDb = o.gainDb
    this.setTrim(o.trimDb ?? 0)
    this.setWarmth(o.warmDb ?? 0)
    this.state = this.filters.map(() => new Float64Array(4))        // transposed direct form II, two channels

    const coef = ms => Math.exp(-1 / (ms * rate / 1000))
    this.threshold = o.threshold; this.slope = 1 - 1 / o.ratio; this.knee = o.knee
    this.attack = coef(o.attackMs); this.release = coef(o.releaseMs)
    this.detector = 1 - Math.exp(-2 * Math.PI * o.detectorHz / rate)  // the kick must not pump the band
    this.bassL = this.bassR = this.reduction = 0

    this.ceiling = 10 ** (o.ceilingDb / 20)
    const n = this.window = Math.max(8, Math.round(o.lookaheadMs * rate / 1000))
    this.delayL = new Float64Array(n); this.delayR = new Float64Array(n)
    this.held = new Float64Array(n).fill(1); this.sum = n
    this.minValue = new Float64Array(n + 1); this.minIndex = new Float64Array(n + 1)
    this.head = this.count = 0
    this.limitRelease = 1 - coef(o.limitReleaseMs)
    this.env = 1; this.pos = 0; this.time = 0
  }

  /** Level of this style against the others, in dB (src/constants/styleLoudness.js). */
  setTrim(db) { this.gain = 10 ** ((this.gainDb + db) / 20) }

  /** Tone of this style, in dB: guitar bands crowd the 1-4 kHz range, a bossa does not (same table). */
  setWarmth(db) {
    const { rate, options: o } = this
    this.filters = [
      biquad('highpass', o.rumbleHz, 0.707, 0, rate),
      biquad('low', o.lowHz, 0.707, o.lowDb, rate),
      biquad('bell', o.mudHz, o.mudQ, o.mudDb, rate),
      biquad('high', o.airHz, 0.707, o.airDb, rate),
      biquad('bell', o.warmHz, o.warmQ, -db, rate),
      biquad('low', o.bodyHz, 0.707, db * 0.35, rate),
    ]
  }

  /** Samples of delay added by the limiter's look-ahead. */
  get latency() { return this.window - 1 }

  /** Process a block in place. */
  process(left, right) {
    const { filters, state, window: n, minValue, minIndex, held, delayL, delayR, ceiling } = this
    const size = n + 1
    for (let i = 0; i < left.length; i++) {
      let l = left[i] * this.gain, r = right[i] * this.gain
      for (let k = 0; k < filters.length; k++) {
        const f = filters[k], s = state[k]
        const yl = f[0] * l + s[0]; s[0] = f[1] * l - f[3] * yl + s[1]; s[1] = f[2] * l - f[4] * yl; l = yl
        const yr = f[0] * r + s[2]; s[2] = f[1] * r - f[3] * yr + s[3]; s[3] = f[2] * r - f[4] * yr; r = yr
      }

      // glue: slow, shallow, both channels together
      this.bassL += this.detector * (l - this.bassL); this.bassR += this.detector * (r - this.bassR)
      const level = Math.max(Math.abs(l - this.bassL), Math.abs(r - this.bassR))
      const over = level > 1e-6 ? 8.685889638 * Math.log(level) - this.threshold : -100
      const half = this.knee / 2
      const want = over <= -half ? 0 : this.slope * (over >= half ? over : (over + half) ** 2 / (2 * this.knee))
      const c = want > this.reduction ? this.attack : this.release
      this.reduction = want + (this.reduction - want) * c
      if (this.reduction > 0.001) { const g = Math.exp(-0.1151292546 * this.reduction); l *= g; r *= g }

      // limiter: the lowest gain needed in the next few milliseconds, reached in a straight line
      const peak = Math.max(Math.abs(l), Math.abs(r))
      const need = peak > ceiling ? ceiling / peak : 1
      while (this.count && minValue[(this.head + this.count - 1) % size] >= need) this.count--
      const tail = (this.head + this.count) % size
      minValue[tail] = need; minIndex[tail] = this.time; this.count++
      if (minIndex[this.head] <= this.time - n) { this.head = (this.head + 1) % size; this.count-- }
      const low = minValue[this.head]
      this.env = low < this.env ? low : this.env + (low - this.env) * this.limitRelease
      const p = this.pos
      this.sum += this.env - held[p]; held[p] = this.env
      const g = Math.min(1, this.sum / n)
      delayL[p] = l; delayR[p] = r
      const q = p + 1 === n ? 0 : p + 1
      const a = delayL[q] * g, b = delayR[q] * g
      left[i] = a > ceiling ? ceiling : a < -ceiling ? -ceiling : a
      right[i] = b > ceiling ? ceiling : b < -ceiling ? -ceiling : b
      this.pos = q
      this.time++
    }
  }

  /** Master a finished recording in place, without the look-ahead delay. */
  render(left, right) {
    const d = this.latency, n = left.length
    this.process(left, right)
    const l = new Float32Array(d), r = new Float32Array(d)
    this.process(l, r)
    left.copyWithin(0, d); right.copyWithin(0, d)
    left.set(l, n - d); right.set(r, n - d)
  }
}

if (typeof registerProcessor === 'function') {
  // The worklet synthesizer has no setReverb(), but it can call a function that hangs on this object with the real synth.
  /* eslint-disable-next-line no-undef */
  AudioWorkletGlobalScope.setSynthReverb = (synth, { room, damp, width, level }) => synth.setReverb(room, damp, width, level)

  registerProcessor('master-bus', class extends AudioWorkletProcessor {
    constructor() {
      super()
      this.bus = new MasterBus(sampleRate)     // eslint-disable-line no-undef -- AudioWorkletGlobalScope
      this.on = true
      this.port.onmessage = ({ data }) => {
        if (typeof data.on === 'boolean') this.on = data.on
        if (Number.isFinite(data.trimDb)) this.bus.setTrim(data.trimDb)
        if (Number.isFinite(data.warmDb)) this.bus.setWarmth(data.warmDb)
      }
    }

    process([input], [output]) {
      const l = output[0], r = output[1] ?? output[0]
      if (input.length) { l.set(input[0]); if (output[1]) r.set(input[1] ?? input[0]) } else { l.fill(0); r.fill(0) }
      if (this.on) this.bus.process(l, r)
      return true
    }
  })
}
