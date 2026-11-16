# W2 — render the listening folder + document new style keys

Work in `D:\Users\Documents\ear-training`. Run shell commands; each render takes from a few seconds to about a minute. `listening/` is git-ignored (that is intended).

## Part A — renders (only run commands; do not edit any code)
Renderer: `node scripts/render-style.mjs <style> --progression <p> [--passes N] [--energy E] --mp3 --out <path-without-extension>`
Styles: `gen_jazz_swing`, `gen_bossa`, `gen_funk`, `gen_pop_ballad`. Built-in progressions: `ii_v_i_keys`, `blues_jazz`, `blues_rock`, `rhythm_changes_a`, `hard_chords`, `pop_axis`, `modal_vamp`. Preset Library: `std:Autumn Leaves`, `std:So What`, `std:Giant Steps`.

1. `listening/phase1/` — style × progression × energy, `--passes 2`:
   - `gen_jazz_swing`: `ii_v_i_keys`, `blues_jazz`, `rhythm_changes_a`, `std:Autumn Leaves`, `std:So What`, `std:Giant Steps` — energies 0.3 and 0.8
   - `gen_bossa`: `ii_v_i_keys`, `std:Autumn Leaves` — energies 0.3 and 0.8
   - `gen_funk`: `blues_rock`, `modal_vamp` — energies 0.4 and 0.9
   - `gen_pop_ballad`: `pop_axis` — energies 0.3 and 0.8
   Output name: `listening/phase1/<style>__<prog-short>__e<energy*100>` (e.g. `gen_jazz_swing__autumn_leaves__e30`; keep names lowercase, no spaces or colons).
   If a `std:` lookup fails, skip it and note it in the report.
2. `listening/phase1b/` — the four songs, full arrangement:
   `node scripts/render-style.mjs gen_jazz_swing --progression docs/generative-styles/songs/jazz_song.json --mp3 --out listening/phase1b/jazz_song`, and likewise `gen_funk` + `funk_song.json`, `gen_bossa` + `bossa_song.json`, `gen_pop_ballad` + `ballad_song.json`.

## Part B — `listening/INDEX.md` (Hebrew)
Read only `docs/generative-styles/log-phase1.md` lines 183–220 ("What to listen for") and the top of each song JSON for its tempo. For each phase1b song: file name, what to listen for, and **timestamps in mm:ss** (bar n starts at n × beatsPerBar × 60 / tempo seconds; bar 0 is the count-in bar; the songs are 4/4 unless the JSON says otherwise). Then a short table of the phase1 files (style, progression, energy: what the difference between 30/80 should sound like). Plain, short sentences.

## Part C — `docs/generative-styles/DESIGN.md`
Read `docs/generative-styles/log-phase1.md` lines 78–98 ("Step 2") and DESIGN.md §3–§4. Add the new optional keys to DESIGN.md in the right subsections, in the document's existing style (English): `arrange.{autoPush, halftimeComp, halftimeTime, hitsKeepTime}`, `ending.{type: "tag", hold}`, `intro{}`, `plan.intro: "auto"`, and the new halftime behaviour (only kick/snare lanes stretched; bass/comping in real time). Don't rewrite other text.

## Rules
Write only: files under `listening/`, and `docs/generative-styles/DESIGN.md`. Don't edit code, tests, styles or any other doc. Don't read files not mentioned here.

## Verification
`ls listening/phase1 | wc -l` ≥ 24 mp3 (minus skipped std: ones), `ls listening/phase1b/*.mp3` = 4, `listening/INDEX.md` exists, `git diff --stat` shows only DESIGN.md.

## Report
≤ 10 lines: counts, skipped renders and why, any render errors (copy the error line).
