# custom-soundfont-v1: contract for everyone (human or agent) working in this folder

Our own SF3 instrument library for a backing-track app. Target: it must sound like a good record and stay light, about 5 MB per style. The app ships `packs/` through `../scripts/custom-soundfont.mjs`. Read `docs/PROJECT.md`, `feedback/style-notes.json` and the `ownerNote` fields of `docs/status.json` before tuning: the owner's ears beat every metric.

## Hard rules
1. **Ownership (owner's rule, 2026-12-23): 100 % ours, no obligation to anybody.** Only three kinds of material may enter a pack:
   CC0 / public domain recordings, the owner's own recordings, and our own synthesis. No CC-BY (credit is an obligation), no GPL,
   no "free for music" licences, no samples or renders of commercial plugins and libraries. New sources go into
   `recorded/sources.json`, pinned, and `recorded/fetch.py` refuses anything whose licence text is not CC0. Commercial instruments
   and other soundfonts may only be *listened to and measured* as a yardstick. The owner's private takes are never published.
2. **Stay in this folder.** Read anything in the repo, write only under `custom-soundfont-v1/`
   (scratch: `custom-soundfont-v1/.work/`, gitignored). No git commands. No new dependencies:
   Python 3.11 + numpy 1.26 + scipy + soundfile, ffmpeg (libvorbis), node + the repo's node_modules.
3. **Only edit files you were assigned.** Others are working in parallel. If shared code
   (`sf3.py`, `dsp.py`, `build.py`, `tools/`) needs a change, do not edit it: put a private helper in
   your own file and mention it in your final report.
4. **Deterministic.** Seed every RNG (`np.random.default_rng(<fixed>)`). Same code → same bytes.
5. **Honest reports.** Quote numbers you really measured. State what is weak.

## Layout
    recorded/                   the current edition: sources, recipes, build and install (start here)
      sources.json, fetch.py    CC0 recordings, pinned, licence-checked
      lib.py                    audio tools: eq, comp, limiter, pluck(), reshape_decay(), Reel (many hits in one stream)
      drums.py melodic.py piano_lab.py guitars.py amp.py synths.py     recipes per family
      build.py                  registry LIB, --level (balance), --install (packs/ + manifest)
    tools/stems.mjs             what every catalogue style really plays; play-stems.mjs plays it with any packs
    tools/duel.py, listen.py    blind listening with an audio model
    tools/loudness.py           equal loudness for all styles, through the app's master bus
    tools/body.py, mono.py      key by key: is the note thin, does it cancel on a phone speaker
    generator/sf3.py            SF3 model + writer + validator
    generator/dsp.py            shared synthesis helpers
    generator/build.py          CLI: build packs + manifest
    generator/instruments/*.py  one module per family, each exposing INSTRUMENTS
    tools/render.mjs            play events through the app's FluidSynth WASM → WAV
    tools/compare.py            OURS vs REF metrics
    packs/                      built .sf3 + manifest.json (same schema as packs-v1)

## Python API (generator/sf3.py)
```python
@dataclass
class Sample:
    name: str                 # ≤ 20 ascii chars, unique in the patch
    data: np.ndarray          # mono float64; any level, the writer normalises and compensates
    rate: int                 # 22050 | 32000 | 44100
    root: int                 # MIDI key at which it plays untransposed
    cents: float = 0.0        # fine tune correction, -50..50
    loop: tuple[int,int] | None = None   # [start, end) in frames
@dataclass
class Zone:
    sample: Sample
    key: tuple[int,int] = (0,127); vel: tuple[int,int] = (0,127)
    gain_db: float = 0.0      # relative to the sample's own level as given in `data`
    pan: float = 0.0          # -1..1
    tune_cents: float = 0.0   # extra detune (layers)
    attack: float = 0.001; hold: float = 0.0; decay: float = 0.0; sustain_db: float = 0.0  # ≤ 0
    release: float = 0.2      # seconds; decay = time to fall 100 dB, as in SF2
    key_decay: float = 0.0    # keynumToVolEnvDecay, timecents/key
    cutoff_hz: float | None = None; q_db: float = 0.0
    vel_to_cutoff_cents: float = 0.0   # extra darkness at vel→1 (explicit modulator)
    excl: int = 0             # exclusive class (hi-hats, cuicas, guiro…)
    reverb: float = 0.0; chorus: float = 0.0     # sends 0..1
    vib_hz: float = 0.0; vib_cents: float = 0.0; vib_delay: float = 0.0
    scale_tuning: int = 100   # 0 = same pitch on every key
    one_shot: bool = False    # drums: ignore note-off
@dataclass
class Patch:
    bank: int; program: int; name: str; zones: list[Zone]; quality: float = 4.0   # vorbis -q:a
    gain_db: float = 0.0      # master trim, to match REF loudness
def write_sf3(patch, path) -> dict      # {'bytes', 'samples', 'pcm_bytes'}
def validate_sf3(path) -> list[str]     # [] = OK
```
Each family module exposes `INSTRUMENTS = { "bank:program": Spec(build=<fn () -> Patch>, name=…, role=…, method=…, budget_kb=…, replaces=[…] or added=True) }`.

## FluidSynth facts (verified in this repo, see ../scripts/build-soundfont-packs.mjs)
- SF3 = ifil 3.1, sampleType |= 0x10, shdr start/end are BYTE offsets into smpl, loop points are
  frames relative to the sample start. INFO sub-chunks must have even size. Do not set stereo links;
  stereo = two zones panned.
- The decoder normalises every sample to full-scale peak → the writer must add per-zone attenuation
  from the decoded peak. Stored initialAttenuation is multiplied by 0.4 on load → store cB / 0.4.
- Each Ogg stream has ~4 KB of header: prefer fewer, smarter samples and stretch them 3–5 semitones
  (drums: share one sample between articulations with different gain/filter/tune).
- Verify modulator behaviour (velocity → filter) by rendering, not from memory.

## Sound rules
- Loops: build samples so the loop is *exactly* periodic (an integer number of cycles of every
  partial: quantise partials to the loop grid), or crossfade; start and end at matching
  zero-crossings. A sustained note must have no click, no buzz, no audible wobble.
- Decaying instruments: render the attack + first 1–3 s with its natural decay, then loop a short
  steady segment and let the volume envelope continue the decay at the same rate. No audible step.
- Tuning: ≤ 2 cents error across the range. No level jump > 1.5 dB or timbre jump between zones.
- Velocity must change timbre (darker when soft), not only level.
- Anti-alias everything: no partials above 0.45 × rate; oversample nonlinear stages ≥ 4×.
- Every sample starts within 1 ms of silence end (tight timing!) and ends faded to zero if unlooped.
- Loudness: match REF within ±1.5 dB at velocities 50 / 90 / 120 in the register the styles use.
- Sound first. Think like a sound designer and a musician: pick noise, hammer thump, body resonance,
  string coupling, small pitch/level irregularities and stereo width are what make it feel real.

- Keys 88-111 of the overdrive and distortion guitars (0:29, 0:30) are whole power chords, played by `powerChords.js`.
  A solo voice on these programs stays at key 87 or below.
- A sound that is doubled left and right must survive one phone speaker: check it with `tools/mono.py`.

## Size budget
What a visitor downloads for one style: about 5 MB. One melodic instrument 0.2 to 1.5 MB (the grand piano 2.2), one kit 1.5 (Latin 2.0).
All samples of a pack share one Ogg stream (`merge_streams` in the writer), so the number of samples costs nothing by itself:
seconds of audio do.

## Tools
    python recorded/build.py --level 0:33           # build one pack and level it against the approved balance
    python recorded/build.py --install              # publish .work/next to packs/
    node   tools/play-stems.mjs jobs.json           # a real style with any packs, kit, room and master bus
    python tools/duel.py "question" old.wav new.wav # blind, two clips per session
    python tools/loudness.py --write                # after any change of level, kit or master bus
    python tools/compare.py 0:33                    # metrics OURS vs REF for one preset
On Windows set PYTHONUTF8=1. Run from `custom-soundfont-v1/`.

## Listening budget (a session DIES when opened media exceeds 25 MB)
Never open a WAV with the file viewing tool, and never open plots/images in bulk. To listen, make a
small clip and open that: `python tools/clip.py ours.wav ref.wav --out .work/ab.mp3 --dur 8`
(~60-120 KB). Open at most 12 clips per session, each chosen for a specific question; rely on
compare.py for everything that a number can answer. Put many notes/instruments in one clip.
Work economically: write your module early, improve it in place, keep tool output short.

## Owner feedback
Before tuning a preset read `feedback/ratings.json` (the owner's verdict, tags and note, see README "Listening
dashboard"). It outranks every metric. Do not edit that file.
Also read your preset's entry in `docs/status.json` (state, known issues, `ownerNote` = the owner's words). Do not edit
`docs/status.json`, `docs/tasks.json` or `docs/HISTORY.md`: the orchestrating Claude session updates them after checking your work.

## Your own verdict is not the verdict
Your blind A/B is a guide while you work. After you finish, an independent judge (`tools/judge.py`, a fresh model that only
listens) decides. In Dec 2026 agents reported "near coin flip" and the judge caught the synthetic side 6 of 6 times.
Report what still gives your sound away, plainly.
