import test from 'node:test'
import assert from 'node:assert/strict'
import { OfflineEngine } from '../src/lib/style-engine/OfflineEngine.js'
import { bandStyle } from '../src/lib/band/styles.js'

test('band styles report their place in the chart (next-chord blink, phrase trading)', async () => {
  const engine = new OfflineEngine()
  const style = bandStyle('blues_chicago')
  engine.setStyle(style)
  engine.setTempo(style.tempo)
  engine.setChordProgression(['A7', 'D7', 'A7', 'E7'].map(symbol => ({ symbol, beats: 4 })))
  engine.setSkipIntro(false)
  engine.setSeed(1)
  engine.setPlannedPasses(2)
  const seen = []
  await engine.play()
  let guard = 80
  while (engine.clock.tick() && guard-- > 0) if (engine._beatAnchor) seen.push(engine._beatAnchor)
  assert.equal(seen[0].phase, 'intro')
  assert.equal(seen[0].loopBeat, -1)
  const chart = seen.filter(a => a.loopBeat >= 0).map(a => a.loopBeat)
  assert.deepEqual(chart.slice(0, 17), [...Array(16).keys(), 0])
})
