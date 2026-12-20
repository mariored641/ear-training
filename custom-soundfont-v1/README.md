# custom-soundfont-v1

The app uses these 33 original SF3 presets (9.58 MiB), synthesised in Python. Vite publishes the checked-in packs under a content-versioned URL. Restart the dev server after rebuilding packs. [Release report and handoff](docs/RELEASE-2026-12-20.md).

    PYTHONUTF8=1 python generator/build.py                # rebuild everything (~4 min, byte-identical)
    PYTHONUTF8=1 python generator/build.py --only bass    # one family or preset (0:33)
    python tools/compare.py 0:33                          # OURS vs reference library, numbers
    python tools/check_styles.py                          # all app styles, mix loudness and balance
    python tools/blind_test.py                            # anonymous clips for a listening test
    node tools/render.mjs --lib ours --style blues_slow --out .work/x.wav

## Listening dashboard

    node tools/dashboard.mjs        # http://localhost:5198 (launch config: soundfont-dashboard)

The landing page plays full backing tracks from the current local packs. It reads the app's native, generative and template indexes and includes the four ambient presets. Select a genre or play the entire queue. A flag saves the style, playback time, optional comment and library version in `feedback/style-notes.json`. **Read these time-stamped notes before the next tuning round** alongside the owner's instrument notes. Progress is local to the browser and library version. Reopening a track after a rebuild refreshes its audio. The app's stock chord charts are mirrored in `tools/style-room.mjs`.

The individual instrument room is at `/index.html`. Existing links such as `/#128:0` still open that instrument.

Every preset: reference library / ours / last committed version, in sync and switchable while playing; phrases, keyboard or drum pads, three velocities, the app's styles (reference band, reference band + our instrument, whole band ours), a blind test, and the owner's rating. Ratings go to `feedback/ratings.json` per preset: `verdict` (`ok` approved, `tune` needs tuning, `rec` replace with a recording), `stars`, `tags`, `note`, `blindVotes`, `pack` (content hash of the rated build). **Start every tuning round by reading that file.** A rebuilt pack is picked up on page reload. Test phrases: `dashboard/phrases.mjs`.

**Project hub: [docs/PROJECT.md](docs/PROJECT.md)** (Hebrew): goal, state, how a session works, agents, rules. Per-instrument state: `docs/status.json`; tasks: `docs/tasks.json`; log: `docs/HISTORY.md`. All three are shown and editable in the dashboard's project board (`/project.html`). Independent blind judge: `tools/judge.py`. Agent runner and prompts: `agents/`.

Rules and API: [AGENTS.md](AGENTS.md). DSP helpers and FluidSynth gotchas: [generator/README.md](generator/README.md). Agents sandboxed to this folder: run `tools/make-mirror.sh` and set `CSF_REPO_ROOT=.cache/repo`.

## Drums and percussion

| Preset | Name | KB | Styles today | Method |
|---|---|---|---|---|
| 128:0 | Standard Kit | 676 | all | 3D studio room + OH/bleed, 2-stage sub kicks, bottom-head comb-wire snares, nonlinear B20 bronze cymbals |
| 128:16 | Power Kit | 482 | new | 24" sub kick, fat deep-shell snare + stereo live room, booming toms, bright B20 crashes |
| 128:24 | Electronic Kit | 382 | new | clean modern 808/909 kicks & toms, bridged-T + clap snares, stereo studio polish, 6-osc metallic hats |
| 128:32 | Jazz Kit | 495 | new | open 18" bop kick, high-tuned ringing snare, dark complex K-ride, overhead-led jazz studio room |
| 128:40 | Brush Kit | 423 | new | coated-head bristle-friction circular sweeps & 3-vel slaps, feathered kick, wire-brushed bronze cymbals |

## Basses

| Preset | Name | KB | Styles today | Method |
|---|---|---|---|---|
| 0:32 | Acoustic Bass | 234 | 28 | 3-layer dual-polarisation stiff waveguide + contrabass wood body IR + fingerboard growl bloom |
| 0:33 | Finger Bass | 214 | 7 | 3-layer dual-polarisation waveguide + split-coil P/J pickup comb + B-15 tube/cab model |
| 0:34 | Pick Bass | 216 | 5 | 3-layer plectrum transient waveguide + dual pickup comb + SVT drive + 8x10 cab |
| 0:35 | Fretless Bass | 155 | new | 2-layer epoxy-board mwah harmonic swell waveguide + J-pickup formant + delayed vibrato |
| 0:36 | Slap Bass 1 | 196 | 1 | 3-layer thumb/clank/pop waveguide + steel fret-bounce modal clank + active funk EQ |
| 0:38 | Synth Bass 1 | 58 | new | band-limited saw/pulse oscillators + time-varying 4-pole resonant ladder filter + tube saturation |

## Pianos

| Preset | Name | KB | Styles today | Method |
|---|---|---|---|---|
| 0:0 | Acoustic Grand Piano | 877 | 30 | 3-layer stiff-string trichord additive + two-stage decay + stereo spruce soundboard IR |
| 0:2 | Electric Grand CP80 | 381 | – | 3-layer short-scale stiff-string additive + piezo pickup EQ + soft preamp drive + stereo chorus |

## Keys

| Preset | Name | KB | Styles today | Method |
|---|---|---|---|---|
| 0:4 | Electric Piano 1 | 324 | 7 | 3-layer tonebar + inharmonic tine + asymmetric magnetic pickup nonlinearity |
| 0:5 | Electric Piano 2 | 201 | new | 3-layer steel reed + solder mode + capacitive electrostatic pickup bark |
| 0:7 | Clavinet | 153 | new | 3-layer tangent-struck string + dual-pickup comb + damper click |
| 0:11 | Vibraphone | 103 | new | 2-layer 1:4:10 undercut bar + yarn mallet + exact periodic 4.7 Hz tremolo |
| 0:14 | Tubular Bells | 83 | – | 2-layer chime strike-note cylinder cluster + rawhide mallet |
| 0:16 | Drawbar Organ | 105 | new | 888000000 tonewheels + key click + slow periodic stereo Leslie |
| 0:18 | Rock Organ | 112 | new | Full drawbars + 3rd percussion + tube overdrive + fast periodic Leslie |

## Acoustic guitars

| Preset | Name | KB | Styles today | Method |
|---|---|---|---|---|
| 0:24 | Nylon Guitar | 311 | 11 | frequency-dependent string loss + cedar modal body IR + 2-vel finger/nail |
| 0:25 | Steel Acoustic Guitar | 507 | 11 | frequency-dependent string loss + dreadnought modal body IR + 2-vel finger/pick |
| 0:105 | Banjo | 127 | new | stiff dual-polarisation waveguide + stretched membrane body IR + 2-vel pick |

## Electric guitars

| Preset | Name | KB | Styles today | Method |
|---|---|---|---|---|
| 0:26 | Jazz Guitar | 163 | 6 | 2-vel dual-polarization waveguide + neck humbucker comb/RLC + archtop body IR + warm clean tube + 12in cab EQ |
| 0:27 | Clean Guitar | 234 | 11 | 2-vel dual-polarization waveguide + single-coil RLC + clean tube amp/sag + 12in open-back cab + stereo chorus |
| 0:28 | Muted Guitar | 113 | 6 | 2-vel heavily damped waveguide + palm chuck transient + single-coil pickup + punchy clean cab |
| 0:29 | Overdrive Guitar | 506 | 5 | 3-vel dual-pol waveguide + plectrum + PAF RLC + 8x circuit-staged 12AX7 tube amp + 4x12 Greenback/SM57+R121 IR |
| 0:30 | Distortion Guitar | 502 | template | 3-vel dual-pol waveguide + plectrum + hot bridge RLC + 8x circuit-staged high-gain tube amp + 4x12 V30/SM57+R121 IR |

## Ensemble, pads, brass

| Preset | Name | KB | Styles today | Method |
|---|---|---|---|---|
| 0:48 | String Ensemble | 543 | 26 | 28-player bowed Helmholtz ensemble + violin/viola/cello body resonances |
| 0:50 | Synth Strings 1 | 166 | 6 | divide-down saw+PWM string machine + stereo multi-phase BBD ensemble chorus |
| 0:52 | Choir Aahs | 376 | 1 | 20-voice SATB LF-glottal choir + fixed-Hz per-singer Klatt formants |
| 0:61 | Brass Section | 263 | new | 2-vel-layer nonlinear FM shock-wave horn section + bell radiation & tongue accent |
| 0:89 | Warm Pad | 127 | 5 | 20-voice detuned analog cushion pad + steep resonant low-pass |

## Historical measurements (2026-12-16; the current state lives in docs/status.json and docs/HISTORY.md)

- All 41 styles: mix loudness within ±1.6 dB of the reference library (`docs/style-check.json`). Click detector: every melodic preset is clean (≤ 3.4 dB) except 0:89 Warm Pad, which still shows a 5.5 dB bump around key 52.
- Our 0:26–0:30 also stand in for the bank-1 MS Basic guitars (1:26–1:30) of `tpl_dreamy_d_mixo`.
- Blind listening (audio models, same phrase, no names). First pass over 10 presets: Rhodes, strings, drums and overdrive recognised; upright bass heard as electric bass, also with the reference library.
- The four that failed were reworked the same day. Realism 1-10, mean of 4 blind ratings (2 models x 2 orders; small sample, treat ±0.5 as noise), and how often the right instrument was named:

| Preset | first version | now | reference library | named correctly now |
|---|---|---|---|---|
| 0:0 grand piano | 3.8 | 5.8 | 7.5 | 4 of 4 |
| 0:25 steel | 2.5 | 3.8 | 4.8 | 1 of 4 |
| 0:24 nylon | 4.5 | 5.2 | 6.0 | 2 of 4 |
| 0:52 choir | 3.8 | 3.8 | 5.5 | 3 of 4 (was 1) |

- What helped: `tools/timbre_time.py`. Averages matched REF long before the sounds did; the errors were in how the spectrum evolves (loops that froze the highs, a hole after the attack, hiss before the voice).
- Next: the owner's own rating in a listening dashboard, then his recordings as samples for steel and nylon.
- The kits 128:16/24/32/40 need an app change before they are heard: the app always selects 128:0.
