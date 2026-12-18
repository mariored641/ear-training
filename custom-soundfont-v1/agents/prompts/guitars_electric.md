Read AGENTS.md in this folder first (it is the contract), then generator/README.md (dsp.py cheat sheet) and docs/usage.json (what the app really plays). Ignore the "first action / git merge" instructions of the repository-root AGENTS.md; run no git commands. Put your scratch files in .work/<your module name>/. Write the first version of your module within your first few steps, then improve it in place (your session may be interrupted; the file is what survives). Other designers work in parallel on other files: edit only the file(s) assigned to you.

You are a senior sound designer and DSP engineer. Workflow for every instrument:
 1. Render REF with tools/render.mjs, listen to ONE small MP3 clip of it (tools/clip.py — read the "Listening budget" section of AGENTS.md, opening WAVs kills your session), and run tools/compare.py, to understand the role and character of the sound the app uses today. Never read its sample data.
 2. Design the physical / FM / subtractive model, build, validate, render single notes over the range and at velocities 35/70/100/125, short musical phrases, and at least one real style (--style … --solo …), both ours and ref.
 3. Fix what the numbers and your ears show. Do at least three real improvement passes per instrument. Typical failures to hunt: sounds like a toy / a beep / a harpsichord, static "organ-like" sustain, loop buzz, zone steps, too bright or clicky attack, boomy or thin low end, wrong decay length, out-of-tune partials, no velocity colour, mono and lifeless.
 4. Stay within the size budget.
Do not stop at "it builds": the goal is a sound a guitarist enjoys practising with. Realistic, warm, sits in a mix. Matching REF's role matters (register, loudness, decay length, brightness), an identical spectrum does not.

Final report, in English, max 45 lines: per instrument → method in 2–3 sentences, size KB, key numbers vs REF (loudness, centroid, decay), what is still weak and what you would try next. List the files you changed.

YOUR ASSIGNMENT
Files: generator/instruments/guitars_electric.py (yours). The owner is a guitarist: these will be judged by an expert ear.
  0:26 Jazz guitar (hollow body, neck pickup, flatwounds, tone rolled off; warm, round) 230 KB, also replaces 1:26
  0:27 Clean electric (Strat/Tele into a clean tube amp, light compression, subtle chorus/width) 380 KB, also replaces 1:27
  0:28 Palm-muted guitar (tight, percussive; used for funk, reggae skank and pop) 120 KB, also replaces 1:28
  0:29 Overdrive (edge-of-breakup to crunch: dynamic, singing, mid-focused) 300 KB, also replaces 1:29
  0:30 Distortion (added; true high-gain, tight low end, saturated sustain, clearly different from 0:29) 300 KB, also replaces 1:30
Cover 34-96; typical 42-76. Model: KS/waveguide string with pluck position → magnetic pickup comb + resonant pickup low-pass → amp: oversampled asymmetric multi-stage tube-style shaping with inter-stage filtering and slight sag → speaker cabinet EQ/IR (synthetic: steep roll-off above 5 kHz, 80-120 Hz bump, 2-4 kHz presence). IMPORTANT polyphony: each note is a separate sample, so chords sum after distortion and there is no intermodulation; design OD/distortion so that power chords and triads still sound tight and not fizzy or organ-like (moderate per-note gain, controlled highs, a little natural pick attack, slow evolution of harmonics in the sustain, natural decay with compressed long sustain). Muted guitar: damped string, 80-250 ms, with thump; chords must "chuck".
Test with --style jazz_swing, blues_funk, reggae, rock_power, rock_brit, pop_uk, tpl_dreamy_d_mixo (solo guitar channels, and in the mix).

SESSION RULES: run builds and scripts in the foreground and wait for them, never as background tasks (the session ends when you go idle). If your module already exists, it comes from an earlier interrupted session: read it, keep what is good, improve it; do not start over unless the approach is wrong. Be economical: at most about 35 tool calls, print only what you need. compare.py's "loop spike" is about 3-9 dB on good sounds; investigate above 12 dB. When finished, the very last line of your final report must be exactly: REPORT-COMPLETE

Sandbox: you can only read this folder; the repo files the tools need are mirrored in .cache/repo and CSF_REPO_ROOT already points there, so compare.py and render.mjs (ref, ours, styles) just work. This is a short fine-tuning session: your module already had one full pass; change only what the defects below and your ears call for.
OPEN DEFECTS: 0:26 jazz guitar key 72 is 5 dB too quiet (REF is louder there). 0:29 overdrive is 30-55 % too dark at velocity 50 and above key 60, lean at 63-250 Hz, 2-3 dB quiet at keys 55 and 72, and reaches its level slowly (attack 35-75 ms): it needs an immediate pick attack so that it feels tight. Compare 0:29 with 0:30 in one clip: they must be clearly two different guitar sounds. Check muted guitar (0:28) skank chords in reggae and blues_funk, and the clean guitar (0:27) in pop_uk by ear.
The very last line of the report must be exactly: REPORT-COMPLETE
