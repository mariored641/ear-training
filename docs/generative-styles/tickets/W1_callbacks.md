# W1 — unit test: playback callbacks for generative styles

## Goal
Ear-training exercises (e.g. the reactive exercises R1/R2) listen to the backing-track engine's callbacks. Prove with a Node test that generative styles fire them correctly, like Yamaha styles do.

## Write exactly one file
`unit-tests/genCallbacks.test.js` (node:test + node:assert/strict, ES modules). Do not modify any other file. If you find a bug in `src/`, do not fix it: mark the test with `{ todo: 'reason' }` and describe the bug in your report.

## Read only these
- `scripts/lib/offline-engine.mjs` (whole file; `OfflineEngine` and `renderPerformance` run the real engine without a browser)
- `src/lib/style-engine/BackingTrackEngineCore.js` lines 30–130 and 800–960 only (callback signatures: `onBeat({beat,bar,chord,loopBeat})`, `onChordChange({from,to,bar,beat})`, `onPhaseChange({phase,partName})`, `onSectionChange({section,pass,timelineBar})`)
- `unit-tests/genArranger.test.js` lines 1–40 (how styles/songs are loaded; `parseChart` from `scripts/lib/progressions.mjs`)
- `docs/generative-styles/songs/ballad_song.json`

## Tests to write (each with a one-line "Protects:" comment)
1. Generative style `gen_jazz_swing` on chart `Dm7 | G7 | Cmaj7 | Cmaj7`, 2 passes: `onBeat` fires once per beat, `beat` cycles 0..3, `bar` increases monotonically (allowing the loop wrap to the first bar), no beats skipped.
2. `onChordChange` fires exactly when the chord changes (Dm7→G7→Cmaj7, and Cmaj7→Dm7 at the loop), never between two identical-chord bars, and `to` matches the chord of `onBeat` on that beat.
3. `onPhaseChange` reports the count-in/intro phase before the main part and the main phase after it (check the actual phase names in the code; assert the order, not invented names).
4. `ballad_song.json` with its plan: `onSectionChange` fires at each section boundary in form order, `timelineBar` increases, and `section.type` sequence matches the plan's form.
5. Same chart with the Yamaha style `jazz_swing` (non-generative): `onBeat` and `onChordChange` behave the same way (same bars of chord change) — so exercises see one contract.

Keep the test fast (< 10 s). Use the engine's own clock-ticking mechanism from offline-engine.mjs; don't sleep.

## Verification (must pass)
`node --test unit-tests/genCallbacks.test.js`

## Report
Final message: number of tests, pass/fail/todo, and any bug found (file + line + description). ≤ 10 lines.
