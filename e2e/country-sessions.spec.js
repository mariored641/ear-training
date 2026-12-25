import { test, expect } from '@playwright/test'
import { BAND_STYLES } from '../src/lib/band/styles.js'

const bands = BAND_STYLES.filter(s => s.family === 'country')
test.setTimeout(90000)

test('country picker: five bands, separate example, mixer, live signal after count-in and stop', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ear-training:language', 'en'))
  // A hot-reloaded dev server can serve the player with a versioned URL.
  const player = page.waitForRequest(r => new URL(r.url()).pathname === '/src/lib/soundfont/SoundFontPlayer.js')
  await page.goto('/backing-tracks')
  const chart = page.locator('.chord-bar-btn')
  await expect(chart.first()).toBeVisible()
  for (const style of bands) {
    const old = await chart.allTextContents()
    await page.locator('[data-testid=ps-style-chip]').click()
    const country = page.locator('.bp-genre-category').filter({ has: page.getByText('Country', { exact: true }) })
    await expect(country.locator('.bp-genre-item')).toHaveCount(5)
    await country.getByText(style.label, { exact: true }).click()
    await expect(page.locator('[data-testid=ps-style-chip]')).toContainText(style.label)
    expect(await chart.allTextContents()).toEqual(old)
    await page.locator('.bp-template-original').click()
    await expect(chart).toHaveCount(8)
    await expect(page.getByRole('button', { name: style.tempo + ' bpm' })).toBeVisible()
    await page.getByTestId('ps-tab-mixer').click()
    await expect(page.locator('.mixer-channel-label')).toHaveCount(new Set(style.tracks.map(t => t.group)).size)
    await expect(page.locator('.mixer')).toContainText({ country_bluegrass: 'Banjo', country_nashville: 'Pedal steel' }[style.id] ?? 'Electric')
    await page.getByTestId('ps-tab-mixer').click()
    await page.locator('.ps-play').click()
    await expect(page.locator('.ps-play.playing')).toBeVisible()
    await page.waitForTimeout(240000 / style.tempo + 550)
    const playerURL = (await player).url()
    await expect.poll(() => page.evaluate(async url => {
      const { getAnalyser } = await import(url)
      const a = getAnalyser()
      const pcm = new Float32Array(a.fftSize)
      a.getFloatTimeDomainData(pcm)
      return Math.max(...pcm.map(Math.abs))
    }, playerURL)).toBeGreaterThan(0.005)
    await page.locator('.ps-play').click()
    await expect(page.locator('.ps-play.playing')).toHaveCount(0)
  }
  await page.waitForTimeout(450)
  await page.reload()
  await expect(page.locator('[data-testid=ps-style-chip]')).toContainText(bands.at(-1).label)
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

test('country lesson restores by track even when the retired style has a different personal alias', async ({ page }) => {
  await page.goto('/backing-tracks')
  for (const [tempo, expected] of [[71, 98], [83, 83]]) {
    await page.evaluate(async tempo => {
      const { lessonPreset } = await import('/src/data/lessonBackingTracks.js')
      const preset = lessonPreset(4, 'blues-Em', 'rotate')
      const save = (id, data) => localStorage.setItem('et.state.v1.' + id, JSON.stringify({ v: 1, data }))
      localStorage.setItem('ear-training:language', 'en')
      save('backing-lessons.loaded', { value: preset.id })
      save('backing-tracks', { genre: 'country_folkball', tempo, selectedKey: preset.key, chords: preset.chords, barCount: 12 })
    }, tempo)
    await page.reload()
    await expect(page.locator('[data-testid=ps-style-chip]')).toContainText('90s Country Rock')
    await expect(page.getByRole('button', { name: expected + ' bpm' })).toBeVisible()
    await expect(page.locator('.chord-bar-btn')).toHaveCount(12)
  }
})

test('personal country saves: all old styles resolve, waltz stays in 3/4 across reloads', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ear-training:language', 'en'))
  await page.goto('/backing-tracks')
  const checked = await page.evaluate(async () => {
    const { REMOVED_STYLE_ALIASES, GENRE_CATALOG } = await import('/src/components/backing-tracks/useBackingTrackEngine.js')
    const { loadStyleById } = await import('/src/lib/style-engine/StyleLoader.js')
    const country = GENRE_CATALOG.find(c => c.category === 'country').subtypes
    const old = Object.keys(REMOVED_STYLE_ALIASES).filter(id => id.startsWith('country_'))
    for (const id of old) {
      const target = REMOVED_STYLE_ALIASES[id]
      const style = await loadStyleById(target)
      if (id === 'country_waltz') {
        if (style.timeSignature !== '3/4') throw Error('waltz meter')
      } else if (!country.some(s => s.id === target) || style.kind !== 'band') throw Error(id)
    }
    const chords = ['D', 'G', 'A', 'D'].map(root => ({ root, quality: 'major', extensions: [], beats: 3 }))
    localStorage.setItem('bt_my_progressions', JSON.stringify([{
      id: 'legacy', name: 'Old waltz', chords, genre: 'country_waltz', tempo: 79,
      key: { root: 'D', type: 'major' }, barCount: 4,
    }]))
    return [country.length, old.length]
  })
  expect(checked).toEqual([5, 10])
  await page.getByTestId('ps-tab-songs').click()
  await page.getByText(/My Progressions/).click()
  await expect(page.locator('.my-prog-item-meta')).toContainText('Jazz Waltz')
  await page.getByText('Old waltz').click()
  const check = async () => {
    await expect(page.locator('[data-testid=ps-style-chip]')).toContainText('Jazz Waltz')
    await expect(page.getByRole('button', { name: '79 bpm' })).toBeVisible()
    await expect(page.locator('.chord-bar-btn')).toHaveCount(4)
  }
  await check()
  await page.waitForTimeout(500)
  await page.reload()
  await check()
})
