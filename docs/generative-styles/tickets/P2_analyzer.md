# P2 — Phase 2: learn generative styles from MIDI (Fable)

Read first: `docs/generative-styles/tickets/FABLE_RULES.md`. Log: `docs/generative-styles/log-phase2.md`.

## Goal
An analyzer that turns MIDI material into a `kind:"generative"` style (schema: `docs/generative-styles/DESIGN.md` §3, validator `validateGenStyle` in `src/lib/gen-engine/schema.js`) and, more importantly, **learns arrangement knowledge**: what changes between verse / chorus / bridge / fill / intro / ending. EZdrummer, EZkeys, BIAB are *teachers*: learn rules and statistics; never copy patterns note-for-note into `public/`. Every style records `provenance`.

## Sources
1. **Ground truth for round-trip:** the 48 Yamaha-derived native styles in `public/styles-native/<category>/<id>.json` (patterns per part: Main A–D, Fill In, Intro, Ending; see `src/lib/style-engine/StyleLoader.js` for the format). The offline renderer (`scripts/render-style.mjs <id> --progression <p> --json`) renders both those and gen styles through the real engine — so round-trip = analyze Yamaha style → gen style → render both on the same progressions → compare metrics.
2. **Arrangement teacher:** Toontrack MIDI libraries, plain `.mid` files under `C:\ProgramData\Toontrack\` (EZdrummer ~175k, EZdrummer 3, EZkeys ~13k, EZbass). Folder names encode genre / song part (Verse, Chorus, Bridge, Fill, Intro, Ending …) — explore with `ls`/`find | head` first, sample, don't load everything. Learn per genre: density, kick pattern, timekeeper (hat closed/open/ride), velocity, register, syncopation, fill length/placement, how a chorus differs from its verse, how intros/endings are built. Don't decode proprietary formats; `.mid` only.
3. **Analysis bundle** from phase 3 (`DESIGN.md` §6: `analysis.json` + `transcription.mid` on a warped beat grid). Your CLI must accept it as input. P3 is building it in parallel; build against the contract.

Existing start: `scripts/lib/gen-analyzer/midi-io.mjs` (7KB, from a previous run, unverified — reuse or replace).

## Deliverables
1. `scripts/analyze-to-gen-style.mjs` CLI: `--from-native <id>`, `--from-midi <dir|files> --genre <g>`, `--from-bundle <dir>`; writes a gen style JSON that passes `validateGenStyle`.
2. Round-trip over all 48 native styles: per-step onset histogram (16ths), swing ratio, velocity curve, density, bass interval distribution vs chord; a table in `docs/generative-styles/phase2/ROUNDTRIP.md` with deviations and **reasoned tolerances**, plus the list of what the gen schema cannot express (proposals).
3. **Section-transformation rules** learned from Toontrack, as data: `docs/generative-styles/phase2/section-rules.json` (per genre family: verse→chorus, →bridge, fill sizes, build, intro/ending recipes, with numbers) + a short human-readable `section-rules.md`. This is the most valuable output — P1 (arranger) and later sessions integrate it. Do not edit the arranger yourself.
4. ≥ 2 new generative styles learned from EZ material (e.g. a rock/pop and a funk/latin one), parametric, with `provenance`, in `public/styles-native/gen/` (don't edit `index.json`; the orchestrator rebuilds it).
5. `unit-tests/genAnalyzer.test.js` (small, fast; synthetic MIDI fixtures generated in-test, no commercial MIDI in git).

## Files you own
`scripts/analyze-to-gen-style.mjs`, `scripts/lib/gen-analyzer/**`, `docs/generative-styles/phase2/**`, new `public/styles-native/gen/gen_*.json` you create, `unit-tests/genAnalyzer.test.js`, `docs/generative-styles/log-phase2.md`. Read anything; don't edit `src/`.

## Acceptance
`node --test unit-tests/genAnalyzer.test.js` passes; new styles validate (`node scripts/build-gen-index.mjs --check` if it has such a flag, else a small check script of yours) and render without errors; ROUNDTRIP.md covers 48/48 (or explains each miss); section-rules.json has numbers for ≥ 4 genre families.
