import { test, expect } from '@playwright/test';

const SIZES = { phone: [390, 844], 'phone on its side': [844, 390], desktop: [1280, 800] };

async function openLessonNeck(page) {
  await page.goto('/backing-tracks');
  await page.locator('.bp-tab').last().click();
  await page.getByTestId('templates-tab-lessons').click();
  await page.getByTestId('lesson-btn-6').click();
  await page.getByTestId('lesson-load-amdmem-rock').click();
  await page.locator('.bp-tab').nth(3).click();
  await expect(page.getByTestId('chord-timeline')).toBeVisible();
}

for (const [name, [width, height]] of Object.entries(SIZES)) {
  test(`neck view fits the ${name}: chords once, no scrolling, nothing under the dock`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openLessonNeck(page);
    await expect(page.locator('.chord-bar-btn')).toHaveCount(0);          // the chart is replaced, not repeated
    await expect(page.locator('.ctl-seg')).toHaveText(['Am', 'Dm', 'Em', 'Am']);
    const m = await page.evaluate(() => {
      const root = document.querySelector('.lf-root');
      const neck = document.querySelector('.asf-container');
      return {
        overflow: root.scrollHeight - root.clientHeight,
        sideways: neck.scrollWidth - neck.clientWidth,
        gap: document.querySelector('.bp-bottom-dock').getBoundingClientRect().top - neck.getBoundingClientRect().bottom,
      };
    });
    expect(m.overflow).toBeLessThanOrEqual(0);
    expect(m.sideways).toBeLessThanOrEqual(1);
    expect(m.gap).toBeGreaterThanOrEqual(0);
    await page.locator('.bp-tab').nth(3).click();                         // back to the chart
    await expect(page.locator('.chord-bar-btn')).toHaveCount(4);
  });
}

test('fret lines stay straight across strings on the whole neck', async ({ page }) => {
  await openLessonNeck(page);
  await page.getByTestId('lf-mode-free').click();
  const lefts = await page.locator('.asf-string-row').evaluateAll(rows => (
    rows.map(r => Math.round(r.querySelectorAll('.asf-fret-cell')[4].getBoundingClientRect().left))
  ));
  expect(new Set(lefts).size).toBe(1);
});

test('the next chord breathes on the timeline and on the neck together', async ({ page }) => {
  test.setTimeout(60000);
  await openLessonNeck(page);
  await page.locator('.bp-tab--play').click();
  await expect(page.locator('.ctl-pulse')).toHaveCount(1, { timeout: 40000 });
  const samples = await page.evaluate(async () => {
    const out = [];
    const until = performance.now() + 5000;
    while (performance.now() < until) {
      await new Promise(requestAnimationFrame);
      const pulse = document.querySelector('.ctl-pulse');
      const ring = [...document.querySelectorAll('.asf-note')]
        .map(n => /255 155 143\) \/ ([\d.]+)\)|rgba\(255, 155, 143, ([\d.]+)\)/.exec(n.style.boxShadow)?.[1]).find(Boolean);
      out.push([pulse ? Number(pulse.style.opacity) : 0, ring ? ring / 0.65 : 0]);
    }
    return out;
  });
  expect(Math.max(...samples.map(s => s[0]))).toBeGreaterThan(0.5);
  expect(samples.filter(([a, b]) => Math.abs(a - b) > 0.02)).toEqual([]);
  console.log('frames compared', samples.length);
});

test('popups open over the neck and close back to it', async ({ page }) => {
  await openLessonNeck(page);
  await page.locator('.bt-header .bp-style-name').click();                // the style selector lives in the page header
  await expect(page.locator('.bp-popup-overlay')).toBeVisible();
  await page.locator('.bp-tab').nth(3).click();                           // neck tab: closes the popup, keeps the neck
  await expect(page.locator('.bp-popup-overlay')).toHaveCount(0);
  await expect(page.getByTestId('chord-timeline')).toBeVisible();
  await page.getByTestId('lf-settings').click();
  await expect(page.getByTestId('lf-emphasis')).toBeVisible();
  await page.locator('.lf-settings-done').click();
  await expect(page.getByTestId('lf-emphasis')).toHaveCount(0);
});
