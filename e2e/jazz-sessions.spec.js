import { test, expect } from '@playwright/test'
import { BAND_STYLES } from '../src/lib/band/styles.js'

const bands = BAND_STYLES.filter(s => s.family === 'jazz')
test.setTimeout(180000)

test('jazz: switch without rewriting changes, load the example, mix, listen and restore', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ear-training:language', 'en'))
  // Vite can add a timestamp after a hot update. Use the very same module
  // instance that owns the live audio graph, even on a reused dev server.
  const player = page.waitForRequest(r => new URL(r.url()).pathname === '/src/lib/soundfont/SoundFontPlayer.js')
  await page.goto('/backing-tracks')
  const chip = page.getByTestId('ps-style-chip')
  const chart = page.locator('.chord-bar-btn')
  await expect(chip).toContainText('Medium Swing')
  for (const style of bands) {
    const before = await chart.allTextContents()
    await chip.click()
    const jazz = page.locator('.bp-genre-category').filter({ has: page.getByText('Jazz', { exact: true }) })
    await expect(jazz.locator('.bp-genre-item')).toHaveCount(6)
    await jazz.getByText(style.label, { exact: true }).click()
    await expect(chip).toContainText(style.label)
    expect(await chart.allTextContents()).toEqual(before)
    await page.locator('.bp-template-original').click()
    await expect(chart).toHaveCount(style.chart.length)
    await expect(page.getByRole('button', { name: style.tempo + ' bpm' })).toBeVisible()
    const mixer = page.getByTestId('ps-tab-mixer')
    await mixer.click()
    const sliders = page.locator('.mixer-slider')
    await expect(sliders).toHaveCount(style.tracks.length)
    for (const slider of await sliders.all()) {
      await slider.press('Home')
      await expect(slider).toHaveValue('0')
      await slider.fill('0.85')
    }
    await mixer.click()
    await page.locator('.ps-play').click()
    await expect(page.locator('.ps-play.playing')).toBeVisible({ timeout: 15000 })
    await page.waitForTimeout(60000 * parseInt(style.timeSignature) / style.tempo + 250)
    const playerURL = (await player).url()
    await expect.poll(() => page.evaluate(async url => {
      const { getAnalyser } = await import(url)
      const a = getAnalyser()
      const samples = new Float32Array(a.fftSize)
      a.getFloatTimeDomainData(samples)
      return Math.max(...samples.map(Math.abs))
    }, playerURL)).toBeGreaterThan(0.005)
    const tempo = page.getByTestId('ps-tempo-chip')
    await tempo.click()
    const slider = page.locator('input.ps-slider[min="40"][max="260"]')
    for (const ratio of [0.75, 1.25]) {
      const bpm = Math.round(style.tempo * ratio)
      await slider.fill(String(bpm))
      await expect(tempo).toHaveText(bpm + ' bpm')
      await page.waitForTimeout(60000 / bpm + 100)
      await expect(page.locator('.ps-play.playing')).toBeVisible()
    }
    await tempo.click()
    await page.locator('.ps-play').click()
    await expect(page.locator('.ps-play.playing')).toHaveCount(0)
  }
  await page.waitForTimeout(600)
  await page.reload()
  await expect(chip).toContainText(bands.at(-1).label)
})

test('each jazz band exports the same edits over two rounds and a single ending', async ({ page }) => {
  await page.goto('/')
  const results = await page.evaluate(async () => {
    const { BAND_STYLES } = await import('/src/lib/band/styles.js')
    const { prepareEngine, driveOffline, renderAudio } = await import('/src/lib/video-export/offlineExport.js')
    const { symbolToChordObject, oldChordToSymbol, templateOriginalPreset } = await import('/src/components/backing-tracks/useBackingTrackEngine.js')
    const checks = []
    for (const s of BAND_STYLES.filter(s => s.family === 'jazz')) {
      const preset = templateOriginalPreset(s.id, s)
      if (preset.chords.map(oldChordToSymbol).join() !== s.chart.map(c => c.symbol).join()) throw Error(s.id)
      const n = parseInt(s.timeSignature)
      const chords = ['G', 'D/F#', 'Em', 'C', 'D7'].map((symbol, i) =>
        ({ ...symbolToChordObject(symbol), beats: i === 2 ? 2 : i === 3 ? n - 2 : n }))
      const { engine, style } = await prepareEngine({ ...preset, chords, tempo: 112 })
      const run = driveOffline(engine, { tempo: 112, repetitions: 2 })
      const main = run.beats.filter(b => b.phase === 'main')
      const ons = run.events.filter(e => e.type === 'on' && e.t >= main[0].t)
      const bass = ons.filter(e => e.channel === 1)
      if (main.some((beat, i) => beat.currentBar !== Math.floor(i / n) % 4)) throw Error(s.id + ' cursor')
      const roots = [0, n, 2*n, 2*n+2, 3*n, 4*n, 5*n].map(i => bass.find(e => e.t >= main[i].t - 1e-6).pitch % 12)
      const { left } = await renderAudio(run.events, run.endSec + 1, 24000, style)
      if (!left.subarray(Math.ceil(main[0].t * 24000)).some(x => Math.abs(x) > 0.05)) throw Error(s.id + ' silent')
      checks.push({ id: style.id, roots, channels: [...new Set(ons.map(e => e.channel))].sort(),
        beats: main.length, ending: run.beats.filter(b => b.phase === 'ending').length })
    }
    return checks
  })
  expect(results).toEqual(bands.map(s => ({
    id: s.id, roots: [7, 6, 4, 0, 2, 7, 6], channels: s.tracks.map(t => t.channel).sort(), beats: 8 * parseInt(s.timeSignature), ending: parseInt(s.timeSignature),
  })))
})

test('old jazz lessons restore by track, preserving personal tempos and waltzes', async ({ page }) => {
  await page.goto('/')
  for (const [genre, tempo, label, bpm] of [
    ['jazz_cool', 126, 'Soul Jazz Organ', 92],
    ['jazz_cool', 81, 'Soul Jazz Organ', 81],
    ['jazz_waltz', 79, 'Jazz Waltz Trio', 79],
    ['jazz_gypsy', 177, 'Gypsy Swing', 177],
  ]) {
    await page.evaluate(async ({ genre, tempo }) => {
      const { lessonPreset } = await import('/src/data/lessonBackingTracks.js')
      const preset = lessonPreset(8, 'amg7-jazz', 'rotate')
      const save = (key, data) => localStorage.setItem('et.state.v1.' + key, JSON.stringify({ v: 1, data }))
      localStorage.setItem('ear-training:language', 'en')
      save('backing-lessons.loaded', { value: preset.id })
      save('backing-tracks', { genre, tempo, chords: preset.chords, selectedKey: preset.key, barCount: 16 })
    }, { genre, tempo })
    await page.goto('/backing-tracks')
    await expect(page.getByTestId('ps-style-chip')).toContainText(label)
    await expect(page.getByTestId('ps-tempo-chip')).toHaveText(bpm + ' bpm')
    await page.goto('/')
  }
})
