# P3 — Phase 3: audio of a song → analysis bundle (Fable)

Read first: `docs/generative-styles/tickets/FABLE_RULES.md`. Log: `docs/generative-styles/log-phase3.md`.

## Goal
`tools/style-from-audio/`: from a song's audio produce the **analysis bundle** defined in `docs/generative-styles/DESIGN.md` §6 (`work/<song>/bundle/analysis.json` + `transcription.mid` warped onto the beat grid). The phase-2 analyzer (built in parallel by another agent) turns the bundle into a generative style. You build the bundle side and prove its accuracy.

## What exists
- **Probed 2026-11-16 by the orchestrator (don't re-probe):** in the venv, `torch 2.5.1+cpu`, `demucs 4.1.0`, `beat_this`, `librosa 0.11`, `soundfile`, `numpy 2.4`, `scipy`, `mido`, `pretty_midi` import fine. **Missing:** `adtof`, `madmom`, `basic_pitch` (try installing only if worth it; else band-split onsets for drums and `librosa.pyin` for bass). `ffmpeg` 8.1 is on PATH.
- Python 3.11 venv: `tools/style-from-audio/.venv/Scripts/python.exe` (torch 2.5.1 CPU, demucs). Logs of earlier `pip install` attempts for `beat_this` and `adtof` in `tools/style-from-audio/work/` — check what actually imports. pip installs into this venv are OK; model-weight downloads are OK; **downloading songs is not**. No GPU — keep jobs short, run long ones in background.
- Inputs: 3 songs in `tools/style-from-audio/input/` (mp4). Demucs stems already done: `work/stems/htdemucs/{loser_baby,knockin,dreamy_d_mixo}/{drums,bass,other,vocals}.wav`. Leftovers from a dead run: `work/{synth,stems_synth,scratch}` (inspect, reuse or delete).
- Ground-truth generator: `node scripts/render-style.mjs <gen_or_yamaha_style> --progression <p> --wav --json` renders audio through the app's synth AND writes the exact note events.

## Your job (the hard part is choosing methods that actually work on CPU, and measuring them)
1. Beat + downbeat tracking (beat_this if it runs; else madmom/librosa fallback) → tempo, bars, the beat grid; warp note times onto it.
2. Drums stem → kick/snare/hat/(ride, crash) onsets with velocity (ADTOF if it works; else band-split onset detection with per-band thresholds). → groove per section (16th-step histogram, swing, velocity).
3. Bass stem → monophonic notes (pyin / basic-pitch if installable) quantised to the grid.
4. Comping onsets from `other` (onsets; pitches only if cheap).
5. Chords: accept Mario's chords from a text file per song (`input/<song>.chords.txt`, format of your choosing, documented) — preferred; else estimate from chroma (mark `chordsSource:"estimated"` and low confidence).
6. Sections: novelty/self-similarity on chroma+energy, snapped to bar lines (4/8-bar), per-section relative energy and density; label types heuristically (verse/chorus by repetition + energy).
7. Write the bundle exactly per DESIGN §6, with honest `confidence` and `notes`.
8. **Synthetic evaluation with absolute truth:** render 3–4 existing styles (incl. a gen style with an arrangement plan, so sections/halftime exist) to WAV with events JSON → run demucs? (optional; also test on the full mix) → pipeline → compare: tempo error, downbeat accuracy, drum onset F-measure per instrument (±50 ms), bass note accuracy, section boundary hit rate (±1 bar). Table in `tools/style-from-audio/EVAL.md`.
9. Run the 3 real songs → bundles. If the phase-2 CLI `scripts/analyze-to-gen-style.mjs --from-bundle` exists by then, try it and render each song's style on a completely different progression; note results in the log.
10. Skill `C:\Users\user\.claude\skills\song-to-style\SKILL.md`: valid YAML frontmatter (`name`, `description` as a `>-` block), how to run the whole pipeline, inputs, outputs, limits.

## Files you own
`tools/style-from-audio/**` (code, `README.md`, `EVAL.md`; `input/`, `work/`, `.venv/` are git-ignored — keep big outputs there), the skill file, `docs/generative-styles/log-phase3.md`. Don't edit `src/` or `scripts/` (except reading/running them).

## Acceptance
One command per song produces a valid bundle; EVAL.md has the synthetic table with numbers; README says how to run and what is unreliable.
