// The Backing Tracks screen, for tests: the drawer, the two views, and lessons.
export async function openTab(page, id) {
  const tab = page.getByTestId(`ps-tab-${id}`);
  if (await tab.getAttribute('aria-selected') !== 'true') await tab.click();
  if (await page.getByTestId('ps-page-back').count()) await page.getByTestId('ps-page-back').click();
}
export async function closeDrawer(page) {
  if (await page.locator('.ps.open').count()) await page.locator('.ps-tabs [aria-selected=true]').click();
}
export const showNeck = page => page.getByTestId('ps-view-neck').click();
export const showChart = page => page.getByTestId('ps-view-chart').click();
export async function openLessons(page) {
  await openTab(page, 'songs');
  await page.getByTestId('templates-tab-lessons').click();
}
/** Loads a lesson track; the neck opens on its position. */
export async function loadLesson(page, lesson, preset) {
  await openLessons(page);
  await page.getByTestId(`lesson-btn-${lesson}`).click();
  await page.getByTestId(`lesson-load-${preset}`).click();
}
export async function openExport(page) {
  await openTab(page, 'more');
  await page.getByTestId('open-video-export').click();
}
export async function pickStyle(page, label) {
  if (!(await page.locator('.bp-genre-item').count())) await page.getByTestId('ps-style-chip').click();
  await page.locator('.bp-genre-item').filter({ hasText: label }).first().click();
}
