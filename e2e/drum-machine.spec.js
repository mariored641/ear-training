import { test, expect } from '@playwright/test';

async function openDrumMachine(page) {
  await page.addInitScript(() => localStorage.setItem('ear-training:language', 'en'));
  await page.goto('/exercise/4');
  await page.getByRole('button', { name: 'Drum Machine' }).click();
}

test('build 27/8, split one beat, edit, undo and restore after reload', async ({ page }) => {
  await openDrumMachine(page);
  const meter = page.getByLabel('Meter', { exact: true });
  await meter.fill(String.raw`27\8`);
  await meter.press('Enter');
  await expect(meter).toHaveValue('3+3+3+3+3+3+3+3+3/8');
  await expect(page.locator('.dm-beat')).toHaveCount(9);

  // Left click on a beat header divides that beat only.
  await page.locator('.dm-beat-head').nth(1).click();
  await page.getByRole('dialog').getByRole('button', { name: '4', exact: true }).first().click();
  const firstLane = beat => page.locator('.dm-beat').nth(beat).locator('.dm-segment').first().locator('.dm-cell');
  await expect(firstLane(1)).toHaveCount(4);
  await expect(firstLane(0)).toHaveCount(3);

  const cell = page.locator('.dm-beat').first().locator('.dm-segment').nth(1).locator('.dm-cell').nth(1);
  await cell.click();
  await expect(cell).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Control+z');
  await expect(cell).toHaveAttribute('aria-pressed', 'false');

  await page.waitForTimeout(400);
  await page.reload();
  await expect(meter).toHaveValue('3+3+3+3+3+3+3+3+3/8');
  await expect(firstLane(1)).toHaveCount(4);
});

test('plays, follows the beat and stops; fits a phone screen', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 375, height: 812 });
  await openDrumMachine(page);
  await page.locator('.dm-preset-grid button').filter({ hasText: '27/8' }).click();
  await page.keyboard.press('Space');
  await expect(page.locator('.dm-cell.playing').first()).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.locator('.dm-cell.playing')).toHaveCount(0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test('a groove follows the count, and a new meter keeps the groove', async ({ page }) => {
  await openDrumMachine(page);
  await page.getByTestId('dm-feel-bossa').click();
  await expect(page.getByTestId('dm-feel-bossa')).toHaveAttribute('aria-pressed', 'true');
  const meter = page.getByLabel('Meter', { exact: true });
  await meter.fill('4+3/8');
  await meter.press('Enter');
  await expect(meter).toHaveValue('4+3/8');
  const hits = () => page.locator('.dm-cell[aria-pressed=true]').count();
  const bossa = await hits();
  await page.getByTestId('dm-feel-off').click();
  expect(await hits()).not.toBe(bossa);
  await page.keyboard.press('Control+z');
  expect(await hits()).toBe(bossa);
});
