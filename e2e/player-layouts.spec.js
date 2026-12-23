import { test, expect } from '@playwright/test';

test.describe.configure({ mode: 'parallel' });
const SIZES = { phone: [411, 830], 'small phone': [360, 640], 'phone on its side': [829, 385], laptop: [1280, 760] };
const SONGS = { stage: 'ps-songs', drawer: 'ps-tab-songs', touch: 'ps-open-songs' };

async function openLesson(page, layout) {
  await page.goto(`/backing-tracks?layout=${layout}`);
  await page.getByTestId(SONGS[layout]).click();
  await page.getByTestId('templates-tab-lessons').click();
  await page.getByTestId('lesson-btn-6').click();
  await page.getByTestId('lesson-load-amdmem-rock').click();
  await expect(page.getByTestId('chord-timeline')).toBeVisible();
}

for (const layout of Object.keys(SONGS)) {
  for (const [name, [width, height]] of Object.entries(SIZES)) {
    test(`${layout} on a ${name}: whole neck in view, controls on screen, chords once`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openLesson(page, layout);
      await expect(page.locator('.ctl-seg')).toHaveText(['Am', 'Dm', 'Em', 'Am']);
      await expect(page.locator('.chord-bar-btn')).toHaveCount(0);
      const m = await page.evaluate(() => {
        const box = s => document.querySelector(s).getBoundingClientRect();
        const board = box('.asf-fretboard'), numbers = box('.asf-fret-numbers'), play = box('[data-testid=ps-play]'), neck = document.querySelector('.asf-container');
        const off = [...document.querySelectorAll('.ps button, .ps-head button')].filter(b => !b.closest('.asf-container, .ps-tab-content')).map(b => b.getBoundingClientRect())
          .filter(r => r.width && (r.left < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1)).length;
        return { row: board.height / 6, neckBottom: numbers.bottom, playTop: play.top, playBottom: play.bottom, sideways: neck.scrollWidth - neck.clientWidth, off, page: document.documentElement.scrollWidth - innerWidth };
      });
      expect(m.row).toBeGreaterThanOrEqual(20);
      expect(m.neckBottom).toBeLessThanOrEqual(m.playTop + 1);
      expect(m.sideways).toBeLessThanOrEqual(1);
      expect(m.playBottom).toBeLessThanOrEqual(height);
      expect(m.off).toBe(0);
      expect(m.page).toBeLessThanOrEqual(0);
    });
  }
}

test('stage: playing hides the controls, one tap brings them back, stopping too', async ({ page }) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 411, height: 830 });
  await openLesson(page, 'stage');
  const before = await page.locator('.asf-fretboard').boundingBox();
  await page.getByTestId('ps-play').click();
  await expect(page.getByTestId('ps-show-controls')).toBeVisible({ timeout: 40000 });
  await expect(page.locator('.lf-neck-mode')).toHaveCount(0);
  await expect(page.getByTestId('ps-play')).toBeVisible();
  expect((await page.locator('.asf-fretboard').boundingBox()).height).toBeGreaterThanOrEqual(before.height);
  await page.locator('.asf-fretboard').click({ position: { x: 200, y: 10 } });
  await expect(page.locator('.lf-neck-mode')).toBeVisible();
  await page.getByTestId('ps-play').click();
  await expect(page.getByTestId('ps-settings')).toBeVisible();
});

test('drawer: the neck shrinks beside the open drawer and is never covered', async ({ page }) => {
  await page.setViewportSize({ width: 411, height: 830 });
  await openLesson(page, 'drawer');
  await page.getByTestId('ps-tab-mixer').click();
  const neck = await page.locator('.asf-fretboard').boundingBox();
  const drawer = await page.locator('.ps-drawer').boundingBox();
  expect(neck.y + neck.height).toBeLessThanOrEqual(drawer.y);
  await page.getByTestId('ps-tab-mixer').click();                       // the same tab closes it
  await expect(page.locator('.ps-tab-content')).toHaveCount(0);
});

test('touch: tapping a chord sets the scale over that chord only', async ({ page }) => {
  await page.setViewportSize({ width: 411, height: 830 });
  await openLesson(page, 'touch');
  await page.locator('.ctl-seg').nth(1).click();
  await page.getByTestId('ps-chord-scale').selectOption('dorian');
  await page.getByTestId('ps-close').click();
  const saved = await page.evaluate(() => Object.entries(localStorage).find(([k]) => k.includes('backing-polyscale'))?.[1]);
  expect(saved).toContain('dorian');
  expect((saved.match(/dorian/g) || []).length).toBe(1);
});

for (const [layout, opener] of [['stage', 'ps-settings'], ['drawer', 'ps-tab-track'], ['touch', 'ps-open-key']]) {
  test(`${layout}: the phone's Back button closes the open panel, not the page`, async ({ page }) => {
    await page.setViewportSize({ width: 411, height: 830 });
    await page.goto('/');
    await openLesson(page, layout);
    await page.getByTestId(opener).click();
    await expect(page.getByTestId('ps-close')).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId('ps-close')).toHaveCount(0);
    await expect(page).toHaveURL(/backing-tracks/);
  });
}

test('the wood theme is remembered and applied before the first paint', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'light');
  await page.getByTestId('theme-switcher').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload({ waitUntil: 'commit' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});
