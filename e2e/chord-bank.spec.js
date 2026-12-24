import { test, expect } from '@playwright/test';
import { openTab, closeDrawer, showNeck, showChart } from './helpers/player.js';

test.describe.configure({ mode: 'parallel' });
const bars = page => page.locator('.chord-bar-btn, .chord-bar-split');
const names = page => bars(page).evaluateAll(all => all.map(b => [...b.querySelectorAll('.chord-name, .chord-half-btn')].map(s => s.textContent).join('|')));
test.beforeEach(async ({ page }) => { await page.setViewportSize({ width: 411, height: 830 }); await page.goto('/backing-tracks'); });

const LINK = `irealbook://${encodeURIComponent('Road Song=Somebody=Bossa Nova=G-=n=[T44G-7   |C7,D7,Eb7,D7,|F^7  Bb7|A-7b5 D7b9 Z')}`;

test('the bank: three shelves, search, and a song brings its own band, key, meter and tempo', async ({ page }) => {
  await openTab(page, 'songs');
  await page.locator('.lib-search').fill('giant');
  await expect(page.locator('.lib-item')).toHaveCount(1);
  await page.getByTestId('shelf-blues').click();
  await expect(page.locator('.lib-heading')).toHaveCount(3);
  await page.getByTestId('shelf-rock').click();
  await page.locator('.lib-search').fill('money');
  await page.locator('.lib-item').click();
  await showChart(page);
  expect((await names(page)).slice(8, 11)).toEqual(['F♯m7', 'Em7', 'Bm7']);
  await expect(page.getByTestId('ps-key-chip')).toContainText('B');
  await expect(page.getByTestId('ps-tempo-chip')).toContainText('122');
  await openTab(page, 'track');
  await expect(page.getByTestId('ps-meter')).toContainText('7/4');
  await page.reload();                                                  // the meter is remembered with the chart
  await openTab(page, 'track');
  await expect(page.getByTestId('ps-meter')).toContainText('7/4');
});

test('meter: another meter keeps the bars, another count moves the chords, and it plays', async ({ page }) => {
  test.setTimeout(60000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await bars(page).nth(1).click();
  await page.getByTestId('cp-div-2').click();
  await page.getByTestId('cp-note-G').click();
  await page.getByTestId('cp-done').click();
  const before = await names(page);
  await openTab(page, 'track');
  await page.getByTestId('ps-meter').click();
  await page.getByTestId('meter-7/8').click();
  await page.getByTestId('count-2+2+3').click();
  await expect(page.getByTestId('count-2+2+3')).toHaveAttribute('aria-pressed', 'true');
  expect(await names(page)).toEqual(before);
  await page.getByTestId('ps-page-back').click();
  await expect(page.getByTestId('ps-meter')).toContainText('2+2+3');
  await closeDrawer(page);
  await page.getByTestId('ps-play').click();
  await expect(page.locator('.bp-beat-dot')).toHaveCount(7, { timeout: 40000 });
  await expect(page.locator('.bp-beat-dot.opens')).toHaveCount(2);
  await expect(page.locator('.playing .bar-number', { hasText: '2' })).toHaveCount(1, { timeout: 15000 });
  await showNeck(page);
  await expect(page.locator('.ctl-seg.now')).toHaveCount(1);
  await page.getByTestId('ps-play').click();
  await openTab(page, 'track');
  await page.getByTestId('ps-meter').click();
  await page.getByTestId('meter-4/4').click();
  await closeDrawer(page);
  await showChart(page);
  expect(await names(page)).toEqual(before);
  expect(errors).toEqual([]);
});

test('iReal Pro: a pasted link becomes a progression, a file becomes a playlist, and both stay', async ({ page }) => {
  await openTab(page, 'songs');
  await page.getByRole('button', { name: /המהלכים שלי/ }).click();
  await expect(page.getByTestId('ireal-import')).toHaveCount(0);         // only a button until it is asked for
  await page.getByTestId('ireal-open').click();
  await page.getByPlaceholder(/irealb/).fill('not a link');
  await page.getByPlaceholder(/irealb/).fill(LINK);
  await expect(page.locator('.ireal-ok')).toBeVisible();
  await expect(page.locator('.my-prog-item-title')).toHaveText(['Road Song']);
  const songs = Array.from({ length: 300 }, (_, i) => `<a href="${LINK.replace('Road%20Song', `Tune%20${i}`)}">x</a>`).join('\n');
  await page.locator('.ireal-import input[type=file]').setInputFiles({ name: 'list.html', mimeType: 'text/html', buffer: Buffer.from(`<html><body>${songs}</body></html>`) });
  await expect(page.getByTestId('playlist')).toHaveCount(1);
  await page.reload();
  await openTab(page, 'songs');
  await page.getByTestId('playlist').click();
  await page.locator('.lib-search').fill('tune 299');
  await page.locator('.lib-item').click();
  await showChart(page);
  expect(await names(page)).toEqual(['Gm7', 'C7|D7|E♭7|D7', 'Fmaj7|B♭7', 'Aø|D7♭9']);
  await expect(page.getByTestId('ps-key-chip')).toContainText('G');
});
