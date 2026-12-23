// OUT=dir node scripts/theme/shot-layouts.mjs <stage|drawer|touch> [light|dark] [he|en] [lesson 1-..] [base]
// The A52s upright and on its side (touch, Android UA, real DPR) and a laptop: idle, playing, one panel open.
import { chromium } from '@playwright/test'
const [,, layout, theme = 'dark', lang = 'he', lesson = '4', base = 'http://localhost:5210'] = process.argv
const UA = 'Mozilla/5.0 (Linux; Android 14; SM-A528B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
const phone = (width, height) => ({ viewport: { width, height }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, userAgent: UA })
const V = { port: phone(411, 830), land: phone(829, 385), desk: { viewport: { width: 1440, height: 860 } } }
const PANEL = { stage: '[data-testid=ps-settings]', drawer: '[data-testid=ps-tab-track]', touch: '[data-testid=ps-open-position]' }
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] })
await Promise.all(Object.entries(V).map(async ([k, o]) => {
  const page = await (await browser.newContext({ ...o, serviceWorkers: 'block' })).newPage()
  const errs = []
  page.on('pageerror', e => errs.push(e.message)); page.on('console', m => m.type() === 'error' && errs.push(m.text().slice(0, 200)))
  await page.addInitScript(([l, t]) => { localStorage.setItem('ear-training:language', l); localStorage.setItem('ear-training:theme', t) }, [lang, theme])
  const shot = n => page.screenshot({ path: `${process.env.OUT}/L-${layout}-${k}-${n}.png`, scale: 'css' })
  try {
    await page.goto(`${base}/backing-tracks?layout=${layout}`, { waitUntil: 'domcontentloaded' })
    await page.locator(layout === 'drawer' ? '[data-testid=ps-tab-songs]' : layout === 'stage' ? '[data-testid=ps-songs]' : '[data-testid=ps-open-songs]').click({ timeout: 25000 })
    await page.getByTestId('templates-tab-lessons').click()
    await page.getByTestId(`lesson-btn-${lesson}`).click(); await page.locator('[data-testid^=lesson-load-]').first().click()
    await page.waitForTimeout(500); await shot('1idle')
    await page.locator(PANEL[layout]).click(); await page.waitForTimeout(400); await shot('2panel')
    await page.keyboard.press('Escape'); await page.waitForTimeout(200)
    if (await page.getByTestId('ps-close').isVisible().catch(() => false)) await page.getByTestId('ps-close').click()
    await page.getByTestId('ps-play').click(); await page.locator('.ps-play.playing').waitFor({ timeout: 40000 })
    await page.locator('.ctl-head').first().evaluate(h => new Promise((ok, no) => { const t = Date.now(); (function f() { if (h.closest('.ctl').querySelector('.ctl-head[style*="opacity: 1"]')) return ok(); if (Date.now() - t > 15000) return no(new Error('no playhead')); requestAnimationFrame(f) })() }))
    await page.waitForTimeout(1500); await shot('3play')
  } catch (e) { errs.push('STEP ' + e.message.slice(0, 220).replace(/\n/g, ' ')); await shot('9err') }
  console.log(layout, k, errs.join(' | ') || 'ok')
}))
await browser.close()
