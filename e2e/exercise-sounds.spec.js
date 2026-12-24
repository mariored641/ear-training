import { test, expect } from '@playwright/test'

/** Listen at the speakers, and refuse every other site: the exercises must live on our own files. */
async function open(page, route, { slowMs = 0 } = {}) {
  const seen = { own: new Set(), outside: new Set() }
  const home = new URL(test.info().project.use.baseURL).origin
  await page.route(url => url.origin !== home && !/fonts\.(googleapis|gstatic)\.com$/.test(url.host), r => { seen.outside.add(r.request().url()); return r.abort() })
  if (slowMs) await page.route('**/audio/own-v1/**', async r => { await new Promise(done => setTimeout(done, slowMs)); await r.continue().catch(() => {}) })
  page.on('request', r => { const { pathname } = new URL(r.url()); if (pathname.startsWith('/audio/')) seen.own.add(pathname) })
  await page.addInitScript(() => {
    localStorage.setItem('ear-training:language', 'en')
    const connect = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (to, ...rest) {
      if (to instanceof AudioDestinationNode) {
        const tap = this.context.createAnalyser();
        (window.testTaps ??= []).push(tap)
        connect.call(this, tap)
      }
      return connect.call(this, to, ...rest)
    }
  })
  await page.goto(route)
  return seen
}

const level = page => page.evaluate(() => Math.max(0, ...(window.testTaps ?? []).map(tap => {
  const block = new Float32Array(tap.fftSize)
  tap.getFloatTimeDomainData(block)
  return block.reduce((a, v) => Math.max(a, Math.abs(v)), 0)
})))
const sounds = page => expect.poll(() => level(page), { timeout: 12000, intervals: [40] }).toBeGreaterThan(0.02)

test('piano exercise: plays our own piano, no other site is asked', async ({ page }) => {
  const seen = await open(page, '/exercise/M1')
  await page.getByRole('button', { name: /Play Again/ }).waitFor()
  await page.waitForTimeout(600)
  await page.getByRole('button', { name: /Play Again/ }).click()
  await sounds(page)
  expect([...seen.own].filter(p => p.startsWith('/audio/own-v1/piano/')).length).toBeGreaterThan(9)
  expect([...seen.outside]).toEqual([])
})

test('guitar exercise opened directly (refresh, shared link): the first press of the play button sounds', async ({ page }) => {
  const seen = await open(page, '/exercise/G1')
  const play = page.getByRole('button', { name: /Play Melody/ })
  await play.waitFor()
  await page.waitForTimeout(500)                  // the melody is written 150 ms after the page appears
  await play.click()
  await sounds(page)
  expect([...seen.own].every(p => p.startsWith('/audio/own-v1/guitar/'))).toBe(true)
  expect([...seen.outside]).toEqual([])
})

/** The loudest moment of the next `ms` milliseconds. */
async function loudest(page, ms) {
  let peak = 0
  for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(40)) peak = Math.max(peak, await level(page))
  return peak
}

test('leaving an exercise while its sound is still loading: nothing plays on the next screen', async ({ page }) => {
  await open(page, '/category/ear-training/guitar', { slowMs: 1500 })
  await page.goto('/exercise/G1')
  await page.waitForTimeout(500)
  await page.getByRole('button', { name: /Play Melody/ }).click()
  await page.waitForTimeout(300)
  await page.evaluate(() => { history.pushState({}, '', '/positions'); dispatchEvent(new PopStateEvent('popstate')) })
  await expect(page.getByRole('button', { name: /Play Melody/ })).toHaveCount(0)
  expect(await loudest(page, 4000)).toBeLessThan(0.01)
})

test('melodic dictation left while loading never starts', async ({ page }) => {
  await open(page, '/exercise/3', { slowMs: 1500 })
  await page.getByRole('button', { name: /^▶? ?Play/ }).first().click()
  await page.waitForTimeout(300)
  await page.evaluate(() => { history.pushState({}, '', '/positions'); dispatchEvent(new PopStateEvent('popstate')) })
  await page.waitForTimeout(1700)
  expect(await loudest(page, 5000)).toBeLessThan(0.01)
})

test('changing to the guitar while the piano loads really gives the guitar', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ear-training:M2:instrument', JSON.stringify('piano')))
  const seen = await open(page, '/exercise/M2', { slowMs: 1200 })
  await page.waitForTimeout(300)
  await page.locator('body').click({ position: { x: 5, y: 5 } })              // wakes the audio: the piano starts to load
  await expect.poll(() => [...seen.own].some(p => p.includes('/piano/'))).toBe(true)
  await page.getByRole('button', { name: /guitar/i }).first().click()
  await expect.poll(() => [...seen.own].filter(p => p.includes('/guitar/')).length, { timeout: 8000 }).toBeGreaterThan(9)
})

test('reactive exercise opened first: its chord is as loud as after a backing track', async ({ page }) => {
  await page.addInitScript(() => {
    const create = AudioContext.prototype.createAnalyser
    AudioContext.prototype.createAnalyser = function () { return window.testAnalyser = create.call(this) }
  })
  await page.addInitScript(() => localStorage.setItem('ear-training:language', 'en'))
  await page.goto('/exercise/R1')
  await page.getByRole('button', { name: /start|play|begin/i }).first().click()
  await expect.poll(() => page.evaluate(() => !!window.testAnalyser), { timeout: 15000 }).toBe(true)
  await page.waitForTimeout(3000)
  const rms = await page.evaluate(async () => {
    const block = new Float32Array(window.testAnalyser.fftSize)
    let sum = 0, n = 0
    for (let i = 0; i < 50; i++) { window.testAnalyser.getFloatTimeDomainData(block); for (const v of block) { sum += v * v; n++ } await new Promise(r => setTimeout(r, 40)) }
    return 20 * Math.log10(Math.sqrt(sum / n) + 1e-9)
  })
  expect(rms).toBeGreaterThan(-29)              // measured before the fix: -31 when nothing had played, -24 after a band
})

for (const [route, name] of [['/exercise/F1', 'a cadence'], ['/exercise/V1', 'a progression']]) {
  test(`leaving in the middle of ${name}: silence, not the rest of it over the next screen`, async ({ page }) => {
    await open(page, route)
    const play = page.getByRole('button', { name: /Play Again|Play Sequence/ }).first()
    await play.waitFor()
    await page.waitForTimeout(600)
    await play.click()
    await sounds(page)
    await page.waitForTimeout(300)
    await page.evaluate(() => { history.pushState({}, '', '/positions'); dispatchEvent(new PopStateEvent('popstate')) })
    await page.waitForTimeout(600)
    expect(await loudest(page, 4000)).toBeLessThan(0.01)
  })
}

test('a right answer and out: the next question does not start over the next screen', async ({ page }) => {
  await open(page, '/exercise/M1')
  const play = page.getByRole('button', { name: /Play Again/ })
  await play.waitFor()
  await page.waitForTimeout(600)                                 // the question is written 100 ms after the page appears
  await play.click()
  await sounds(page)
  await expect(play).toBeEnabled({ timeout: 15000 })             // the question has been played
  await page.waitForTimeout(1500)
  const answers = page.getByRole('button', { name: /^(I|II|III|IV|V|VI|VII|1|2|3|4|5|6|7)$/ })
  for (let i = 0; i < await answers.count(); i++) await answers.nth(i).click()    // one of them is right
  await page.evaluate(() => { history.pushState({}, '', '/positions'); dispatchEvent(new PopStateEvent('popstate')) })
  await page.waitForTimeout(600)
  expect(await loudest(page, 4000)).toBeLessThan(0.01)
})

test('no connection when the guitar is chosen: the piano goes on, and the guitar comes with the next play', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ear-training:F1:instrument', JSON.stringify('piano')))
  const seen = await open(page, '/exercise/F1')
  const play = page.getByRole('button', { name: /Play Again|Play Sequence/ }).first()
  await play.click()
  await sounds(page)
  await page.route('**/audio/own-v1/guitar/**', r => r.abort())
  await page.getByRole('button', { name: /guitar/i }).first().click()
  await page.waitForTimeout(600)
  await play.click()
  await sounds(page)                                             // still an exercise, not silence
  await page.unroute('**/audio/own-v1/guitar/**')
  seen.own.clear()
  await page.waitForTimeout(300)
  await play.click()
  await expect.poll(() => [...seen.own].filter(p => p.includes('/guitar/')).length, { timeout: 8000 }).toBeGreaterThan(9)
})

for (const route of ['/exercise/F1', '/exercise/M2']) {
  test(`after a phone call or a locked screen the play button wakes the audio again (${route})`, async ({ page }) => {
    await open(page, route)
    const play = page.getByRole('button', { name: /Play Again|Play Sequence/ }).first()
    await play.click()
    await sounds(page)
    await page.waitForTimeout(6000)
    await page.evaluate(() => Promise.all(window.testTaps.map(tap => tap.context.suspend())))
    await play.click()
    await sounds(page)
  })
}
