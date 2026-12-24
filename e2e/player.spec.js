import { test, expect } from '@playwright/test';
import { openTab, closeDrawer, loadLesson, showNeck, showChart } from './helpers/player.js';

test.describe.configure({ mode: 'parallel' });
const SIZES = { phone: [411, 830], 'small phone': [360, 640], 'phone on its side': [829, 385], laptop: [1280, 760] };
const upright = page => page.setViewportSize({ width: 411, height: 830 });

for (const [name, [width, height]] of Object.entries(SIZES)) {
  for (const drawer of ['closed', 'open']) {
    test(`${name}, drawer ${drawer}: a whole neck with the proportions of a neck, chords once, nothing cut off`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/backing-tracks');
      await loadLesson(page, 6, 'amdmem-rock');
      await expect(page.locator('.ctl-seg')).toHaveText(['Am', 'Dm', 'Em', 'Am']);
      await expect(page.locator('.chord-bar-btn')).toHaveCount(0);
      if (drawer === 'open') await openTab(page, 'neck'); else await closeDrawer(page);
      await page.waitForTimeout(200);
      const m = await page.evaluate(() => {
        const box = s => document.querySelector(s).getBoundingClientRect();
        const neck = document.querySelector('.asf-container'), cell = box('.asf-fret-cell');
        const off = [...document.querySelectorAll('.ps button, .ps-head button')].filter(b => !b.closest('.asf-container, .ps-content')).map(b => b.getBoundingClientRect())
          .filter(r => r.width && (r.left < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1)).length;
        return { row: cell.height, ratio: cell.width / cell.height, neckBottom: box('.asf-fret-numbers').bottom, transport: box('.ps-transport').top, sideways: neck.scrollWidth - neck.clientWidth, off, page: document.documentElement.scrollWidth - innerWidth };
      });
      expect(m.row).toBeGreaterThanOrEqual(15);
      expect(m.ratio).toBeGreaterThanOrEqual(1.2);          // never a table stretched downwards
      expect(m.neckBottom).toBeLessThanOrEqual(m.transport + 1);
      expect(m.sideways).toBeLessThanOrEqual(1);
      expect(m.off).toBe(0);
      expect(m.page).toBeLessThanOrEqual(0);
    });
  }
}

test('neck map: a tap moves to the nearest position, and on the free neck it scrolls there', async ({ page }) => {
  await upright(page);
  await page.goto('/backing-tracks');
  await loadLesson(page, 6, 'amdmem-rock');
  const map = page.getByTestId('neck-map');
  await expect(map).toBeVisible();
  const frame = () => page.locator('.nm-window').getAttribute('x').then(Number);
  const before = await frame();
  await map.click({ position: { x: 330, y: 30 } });
  await expect.poll(frame).toBeGreaterThan(before);
  await openTab(page, 'neck');
  await expect(page.getByTestId('lf-pos-caged_G')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('lf-mode-free').click();
  await closeDrawer(page);
  await map.click({ position: { x: 330, y: 30 } });
  await expect.poll(() => page.locator('.asf-container').evaluate(n => n.scrollLeft)).toBeGreaterThan(300);
  await expect.poll(frame).toBeGreaterThan(150);
});

test('every button that opens something closes it on the second press', async ({ page }) => {
  await upright(page);
  await page.goto('/backing-tracks');
  const drawer = page.locator('.ps-content');
  for (const id of ['ps-style-chip', 'ps-key-chip', 'ps-tempo-chip', ...['neck', 'track', 'practice', 'mixer', 'songs', 'more'].map(t => `ps-tab-${t}`)]) {
    await page.getByTestId(id).click();
    await expect(drawer, id).toHaveCount(1);
    await page.getByTestId(id).click();
    await expect(drawer, id).toHaveCount(0);
  }
  // A page inside a tab: the same tab closes it, and Back goes one step.
  await openTab(page, 'neck');
  await page.getByTestId('lf-polyscale').click();
  await expect(page.locator('.bp-popup--polyscale')).toBeVisible();
  await page.getByTestId('ps-page-back').click();
  await expect(page.getByTestId('lf-polyscale')).toBeVisible();
  await page.getByTestId('lf-polyscale').click();
  await page.getByTestId('ps-tab-neck').click();
  await expect(drawer).toHaveCount(0);
  await page.locator('.gt-fab-main').click();
  await expect(page.locator('.gt-cluster.open')).toHaveCount(1);
  await page.locator('.gt-fab-main').click();
  await expect(page.locator('.gt-cluster.open')).toHaveCount(0);
});

test('scale per chord: opens, a scale for one chord changes the neck on that chord only', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/backing-tracks');
  await loadLesson(page, 6, 'amdmem-rock');
  await openTab(page, 'neck');
  await page.getByTestId('lf-polyscale').click();                       // from a position: it moves to the whole neck by itself
  await page.locator('.bp-poly-mode-btn').nth(2).click();
  await page.locator('.bp-poly-row').first().locator('.bp-poly-select-scale').selectOption('dorian');
  await expect(page.locator('.ps-scale')).toContainText(/Dorian|דורי/);
  await expect(page.locator('.bp-poly-master input')).toBeChecked();
  await page.getByTestId('ps-page-back').click();
  await expect(page.getByTestId('lf-mode-free')).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(page.locator('.ps-scale')).toContainText(/Dorian|דורי/);
});

test("the phone's Back button closes the drawer or the chord pad, not the page", async ({ page }) => {
  await upright(page);
  await page.goto('/');
  await page.goto('/backing-tracks');
  await page.getByTestId('ps-key-chip').click();
  await page.goBack();
  await expect(page.locator('.ps-content')).toHaveCount(0);
  await page.locator('.chord-bar-btn').first().click();
  await expect(page.getByTestId('chord-pad')).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('chord-pad')).toHaveCount(0);
  await expect(page).toHaveURL(/backing-tracks/);
});

test.describe('chord pad', () => {
  const bars = page => page.locator('.chord-bar-btn, .chord-bar-split');
  const names = page => bars(page).evaluateAll(all => all.map(b => [...b.querySelectorAll('.chord-name, .chord-half-btn')].map(s => s.textContent).join('|')));
  test.beforeEach(async ({ page }) => { await upright(page); await page.goto('/backing-tracks'); await bars(page).first().click(); });

  test('a run of chords without leaving the pad, and a new bar at the end', async ({ page }) => {
    for (const n of ['D', 'G', 'C', 'A', 'F']) {
      await page.getByTestId(`cp-note-${n}`).click();
      await page.getByTestId('cp-next').click();
    }
    expect(await names(page)).toEqual(['Dm7', 'G7', 'Cmaj7', 'Am7', 'Fmaj7']);
    await page.getByTestId('cp-done').click();
    await expect(bars(page)).toHaveCount(5);                            // the empty bar after the last one is not added
  });

  test('type, black key, bass, undo', async ({ page }) => {
    await page.getByTestId('cp-note-A#').click();
    await page.getByTestId('cp-type-7b9').click();
    expect((await names(page))[0]).toBe('B♭7♭9');
    await page.getByTestId('cp-type-m').click();
    await page.getByTestId('cp-bass').click();
    await page.getByTestId('cp-note-F').click();
    expect((await names(page))[0]).toBe('B♭m/F');
    await page.getByTestId('cp-undo').click();
    expect((await names(page))[0]).toBe('B♭m');
    await page.getByTestId('cp-delete').click();
    await expect(bars(page)).toHaveCount(3);
    await page.getByTestId('cp-undo').click();
    await expect(bars(page)).toHaveCount(4);
    expect((await names(page))[0]).toBe('B♭m');
  });

  test('two chords in a bar: by the button, by tapping the right half, and back to one', async ({ page }) => {
    await page.getByTestId('cp-div-2').click();
    await page.getByTestId('cp-note-G').click();
    await page.getByTestId('cp-next').click();                          // on to bar 2
    const second = bars(page).nth(1);
    const box = await second.boundingBox();
    await second.click({ position: { x: box.width - 12, y: box.height / 2 } });
    await page.getByTestId('cp-note-F').click();
    expect((await names(page)).slice(0, 2)).toEqual(['Cmaj7|G7', 'Cmaj7|Fmaj7']);
    await page.getByTestId('cp-div-1').click();
    expect((await names(page))[1]).toBe('Cmaj7');
  });

  test('four chords in a bar: each beat has its place, and all four are readable', async ({ page }) => {
    await page.getByTestId('cp-div-4').click();
    for (const n of ['D', 'G', 'F#']) { await page.getByTestId(`cp-note-${n}`).click(); await page.getByTestId('cp-next').click(); }
    expect((await names(page))[0]).toBe('Cmaj7|Dm7|G7|G♭7');
    await expect(page.locator('.cp-where')).toContainText('2');           // on to bar 2
    const bar = bars(page).first();
    const box = await bar.boundingBox();
    await bar.click({ position: { x: box.width * 0.8, y: box.height * 0.3 } });
    await expect(page.locator('.cp-now')).toHaveText('Dm7');               // right side of the upper row = beat 2
    const cut = await bar.locator('.chord-half-btn').evaluateAll(all => all.filter(s => { const r = document.createRange(); r.selectNodeContents(s); return r.getBoundingClientRect().width > s.getBoundingClientRect().width + 1; }).map(s => s.textContent));
    expect(cut).toEqual([]);
    await page.getByTestId('cp-div-2').click();
    expect((await names(page))[0]).toBe('Cmaj7|G7');
  });

  test('the chart stays in view with the bar being entered, also deep in a long form', async ({ page }) => {
    await page.getByTestId('cp-done').click();
    await openTab(page, 'songs');
    await page.locator('.lib-search').fill('Desafinado');
    await page.locator('.lib-item').first().click();
    await showChart(page);
    await bars(page).last().click();
    const pad = await page.getByTestId('chord-pad').boundingBox();
    await expect.poll(() => page.locator('.at-cursor').boundingBox().then(b => b.y + b.height)).toBeLessThanOrEqual(pad.y);
    expect(pad.y + pad.height).toBeLessThanOrEqual(831);
  });

  test('the key is on the pad: changing it changes the suggestions, not the chords already entered', async ({ page }) => {
    await page.getByTestId('cp-note-E').click();
    expect((await names(page))[0]).toBe('Em7');
    const before = await names(page);
    await page.getByTestId('cp-key').click();
    await expect(page.getByTestId('cp-keys')).toBeVisible();
    await page.getByTestId('cp-key').click();                           // the same button closes it
    await expect(page.getByTestId('cp-keys')).toHaveCount(0);
    await page.getByTestId('cp-key').click();
    await page.getByTestId('cp-key-E-major').click();
    await expect(page.getByTestId('cp-keys')).toHaveCount(0);
    expect(await names(page)).toEqual(before);
    await page.getByTestId('cp-next').click();
    await page.getByTestId('cp-note-E').click();
    await page.getByTestId('cp-next').click();
    await page.getByTestId('cp-note-F#').click();
    expect((await names(page)).slice(0, 3)).toEqual(['Em7', 'Emaj7', 'F♯m7']);
    for (let i = 0; i < 3; i++) await page.getByTestId('cp-undo').click(); // F♯m7, Emaj7, the key
    expect(await names(page)).toEqual(before);
    await expect(page.getByTestId('cp-key')).toContainText('C');
    // The neck follows the new key.
    await page.getByTestId('cp-key').click();
    await page.getByTestId('cp-key-F#-minor').click();
    await page.getByTestId('cp-done').click();
    await showNeck(page);
    await expect(page.locator('.ps-scale')).toContainText(/F♯|F#/);
  });

  test('a computer keyboard enters chords too', async ({ page }) => {
    await page.keyboard.type('d');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.type('g');
    expect((await names(page)).slice(0, 2)).toEqual(['Dm7', 'G7']);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('chord-pad')).toHaveCount(0);
  });
});

test('fret lines stay straight across strings on the whole neck', async ({ page }) => {
  await page.goto('/backing-tracks');
  await showNeck(page);
  const lefts = await page.locator('.asf-string-row').evaluateAll(rows => (
    rows.map(r => Math.round(r.querySelectorAll('.asf-fret-cell')[4].getBoundingClientRect().left))
  ));
  expect(new Set(lefts).size).toBe(1);
});

test('the next chord breathes on the timeline and on the neck together', async ({ page }) => {
  test.setTimeout(60000);
  await page.goto('/backing-tracks');
  await loadLesson(page, 6, 'amdmem-rock');
  await page.getByTestId('ps-play').click();
  await expect(page.locator('.ctl-pulse')).toHaveCount(1, { timeout: 40000 });
  const samples = await page.evaluate(async () => {
    const out = [];
    const until = performance.now() + 5000;
    while (performance.now() < until) {
      await new Promise(requestAnimationFrame);
      const pulse = document.querySelector('.ctl-pulse');
      const ring = [...document.querySelectorAll('.asf-note')].map(n => /255 155 143\) \/ ([\d.]+)\)/.exec(n.style.boxShadow)?.[1]).find(Boolean);
      out.push([pulse ? Number(pulse.style.opacity) : 0, ring ? ring / 0.65 : 0]);
    }
    return out;
  });
  expect(Math.max(...samples.map(s => s[0]))).toBeGreaterThan(0.5);
  expect(samples.filter(([a, b]) => Math.abs(a - b) > 0.02)).toEqual([]);
});

test('the wood theme is remembered and applied before the first paint', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'light');
  await page.getByTestId('theme-switcher').click();
  await page.reload({ waitUntil: 'commit' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});
