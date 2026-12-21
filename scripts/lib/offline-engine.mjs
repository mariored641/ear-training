import { OfflineEngine } from '../../src/lib/style-engine/OfflineEngine.js'
import { Rng, hashKey } from '../../src/lib/gen-engine/rng.js'

export { OfflineEngine }

/**
 * Render a performance.
 *
 * @param {object} o
 * @param {object} o.style         native style JSON (either kind)
 * @param {Array}  o.progression   [{ symbol, beats }]
 * @param {number} [o.tempo]
 * @param {number} [o.seed=1]
 * @param {object} [o.plan]        arrangement plan (generative)
 * @param {number} [o.passes=1]    times through the progression/form
 * @param {boolean}[o.countIn=true]
 * @param {number} [o.maxBars=2000]
 * @returns {{ events, beats, bars, sections, tempo, beatsPerBar, duration }}
 */
export async function renderPerformance(o) {
  const style = o.style
  const tempo = o.tempo || style.tempo
  const seed = o.seed ?? 1
  const passes = o.passes ?? 1
  const engine = new OfflineEngine()
  let generative

  // Yamaha-style path uses Math.random (Humanizer, VariationSelector) — seed it for repeatable renders
  const realRandom = Math.random
  const rng = new Rng(hashKey('offline', seed))
  Math.random = () => rng.next()

  const bars = []          // [{ bar, time, loopBeat, section, phase }]
  const sections = []      // [{ time, bar, label, type, transform, pass, energy }]
  let phase = 'stopped', partName = null
  try {
    engine.setStyle(style)
    generative = engine.isGenerative()
    engine.setTempo(tempo)
    engine.setChordProgression(o.progression)
    engine.setSkipIntro(o.countIn === false)
    if (generative) {
      engine.setArrangement(o.plan ?? null)
      engine.setSeed(seed)
      engine.setPlannedPasses(passes)
    }
    let loops = 0, lastLoopBeat = -1, stopRequested = false
    engine.onPhaseChange = p => { phase = p.phase; partName = p.partName }
    engine.onSectionChange = ({ section, pass }) => {
      const time = engine.clock.now
      sections.push({ time, bar: engine.clock._bar, label: section.label, type: section.type, transform: section.transform, pass, energy: section.energy, id: section.id })
    }
    engine.onBeat = ({ beat, bar, loopBeat, section, ending }) => {
      if (beat === 0) bars.push({ bar, time: engine.clock.now, loopBeat, phase, partName, section: section?.label ?? null, ending: !!ending })
      if (generative || loopBeat < 0) return
      if (lastLoopBeat >= 0 && loopBeat < lastLoopBeat) {
        loops++
        if (loops >= passes && !stopRequested) { stopRequested = true; engine.stop(false) }
      }
      lastLoopBeat = loopBeat
    }

    await engine.play()
    let guard = (o.maxBars ?? 2000) * engine._beatsPerBar
    while (engine.clock.tick() && guard-- > 0) { /* run */ }
    if (guard <= 0) engine.stop(true)
  } finally {
    Math.random = realRandom
  }

  const beats = engine.clock.beats
  const last = beats[beats.length - 1]
  const end = last ? last.time + last.dur : 0
  // a pending note-off must not cut a newer attack of the same pitch (mirrors the engine's guard)
  const events = engine.events.slice().sort((a, b) => a.on - b.on)
  const lastOn = new Map()
  for (const ev of events) {
    const key = ev.ch * 128 + ev.pitch
    const prev = lastOn.get(key)
    if (prev && prev.off > ev.on - 0.002) prev.off = Math.max(prev.on + 0.01, ev.on - 0.002)
    lastOn.set(key, ev)
  }
  for (const ev of events) if (ev.off > end + 2.5) ev.off = end + 2.5

  return {
    events, beats, bars, sections,
    tempo, beatsPerBar: engine._beatsPerBar, duration: end, generative,
  }
}
