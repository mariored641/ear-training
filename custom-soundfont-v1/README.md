# custom-soundfont-v1

The sound library of the backing tracks. Every instrument is ours: built from CC0 (public domain) recordings or from our own synthesis, so nobody has to be credited, asked or paid. Vite publishes `packs/` under a content-versioned address (`../scripts/custom-soundfont.mjs`), and the app downloads only the instruments a style plays, about 4 to 5 MB the first time.

- What it is and where it stands (Hebrew): [docs/PROJECT.md](docs/PROJECT.md). Current edition: [docs/RELEASE-2026-12-23.md](docs/RELEASE-2026-12-23.md).
- Rules for everyone who works here: [AGENTS.md](AGENTS.md).
- Where every recording comes from: [docs/sound-sources/README.md](docs/sound-sources/README.md).

## Build

    export PYTHONUTF8=1                             # Windows
    python recorded/fetch.py                        # CC0 recordings -> .cache/sources (about 9 GB, licence checked, pinned)
    python recorded/build.py --level                # all packs -> .work/next, each levelled against the installed one
    python recorded/build.py --level 0:32 128:0     # or just some
    python recorded/build.py --install              # .work/next -> packs/ + manifest.json
    node tools/stems.mjs                            # what every catalogue style plays, with the app's own engine
    python tools/loudness.py --write                # equal loudness for all styles -> ../src/constants/styleLoudness.js
    npm --prefix .. test                            # unit tests, including licences and sizes

Set `CSF_REPO_ROOT` to an up-to-date checkout when the repository around this folder is behind. Restart the dev server after installing packs.

## Listen

    python tools/duel.py "drum kit alone, country rock" old.wav new.wav --runs 6     # two clips per session: reliable
    python tools/listen.py spec.json --runs 4                                        # many clips at once: quick, noisy
    python tools/body.py 28                                                          # key by key: is a note thin next to the rated edition
    python tools/mono.py                                                             # what is lost on one phone speaker
    python tools/before_after.py                                                     # one page for the owner's phone, before and after
    node tools/play-stems.mjs jobs.json                                              # any style with any packs, kit, room, master bus
    node tools/dashboard.mjs                                                         # http://localhost:5198, the owner's listening room

`recorded/pro.py` plays the same parts through installed commercial instruments (EZdrummer 3, EZkeys 2). They are a yardstick only: never record them into a pack.

## Instruments

<!-- packs -->
| Preset | Name | KB | Made from | |
|---|---|---|---|---|
| 0:0 | Studio Grand | 2158 | CC0 recording: vcsl | Steinway B, three dynamics, each matched to how a grand opens up with force |
| 0:2 | Electric Grand CP80 | 381 | our synthesis | 3-layer short-scale stiff-string additive + piezo pickup EQ + soft preamp drive + stereo chorus |
| 0:3 | Upright Piano | 1589 | CC0 recording: pianos | Knight upright, two dynamics, felt-like damper release |
| 0:4 | Tine Electric Piano | 770 | our synthesis | Tine and tone bar in front of a magnetic pickup |
| 0:5 | Electric Piano 2 | 201 | our synthesis | 3-layer steel reed + solder mode + capacitive electrostatic pickup bark |
| 0:7 | Clavinet | 153 | our synthesis | 3-layer tangent-struck string + dual-pickup comb + damper click |
| 0:11 | Vibraphone | 103 | our synthesis | 2-layer 1:4:10 undercut bar + yarn mallet + exact periodic 4.7 Hz tremolo |
| 0:14 | Tubular Bells | 83 | our synthesis | 2-layer chime strike-note cylinder cluster + rawhide mallet |
| 0:16 | Drawbar Organ | 419 | our synthesis | Tonewheels, contact clicks, scanner chorus, slow rotary speaker |
| 0:18 | Rock Organ | 487 | our synthesis | Tonewheels through a driven, fast rotary speaker |
| 0:24 | Nylon Guitar | 426 | CC0 recording: meta-nylon | Classical guitar, finger and soft pick |
| 0:25 | Steel Acoustic Guitar | 1173 | CC0 recording: meta-steel | Strummed steel-string, every fret, two takes left and right like a doubled part |
| 0:26 | Jazz Guitar | 396 | CC0 recording: archtop | Archtop pickup through our small amplifier model, plus its microphone |
| 0:27 | Clean Guitar | 573 | CC0 recording: hollow | Hollow body through our open-back amplifier model |
| 0:28 | Muted Guitar | 172 | CC0 recording: hollow, emily | Damped strings, four takes per note |
| 0:29 | Overdrive Guitar | 681 | CC0 recording: fsbs-direct | Direct guitar through our British amplifier model; whole power chords on keys 88-111 |
| 0:30 | Distortion Guitar | 973 | CC0 recording: fsbs-direct | Direct guitar through our high-gain amplifier model; whole power chords on keys 88-111 |
| 0:32 | Upright Bass | 772 | CC0 recording: upright | 1958 double bass, four finger dynamics, up to three takes |
| 0:33 | Finger Bass | 290 | CC0 recording: meta-bass | Jazz bass, tube DI and miked amplifier, every fret |
| 0:34 | Pick Bass | 309 | CC0 recording: meta-bass | The same bass played with a pick |
| 0:35 | Fretless Bass | 155 | our synthesis | 2-layer epoxy-board mwah harmonic swell waveguide + J-pickup formant + delayed vibrato |
| 0:36 | Slap Bass 1 | 196 | our synthesis | 3-layer thumb/clank/pop waveguide + steel fret-bounce modal clank + active funk EQ |
| 0:38 | Synth Bass 1 | 58 | our synthesis | band-limited saw/pulse oscillators + time-varying 4-pole resonant ladder filter + tube saturation |
| 0:48 | String Section | 1015 | CC0 recording: vsco | Violin and cello sections in our hall |
| 0:50 | String Machine | 738 | our synthesis | Drifting oscillators through a three-phase ensemble |
| 0:52 | Choir Aahs | 376 | our synthesis | 20-voice SATB LF-glottal choir + fixed-Hz per-singer Klatt formants |
| 0:61 | Brass Section | 474 | CC0 recording: vsco | VSCO 2 CE trumpet and tenor trombone, two layers |
| 0:89 | Warm Pad | 406 | our synthesis | Ten detuned oscillators, sub, ensemble and hall |
| 0:105 | Banjo | 406 | CC0 recording: ganjo, banjo-pick | A real banjo, note by note, up to four takes per key, with a metal finger pick |
| 0:106 | Mandolin | 328 | CC0 recording: strumstick, banjo-pick | Short steel strings in pairs on a small body, for bluegrass chops |
| 0:107 | Pedal Steel | 640 | CC0 recording: fsbs-direct | Solid-body guitar under a volume pedal; keys 0-39 slide down onto the note, 96-127 slide up |
| 128:0 | Studio Kit | 1458 | CC0 recording: jazzkit, vcsl | Boston studio kit, more kick and close snare, short cross-stick, every General MIDI key |
| 128:16 | Rock Kit | 1433 | CC0 recording: rockkit, jazzkit, vcsl | 24-inch kick, snare and toms hit hard in a room, Boston hats and cymbals |
| 128:24 | Electronic Kit | 382 | our synthesis | clean modern 808/909 kicks & toms, bridged-T + clap snares, stereo studio polish, 6-osc metallic hats |
| 128:32 | Jazz Kit | 1369 | CC0 recording: jazzkit, vcsl | Boston studio jazz kit, sticks, up to 23 snare takes |
| 128:40 | Brush Kit | 1339 | CC0 recording: brushkit, jazzkit, vcsl | Brushes: taps, slaps and real circular stirs |
| 128:48 | Latin Kit | 1961 | CC0 recording: jazzkit, vcsl | Light kit, full percussion, hand technique on congas and bongos |

37 instruments, 24.3 MB together.
<!-- /packs -->

`generator/` holds the synthesis edition of 2026-12-20. Its writer, `generator/sf3.py`, is the one everything uses. `generator/build.py` refuses to overwrite packs listed in `generator/masters.json`, which today is all of them.
