# Template styles — a whole song, replayed over any chords

Status 2026-12-15. Code: `src/lib/template-engine/`. First style: `tpl_dreamy_d_mixo` (Backing Tracks → 🎼 From Songs).

## The idea

Yamaha styles loop 1–4 bar patterns. Generative styles compose from rules. A **template style** keeps a
whole performance — every part, fill, break, riff and section of a real arrangement — and makes it
follow the chords the user writes.

Two guarantees, both tested in `unit-tests/templateEngine.test.js`:

1. **Its own chart gives back the source, note for note.** Feed the chords the MIDI was built on (button
   "🎼 Original chords") and the app plays the source MIDI: same pitch, onset, length and velocity for all
   2100 notes, through the real engine core.
2. **Other chords get the same arrangement.** Each note is re-measured against the new chord at its time,
   so riffs, voicings, pedals and fills keep their shape and tension. Out-of-scale notes stay at the source's
   own rate (~2%).

## How it works

### Analysis (`analyze.js`, run by `scripts/midi-to-template.mjs`)

Input: a multi-track MIDI + its chord chart (half-bar resolution, the same grid as the app's editor).
Every pitched note gets stored with its pitch AND its relation to the harmony:

| relation | detected when | stored as |
|---|---|---|
| **regular** | default | scale slot (1, 9, 3, 11, 5, 13, 7) + chromatic offset, measured from the chord it sounds over |
| **anticipation** | the note starts ≤ an eighth before a change and rings into it | belongs to the *next* chord (pushed chords) |
| **pedal** | a part keeps the same notes across a change and they don't fit the new chord (pedal bass, drones, muted pulse) | measured from the chord it is pedalling |
| **approach** | a bass note steps (≤ 2 semitones) into a note that lands on a chord change | interval to that note |

Drums are stored as they are. Chord scales come from the chord symbol + the key of the chart
(`harmony.js → chordSlots`): a D triad in a G-major chart is D mixolydian.

### Playback (`session.js`, `TemplateSession` — same interface as the generative `GenSession`)

1. **Plan** (Viterbi per pass of the user's chart): which source bar plays on each bar. Continuing in the
   source's order is free; jumps cost more the more the texture changes; bars whose chord changes fall
   where the user's do are preferred; bars heard in recent passes cost more. A 4-bar loop therefore walks
   through the song: verse → break → chorus → bridge → riffs. Fed the source chart, the plan is the source.
2. **Decode** every note against the user's chord at that moment (anticipations and pedals included).
   Octaves are chosen per chord and per part, continuing the previous chord's displacement, inside the
   part's range.
3. **Mend**: a note ringing over a chord change the source didn't have is cut and re-struck on the new chord;
   common tones keep ringing. At a jump between source bars, sustains stop at the bar line and the pickups
   of the bar we jump to come along.
4. **Ending**: the template's `ending.bars`, moved to the user's home chord (first chord of the chart),
   then a ring-out bar.

### Format (`public/styles-native/tpl/<id>.json`, listed in `tpl/index.json`)

`{ kind: "template", schema: 1, id, name, family, tempo, timeSignature, ppq, bars, key, chart, sections,
ending, provenance, tracks: [{ name, role, channel, program, sourceProgram, group, volume, pan, reverb,
chorus, range, notes }] }`. Pitched note row: `[bar, tick, dur, vel, pitch, mode, slot, alt, approach?]`
(mode 0 regular, n>0 pedal n changes back, −1 approach). Drum row: `[bar, tick, dur, vel, pitch]`.

Each track keeps its own MIDI channel (bass 1, drums 9, others 0, 2–8, 10–15) and program. Programs not in
the SoundFont packs fall back to the closest one (`schema.js → playableProgram`, e.g. 30→29, 49→48).
The app's mixer moves whole groups (piano / bass / guitar / pad / melody / drums).

## Making a new template (the workflow for songs Astra analyses)

What the model (Astra 6.3, from audio) has to deliver, per song:

1. **A multi-track MIDI**, one track per part, named by role ("Finger bass", "Electric guitar L - rhythm",
   "Clean guitar - fills", "Rock drums"…), drums on channel 10, GM programs set, one constant tempo, bar 1
   beat 1 = the first downbeat. Ideally a form that loops (the last bar leads back to bar 1).
2. **The chord chart** that matches it, bar by bar, at most two chords per bar (the app's grid), no slash
   chords (the app can't enter them; pedals are detected instead). Write the chord the *band* plays, not
   the pedal: over a D pedal with C on top, write `C`.
3. **Sections** (`name`, `startBar` 0-based, `bars`) and which bars make a good **ending**.

Then:

```bash
mkdir templates/<name>  &&  cp song.mid templates/<name>/source.mid
node scripts/midi-to-template.mjs templates/<name>/spec.json --estimate   # a first-draft chart from the MIDI
# write templates/<name>/spec.json (copy templates/dreamy_d_mixo/spec.json), then:
node scripts/midi-to-template.mjs templates/<name>/spec.json             # builds, checks the round trip, installs
node scripts/render-template.mjs tpl_<name> --chart "C | G | Am | F" --passes 6 --out /tmp/x.mid --mp3
```

`midi-to-template` refuses to install a template whose round trip isn't exact. New styles appear in the
picker automatically (from `tpl/index.json`); add a Hebrew label in `backing.styles.<id>` if wanted.
Track roles are guessed (bass by program/name, "fill/lead/solo" → lead); override with
`"roles": { "<track name>": "bass|harmony|lead|drums" }` in the spec.

## MS Basic guitars (tpl_dreamy_d_mixo only)

The reference MP3 was rendered with MuseScore's *MS Basic* SoundFont. Its five guitars are shipped as
SF3 packs in **bank 1** (`public/soundfonts/packs-v1/msb-v1-001-026…030.sf3`, credits in
`MS Basic_License.md`): 26 Jazz, 27 Clean, 28 Palm Muted, 29 Overdrive, 30 Distortion.

- `src/lib/template-engine/templatePresets.js` → `templatePresetsByChannel(style, useMsBasic)` maps each
  channel to `{ bank, program }`. Guitars use `track.sourceProgram` (so 29 Overdrive ≠ 30 Distortion);
  everything else, and every other style, keeps `track.program` from bank 0. `track.program` and
  `playableProgram(30) === 29` are unchanged (that is the fallback).
- Hook: `presetsForGenre` / `applyInstrumentOverrides` use that map; `ensureStyleSounds` falls back to the
  bank-0 map for the session if the packs are missing from the manifest or fail to load.
- The manifest entries live in `scripts/soundfont-packs-extra.json`; `build-soundfont-packs.mjs` merges
  them, so rebuilding the JJazzLab packs keeps them. Never run the SF2→SF3 converter on these files.
- Node: `render-template.mjs` passes the same map to `performanceToWav({ presets })`.
- `previewChord` on a template style no longer overwrites channel 0 (a guitar here) with a piano.

## Limits / next steps

- Chart grid is half bars. A riff with chords on every eighth (bars 37–43 of Dreamy) is stored relative to
  the bar's chord and re-plays as a riff over the new chord — not as separate chord changes.
- The planner knows nothing about the user's song sections; mapping user sections (verse/chorus marks)
  to source sections is the natural next step.
- The Full MIDI of Dreamy shows the same 45 bars re-humanised on each pass; the engine repeats the exact
  timing. A small per-pass humanisation would be easy to add (keep pass 1 exact).
- `--estimate` is a helper, not ground truth: check the chart by ear/eye.
