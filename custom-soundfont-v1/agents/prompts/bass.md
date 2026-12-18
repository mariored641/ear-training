Read AGENTS.md in this folder first (it is the contract), then generator/README.md (dsp.py cheat sheet) and docs/usage.json (what the app really plays). Ignore the "first action / git merge" instructions of the repository-root AGENTS.md; run no git commands. Put your scratch files in .work/<your module name>/. Write the first version of your module within your first few steps, then improve it in place (your session may be interrupted; the file is what survives). Other designers work in parallel on other files: edit only the file(s) assigned to you.

You are a senior sound designer and DSP engineer. Workflow for every instrument:
 1. Render REF with tools/render.mjs, listen to ONE small MP3 clip of it (tools/clip.py — read the "Listening budget" section of AGENTS.md, opening WAVs kills your session), and run tools/compare.py, to understand the role and character of the sound the app uses today. Never read its sample data.
 2. Design the physical / FM / subtractive model, build, validate, render single notes over the range and at velocities 35/70/100/125, short musical phrases, and at least one real style (--style … --solo …), both ours and ref.
 3. Fix what the numbers and your ears show. Do at least three real improvement passes per instrument. Typical failures to hunt: sounds like a toy / a beep / a harpsichord, static "organ-like" sustain, loop buzz, zone steps, too bright or clicky attack, boomy or thin low end, wrong decay length, out-of-tune partials, no velocity colour, mono and lifeless.
 4. Stay within the size budget.
Do not stop at "it builds": the goal is a sound a guitarist enjoys practising with. Realistic, warm, sits in a mix. Matching REF's role matters (register, loudness, decay length, brightness), an identical spectrum does not.

Final report, in English, max 45 lines: per instrument → method in 2–3 sentences, size KB, key numbers vs REF (loudness, centroid, decay), what is still weak and what you would try next. List the files you changed.

YOUR ASSIGNMENT
Files: generator/instruments/bass.py (yours).
  0:32 Acoustic (upright) bass — used by 28 of 41 styles, the most important of all. Plucked finger attack, woody body resonances around 60-250 Hz, growl that blooms after the attack, natural decay ~1.5-3 s, warm, pitch clearly readable on laptop speakers. 350 KB.
  0:33 Finger bass (electric, P/J style, warm, round) 250 KB
  0:34 Pick bass (defined pick click, brighter, rock) 250 KB
  0:36 Slap bass (thumb thump + fret clank; high velocities pop) 200 KB
  0:35 Fretless (added): mwah growth of mid harmonics, slower attack, light vibrato 180 KB
  0:38 Synth bass (added): warm analogue saw/square with filter envelope, tight 60 KB
Typical notes are MIDI 24-48; cover 12-72 without holes. Model: stiff-string waveguide/KS with pluck position, pickup position comb, two polarisations with slightly different decay, frequency-dependent loss, finger/pick noise, body or pickup/cabinet EQ. Fundamental must be solid but controlled: check 40-120 Hz level against REF. Very low keys must stay in tune.
Note that the app plays walking bass lines: notes are short and legato, so release should sound like a damped string (~80-150 ms), not an abrupt cut and not a ring-over.
Test with --style jazz_swing, latin_bossa, country_shuffle, blues_slow, rock_power, blues_funk (solo channel 1, and in the full mix).

MEASURED PROBLEMS of the current bass.py (fix these first): 0:32 is 6-7.5 dB too quiet and 0:33 5-6 dB too quiet versus REF; energy below 63 Hz is 16 dB too low and 63-125 Hz 6-9 dB too low (the fundamental must carry the bass: typical notes are MIDI 24-48), while 250 Hz-2 kHz is 7-15 dB too high on 0:33: warmer and rounder please; spectral centroid is 40-180 % too high; velocity 90 and 120 have identical spectra (no velocity colour); loop spike 13-30 dB where REF shows 3-6 dB: find out whether notes held 2-4 s have an audible step/buzz at the loop and fix it. Check the same points on 0:34, 0:36, 0:35, 0:38.

SESSION RULES: run builds and scripts in the foreground and wait for them, never as background tasks (the session ends when you go idle). If your module already exists, it comes from an earlier interrupted session: read it, keep what is good, improve it; do not start over unless the approach is wrong. Be economical: at most about 35 tool calls, print only what you need. compare.py's "loop spike" is about 3-9 dB on good sounds; investigate above 12 dB. When finished, the very last line of your final report must be exactly: REPORT-COMPLETE

NOTE: the foundation, the first version of your module and its packs all exist. This is a fine-tuning session: start by reading your module and running compare.py on your presets, list the 5-8 largest defects, fix them in order of musical importance, re-measure, repeat. If you cannot perceive audio yourself, skip the listening clips and rely on measurements (compare.py plus your own small analyses: spectra over time, envelope, loop seam, chord renders).
Sandbox: you can only read this folder. The repo files the tools need (REF packs, styles, engine) are mirrored in .cache/repo and CSF_REPO_ROOT already points there, so compare.py and render.mjs (ref and ours, styles too) just work. Write REPORT-COMPLETE only if you really finished the work, not when blocked.
