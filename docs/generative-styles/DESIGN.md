# Generative styles — design and schema

For future sessions. The brief is `FABLE_BRIEF.md`; results are in `REPORT.md`.

## 1. Two kinds of style

| | Yamaha-derived (48 styles) | Generative |
|---|---|---|
| Marker | no `kind` | `kind: "generative"`, `schema: 1` |
| Location | `public/styles-native/<category>/<id>.json` | `public/styles-native/gen/<id>.json` + `gen/index.json` |
| What it holds | fixed patterns (Main_A–D, fills) transposed per chord (NTR/NTT) | parameters; the notes are composed bar by bar |
| Knows | the current chord | the next chord, the phrase, the section, the whole song |

Both run through the same engine and callbacks. Ids of generative styles start with `gen_`.

## 2. Architecture

```
useBackingTrackEngine (React hook)         scripts/render-style.mjs (offline)
        │                                           │
BackingTrackEngine  (WebAudio clock + SFP)   OfflineEngine (fast clock + event recorder)
        └──────────── BackingTrackEngineCore ───────┘      src/lib/style-engine/
                             │
            Yamaha path: ChordEngine + Transposer + Humanizer
            Generative path: GenSession                     src/lib/gen-engine/
```

- `BackingTrackEngineCore.js` holds all scheduling logic and has no browser dependency. It gets its I/O (`now`, `noteOn`, `createClock`, …) from the wrapper. The offline renderer runs the very same class, so a render is what the app plays.
- `scripts/verify-core-refactor.mjs` proves the core plays the 48 Yamaha-derived styles exactly like the engine before the refactor (commit `06ca32e`). Run it before every commit.
- `GenSession` (`session.js`) is the arranger at work. `countIn()` gives one bar of clicks; `nextBar()` returns `{ notes: { RHYTHM, BASS, CHORD1, CHORD2, PAD }, meta }` or `null` when the song is over; `requestEnd()` finishes the pass and plays the ending. Notes are `{ pitch, velocity, position, duration, role }` with `position` in beats from the bar line.
- Channels: keys 0, bass 1, guitar 2, pad 3, drums 9 (`genStyleChannels`). Programs come from `style.instruments` and must exist in `public/soundfonts/packs-v1` (`AVAILABLE_PROGRAMS` in `schema.js`). No new packs.
- Determinism: every random decision uses `rngFor(seed, ...keys)` (`rng.js`), keyed by what it decides (bar, lane, step). Same seed and inputs give the same notes. The app uses a fresh seed per play; the renderer takes `--seed`.

### Files

| File | Role |
|---|---|
| `rng.js` | keyed, seedable random numbers |
| `theory.js` | `parseChord(symbol)` → `{ root, bass, quality, i3, i5, i7, tones, scale, key }`, `estimateKey` |
| `voicing.js` | keys voicings (rootless A/B, shell, triad, quartal) with voice leading; guitar shapes found on a real fretboard (≤ 4-fret span) |
| `patterns.js` | the pattern language shared by bass and comping |
| `drums.js` | groove lanes, fills, crash, build roll, ensemble hits, count-in, ending |
| `bass.js` | walking, two-feel and pattern bass; pedal, hits, pump, ending |
| `comp.js` | keys, guitar, pad; ensemble stabs and the final chord |
| `arranger.js` | sections, transforms, plan normalisation, automatic form (AABA…) |
| `session.js` | plays a plan bar by bar; half-time / double-time frames; transitions |
| `schema.js` | `validateGenStyle`, `genStyleChannels`, `AVAILABLE_PROGRAMS` |

## 3. Style schema (schema 1)

Top level: `kind`, `schema`, `id`, `name`, `category` (family: jazz / latin / blues / rock / country), `tempo`, `timeSignature`, `feel`, `instruments`, `provenance`, `arrange`, `sections`, `ending`, `intro`, `drums`, `bass`, `keys`, `guitar`, `pad`. Any of the five parts may be missing.

- `feel`: `{ swing: 0.5–0.8 | "auto", swing16 }`. `"auto"` relaxes toward even eighths as tempo rises.
- `instruments`: `{ piano, bass, guitar, pad }` GM programs.
- `provenance`: `{ author, source, influences[], copied }`. Required in spirit: every style says what it learned from.

### Energy

Every bar has an energy 0–1 (section default + pass offset + build ramp). Energy selects **tiers** (`tiers: [{ maxE, … }]` inside `drums`, `bass`, `keys`, `guitar`), switches lanes and parts on and off (`minE` / `maxE`), and scales velocity and register.

### Drums

`drums.grooves.<name>.lanes[]`, chosen by `drums.tiers[{ maxE, groove }]` or forced by a section (`sections.<type>.groove`).

A lane: `{ inst, role, pat, prob?, vel?, minE?, maxE?, when?, pushMs?, fresh?, eScale? }`

- `inst`: a name from `KIT` in `drums.js` (kick, snare, rim, hat, hatOpen, hatPedal, ride, rideBell, crash, toms, tamb, shaker, congas…) or a GM note number.
- `role`: `time` (cymbal/hat pulse), `kick`, `backbeat`, `ghost`, `perc`. Transforms act on roles: a build mutes kick/backbeat/ghost; half-time stretches only the kick/backbeat/ghost lanes (one pattern bar generated over two real bars, backbeat on 3, then put back on the real grid); `time` and `perc` lanes keep their real-time pulse; `sections.<type>.time` swaps the instrument of `time` lanes (`ride`, `hatOpen`, `crash`).
- `pat`: one character per step, `|` between bars of a multi-bar groove. `X` accent, `x` normal, `o` soft, `g` ghost, `.` rest. Steps per bar must divide by the beats (8, 12, 16, 24).
- `prob`: same shape; digit `d` means the step sounds with probability d/10 (shifted by energy). Resolved once per section instance, so a groove is coherent inside a section and differs between sections; `variation` adds a small per-bar mutation. `fresh: true` re-rolls every bar (jazz comping on the snare).
- `when`: `mid` | `end` | `notEnd` (phrase position).
- **Numeric form** (analyzer output): instead of `pat`, `steps: [{ p, v, t, vel }]` × `bars` — probability, level (1 = normal), micro-timing offset in beats, absolute velocity.

`drums.fills`: `{ feel: straight | triplet | latin | ballad | brush, maxSize: 1–3, vel }`. Fills are algorithmic (rhythmic cells travelling snare → toms), sized by the transition: 1 = last beat, 2 = two beats, 3 = most of the bar.
`drums.human`: `{ timingMs, vel }`. `drums.vel`: per-instrument base velocity.

### Pattern language (bass, keys, guitar)

A pool is `[{ pat, opt?, w?, minE?, maxE?, turn?, pedal?, ring? }]`. `pat` has one character per step; a role character starts a note, `-` sustains it, `.` is silence. `opt` is the per-attack probability string. `turn: true` marks patterns for the last bar of a phrase. `select: "section"` keeps one pattern per section instance; `"free"` picks every bar.

Bass roles: `R` root · `8` octave · `5` fifth · `f` fifth below · `3` third · `7` seventh · `6` sixth · `a` approach to the next root · `A` anticipate the next root and tie · `x` dead note · `p` passing tone.

Keys roles: `C` chord · `c` soft · `S`/`s` staccato · `F` chord + low root · `L` low root · `O` low octave · `H` top three · `T` top note · `1`–`9` single voicing notes from the bottom.

Guitar roles: `D`/`d` down-strum · `U`/`u` up-strum · `x` muted · `P`/`p` low-string chug · `C`/`c` pluck · `S`/`s` staccato · `B` bass string · `T` top string · `1`–`6` single strings.

### Bass

`bass.gen`: `walking` | `twofeel` | `pattern`. Common: `range`, `center`, `vel`, `gate`, `pushMs`, `approach`, `approachMode` (`chromatic` | `diatonic`), `fillProb`, `skip`, `pickup`, `buildPump`. Rules that always hold: the first note of a new chord is its root (or slash bass); a chord change inside the bar gets a root even if the pattern has no attack there.

### Keys and guitar

`keys.voicing`: `{ type: rootless | shell | triad | quartal, size, lo, hi, lift, quartal }`. Voicings move as little as possible from the previous one. `anticipate`: `true` (a syncopated hit just before a change plays the new chord and ties over) or `"always"` (jazz). `guitar.shape`: `strum` | `jazz` | `funk` | `power`. `pad`: `{ voicing, size, lo, hi, vel, minE }`.

### Arrangement defaults in the style

- `sections.<type>`: `{ energy, time, groove, transform, tacet[], layers{part: bool}, breakdown, buildBars, phraseLen }` for each section type (intro, verse, prechorus, chorus, bridge, solo, breakdown, interlude, outro, A, B, C).
- `arrange`: `{ letters{A,B,C → type}, transforms[] (allowed), phraseLen, fillChance, crashMinE, breakdown ("bass+drums", "keys+pad", "no-drums"), buildRoll, explodeTime, stopHits[], stopEvery, stopKeepTime, hits[] }`.
- Optional arrangement keys (all unvalidated, optional):
  - `arrange.autoPush` (0–1): probability that a section jump into a clearly bigger section is pushed by itself (the band lands an eighth early and ties over the bar line).
  - `arrange.halftimeTime`: `"quarter"` thins the cymbal/perc lanes to quarters inside half-time sections; default keeps them in real time.
  - `arrange.halftimeComp`: energy offset for the keys/guitar comp in half-time sections (default −0.3, so the chords come from a calmer tier and keep their real times).
  - `arrange.hitsKeepTime`: quiet hi-hat keeps time between the band hits in `hits` / stop-time sections (default on).
- `ending.type`: `hit` | `rit` | `tag` | `none`. `hit` = band hit scaled by the energy the song ends at; `rit` = soft cymbal swell and no kick+tom thud; `tag` = one extra bar of ii–V (iiø–V7b9 in minor) with a fill and a slight broadening, then the final chord with a cymbal roll. `ending.hold`: how many beats the final hit rings.

- `intro` (optional): `{ auto, bars, from, only, stagger, energy }`. Describes the style's own intro: `auto: true` lets the style ask for the synthetic intro, `bars` is its length, `from` the bars of the chart it is built from (jazz: the last four), `only` limits it to certain parts, `stagger` brings the parts in one by one, `energy` is its starting level.

## 4. Arrangement plan

Plain JSON, saved with the progression (`arrangement` in the hook's state):

```json
{
  "version": 1,
  "sections": [
    { "id": "v1", "type": "verse", "label": "Verse", "startBar": 0, "bars": 8,
      "energy": 0.5, "transform": "none", "options": {},
      "buildBars": 0, "fill": "auto", "drop": false, "push": false }
  ],
  "form": ["v1", "c1", "v1", { "id": "c1", "transform": "halftime" }],
  "passes": 0,
  "intro": "auto",
  "ending": "auto"
}
```

`intro` (optional): `"auto"`, a bar count, or `{ bars, from, only, stagger, energy }`. It puts a synthetic intro section in front of the form, first pass only (`meta.section.index = -1`, planned sections keep their indices); family defaults: jazz = the chart's last 4 bars, latin = guitar+bass on the first 4, funk = a vamp on bar 1 with drums → bass → guitar, ballad = keys alone. `"auto"` uses the style's `intro` block or these defaults. `ending` accepts `"auto"`, `"hit"`, `"rit"`, `"tag"`.

Sections sit on the chart's bars. `form` (optional) plays them in any order with per-occurrence overrides, so a short chart becomes a long song. Intro sections play on the first pass only, outro sections on the last. With no plan, `suggestSections` proposes one from the length and the repetitions (a 32-bar standard becomes A A B A).

Transforms: `halftime` (two real bars generated as one bar at half tempo: only the kick/snare/ghost lanes are generated at the half tempo and put back on the real eighth grid — a swung "and" in swing feels — while cymbal/perc lanes stay in real time (`arrange.halftimeTime: "quarter"` thins them), bass is written natively (root held, root on every real chord change, approach on the last eighth; walking styles play two-feel) and keys/guitar comp in real time from a calmer tier (`arrange.halftimeComp`)), `doubletime`, `stoptime` (hits on `options.hitBeats`, hi-hat foot keeps time), `breakdown` (only some parts play), `build` (energy ramps, snare roll, bass pump, pad riser), `explode` (crash, all parts, energy ≥ 0.92), `pedal` (`options.pedal`: `"I"`, `"V"` or a pitch class), `hits` (`options.hitPattern`). Transitions: `fill` size, `drop` (silence on the last beat), `push` (the band lands an eighth early and ties over the bar line).

Energy arc: section default → `+ passOffset` (songs grow across passes) → `+ 0.05` per repeat of the same section → clamps for `explode` / `breakdown`.

## 5. Tools

```bash
node scripts/render-style.mjs gen_jazz_swing --progression blues_jazz --passes 3 --mp3 --dump
node scripts/render-style.mjs gen_pop_ballad --progression docs/generative-styles/songs/ballad_song.json --mp3
node scripts/build-gen-index.mjs            # validate all gen styles, rewrite gen/index.json
node --test unit-tests/genEngine.test.js
```

`--progression` takes a built-in name (`scripts/lib/progressions.mjs`), `std:<title regex>` from the Preset Library, or a JSON file `{ name, tempo, chords | chart, plan }`. Audio is rendered with the app's own synth (FluidSynth WASM + the SF3 packs), so it sounds like `/backing-tracks`.

## 6. Analysis bundle (phase 3 → phase 2)

The audio pipeline (`tools/style-from-audio/`) does not write styles itself. It writes a bundle that the MIDI analyzer turns into a style:

```
tools/style-from-audio/work/<song>/bundle/
  analysis.json
  transcription.mid     # format 1, 480 PPQ, one constant tempo; note times are WARPED onto the beat grid
```

`transcription.mid`: channel 10 drums (GM 36 kick, 38 snare, 42 closed hat, 46 open hat, 49 crash, 51 ride, toms 45/47/50), channel 2 bass (monophonic), channel 1 comping onsets (pitches if known, else a single placeholder pitch 60). Bar 1 beat 1 of the file is the first downbeat of the song; beat k of the file is the k-th tracked beat, so micro-timing survives as offsets from the grid but tempo drift does not.

`analysis.json`:

```json
{
  "source": "knockin.wav",
  "tempo": 68.2, "timeSignature": "4/4", "bars": 96,
  "swing": 0.5, "swing16": 0.5,
  "chords": [{ "bar": 0, "beat": 0, "symbol": "G", "conf": 0.8 }],
  "chordsSource": "given | estimated",
  "sections": [{ "startBar": 0, "bars": 8, "label": "A", "type": "verse", "energy": 0.42 }],
  "confidence": { "tempo": 0.9, "downbeat": 0.7, "drums": 0.6, "bass": 0.5, "chords": 0.4, "sections": 0.5 },
  "notes": ["free text: what is unreliable"]
}
```

`energy` per section is relative loudness/density 0–1. The analyzer learns what changes between section types from it.
