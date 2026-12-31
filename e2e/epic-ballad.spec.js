import { test, expect } from '@playwright/test'
import { pickStyle, showChart } from './helpers/player.js'

test('Epic Ballad keeps the current chords and only Dreamy offers its original chart', async ({ page }) => {
  test.setTimeout(75000)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/backing-tracks')
  await pickStyle(page, /רוק מיקסולידי חולמני|Dreamy Mixolydian Rock/)
  await showChart(page)
  await page.locator('.bp-template-original').click()
  const bars = page.locator('.chord-bar-btn, .chord-bar-split')
  await expect(bars).toHaveCount(45)
  const chart = await bars.allTextContents()
  await pickStyle(page, /בלדה אפית|Epic Ballad/)
  await expect(page.getByTestId('ps-style-chip')).toHaveText(/^(בלדה אפית|Epic Ballad)$/)
  await expect(page.getByTestId('ps-tempo-chip')).toContainText('60')
  await expect(bars).toHaveText(chart)
  await expect(page.locator('.bp-template-strip')).toHaveCount(0)
  await page.getByTestId('ps-play').click()
  await expect(bars.first()).toHaveClass(/playing/, { timeout: 15000 })
  await page.getByTestId('ps-play').click()
  await expect(page.locator('.bp-template-original')).toHaveCount(0)
})
