import { test, expect } from '@playwright/test'
import { DEFAULT_SETTINGS_4B } from '../src/constants/harmonicDefaults.js'

/** Which recordings really sound: every audio buffer remembers the file it was decoded from. */
async function listen(page, saved) {
  await page.addInitScript(saved => {
    localStorage.setItem('ear-training:language', 'en')
    for (const [key, value] of Object.entries(saved)) localStorage.setItem(key, value)
    const files = new WeakMap(), buffers = new WeakMap()
    window.testPlayed = []
    const read = Response.prototype.arrayBuffer
    Response.prototype.arrayBuffer = async function () { const data = await read.call(this); files.set(data, this.url); return data }
    const decode = BaseAudioContext.prototype.decodeAudioData
    BaseAudioContext.prototype.decodeAudioData = function (data, ...rest) {
      const url = files.get(data)
      return decode.call(this, data, ...rest).then(buffer => { buffers.set(buffer, url); return buffer })
    }
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      const file = buffers.get(this.buffer)
      if (file) window.testPlayed.push(file.split('/').at(-2))
      return start.apply(this, args)
    }
  }, saved)
}
const played = page => page.evaluate(() => window.testPlayed)
const press = async page => {
  const play = page.getByRole('button', { name: /^▶ |With Tensions|Play Sequence/ }).first()
  await play.waitFor()
  await page.waitForTimeout(500)
  await play.click()
}

const CHORDS = ['F0', 'F1', 'F2', 'F4', 'H1', 'H2', 'H3', 'H4', 'V1', 'V2'], MELODY = ['M1', 'M2', 'M3', 'S1']
for (const id of [...CHORDS, ...MELODY]) {
  test(`${id}: the guitar on the screen is a guitar in the ears`, async ({ page }) => {
    await listen(page, { [`ear-training:${id}:instrument`]: 'guitar', [`ear-training:${id}:reference`]: 'none' })
    await page.goto(`/exercise/${id}`)
    await press(page)
    await expect.poll(async () => (await played(page)).includes('guitar'), { timeout: 12000 }).toBe(true)
    // The piano also gives the key before a melody (M1), and the soft chords under one loud voice (V2)
    if (!['M1', 'V2'].includes(id)) expect((await played(page)).filter(i => i === 'piano'), 'and nothing else').toEqual([])
  })
}

test('an exercise without a choice plays the piano, also after one that was left on the guitar', async ({ page }) => {
  await listen(page, { 'ear-training:H2:instrument': 'guitar' })
  await page.goto('/exercise/H2')
  await press(page)
  await expect.poll(async () => (await played(page)).includes('guitar'), { timeout: 12000 }).toBe(true)
  await page.evaluate(() => { history.pushState({}, '', '/exercise/F3'); dispatchEvent(new PopStateEvent('popstate')) })
  await page.waitForTimeout(800)
  await page.evaluate(() => { window.testPlayed.length = 0 })
  await press(page)
  await expect.poll(async () => (await played(page)).length, { timeout: 12000 }).toBeGreaterThan(2)
  expect(new Set(await played(page))).toEqual(new Set(['piano']))
})

test('4B opened while the guitar cannot be loaded: the question is there, and it plays when the connection is back', async ({ page }) => {
  await listen(page, {})
  await page.addInitScript(settings => localStorage.setItem('et.state.v1.exercise-4b', JSON.stringify({ v: 1, data: { settings, activeLevel: 'custom' } })), { ...DEFAULT_SETTINGS_4B, instrument: 'guitar' })
  await page.route('**/audio/own-v1/guitar/**', r => r.abort())
  await page.goto('/exercise/4b')
  const play = page.locator('.play-btn.primary')
  await play.waitFor()
  await page.waitForTimeout(1000)
  await page.unroute('**/audio/own-v1/guitar/**')
  await play.click()
  await expect.poll(async () => (await played(page)).filter(i => i === 'guitar').length, { timeout: 12000 }).toBeGreaterThan(3)
})

test('another instrument in the middle of a cadence: the cadence is played to its end', async ({ page }) => {
  await page.addInitScript(() => {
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
  await listen(page, { 'ear-training:F0:instrument': 'guitar', 'ear-training:F0:reference': 'cadence' })
  await page.goto('/exercise/F0')
  await press(page)
  await expect.poll(async () => (await played(page)).length, { timeout: 12000 }).toBeGreaterThan(5)
  await page.waitForTimeout(150)
  await page.getByRole('button', { name: 'Piano', exact: true }).click()
  await page.waitForTimeout(700)
  const quietest = await page.evaluate(async () => {            // the second and third chords
    let low = 1
    for (let i = 0; i < 25; i++) {
      const loud = Math.max(...window.testTaps.map(tap => { const block = new Float32Array(tap.fftSize); tap.getFloatTimeDomainData(block); return Math.max(...block.map(Math.abs)) }))
      low = Math.min(low, loud)
      await new Promise(done => setTimeout(done, 40))
    }
    return low
  })
  expect(quietest).toBeGreaterThan(0.005)
})
