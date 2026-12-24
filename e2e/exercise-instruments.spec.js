import { test, expect } from '@playwright/test'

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
