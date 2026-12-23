// node shot.mjs <base> <prefix> [play] — phone portrait/landscape (A52s, touch, Android UA) + desktop, in parallel
import { createRequire } from 'node:module'
const require = createRequire('D:/Users/Documents/business/.claude/worktrees/ear-training-ui/')
const { chromium } = require('@playwright/test')
const [,, base, prefix, play] = process.argv
const UA = 'Mozilla/5.0 (Linux; Android 14; SM-A528B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
const phone = (w, h) => ({ viewport: { width: w, height: h }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, userAgent: UA })
const V = { port: phone(411, 830), land: phone(829, 385), desk: { viewport: { width: 1440, height: 860 } } }
const br = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] })
await Promise.all(Object.entries(V).map(async ([k, o]) => {
  const p = await (await br.newContext({ ...o, locale: 'he-IL' })).newPage()
  const errs = []; p.on('pageerror', e => errs.push(e.message))
  await p.addInitScript(l => localStorage.setItem('ear-training:language', l), process.env.LANG_UI || 'he')
  try {
    await p.goto(base + '/backing-tracks', { waitUntil: 'domcontentloaded' })
    await p.locator('.bp-tab').last().click({ timeout: 25000 })
    await p.getByTestId('templates-tab-lessons').click()
    await p.locator('[data-testid^=lesson-btn-]').first().click()
    await p.locator('[data-testid^=lesson-load-]').first().click()
    await p.locator('.bp-tab').nth(3).click(); await p.waitForTimeout(700)
    if (play) { await p.locator('.bp-tab--play').click(); await p.locator('.bp-tab--play.playing').waitFor({ timeout: 45000 }); await p.waitForTimeout(9000) }
  } catch (e) { errs.push('STEP ' + e.message.slice(0, 200)) }
  await p.screenshot({ path: `${process.env.OUT}/${prefix}-${k}.png`, scale: 'css' })
  console.log(k, errs.join(' | ') || 'ok')
}))
await br.close()
