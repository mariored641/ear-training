Read AGENTS.md in this folder first (it is the contract), then generator/README.md (dsp.py cheat sheet) and docs/usage.json (what the app really plays). Ignore the "first action / git merge" instructions of the repository-root AGENTS.md; run no git commands. Put your scratch files in .work/<your module name>/. Write the first version of your module within your first few steps, then improve it in place (your session may be interrupted; the file is what survives). Other designers work in parallel on other files: edit only the file(s) assigned to you.

You are a senior sound designer and DSP engineer. Workflow for every instrument:
 1. Render REF with tools/render.mjs, listen to ONE small MP3 clip of it (tools/clip.py — read the "Listening budget" section of AGENTS.md, opening WAVs kills your session), and run tools/compare.py, to understand the role and character of the sound the app uses today. Never read its sample data.
 2. Design the physical / FM / subtractive model, build, validate, render single notes over the range and at velocities 35/70/100/125, short musical phrases, and at least one real style (--style … --solo …), both ours and ref.
 3. Fix what the numbers and your ears show. Do at least three real improvement passes per instrument. Typical failures to hunt: sounds like a toy / a beep / a harpsichord, static "organ-like" sustain, loop buzz, zone steps, too bright or clicky attack, boomy or thin low end, wrong decay length, out-of-tune partials, no velocity colour, mono and lifeless.
 4. Stay within the size budget.
Do not stop at "it builds": the goal is a sound a guitarist enjoys practising with. Realistic, warm, sits in a mix. Matching REF's role matters (register, loudness, decay length, brightness), an identical spectrum does not.

Final report, in English, max 45 lines: per instrument → method in 2–3 sentences, size KB, key numbers vs REF (loudness, centroid, decay), what is still weak and what you would try next. List the files you changed.

YOUR ASSIGNMENT
Files: generator/instruments/ensemble.py (yours).
  0:48 String ensemble — pad channel of 26 styles, also a drone in the reactive ear-training exercise. Warm, wide, slow-bowed, no "synth saw" character. 560 KB
  0:50 Synth strings (warm analogue string machine, ensemble chorus) 180 KB
  0:52 Choir aahs (real formants of several voices, soft, breathy) 380 KB
  0:89 Warm pad 130 KB
  0:61 Brass section (added; salsa/mambo/funk stabs and swells; brightness follows velocity) 280 KB
Typical notes 41-88; cover 22-100. Ensemble realism: sum many independent players/voices, each with its own slow random vibrato depth/rate, detune, level drift, bow/breath noise and body/formant filtering, rendered long enough (3-6 s) and made seamless with an equal-power crossfade loop or with a loop-periodic modulation grid (all modulators quantised to the loop length: no audible repetition wobble). Stereo from two different halves of the ensemble (left/right zones). Strings: bowed-string spectrum + body resonances and gentle high roll-off, attack 60-120 ms, release 250-400 ms. Formants must stay fixed in Hz across stretched keys: use enough roots for the choir. Chords of 4 notes must stay smooth and not harsh or phasey; sustained drones of 20 s must not reveal the loop.
Test with --style latin_bossa, jazz_waltz, gen_pop_ballad (solo channel 3, and in the mix), and long drones.

SESSION RULES: run builds and scripts in the foreground and wait for them, never as background tasks (the session ends when you go idle). If your module already exists, it comes from an earlier interrupted session: read it, keep what is good, improve it; do not start over unless the approach is wrong. Be economical: at most about 35 tool calls, print only what you need. compare.py's "loop spike" is about 3-9 dB on good sounds; investigate above 12 dB. When finished, the very last line of your final report must be exactly: REPORT-COMPLETE

NOTE: the foundation, the first version of your module and its packs all exist. This is a fine-tuning session: start by reading your module and running compare.py on your presets, list the 5-8 largest defects, fix them in order of musical importance, re-measure, repeat. If you cannot perceive audio yourself, skip the listening clips and rely on measurements (compare.py plus your own small analyses: spectra over time, envelope, loop seam, chord renders).
Sandbox: you can only read this folder. The repo files the tools need (REF packs, styles, engine) are mirrored in .cache/repo and CSF_REPO_ROOT already points there, so compare.py and render.mjs (ref and ours, styles too) just work. Write REPORT-COMPLETE only if you really finished the work, not when blocked.

OPEN DEFECTS from the last session (it could not listen; you can, use your clips): 0:89 warm pad has a structural loop bump on low notes (spike 18 dB at key 41, 12.5 at key 52: 10 detuned players around a low fundamental; use a longer loop or detunings quantised to the loop grid) and is ~3 dB too loud at keys 73/82; 0:48 strings are 25 % too dark at key 71+ and 6 dB lean at 250-500 Hz; 0:52 choir and 0:50 lack air above 4 kHz (-8..-10 dB); nobody has yet checked 20 s drones, chords, or the styles latin_bossa, jazz_waltz, gen_pop_ballad. Judge realism by ear: do the strings sound bowed and the choir human, does the brass sound like brass?
The very last line of the report must be exactly: REPORT-COMPLETE
