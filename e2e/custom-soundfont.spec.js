import { test, expect } from '@playwright/test'
import { GENRE_CATALOG } from '../src/data/backingStyleCatalog.js'
import { drumKitFor } from '../src/constants/drumKits.js'

// One style per drum kit, the upright piano (blues) and both amplifier guitars.
// ALL_STYLES=1 plays the whole catalogue (about five minutes).
const SAMPLE = ['jazz_medium', 'jazz_brushes', 'latin_mambo', 'rock_strip', 'blues_chicago', 'tpl_dreamy_d_mixo']
const catalogue = GENRE_CATALOG.flatMap(c => c.subtypes).filter(s => !s.id.startsWith('ambient_'))
const styles = process.env.ALL_STYLES ? catalogue : catalogue.filter(s => SAMPLE.includes(s.id))
const ALSO = { blues_chicago: ['000-003'], rock_strip: ['000-029', '000-030'], tpl_dreamy_d_mixo: ['000-029', '000-030'], jazz_medium: ['000-000', '000-032'] }
const CEILING = 10 ** (-0.9 / 20)            // the master bus never passes -1 dBFS

test('custom library: every style plays its own instruments through the master bus, without clipping', async ({ page }) => {
  test.setTimeout(30000 + styles.length * 20000)
  const paths = new Set()
  const warnings = []
  page.on('response', response => {
    const path = new URL(response.url()).pathname
    if (path.startsWith('/soundfonts/') && response.ok()) paths.add(path)
  })
  page.on('console', m => { if (m.type() === 'warning' && m.text().startsWith('[SFP]')) warnings.push(m.text()) })
  await page.addInitScript(() => {
    localStorage.setItem('ear-training:language', 'en')
    // Observe the existing output analyser and the nodes that are created, without changing the signal path.
    const create = AudioContext.prototype.createAnalyser
    AudioContext.prototype.createAnalyser = function () { return window.testAnalyser = create.call(this) }
    const Node = window.AudioWorkletNode
    window.testWorklets = []
    window.AudioWorkletNode = class extends Node {
      constructor(ctx, name, options) { super(ctx, name, options); window.testWorklets.push(name) }
    }
  })
  await page.goto('/backing-tracks')
  const report = []
  for (const style of styles) {
    await page.locator('[data-testid=ps-style-chip]').click()
    await page.locator('.bp-genre-item').filter({ hasText: style.label }).first().click()
    await expect(page.locator('[data-testid=ps-style-chip]')).toContainText(style.label)
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible({ timeout: 20000 })
    // Sample past the count-in, so a lone metronome click cannot pass.
    await page.waitForTimeout(4500)
    const { peak, rms } = await page.evaluate(async () => {
      const a = window.testAnalyser, b = new Float32Array(a.fftSize)
      let peak = 0, sum = 0, n = 0
      for (let i = 0; i < 80; i++) {
        a.getFloatTimeDomainData(b)
        for (const v of b) { peak = Math.max(peak, Math.abs(v)); sum += v * v; n++ }
        await new Promise(r => setTimeout(r, 40))
      }
      return { peak, rms: Math.sqrt(sum / n) }
    })
    report.push(`${style.id} peak ${(20 * Math.log10(peak + 1e-9)).toFixed(1)} rms ${(20 * Math.log10(rms + 1e-9)).toFixed(1)} dBFS`)
    expect(rms, `${style.id} is audible`).toBeGreaterThan(0.02)
    expect(peak, `${style.id} does not clip`).toBeLessThan(CEILING)
    const kit = `128-${String(drumKitFor(style.id).program).padStart(3, '0')}`
    for (const file of [kit, ...(ALSO[style.id] ?? [])]) {
      if (style.id === 'country_bluegrass' || style.id === 'jazz_hot_club') break                     // no drums
      expect([...paths].some(p => p.endsWith(`/${file}.sf3`)), `${style.id} loads ${file}`).toBe(true)
    }
    // A second press while the ending plays stops at once.
    await page.getByRole('button', { name: 'Stop', exact: true }).click()
    await page.waitForTimeout(150)
    const stop = page.getByRole('button', { name: 'Stop', exact: true })
    if (await stop.isVisible().catch(() => false)) await stop.click().catch(() => {})
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible({ timeout: 20000 })
  }
  console.log(report.join('\n'))
  expect(await page.evaluate(() => window.testWorklets)).toContain('master-bus')
  expect(warnings).toEqual([])
  const manifest = [...paths].find(p => p.endsWith('/manifest.json'))
  expect(manifest).toMatch(/^\/soundfonts\/custom-v1\/[0-9a-f]{16}\/manifest\.json$/)
  const dir = manifest.slice(0, -'manifest.json'.length)
  expect([...paths].every(path => path.startsWith(dir))).toBe(true)
})

test('changing the style mid-song starts the new one cleanly, and leaving the page ends the music', async ({ page }) => {
  test.setTimeout(90000)
  await page.addInitScript(() => {
    localStorage.setItem('ear-training:language', 'en')
    const create = AudioContext.prototype.createAnalyser
    AudioContext.prototype.createAnalyser = function () { return window.testAnalyser = create.call(this) }
    // Count what the app really sends to the synth.
    window.testNotes = []
    const Node = window.AudioWorkletNode
    window.AudioWorkletNode = class extends Node {
      constructor(ctx, name, options) {
        super(ctx, name, options)
        const post = this.port.postMessage.bind(this.port)
        this.port.postMessage = (message, ...rest) => {
          if (message?.method === 'midiNoteOn') window.testNotes.push({ t: performance.now(), ch: message.args[0], key: message.args[1] })
          return post(message, ...rest)
        }
      }
    }
  })
  const pick = async label => {
    await page.locator('[data-testid=ps-style-chip]').click()
    await page.locator('.bp-genre-item').filter({ hasText: label }).first().click()
    await expect(page.locator('[data-testid=ps-style-chip]')).toContainText(label)
  }
  const kicksPerSecond = () => page.evaluate(async () => {
    const from = performance.now()
    await new Promise(r => setTimeout(r, 6000))
    return window.testNotes.filter(n => n.t >= from && n.ch === 9 && n.key === 36).length / 6
  })
  const level = () => page.evaluate(async () => {
    const a = window.testAnalyser, b = new Float32Array(a.fftSize)
    let peak = 0
    for (let i = 0; i < 20; i++) { a.getFloatTimeDomainData(b); for (const v of b) peak = Math.max(peak, Math.abs(v)); await new Promise(r => setTimeout(r, 40)) }
    return peak
  })

  await page.goto('/backing-tracks')
  // A pack of an earlier edition, as a returning visitor has it on the device.
  const cache = (mode, act) => page.evaluate(([mode, act]) => new Promise((resolve, reject) => {
    const open = indexedDB.open('ear-training', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('sf2-cache')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const store = open.result.transaction('sf2-cache', mode).objectStore('sf2-cache')
      const request = act === 'put' ? store.put(new ArrayBuffer(8), 'sf3-custom-v1-0123456789abcdef:000-000.sf3') : store.getAllKeys()
      request.onsuccess = () => { resolve(request.result); open.result.close() }
    }
  }), [mode, act])
  await cache('readwrite', 'put')
  await pick('Classic Rock')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible({ timeout: 20000 })
  await page.waitForTimeout(5000)
  const alone = await kicksPerSecond()
  expect(alone).toBeGreaterThan(.5)
  const cached = await cache('readonly', 'keys')
  expect(cached.filter(k => k.includes('0123456789abcdef')), 'packs of earlier editions are cleared').toEqual([])
  expect(cached.filter(k => k.startsWith('sf3-custom-v1-')).length).toBeGreaterThan(2)

  await pick('Sunset Strip')                      // while it plays
  await page.waitForTimeout(4000)
  await pick('Classic Rock')                      // and back
  await page.waitForTimeout(6000)
  const again = await kicksPerSecond()
  expect(again, 'one drummer, not two').toBeLessThan(alone * 1.5)
  expect(again).toBeGreaterThan(alone * .5)

  await page.locator('[data-testid=ps-style-chip]').click({ trial: true }).catch(() => {})
  await page.evaluate(() => { history.pushState({}, '', '/positions'); dispatchEvent(new PopStateEvent('popstate')) })
  await page.waitForTimeout(3500)
  const count = await page.evaluate(() => window.testNotes.length)
  await page.waitForTimeout(1500)
  expect(await page.evaluate(() => window.testNotes.length), 'no more notes after leaving').toBe(count)
  expect(await level()).toBeLessThan(.02)
})

test('pedal steel: the ballad loads it and bends one string while the other rings', async ({ page }) => {
  test.setTimeout(60000)
  const packs = new Set()
  page.on('response', r => { if (r.url().endsWith('.sf3') && r.ok()) packs.add(r.url().slice(-11)) })
  await page.addInitScript(() => {
    localStorage.setItem('ear-training:language', 'en')
    window.testSteel = []
    const Node = window.AudioWorkletNode
    window.AudioWorkletNode = class extends Node {
      constructor(ctx, name, options) {
        super(ctx, name, options)
        const post = this.port.postMessage.bind(this.port)
        this.port.postMessage = (message, ...rest) => {
          if (/^midiNoteO/.test(message?.method ?? '') && message.args[0] === 4) window.testSteel.push({ on: message.method === 'midiNoteOn', key: message.args[1] })
          return post(message, ...rest)
        }
      }
    }
  })
  await page.goto('/backing-tracks')
  await page.locator('[data-testid=ps-style-chip]').click()
  await page.locator('.bp-genre-item').filter({ hasText: 'Nashville Ballad' }).first().click()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  // Keys below 40 are the slides (src/lib/style-engine/pedalSteel.js).
  await expect.poll(() => page.evaluate(() => window.testSteel.some(n => n.on && n.key < 40)), { timeout: 40000 }).toBe(true)
  const notes = await page.evaluate(() => window.testSteel)
  const slide = notes.findIndex(n => n.on && n.key < 40), from = notes[slide].key + 49
  expect(notes.slice(0, slide + 1).some(n => n.on && n.key === from)).toBe(true)       // the string it was bent from
  const held = new Set()
  for (const n of notes.slice(0, slide)) n.on ? held.add(n.key) : held.delete(n.key)
  held.delete(from)
  expect(held.size).toBe(1)                                                             // the other string still rings
  expect([...packs]).toContain('000-107.sf3')
})

test('practice mode: the band is in the new key from the first bar of the round, together with the screen', async ({ page }) => {
  test.setTimeout(60000)
  await page.addInitScript(() => {
    localStorage.setItem('ear-training:language', 'en')
    localStorage.setItem('et.state.v1.backing-practice', JSON.stringify({ v: 1, data: { tempoEnabled: false, tempoAmount: 5, tempoEvery: 1, transposeEnabled: true, transposeSemitones: 2, transposeEvery: 1 } }))
    window.testBass = []
    const Node = window.AudioWorkletNode
    window.AudioWorkletNode = class extends Node {
      constructor(ctx, name, options) {
        super(ctx, name, options)
        const post = this.port.postMessage.bind(this.port)
        this.port.postMessage = (message, ...rest) => {
          if (message?.method === 'midiNoteOn' && message.args[0] === 1) window.testBass.push({ t: performance.now(), key: message.args[1] })
          return post(message, ...rest)
        }
      }
    }
  })
  await page.goto('/backing-tracks')
  await page.locator('[data-testid=ps-style-chip]').click()
  await page.locator('.bp-genre-item').filter({ hasText: 'Funk' }).first().click()
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  // The first chord on the screen turns from C to D: which note did the bass play around that moment?
  await expect(page.locator('.chord-bar-btn .chord-name').first()).toHaveText(/^D(?!b)/, { timeout: 25000 })
  const turned = await page.evaluate(() => performance.now())
  await page.waitForTimeout(400)
  const bass = await page.evaluate(() => window.testBass)
  const downbeat = bass.filter(n => Math.abs(n.t - turned) < 400).sort((a, b) => Math.abs(a.t - turned) - Math.abs(b.t - turned))[0]
  expect(downbeat.key % 12).toBe(2)
  expect(bass[0].key % 12).toBe(0)
})

test('ambient: a pad chosen first is as loud as one chosen after a band', async ({ page }) => {
  test.setTimeout(60000)
  await page.addInitScript(() => {
    localStorage.setItem('ear-training:language', 'en')
    const create = AudioContext.prototype.createAnalyser
    AudioContext.prototype.createAnalyser = function () { return window.testAnalyser = create.call(this) }
  })
  await page.goto('/backing-tracks')
  const listen = async style => {
    await page.locator('[data-testid=ps-style-chip]').click()
    await page.locator('.bp-genre-item').filter({ hasText: style }).first().click()
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible({ timeout: 20000 })
    await page.waitForTimeout(1500)
    const rms = await page.evaluate(async () => {
      const block = new Float32Array(window.testAnalyser.fftSize)
      let sum = 0, n = 0
      for (let i = 0; i < 60; i++) { window.testAnalyser.getFloatTimeDomainData(block); for (const v of block) { sum += v * v; n++ } await new Promise(r => setTimeout(r, 40)) }
      return Math.sqrt(sum / n)
    })
    const stop = page.getByRole('button', { name: 'Stop', exact: true })
    for (let i = 0; i < 2 && await stop.isVisible().catch(() => false); i++) { await stop.click().catch(() => {}); await page.waitForTimeout(200) }
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible({ timeout: 20000 })
    return 20 * Math.log10(rms)
  }
  const first = await listen('Warm Pad')
  await listen('Sunset Strip')
  const after = await listen('Warm Pad')
  expect(first).toBeGreaterThan(-24)
  expect(Math.abs(first - after)).toBeLessThan(1.5)
})

test('trying style after style does not pile up instruments, and an earlier style still plays when it comes back', async ({ page }) => {
  test.setTimeout(90000)
  await page.addInitScript(() => {
    localStorage.setItem('ear-training:language', 'en')
    window.testLoads = { load: 0, unload: 0 }
    const create = AudioContext.prototype.createAnalyser
    AudioContext.prototype.createAnalyser = function () { return window.testAnalyser = create.call(this) }
    const Node = window.AudioWorkletNode
    window.AudioWorkletNode = class extends Node {
      constructor(ctx, name, options) {
        super(ctx, name, options)
        const post = this.port.postMessage.bind(this.port)
        this.port.postMessage = (message, ...rest) => {
          if (message?.method === 'loadSFont') window.testLoads.load++
          if (message?.method === 'unloadSFont') window.testLoads.unload++
          return post(message, ...rest)
        }
      }
    }
  })
  await page.goto('/backing-tracks')
  const play = async label => {
    await page.locator('[data-testid=ps-style-chip]').click()
    await page.locator('.bp-genre-item').filter({ hasText: label }).first().click()
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible({ timeout: 20000 })
    await page.waitForTimeout(3500)
    const peak = await page.evaluate(async () => {
      const block = new Float32Array(window.testAnalyser.fftSize)
      let peak = 0
      for (let i = 0; i < 40; i++) { window.testAnalyser.getFloatTimeDomainData(block); for (const v of block) peak = Math.max(peak, Math.abs(v)); await new Promise(r => setTimeout(r, 40)) }
      return peak
    })
    const stop = page.getByRole('button', { name: 'Stop', exact: true })
    for (let i = 0; i < 2 && await stop.isVisible().catch(() => false); i++) { await stop.click().catch(() => {}); await page.waitForTimeout(150) }
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible({ timeout: 20000 })
    expect(peak, `${label} sounds`).toBeGreaterThan(0.05)
  }
  for (const label of ['Sunset Strip', 'Mambo', 'Bluegrass', 'Medium Swing', 'Sunset Strip']) await play(label)
  const { load, unload } = await page.evaluate(() => window.testLoads)
  console.log('instruments loaded', load, 'and let go', unload)
  expect(unload).toBeGreaterThan(0)
  expect(load - unload).toBeLessThan(20)
})

/** Every note the app sends to the synth, and packs that take their time. */
async function openSlow(page, slowMs) {
  await page.addInitScript(() => {
    localStorage.setItem('ear-training:language', 'en')
    window.testNotes = []
    const Node = window.AudioWorkletNode
    window.AudioWorkletNode = class extends Node {
      constructor(ctx, name, options) {
        super(ctx, name, options)
        const post = this.port.postMessage.bind(this.port)
        this.port.postMessage = (message, ...rest) => {
          if (message?.method === 'midiNoteOn') window.testNotes.push({ ch: message.args[0], key: message.args[1] })
          return post(message, ...rest)
        }
      }
    }
  })
  await page.route('**/*.sf3', async r => { await new Promise(done => setTimeout(done, slowMs)); await r.continue().catch(() => {}) })
  await page.goto('/backing-tracks')
}
const notes = page => page.evaluate(() => window.testNotes.length)

test('leaving while a style is still loading: the band does not start on the next screen', async ({ page }) => {
  test.setTimeout(60000)
  await openSlow(page, 2500)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await page.waitForTimeout(800)
  await page.evaluate(() => { history.pushState({}, '', '/positions'); dispatchEvent(new PopStateEvent('popstate')) })
  await page.waitForTimeout(9000)
  expect(await notes(page)).toBe(0)
})

test('another style chosen while the first one loads: the new one plays, once', async ({ page }) => {
  test.setTimeout(60000)
  await openSlow(page, 1500)
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await page.waitForTimeout(500)
  await page.locator('[data-testid=ps-style-chip]').click()
  await page.locator('.bp-genre-item').filter({ hasText: 'Bluegrass' }).first().click()      // the style without drums
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible({ timeout: 20000 })
  await expect.poll(() => notes(page), { timeout: 15000 }).toBeGreaterThan(30)
  await page.waitForTimeout(4000)
  const played = await page.evaluate(() => window.testNotes.slice(20))
  expect(played.filter(n => n.ch === 9 && [35, 36, 38, 42].includes(n.key)), 'no drummer of the first style').toEqual([])
})

const pick = async (page, label) => {
  await page.locator('[data-testid=ps-style-chip]').click()
  await page.locator('.bp-genre-item').filter({ hasText: label }).first().click()
  await expect(page.locator('[data-testid=ps-style-chip]')).toContainText(label)
}

for (const label of ['Funk', 'Jazz Waltz']) {
  test(`another key chosen in mid-song: the band goes with the screen (${label})`, async ({ page }) => {
    test.setTimeout(60000)
    await openSlow(page, 0)
    await pick(page, label)
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible({ timeout: 20000 })
    await expect.poll(() => page.evaluate(() => window.testNotes.filter(n => n.ch !== 9).length), { timeout: 20000 }).toBeGreaterThan(20)
    await page.getByTestId('ps-key-chip').click()
    await page.locator('.ps-keys button').filter({ hasText: /^(G♭|Gb|F♯|F#)$/ }).click()
    await page.waitForTimeout(3500)                         // the bar that is playing, and the look-ahead
    const from = await notes(page)
    await page.waitForTimeout(6000)
    const keys = await page.evaluate(from => window.testNotes.slice(from).filter(n => n.ch !== 9).map(n => n.key % 12), from)
    expect(keys.length).toBeGreaterThan(10)
    // G flat major shares only two notes with C major
    expect(keys.filter(k => [0, 2, 4, 7, 9].includes(k)).length / keys.length).toBeLessThan(0.2)
  })
}

test('a saved pad opened while a band plays: the band is gone', async ({ page }) => {
  test.setTimeout(60000)
  await openSlow(page, 0)
  await pick(page, 'Warm Pad')
  await page.getByTestId('ps-tab-songs').click()
  await page.getByRole('button', { name: 'My Progressions' }).click()
  await page.getByRole('button', { name: 'Save current progression' }).click()
  await page.getByPlaceholder('Progression name…').fill('Evening pad')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Evening pad')).toBeVisible()
  await page.keyboard.press('Escape')
  await pick(page, 'Funk')
  await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(() => notes(page), { timeout: 25000 }).toBeGreaterThan(40)
  await page.getByTestId('ps-tab-songs').click()
  await page.getByRole('button', { name: 'My Progressions' }).click()
  await page.getByText('Evening pad').click()
  await page.waitForTimeout(3000)
  const from = await notes(page)
  await page.waitForTimeout(9000)
  const after = await page.evaluate(from => window.testNotes.slice(from), from)
  expect(after.length, 'the pad plays').toBeGreaterThan(2)
  expect(after.filter(n => n.ch === 9 || n.ch === 1), 'no drums, no bass').toEqual([])
})
