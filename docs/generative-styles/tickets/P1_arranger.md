# P1 — Phase 1/1b: make the generative band play like musicians (Fable)

Read first: `docs/generative-styles/tickets/FABLE_RULES.md`. Log: `docs/generative-styles/log-phase1.md`.

## Situation
Phase 1 engine is done and committed (`src/lib/gen-engine/`, 4 styles in `public/styles-native/gen/`, offline renderer `scripts/render-style.mjs` with `--dump`/`--json`/`--mp3`). The song-structure UI works (commit 4315056). What is weak is the *music*: Mario's goal is a band that knows where it is going — next chord, phrase end, song form — and plays an arranged song: verse, chorus in halftime, sparse bridge, build, a huge last chorus, a real ending.
Known problem: the half-time / double-time handling (bar-length doubling, around `session.js` line ~536) "doesn't sound human".
Nobody can listen inside this run, so judge with theory + measurements from `--dump` / `--json` events.

## Your job (the hard, judgement-heavy part)
1. **Measure first.** Write `scripts/gen-metrics.mjs` (yours) that takes a render's events JSON and prints per-section numbers: notes/bar per part, kick/snare/hat/ride/crash counts, mean velocity per part, bass and keys register (mean/min/max MIDI), syncopation share, fills (where, length). Use it to show verse/chorus/bridge/build/last-chorus contrast for the 4 songs in `docs/generative-styles/songs/`. Put the before-table in your log.
2. **Fix transforms musically:** `halftime` (backbeat on 3, hat/ride in real eighths or quarter feel by style, bass lays back on long notes, chords keep real times), `doubletime`, `stoptime`, `breakdown`, `build` (crescendo that actually ramps: density + velocity + snare roll subdivision + crash on the downbeat after), `explode`, `pedal`, `hits`. Fix the halftime/doubletime bar-length issue properly.
3. **Transitions and form awareness:** fills only into a new section/phrase end, sized by how big the change is; pickups/anticipations into choruses; `drop` and `push` landing correctly; energy arc across passes; last chorus clearly the peak; bridge clearly sparser.
4. **Real intros and endings** per style family (jazz: e.g. last-4-bars tag or ii-V turnaround then final hit with cymbal/roll; pop/funk/bossa: band hit on the final downbeat, bass to root, held chord with cymbal; ballad: ritardando if the engine timeline allows, else a fermata-like long final chord). Ending must land on the tonic of the chart.
5. **Line awareness:** walking bass targets the next chord's root/third by step or chromatic approach on beat 4; comping anticipates the next chord sometimes in pop/funk; no part plays across a section boundary in a way that clashes with the transform.
6. Unit tests for the behaviours you add/fix (extend `unit-tests/genArranger.test.js` / `genEngine.test.js`). After-table in your log, same metrics.

## Files you own
`src/lib/gen-engine/{session,arranger,drums,bass,comp,patterns,voicing,theory}.js`, the 4 `public/styles-native/gen/gen_*.json` that exist now, `scripts/gen-metrics.mjs`, `unit-tests/genEngine.test.js`, `unit-tests/genArranger.test.js`, `docs/generative-styles/songs/*`, `docs/generative-styles/log-phase1.md`.
Not yours: `planEdit.js`, `schema.js` (if you must extend the schema, edit `schema.js` minimally and say so in the log), UI files, anything under `scripts/lib/gen-analyzer/`.

## Acceptance
- Gates green: `npm test`, `npm run build`, `node scripts/verify-engine-parity.mjs`, `node scripts/verify-core-refactor.mjs` (the Yamaha path must stay byte-identical), `node scripts/build-gen-index.mjs` validates.
- Each of the 4 songs renders (`node scripts/render-style.mjs <style> --progression docs/generative-styles/songs/<x>.json --json`) without errors, and the metrics table shows clear, musically sensible contrast between sections.
- Log has before/after tables and a "what to listen for" list with bar numbers per song (the orchestrator will turn it into `listening/INDEX.md`).
