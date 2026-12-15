import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { OfflineEngine } from '../../scripts/lib/offline-engine.mjs'
import { performanceToWav, wavToMp3 } from '../../scripts/lib/wav-render.mjs'
import { programsFor } from '../../scripts/render-style.mjs'
import { Rng } from '../../src/lib/gen-engine/rng.js'
import { PRESETS } from '../../src/lib/style-engine/Humanizer.js'
import he from '../../src/i18n/locales/he.js'

const native = new URL('../../public/styles-native/', import.meta.url)
const output = new URL('../../listening/tempo-review/', import.meta.url)
const audio = new URL('audio/', output)
const catalog = JSON.parse(await readFile(new URL('index.json', native), 'utf8')).styles
const requested = process.argv.slice(2)
for (const id of requested) {
  if (!catalog.some(entry => entry.id === id)) throw new Error(`Unknown style: ${id}`)
}
const hookSource = await readFile(new URL('../../src/components/backing-tracks/useBackingTrackEngine.js', import.meta.url), 'utf8')
const humanPresets = new Map([...hookSource.matchAll(/\{ id: '([\w]+)'[^\n]+human: '([\w]+)'/g)]
  .map(([, id, preset]) => [id, preset]))
const progressions = {
  jazz: ['Dm7', 'G7', 'Cmaj7', 'Am7'],
  latin: ['Am7', 'Dm7', 'E7', 'Am7'],
  blues: ['A7', 'D7', 'A7', 'E7'],
  rock: ['C', 'G', 'Am', 'F'],
  country: ['G', 'C', 'G', 'D'],
}

async function clip(style, progression, tempo, adapt) {
  const rng = new Rng(15)
  const random = Math.random
  Math.random = () => rng.next()
  const engine = new OfflineEngine()
  const totalBeats = progression.reduce((sum, chord) => sum + chord.beats, 0)
  try {
    // Setting the style's reference to the target bypasses arrangement while
    // retaining the same tempo, synth, chords and playback pipeline for A/B.
    engine.setStyle(adapt ? style : { ...style, tempo })
    engine.setHumanizerConfig(PRESETS[humanPresets.get(style.id)] ?? PRESETS.jazz)
    engine.setSkipIntro(true)
    engine.setChordProgression(progression)
    engine.setTempo(tempo)
    await engine.play()
    for (let beat = 0; beat < totalBeats; beat++) engine.clock.tick()
  } finally {
    engine.stop(true)
    Math.random = random
  }
  const duration = totalBeats * 60 / tempo
  const events = engine.events.filter(event => event.on < duration).sort((a, b) => a.on - b.on)
  const last = new Map()
  for (const event of events) {
    const key = event.ch * 128 + event.pitch
    const previous = last.get(key)
    if (previous && previous.off >= event.on) previous.off = event.on
    last.set(key, event)
    event.off = Math.min(event.off, duration + 0.12)
  }
  return { duration, events: events.filter(event => event.off > event.on) }
}

await mkdir(audio, { recursive: true })
const entries = requested.length ? catalog.filter(entry => requested.includes(entry.id)) : catalog
const styles = []
for (const entry of entries) {
  const style = { ...JSON.parse(await readFile(new URL(entry.path, native), 'utf8')), id: entry.id }
  const beats = Number.parseInt(style.timeSignature, 10)
  const slow = entry.id === 'jazz_gypsy' ? 90 : Math.max(36, Math.round(style.tempo * 0.55))
  const fast = Math.min(300, Math.max(126, Math.round(style.tempo * 1.7)))
  const chords = entry.id === 'jazz_gypsy' ? ['Dm', 'Gm', 'A7', 'Dm']
    : entry.id === 'reggae' ? progressions.rock : progressions[entry.category]
  const progression = chords.map(symbol => ({ symbol, beats }))
  const programs = programsFor(style, entry.id)
  for (const [mix, tempo, adapt] of [
    ['original', style.tempo, true],
    ['slow-plain', slow, false], ['slow-adapted', slow, true],
    ['fast-plain', fast, false], ['fast-adapted', fast, true],
  ]) {
    const performance = await clip(style, progression, tempo, adapt)
    if (!performance.events.length) throw new Error(`Empty performance: ${entry.id} ${mix}`)
    const wav = fileURLToPath(new URL(`${entry.id}-${mix}.wav`, audio))
    await writeFile(wav, await performanceToWav(performance, {
      programs, tail: 0.65, volumes: { 3: 0.7, 4: 0.7 },
    }))
    if (!wavToMp3(wav)) throw new Error('ffmpeg is needed to encode the listening clips')
  }
  styles.push({
    id: entry.id, label: entry.label, name: he.backing.styles[entry.id] ?? entry.label,
    category: entry.category, meter: style.timeSignature, base: style.tempo, slow, fast, chords,
  })
  console.log(`${styles.length}/${entries.length} ${entry.label} (${slow}/${style.tempo}/${fast} BPM)`)
}
if (!requested.length) {
  await writeFile(new URL('catalog.tmp', output), JSON.stringify(styles, null, 2))
  await rename(new URL('catalog.tmp', output), new URL('catalog.json', output))
}
