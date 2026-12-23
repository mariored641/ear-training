import { test, expect } from '@playwright/test'

/** Listen at the speakers, and refuse every other site: the exercises must live on our own files. */
async function open(page, route) {
  const seen = { own: new Set(), outside: new Set() }
  const home = new URL(test.info().project.use.baseURL).origin
  await page.route(url => url.origin !== home && !/fonts\.(googleapis|gstatic)\.com$/.test(url.host), r => { seen.outside.add(r.request().url()); return r.abort() })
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
  await page.getByRole('button', { name: /Play Again/ }).click()
  await sounds(page)
  expect([...seen.own].filter(p => p.startsWith('/audio/own-v1/piano/')).length).toBeGreaterThan(9)
  expect([...seen.outside]).toEqual([])
})

test('guitar exercise opened directly (refresh, shared link): the first press of the play button sounds', async ({ page }) => {
  const seen = await open(page, '/exercise/G1')
  await page.waitForTimeout(600)
  await page.getByRole('button', { name: /Play Melody/ }).click()
  await sounds(page)
  expect([...seen.own].every(p => p.startsWith('/audio/own-v1/guitar/'))).toBe(true)
  expect([...seen.outside]).toEqual([])
})
