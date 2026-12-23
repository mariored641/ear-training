// node scripts/theme/contrast.mjs <light|dark> <width> [base] — contrast of every student view, 8 pages in
// parallel (about a minute). Prints each selector + ink under 4.5:1. The full matrix is e2e/app-contrast.spec.js.
import { chromium } from '@playwright/test'
import { walkContrast, walkLayouts, routes } from '../../e2e/helpers/contrast-navigation.js'
import { scanContrast } from '../../e2e/helpers/contrast.js'
const [,, theme = 'light', width = 390, base = 'http://localhost:5210'] = process.argv
const layouts = ['stage', 'drawer', 'touch'].map(l => 'layout:' + l)
const list = [...layouts, ...[...new Set(routes)].filter(r => !/test|timing/.test(r)).sort((a, b) => (b === '/backing-tracks') - (a === '/backing-tracks'))]
const browser = await chromium.launch()
const bad = new Map()
let checked = 0
await Promise.all(Array.from({ length: 8 }, async () => {
  const context = await browser.newContext({ viewport: { width: +width, height: 900 }, serviceWorkers: 'block' })
  await context.addInitScript(t => { localStorage.setItem('ear-training:language', 'he'); localStorage.setItem('ear-training:theme', t) }, theme)
  while (list.length) {
    const route = list.shift()
    const page = await context.newPage()
    try {
      const check = async view => {
        const rows = await page.evaluate(scanContrast)
        checked += rows.length
        for (const x of rows.filter(r => r.ratio < 4.5)) {
          const key = `${x.selector} ${x.color}`
          const o = bad.get(key) || { min: 99, text: x.text, at: new Set(), bg: x.background, gradient: x.gradients.at(-1)?.slice(0, 110) || '' }
          o.min = Math.min(o.min, x.ratio); o.at.add(view); bad.set(key, o)
        }
      }
      if (route.startsWith('layout:')) await walkLayouts(page, base, route.slice(7), check)
      else await walkContrast(page, base, (_, view) => check(view), [route])
    } catch (e) { console.log('STOPPED', route, e.message.slice(0, 160).replace(/\n/g, ' ')) }
    await page.close()
  }
}))
await browser.close()
console.log(checked, 'checked;', bad.size, 'groups under 4.5')
for (const [key, o] of [...bad].sort((a, b) => a[1].min - b[1].min)) console.log(o.min.toFixed(2), key, '|', o.text.slice(0, 22), '|', o.bg, '|', o.gradient, '|', [...o.at].slice(0, 3).join(','))
