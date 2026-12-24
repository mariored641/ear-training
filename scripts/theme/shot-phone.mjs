// OUT=dir node scripts/theme/shot-phone.mjs [light|dark] [he|en] [base] — the player as an A52s shows it (touch,
// Android UA, real DPR), upright and on its side, and on a laptop. Each picture is a state a student gets to.
import { chromium } from '@playwright/test'
const [,, theme = 'dark', lang = 'he', base = 'http://localhost:5210'] = process.argv
const UA = 'Mozilla/5.0 (Linux; Android 14; SM-A528B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
const phone = (width, height) => ({ viewport: { width, height }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true, userAgent: UA })
const SIZES = { port: phone(411, 830), small: phone(360, 640), land: phone(829, 385), desk: { viewport: { width: 1440, height: 860 } } }
const id = (page, x) => page.getByTestId(x)
const lesson = async (page, n) => {
  await id(page, 'ps-tab-songs').click(); await id(page, 'templates-tab-lessons').click()
  await id(page, `lesson-btn-${n}`).click(); await page.locator('[data-testid^=lesson-load-]').first().click(); await page.waitForTimeout(300)
}
const closeDrawer = async page => { if (await page.locator('.ps.open').count()) await page.locator('.ps-tabs [aria-selected=true]').click() }
const STATES = {
  octave: async page => { await lesson(page, 2); await closeDrawer(page) },
  caged: async page => { await lesson(page, 4); await id(page, 'ps-tab-neck').click().catch(() => {}); if (!(await page.locator('.ps.open').count())) await id(page, 'ps-tab-neck').click(); await id(page, 'lf-pos-caged_G').click(); await closeDrawer(page) },
  open: async page => { await lesson(page, 2); if (!(await page.locator('.ps.open').count())) await id(page, 'ps-tab-neck').click() },
  free: async page => { await id(page, 'ps-view-neck').click(); await closeDrawer(page) },
  poly: async page => { await id(page, 'ps-view-neck').click(); if (!(await page.locator('.ps.open').count())) await id(page, 'ps-tab-neck').click(); await id(page, 'lf-polyscale').click() },
  chart: async page => { await lesson(page, 4); await id(page, 'ps-view-chart').click(); await closeDrawer(page) },
  pad: async page => { await closeDrawer(page); await page.locator('.chord-bar-btn').first().click(); for (const n of ['D', 'G', 'C']) { await id(page, `cp-note-${n}`).click(); await id(page, 'cp-next').click() } await page.locator('.chord-bar-btn').nth(3).click({ position: { x: 60, y: 30 } }) },
  key: async page => { await STATES.pad(page); await id(page, 'cp-key').click() },
}
const only = (process.env.STATES || Object.keys(STATES).join()).split(',')
const browser = await chromium.launch({ args: ['--mute-audio'] })
const jobs = Object.entries(SIZES).flatMap(([k, o]) => only.map(s => [k, o, s]))
await Promise.all(Array.from({ length: 7 }, async () => {
  while (jobs.length) {
    const [k, o, state] = jobs.shift()
    const page = await (await browser.newContext({ ...o, serviceWorkers: 'block' })).newPage()
    const errs = []
    page.on('pageerror', e => errs.push(e.message)); page.on('console', m => m.type() === 'error' && errs.push(m.text().slice(0, 200)))
    await page.addInitScript(([l, t]) => { localStorage.setItem('ear-training:language', l); localStorage.setItem('ear-training:theme', t) }, [lang, theme])
    try { await page.goto(`${base}/backing-tracks`); await id(page, 'ps-play').waitFor({ timeout: 20000 }); page.setDefaultTimeout(5000); await STATES[state](page); await page.waitForTimeout(500) } catch (e) { errs.push('STEP ' + e.message.slice(0, 170).replace(/\n/g, ' ')) }
    await page.screenshot({ path: `${process.env.OUT}/P-${k}-${state}.png`, scale: 'css' })
    if (errs.length) console.log(k, state, errs.join(' | ').slice(0, 400))
    await page.context().close()
  }
}))
await browser.close()
