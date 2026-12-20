import { test, expect } from '@playwright/test'

for (const style of ['Power Rock', 'Dreamy Mixolydian Rock']) {
  test(`custom SoundFont plays ${style} from versioned packs`, async ({ page }) => {
    const paths = new Set()
    page.on('response', response => {
      const path = new URL(response.url()).pathname
      if (path.startsWith('/soundfonts/') && response.ok()) paths.add(path)
    })
    await page.addInitScript(() => {
      localStorage.setItem('ear-training:language', 'en')
      // Observe the existing master analyser, without changing the signal path.
      const create = AudioContext.prototype.createAnalyser
      AudioContext.prototype.createAnalyser = function () {
        return window.testAnalyser = create.call(this)
      }
    })
    await page.goto('/backing-tracks')
    await page.locator('.bp-style-name').click()
    await page.locator('.bp-genre-item').filter({ hasText: style }).click()
    await expect(page.locator('.bp-style-name')).toContainText(style)
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible({ timeout: 15000 })
    // Sample past the count-in, so a lone metronome click cannot pass.
    await page.waitForTimeout(4000)
    await page.waitForFunction(() => {
      const a = window.testAnalyser
      if (!a) return false
      const samples = new Float32Array(a.fftSize)
      a.getFloatTimeDomainData(samples)
      return samples.some(s => Math.abs(s) > 0.005)
    }, null, { timeout: 5000 })
    const manifest = [...paths].find(p => p.endsWith('/manifest.json'))
    expect(manifest).toMatch(/^\/soundfonts\/custom-v1\/[0-9a-f]{16}\/manifest\.json$/)
    const dir = manifest.slice(0, -'manifest.json'.length)
    expect([...paths].every(path => path.startsWith(dir))).toBe(true)
    expect(paths.has(dir + '128-000.sf3')).toBe(true)
    expect(paths.has(dir + '000-029.sf3')).toBe(true)
    if (style.startsWith('Dreamy')) expect(paths.has(dir + '000-030.sf3')).toBe(true)
  })
}
