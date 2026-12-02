# Style curation — jazz / blues / rock (2026-12)

Mario listened to every jazz, blues and rock style through all its parts on a listening board
(`listening/audition/`, local only) and marked keep / drop / merge with notes. This file records
what was done. World genres (latin, reggae) and country were not touched.

**Source of truth:** `scripts/curate-styles.mjs`. It reads the untouched originals from git
(`SOURCE_REV = e960a8c`) and writes `public/styles-native/<cat>/<id>.json`, so it can be re-run
after changing a recipe. Each curated file carries `curated: { source, note }`.

## Engine fixes (all styles)

| Fix | Where | Before |
|---|---|---|
| Fills play in the last bar(s) before the next Main part | `BackingTrackEngineCore._onScheduleBeat` | The fill was chosen and skipped in the same beat — fills never sounded |
| A sustained note (pad, held chord) carries over a chord change, voiced on the new chord, unless the channel's retrigger rule is STOP | `ChordEngine.generatePhrasesForChordSequence` | The note was cut at the change → pads sounded only on a part's first chord ("one bar in, one bar out") |
| A style file can name its own instruments (`instruments: { piano, guitar, pad, melody }` → GM program), over the category defaults | `genreInstrumentMap.registerGenreInstruments(…, { overDefaults })`, `useBackingTrackEngine.ensureStyle` | Pad was always Strings and the PHRASE (melody) channel always Grand Piano |

`scripts/verify-core-refactor.mjs` compares against the pre-refactor engine, which had the fill bug,
so it now reports differences by design.

## Cleanup (every curated style)

- Drum notes 20–24 removed. In the shipped kit (`packs-v1/128-000.sf3`, XG layout) 20/23/24 are the
  sample "MC-505 Beep2", 21/22 metronome click/bell — the beeps in LA Cool Swing Main D.
- Melodic notes ≥ 96 removed: Yamaha MegaVoice guitar noise/FX keys (fret noise, slides). On a GM
  synth they are high beeps. Standard Rock had 984 of them, Jazz Funk 690.
- Instruments per channel set from what the source channel really is (its CASM name): e.g. guitar
  comping that sat on CHORD1 now plays on a guitar program instead of piano.

## Kept / merged / dropped

| Style id | Label | BPM | What changed |
|---|---|---|---|
| jazz_swing | Jazz Swing | 184 | **Merge** Jazz Vocal + Big Band Fast (A/C vocal group, B/D big band) |
| jazz_cool | LA Cool Swing | 126 | Beeps removed, dynamics evened, DX layer doubling the e-piano removed |
| jazz_waltz | Jazz Waltz | 86 (was 194) | Strings only in B and D, softer, continuous |
| jazz_bebop / jazz_gypsy / jazz_gospel | | | Cleanup + instruments |
| blues_kool | Soul Shuffle | 94 | **Merge** Kool Shuffle + Soul Shuffle; Kool A one-note chug → boogie riff (muted guitar) |
| blues_slow | Slow Blues | 60 | **Merge** Slow Blues + Mr Mac's Blues + 16 Beat Ferna; pad only in C/D, softer |
| blues_funk / blues_rock60s | | | Cleanup + instruments |
| rock_standard | Standard Rock | 135 (was 110) | Cleanup + instruments |
| rock_power | Power Rock | 112 | Clean guitar + overdrive power chords (was e-piano + overdrive full chords) |
| rock_brit | Brit Pop Rock | 104 | **Merge** Brit Rock Pop + Funk Pop Rock |
| rock_16beat2 | 16 Beat Ballad | 72 | Main A e-piano arpeggiated; guitar clean instead of overdrive |
| pop_chart | Chart Pop | 92 | Main C e-piano ×0.65; flute line removed |
| pop_uk | UK Pop | 116 | **Merge** UK Pop + 80's Dance + Hip Hop Pop |
| rock_pop | Pop Rock | 94 | Marked "maybe"; cleanup + instruments |

A merge is a new style built from the sources' parts (like `docs/reggae-styles.md`): four mains
ordered light → full and alternating sources, each main keeps its own fill (`Fill_In_LL`), the
cross-fill `Fill_In_<L><next>` is the next main's fill so it leads into the new groove, every
main has an ending, and the sources' loudness is evened out.

**Removed** (dropped on the board, or folded into a merge) — `REMOVED_STYLE_ALIASES` in
`useBackingTrackEngine.js` sends saved state to the replacement: jazz_club, jazz_ballad,
jazz_bigband, blues_gospel, blues_simple, blues_koolfunk, blues_soul, blues_shuffle, blues_16beat,
rock_funkpop, pop_retro, pop_80s, pop_hiphop. Lesson tracks (`src/data/lessonBackingTracks.js`)
were remapped to surviving styles under the same rules (lessons 1–4 ≤ 100 BPM, ≥ 5 styles per
track type, no neighbouring-key repeats).

## Round 2 (Mario, 2026-12-02 evening) — open tasks, in order

The board was re-rendered after the curation. Everything is "keep" except Chart Pop. Round-1 answers
are in `listening/audition/ratings-round1.json`, round 2 in `ratings.json` (local only, not in git).

1. **Chart Pop (`pop_chart`) → drop.** It is used by 8 lesson tracks (`amg7-easy-soul`, `cg7-easy-pop`,
   `blues-Eb`, `blues-B`, `blues-C#m`, `blues-Am`, `cfg-pop`, `cam-pop`). Remap them first under the
   lesson rules (lessons 1–4 ≤ 100 BPM and calm, ≥ 5 different styles per track type, no style on
   neighbouring blues keys incl. B→C), then remove it the same way as the others (add to
   `REMOVED_STYLES` in the script + `REMOVED_STYLE_ALIASES`, catalog, index, i18n, file).
   There is no other calm pop style ≤ 100 BPM besides `rock_pop` (94) — options: `rock_16beat2`,
   `blues_kool`, `country_*`, `reggae`, or give the remaining pop style a lesson-friendly tempo.
2. **Jazz Swing (`jazz_swing`): remove the vocal group** ("לא קשורים"). In the recipe the vocal source's
   CHORD2 + PHRASE1 were routed to PAD (choir) → drop them instead; Main A/C then keep guitar, piano,
   bass, drums. Consider `pad` back to Strings or no pad.
3. **Slow Blues (`blues_slow`): the B→C transition is broken** ("משתנה הטמפו? המשקל?"). Cause: Main C
   comes from 16 Beat Ferna, a straight-16th groove, while A/B/D (Slow Blues, Mr Mac) are 12/8 triplet
   feel — at 60 BPM the feel jumps. Fix: take Main C from a triplet source (`L:Main_C` or `M:Main_C`)
   and use 16 Beat Ferna only where the feel matches (or not at all).
4. **16 Beat Ballad (`rock_16beat2`): vary the guitar groove.** Now the CHORD2 guitar plays the same
   strum on every beat/chord. Wanted: different strokes on beats 1-2-3-4, and a groove that develops
   A → B → C → D (sparser in A, fuller in D). Needs a pattern-writing op in the recipe (rewrite
   CHORD2 notes per part), not just velocity scaling.
5. Generative styles were not rated (Fable's work stays parked, untracked).

## Open

- No brass, sax, organ, flute or vibraphone preset is shipped. Horn lines play on Synth Strings,
  organ pads on Warm Pad. Adding presets: `PRESETS` in `scripts/build-soundfont-packs.mjs` +
  the JJazzLab SF2 from the `assets-v1` GitHub release, then point the recipes' `instruments` at them.
  Downloading that 356 MB file needs Mario's OK (asked, not yet answered).
- No jazz ballad left (Orch Jazz Ballad was dropped). Planned: long BIAB MIDI source.
- **Next big step — long BIAB MIDI styles** (decided 2026-12-02): export from Band-in-a-Box
  **MIDI only** (no RealTracks) one long continuous performance (64–128+ bars) per style, all on
  **CMaj7**. Not bar-picking (sounds choppy): the transposition maps the continuous CMaj7 source onto
  whatever chord the student enters, incl. 9/11/13 chords (spread so all chord tones appear).
  Existing BIAB tooling: skills `biab-backing-tracks` / `biab-batch-export`, corpus in
  `F:/biab-automation/output/midi-corpus` (60 MIDIs, CMaj7, 32 bars). Fills the gaps (jazz ballad).
- Not yet checked by ear in the app: the reactive ear-training exercises (R1/R2) that use the same
  engine; country/world styles now also get the fill and sustained-pad fixes.
