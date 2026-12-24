import { test, expect } from '@playwright/test';
import { openTab, openLessons, openExport, showNeck, showChart } from './helpers/player.js';
import { lessonPreset } from '../src/data/lessonBackingTracks.js';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { if (!localStorage.getItem('ear-training:language')) localStorage.setItem('ear-training:language', 'en'); });
});

test('positions: octave + 3-per-string shapes show exactly their cells and survive reload', async ({ page }) => {
  await page.goto('/positions');
  // A minor (default) — octave position 1-3-4 has 20 cells, all in A minor.
  await page.getByRole('button', { name: 'Octave position 1-3-4' }).click();
  await expect(page.locator('.fretboard .fretboard-note')).toHaveCount(20);
  await page.getByRole('button', { name: 'Octave position 1-3-4' }).click();
  await page.getByRole('button', { name: '3 notes per string – from degree 6' }).click();
  await expect(page.locator('.fretboard .fretboard-note')).toHaveCount(18);
  await page.waitForTimeout(400);
  await page.reload();
  await expect(page.getByRole('button', { name: '3 notes per string – from degree 6' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.fretboard .fretboard-note')).toHaveCount(18);
  // CAGED buttons still work alongside
  await page.getByRole('button', { name: '3 notes per string – from degree 6' }).click();
  await page.locator('.position-btn', { hasText: /^E$/ }).click();
  await expect(page.locator('.fretboard .fretboard-note').first()).toBeVisible();
});

test('lesson module: pick lesson, load preset (no playback), state + export settings restored after reload', async ({ page }) => {
  const preset = lessonPreset(2, 'cg7-easy-pop');
  await page.goto('/backing-tracks');
  await openLessons(page);
  await page.getByTestId('lesson-btn-2').click();
  await expect(page.getByTestId('lesson-title')).toContainText('Lesson 2');
  await page.getByTestId('lesson-load-cg7-easy-pop').click();

  const checkLoaded = async () => {
    await expect(page.getByTestId('chord-timeline')).toBeVisible();          // a lesson opens on the neck
    await showChart(page);
    await expect(page.locator('[data-testid=ps-style-chip]')).toContainText('Southern Rock');
    await expect(page.locator('.chord-bar-btn, .chord-bar-split')).toHaveCount(4);
    await expect(page.locator('.chord-bar-btn').first()).toContainText('C');
    await expect(page.getByRole('button', { name: `${preset.tempo} bpm` })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();   // never auto-plays
  };
  await checkLoaded();
  await showNeck(page);
  await page.waitForTimeout(400);
  await page.reload();
  await checkLoaded();

  // Lesson selection is remembered too
  await openTab(page, 'songs');
  await expect(page.getByTestId('lesson-btn-2')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('lesson-load-cg7-easy-pop')).toContainText('Loaded');

  // Live neck: ONE position (octave 1-3-4) with 3 round buttons, single-select
  await openTab(page, 'neck');
  await expect(page.getByTestId('lf-positions').getByRole('button')).toHaveCount(3);
  await expect(page.getByTestId('lf-pos-octave_134')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('lf-mode-positions')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('lf-scale')).toHaveCount(0);                 // free-neck settings hidden
  await page.getByTestId('lf-pos-octave_124').click();
  await expect(page.getByTestId('lf-pos-octave_124')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('lf-pos-octave_134')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('lf-pos-family')).toHaveValue('octave');

  // 🎬 dialog is pre-filled from the lesson data
  await openExport(page);
  await expect(page.getByTestId('vx-repetitions')).toHaveText(String(preset.export.repetitions));
  await expect(page.getByTestId('vx-rotateEvery')).toHaveText(String(preset.export.rotateEvery));
  // Mario, answer 2: octave positions 1-3-4 and 1-2-4 on two necks by default
  await expect(page.getByTestId('vx-necks')).toHaveValue('2');
  await expect(page.getByTestId('vx-view')).toHaveCount(2);
  await expect(page.getByTestId('vx-shape').nth(1)).toHaveValue('octave_124');
  await expect(page.getByTestId('vx-progress')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toContainText(/Estimated length [5-9]:\d\d/);   // 5–10 minutes
  await page.getByRole('button', { name: 'Close' }).click();

  // A single-shape video version of the same preset (hybrid, one neck)
  await openTab(page, 'songs');
  await page.getByTestId('lesson-video-cg7-easy-pop').click();
  await page.getByTestId('lesson-variant-cg7-easy-pop-hybrid').click();
  await openExport(page);
  await expect(page.getByTestId('vx-necks')).toHaveValue('1');
  await expect(page.getByTestId('vx-view')).toHaveCount(1);
  await expect(page.getByTestId('vx-shape')).toHaveValue('octave_hybrid');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
});

test('CAGED lesson presets default to all positions on two necks (C·G·D | A·E), full scale + pentatonic', async ({ page }) => {
  await page.goto('/backing-tracks');
  await openLessons(page);
  await page.getByTestId('lesson-btn-4').click();
  await page.getByTestId('lesson-load-blues-Bbm').click();
  await openExport(page);
  await expect(page.getByTestId('vx-necks')).toHaveValue('2');
  await expect(page.getByTestId('vx-shape').nth(0)).toHaveValue('caged_C,caged_G,caged_D');
  await expect(page.getByTestId('vx-shape').nth(1)).toHaveValue('caged_A,caged_E');
  await expect(page.getByTestId('vx-emphasis').first()).toHaveValue('pentatonic');
  await page.getByRole('button', { name: 'Close' }).click();
  // …but the live neck shows ONE position, picked from 5 round buttons
  await openTab(page, 'neck');
  const picker = page.getByTestId('lf-positions');
  await expect(picker.getByRole('button')).toHaveCount(5);
  await expect(picker.getByRole('button')).toHaveText(['C', 'A', 'G', 'E', 'D']);
  await expect(page.getByTestId('lf-pos-caged_C')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('lf-pos-caged_E').click();
  await expect(picker.locator('[aria-pressed=true]')).toHaveCount(1);
  await expect(page.getByTestId('lf-pos-caged_E')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('lf-pos-family')).toHaveValue('caged');
  await expect(page.getByTestId('lf-pos-family').locator('option')).toHaveCount(2);   // CAGED + 3-per-string only
});

test('lessons 1–3 are calm: 2 bars per chord and ≤ 100 BPM in the list', async ({ page }) => {
  await page.goto('/backing-tracks');
  await openLessons(page);
  for (const n of [1, 2, 3]) {
    await page.getByTestId(`lesson-btn-${n}`).click();
    const metas = await page.locator('.lp-item-meta').allTextContents();
    expect(metas.length).toBeGreaterThan(4);
    for (const m of metas) expect(Number(/(\d+) bpm/.exec(m)[1])).toBeLessThanOrEqual(100);
    for (const c of await page.locator('.lp-item-chords').allTextContents()) expect(c).toMatch(/^(Am \| Am \| G7 \| G7|C \| C \| G7 \| G7)$/);
  }
});

test('export dialog: ≈10 min preset on a fast 4-bar vamp, too-long guard', async ({ page }) => {
  test.setTimeout(90000);   // 70 clicks on "+" alone take ~30 s
  await page.goto('/backing-tracks');
  await openLessons(page);
  await page.getByTestId('lesson-btn-1').click();
  await page.getByTestId('lesson-btn-10').click();
  await page.getByTestId('lesson-load-amg7-bossa').click();
  await openExport(page);
  await expect(page.getByTestId('vx-repetitions')).toHaveText('88');           // ~8 min default (answer 9)
  await page.getByTestId('vx-len-10').click();
  await expect(page.getByTestId('vx-repetitions')).toHaveText('109');
  await expect(page.getByRole('dialog')).toContainText(/(9:5\d|10:0\d)/);
  await expect(page.getByTestId('vx-start')).toBeEnabled();
  for (let i = 0; i < 70; i++) await page.getByRole('group', { name: 'repetitions' }).getByRole('button', { name: '+' }).click();
  await expect(page.getByTestId('vx-too-long')).toBeVisible();
  await expect(page.getByTestId('vx-start')).toBeDisabled();
});

test('lesson module in Hebrew: translated, layout stays LTR', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ear-training:language', 'he'));
  await page.goto('/backing-tracks');
  await openLessons(page);
  await expect(page.getByTestId('lesson-presets')).toContainText('אלתור בהישג יד');
  await expect(page.getByTestId('lesson-title')).toContainText('שיעור');
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.lp-root')).direction)).toBe('ltr');
});

test('round 3: the live neck always shows the full scale with the arpeggio highlighted on top (lesson 6)', async ({ page }) => {
  await page.goto('/backing-tracks');
  await openLessons(page);
  await page.getByTestId('lesson-btn-6').click();
  await page.getByTestId('lesson-load-amdmem-rock').click();
  await openTab(page, 'neck');
  await expect(page.getByTestId('lf-pos-caged_G')).toHaveAttribute('aria-pressed', 'true');   // lesson text: G and E
  await expect(page.getByTestId('lf-emphasis')).toHaveValue('arpeggio');
  const neck = page.locator('.lf-stage');
  // Am chord on A minor, G position: chord tones ringed, the rest of the scale still drawn (softened).
  const active = neck.locator('.asf-note.active, .asf-note.root');
  const soft = neck.locator('.asf-note.soft');
  await expect(active.first()).toBeVisible();
  const nActive = await active.count();
  const nSoft = await soft.count();
  expect(nSoft).toBeGreaterThan(0);
  expect(nActive).toBeGreaterThan(nSoft);
  // Pentatonic highlight also keeps the full scale
  await page.getByTestId('lf-emphasis').selectOption('pentatonic');
  await expect(neck.locator('.asf-note.soft').first()).toBeVisible();
  await openExport(page);
  await expect(page.getByTestId('vx-emphasis').first()).toHaveValue('arpeggio');
  await expect(page.locator('[data-testid=vx-view] select').first()).toHaveValue('aeolian');
});

test('round 3: with no scale chosen the live neck still shows the key scale (never chord tones alone)', async ({ page }) => {
  await page.goto('/backing-tracks');
  await showNeck(page);
  await openTab(page, 'neck');
  await page.locator('[data-testid=lf-scale]').selectOption('');
  const scaleNotes = page.locator('.lf-stage .asf-note.active, .lf-stage .asf-note.root');
  // a 7-note key scale over the whole neck shows dozens of notes
  await expect(scaleNotes.nth(30)).toBeAttached();
});

test('neck modes: a lesson opens positions, transposing keeps them, new chords go back to the whole neck', async ({ page }) => {
  await page.goto('/backing-tracks');
  await openLessons(page);
  await page.getByTestId('lesson-btn-6').click();
  await page.getByTestId('lesson-load-amdmem-rock').click();
  const firstChord = page.locator('.ctl-seg').first();
  await expect(firstChord).toHaveText('Am');
  await openTab(page, 'neck');
  await expect(page.getByTestId('lf-mode-positions')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.ps-scale')).toContainText('A');
  // Switch to the whole neck and back, freely.
  await page.getByTestId('lf-mode-free').click();
  await expect(page.getByTestId('lf-positions')).toHaveCount(0);
  await expect(page.getByTestId('lf-scale')).toBeVisible();
  await page.getByTestId('lf-mode-positions').click();
  await expect(page.getByTestId('lf-pos-caged_G')).toHaveAttribute('aria-pressed', 'true');

  // Transpose (A minor → D minor): still the lesson, still positions, the scale follows the key.
  await page.getByTestId('ps-key-chip').click();
  await page.locator('.ps-keys button', { hasText: /^D$/ }).click();
  await expect(firstChord).toHaveText('Dm');
  await openTab(page, 'neck');
  await expect(page.getByTestId('lf-mode-positions')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('lf-pos-caged_G')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.ps-scale')).toContainText('D');

  // New chords (edit bar 1) leave the lesson: the neck goes back to the whole neck.
  await showChart(page);
  await page.locator('.chord-bar-btn').first().click();
  await page.getByTestId('cp-note-E').click();
  await page.getByTestId('cp-done').click();
  await expect(page.locator('.chord-bar-btn').first()).toContainText('E');
  await showNeck(page);
  await openTab(page, 'neck');
  await expect(page.getByTestId('lf-mode-free')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('lf-positions')).toHaveCount(0);
  // …and positions are still one tap away.
  await page.getByTestId('lf-mode-positions').click();
  await expect(page.getByTestId('lf-positions')).toBeVisible();
});

test('a saved beginner lesson reopens with its assigned band, including a non-default neck version', async ({ page }) => {
  const p = lessonPreset(2, 'cg7-easy-blues', 'hybrid');
  await page.addInitScript(preset => {
    const save = (id, data) => localStorage.setItem('et.state.v1.' + id, JSON.stringify({ v: 1, data }));
    save('backing-lessons.loaded', { value: preset.id });
    save('backing-tracks', { genre: 'blues_kool', tempo: 94, selectedKey: preset.key, chords: preset.chords });
  }, p);
  await page.goto('/backing-tracks');
  await expect(page.locator('[data-testid=ps-style-chip]')).toContainText('British Blues Rock');
  await expect(page.getByRole('button', { name: '92 bpm' })).toBeVisible();
  await expect(page.locator('.chord-bar-btn')).toHaveCount(4);
});
