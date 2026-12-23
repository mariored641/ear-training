// node snap.mjs <out.json> : computed colours of every element on every student route, 6 pages in parallel
import { createRequire } from 'node:module'; import fs from 'node:fs'
const require = createRequire('D:/Users/Documents/business/.claude/worktrees/ear-training-ui/')
const { chromium } = require('@playwright/test')
const R = ['/', '/positions', '/backing-tracks', '/looper', '/feedback', '/rhythm-training', '/category/dictation', '/category/ear-training', '/category/ear-training/melodic', '/category/ear-training/guitar', '/category/ear-training/reactive', ...['M1','M3','H1','H2','H4','F0','F1','F2','F3','F4','V1','V2','S1','S2','G1','R1','R2','1','2','3','4','4a','4b','4c'].map(s => '/exercise/' + s)]
const click = { '/backing-tracks': ['.bp-info-btn >> nth=0','.bp-info-btn >> nth=2','.bp-style-name','.bp-tab >> nth=0','.bp-tab >> nth=1','.bp-tab >> nth=3','.bp-tab >> nth=4'], '/positions': ['.tab-btn >> nth=1','.tab-btn >> nth=2'], '/exercise/4': ['.tab-button >> nth=1','.tab-button >> nth=2','.tab-button >> nth=3'], '/rhythm-training': ['.rt-tabs button >> nth=1'] }
const br = await chromium.launch(); const out = {}; const q = [...R]
const grab = p => p.evaluate(() => { const P = ['color','background-color','background-image','border-top-color','border-bottom-color','border-left-color','outline-color','box-shadow','text-shadow','fill','stroke']; const r = []
  document.querySelectorAll('body, body *').forEach(e => { if (e.closest('script,style')) return; for (const ps of [null,'::before','::after']) { const s = getComputedStyle(e, ps); if (ps && s.content === 'none') continue; r.push(e.tagName + '.' + (e.getAttribute('class') || '') + (ps || '') + '|' + P.map(x => s.getPropertyValue(x)).join('|')) } }); return r })
await Promise.all(Array.from({ length: 6 }, async () => {
  const c = await br.newContext({ viewport: { width: 1000, height: 800 }, serviceWorkers: 'block' }); const p = await c.newPage()
  await p.addInitScript(() => localStorage.setItem('ear-training:language', 'he'))
  while (q.length) { const r = q.shift(); try {
    await p.goto('http://localhost:5210' + r, { waitUntil: 'domcontentloaded' })
    await p.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' })
    await p.waitForFunction(() => document.getElementById('root').innerText.trim().length > 20 && !document.querySelector('#root > .container')?.textContent.match(/^(Loading|טוען)/), null, { timeout: 12000 }).catch(() => {}); await p.waitForTimeout(500)
    out[r] = await grab(p)
    for (const [i, s] of (click[r] || []).entries()) { await p.locator(s).dispatchEvent('click', {}, { timeout: 3000 }).catch(() => {}); await p.waitForTimeout(250); out[r + '#' + i] = await grab(p) }
  } catch (e) { out[r] = ['ERR ' + e.message.slice(0, 80)] } }
}))
await br.close(); fs.writeFileSync(process.argv[2], JSON.stringify(out)); console.log(Object.keys(out).length, 'views', Object.values(out).reduce((a, b) => a + b.length, 0), 'nodes', Object.entries(out).filter(([, v]) => v[0]?.startsWith('ERR')).map(x => x[0]))
