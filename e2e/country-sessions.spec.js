import { test, expect } from '@playwright/test'
import { BAND_STYLES } from '../src/lib/band/styles.js'

const bands = BAND_STYLES.filter(s => s.family === 'country')
test.setTimeout(90000)

test('country picker: five bands, separate example, mixer, live signal after count-in and stop', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ear-training:language', 'en'))
  await page.goto('/backing-tracks')
  const chart = page.locator('.chord-bar-btn')
  await expect(chart.first()).toBeVisible()
  for (const style of bands) {
    const old = await chart.allTextContents()
    await page.locator('.bp-style-name').click()
    const country = page.locator('.bp-genre-category').filter({ has: page.getByText('Country', { exact: true }) })
    await expect(country.locator('.bp-genre-item')).toHaveCount(5)
    await country.getByText(style.label, { exact: true }).click()
    await expect(page.locator('.bp-style-name')).toContainText(style.label)
    expect(await chart.allTextContents()).toEqual(old)
    await page.locator('.bp-template-original').click()
    await expect(chart).toHaveCount(8)
    await expect(page.getByRole('button', { name: style.tempo + ' bpm' })).toBeVisible()
    await page.getByTitle('Mixer').click()
    await expect(page.locator('.mixer-channel-label')).toHaveCount(new Set(style.tracks.map(t => t.group)).size)
    await expect(page.locator('.mixer')).toContainText(style.id === 'country_bluegrass' ? 'Banjo' : 'Electric')
    await page.getByTitle('Mixer').click()
    await page.locator('.bp-tab--play').click()
    await expect(page.locator('.bp-tab--play.playing')).toBeVisible()
    await page.waitForTimeout(240000 / style.tempo + 550)
    await expect.poll(() => page.evaluate(async () => {
      const { getAnalyser } = await import('/src/lib/soundfont/SoundFontPlayer.js')
      const a = getAnalyser()
      const pcm = new Float32Array(a.fftSize)
      a.getFloatTimeDomainData(pcm)
      return Math.max(...pcm.map(Math.abs))
    })).toBeGreaterThan(0.005)
    await page.locator('.bp-tab--play').click()
    await expect(page.locator('.bp-tab--play.playing')).toHaveCount(0)
  }
  await page.waitForTimeout(450)
  await page.reload()
  await expect(page.locator('.bp-style-name')).toContainText(bands.at(-1).label)
})

test('all country bands export audio over the same slash and split chart, with exact repeats', async ({ page }) => {
  await page.goto('/')
  const result = await page.evaluate(async () => {
    const { BAND_STYLES } = await import('/src/lib/band/styles.js')
    const { prepareEngine, driveOffline, renderAudio } = await import('/src/lib/video-export/offlineExport.js')
    const { symbolToChordObject, oldChordToSymbol, templateOriginalPreset } = await import('/src/components/backing-tracks/useBackingTrackEngine.js')
    const ids = []
    for (const st of BAND_STYLES.filter(s => s.family === 'country')) {
      const preset = templateOriginalPreset(st.id, st)
      if (preset.chords.map(oldChordToSymbol).join() !== st.chart.map(c => c.symbol).join()) throw Error(st.id + ' example')
      const chords = ['G', 'D/F#', 'Em', 'C', 'D7'].map((s, i) => ({ ...symbolToChordObject(s), beats: i === 2 || i === 3 ? 2 : 4 }))
      const { engine, style } = await prepareEngine({ ...preset, chords })
      const run = driveOffline(engine, { tempo: st.tempo, repetitions: 2 })
      const main = run.beats.filter(b => b.phase === 'main')
      if (main.length !== 32 || run.beats.at(-1).loopCount !== 2 || run.beats.at(-1).phase !== 'ending') throw Error(st.id + ' loops')
      const bass = run.events.filter(e => e.type === 'on' && e.channel === 1)
      for (const [beat, pc] of [[4, 6], [8, 4], [10, 0], [20, 6]]) {
        const n = bass.find(e => e.t >= main[beat].t - 1e-6)
        if (n.t - main[beat].t > 0.05 || n.pitch % 12 !== pc) throw Error(st.id + ' bass at beat ' + beat)
      }
      const { left } = await renderAudio(run.events, run.endSec + 1, 24000, style)
      if (!left.subarray(Math.ceil(main[0].t * 24000)).some(x => Math.abs(x) > 0.05)) throw Error(st.id + ' silent')
      ids.push(style.id)
    }
    return ids
  })
  expect(result).toEqual(bands.map(s => s.id))
})
