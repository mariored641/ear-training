import { test, expect } from '@playwright/test'
import { openTab, showNeck, showChart } from './helpers/player.js'

test.use({ launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] } })

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { if (!localStorage.getItem('ear-training:language')) localStorage.setItem('ear-training:language', 'en') })
})

test('trade phrases: takes turns with the band, stays in the position, shows it on the neck, stops with the track', async ({ page }) => {
  test.setTimeout(150000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.goto('/backing-tracks')
  await showNeck(page)
  await openTab(page, 'neck')
  await page.getByTestId('lf-mode-positions').click()
  await page.getByTestId('lf-pos-caged_G').click()
  await page.getByTestId('phrase-trade-toggle').click()
  await openTab(page, 'practice')
  await page.getByRole('group', { name: 'Bars' }).getByRole('button', { name: '1', exact: true }).click()
  await page.getByTestId('ps-play').click()

  const turn = page.getByTestId('phrase-turn')
  await expect(turn).toHaveAttribute('data-who', 'app', { timeout: 90000 })

  // Band muted: what is left is the improviser. Loud in its turns, silent in the student's.
  const heard = await page.evaluate(async () => {
    const SFP = await import('/src/lib/soundfont/SoundFontPlayer.js')
    const buf = new Float32Array(2048), peaks = { app: [], you: [] }, turns = [], shapes = new Set(), marked = []
    let last = null, since = 0
    const end = performance.now() + 14000
    while (performance.now() < end) {
      for (const ch of [0, 1, 2, 3, 4, 5, 6, 7, 9]) SFP.setChannelVolume(ch, 0)
      const who = document.querySelector('[data-testid=phrase-turn]')?.dataset.who
      if (who !== last) { turns.push(who); last = who; since = performance.now() }
      SFP.getAnalyser().getFloatTimeDomainData(buf)
      const peak = Math.max(...buf.map(Math.abs))
      if (performance.now() - since > 700 && peaks[who]) peaks[who].push(peak)
      const cells = [...document.querySelectorAll('.asf-note')].flatMap((e, i) => (e.classList.contains('marked') ? [i] : []))
      if (cells.length) shapes.add(cells.join())
      marked.push(cells.length)
      await new Promise(r => setTimeout(r, 30))
    }
    const top = a => Math.max(0, ...a)
    return { app: top(peaks.app), you: [...peaks.you].sort((a, b) => a - b)[Math.floor(peaks.you.length / 2)] ?? 0, turns, shapes: shapes.size, marked: Math.max(...marked) }
  })
  console.log(JSON.stringify(heard))
  expect(heard.turns.length).toBeGreaterThanOrEqual(4)
  heard.turns.forEach((w, i) => { if (i) expect(w).not.toBe(heard.turns[i - 1]) })
  expect(heard.app).toBeGreaterThan(0.02)
  expect(heard.you).toBeLessThan(heard.app * 0.25)
  expect(heard.shapes).toBeGreaterThanOrEqual(3)
  expect(heard.marked).toBeGreaterThan(0)
  await page.screenshot({ path: 'test-results/phrase-trade.png' })

  await page.getByTestId('ps-play').click()
  await expect(turn).toHaveAttribute('data-who', 'wait')
  expect(errors).toEqual([])
})

test('copy mode: the phrase stays on the neck while the student repeats it', async ({ page }) => {
  test.setTimeout(80000)
  await page.goto('/backing-tracks')
  await showNeck(page)
  await page.getByTestId('phrase-trade-toggle').click()
  await openTab(page, 'practice')
  await page.getByRole('button', { name: 'Copy', exact: true }).click()
  await page.getByRole('group', { name: 'Bars' }).getByRole('button', { name: '1', exact: true }).click()
  await page.getByTestId('ps-play').click()
  const turn = page.getByTestId('phrase-turn'), cells = () => page.locator('.asf-note').evaluateAll(all => all.flatMap((e, i) => (e.classList.contains('marked') ? [i] : [])))
  await expect(turn).toHaveAttribute('data-who', 'app', { timeout: 40000 })
  await expect(page.locator('.asf-note.marked').first()).toBeVisible()
  const heard = await cells()
  await expect(turn).toHaveAttribute('data-who', 'you')
  expect(await cells()).toEqual(heard)
  await expect(page.locator('.asf-note.marked').first()).toBeVisible()
  // Looking at the chart does not cut the improviser off; back on the neck it is still trading.
  await showChart(page)
  await expect(turn).toHaveCount(0)
  await showNeck(page)
  await expect(turn).toHaveAttribute('data-who', /app|you/)
})

test('phone: the free neck moves to where the phrase is played', async ({ page }) => {
  test.setTimeout(60000)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/backing-tracks')
  await showNeck(page)
  await page.getByTestId('phrase-trade-toggle').click()
  await page.getByTestId('ps-play').click()
  await expect(page.getByTestId('phrase-turn')).toHaveAttribute('data-who', 'app', { timeout: 40000 })
  await expect.poll(() => page.evaluate(() => {
    const box = document.querySelector('.lf-neck .asf-container').getBoundingClientRect()
    const cells = [...document.querySelectorAll('.lf-neck .asf-note.marked')].map(e => e.getBoundingClientRect())
    return cells.length > 0 && cells.every(c => c.left >= box.left - 4 && c.right <= box.right + 4)
  }), { timeout: 4000 }).toBe(true)
})
