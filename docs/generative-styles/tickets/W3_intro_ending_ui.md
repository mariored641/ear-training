# W3 — song-structure UI: intro and ending choices; halftime for jazz/bossa

Work in `D:\Users\Documents\ear-training` (React + Vite). Small, precise edits.

## Background
The generative engine reads two song-level plan fields:
- `plan.intro`: `null` (style default; for all current styles = no intro), `"auto"` (play an automatic intro before the form), `"none"`.
- `plan.ending`: `"auto"` (style default), `"hit"`, `"rit"` (ritardando, soft), `"tag"` (jazz tag ending), `"none"`.
Bug: `src/lib/gen-engine/planEdit.js` drops `intro`: `resolvePlan()` (around line 52–83) returns `ending: norm.ending` but no intro (`norm.intro` exists), and `toStoredPlan()` (line ~86–94) doesn't write it. So the UI can never keep an intro.

## Tasks
1. `planEdit.js`: `resolvePlan` returns `intro: norm.intro ?? null`; `toStoredPlan` writes `intro` only when it is not null. Also add and export two helpers: `setIntro(plan, value)` and `setEnding(plan, value)` returning a new plan (immutable, like the other helpers in the file). `auto` (line ~80) must stay true only when there are no stored sections — setting intro/ending alone must not flip the section list; check how `auto` is used in `SongStructure.jsx` and keep "Back to automatic" working (it calls `onReset` → arrangement null, which also clears intro/ending; that's fine).
2. `src/components/backing-tracks/SongStructure.jsx`: under the chips row (`.ss-form`), add one compact row `.ss-song` with two option groups, using the same button classes as the editor (`ss-opt`, `on`):
   - Intro: `Style default` (null) · `Auto intro` ("auto") · `No intro` ("none")
   - Ending: `Auto` · `Hit` · `Ritardando` · `Tag` · `None`
   Clicking calls `onChange(setIntro(plan, v))` / `onChange(setEnding(plan, v))`. The row is always visible (not only when a chip is selected).
3. i18n: add keys under `backing.structure` in both `src/i18n/locales/en.js` and `src/i18n/locales/he.js`: `intro`, `ending`, `introDefault`, `introAuto`, `introNone`, `endings: { auto, hit, rit, tag, none }`. Hebrew: פתיחה, סיום, ברירת מחדל של הסגנון, פתיחה אוטומטית, בלי פתיחה, אוטומטי, מכה, האטה, טאג, בלי סיום.
4. CSS: `src/components/backing-tracks/BackingTracksPage.css` (CRLF line endings — keep them): `.ss-song` row styled like `.ss-row` (find it with grep), small top margin. Nothing else.
5. `public/styles-native/gen/gen_jazz_swing.json` and `gen_bossa.json`: add `"halftime"` to the `arrange.transforms` array (line ~32–34). Don't change anything else in those files.
6. Add 3 tests to a NEW file `unit-tests/genPlanEdit.test.js`: `resolvePlan` keeps `intro:"auto"` from the stored arrangement; `toStoredPlan(setIntro(plan,"auto")).intro === "auto"` and `toStoredPlan(setIntro(plan,null))` has no `intro` key; `setEnding(plan,"tag")` round-trips through `toStoredPlan`. Import from `../src/lib/gen-engine/planEdit.js`; build `progression` as `[{symbol:'C', beats:4}, …]` (8 bars) and `bpb = 4`, style `null`.

## Files you may write
`src/lib/gen-engine/planEdit.js`, `src/components/backing-tracks/SongStructure.jsx`, `src/i18n/locales/en.js`, `src/i18n/locales/he.js`, `src/components/backing-tracks/BackingTracksPage.css`, `public/styles-native/gen/gen_jazz_swing.json`, `public/styles-native/gen/gen_bossa.json`, `unit-tests/genPlanEdit.test.js`. Nothing else. Read only these files (use grep to find the spots in the big ones). Another agent is working on `scripts/` and `docs/` — don't touch them.

## Verification (all must pass)
`node --test unit-tests/genPlanEdit.test.js unit-tests/genArranger.test.js unit-tests/genEngine.test.js` and `npm run build` and `node scripts/build-gen-index.mjs`.

## Report
≤ 8 lines: files changed, test results, build result.
