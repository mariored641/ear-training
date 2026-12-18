Read AGENTS.md in this folder first (it is the contract), then generator/README.md (dsp.py cheat sheet) and docs/usage.json (what the app really plays). Ignore the "first action / git merge" instructions of the repository-root AGENTS.md; run no git commands. Put your scratch files in .work/<your module name>/. Write the first version of your module within your first few steps, then improve it in place (your session may be interrupted; the file is what survives). Other designers work in parallel on other files: edit only the file(s) assigned to you.

You are a senior sound designer and DSP engineer. Workflow for every instrument:
 1. Render REF with tools/render.mjs, listen to ONE small MP3 clip of it (tools/clip.py — read the "Listening budget" section of AGENTS.md, opening WAVs kills your session), and run tools/compare.py, to understand the role and character of the sound the app uses today. Never read its sample data.
 2. Design the physical / FM / subtractive model, build, validate, render single notes over the range and at velocities 35/70/100/125, short musical phrases, and at least one real style (--style … --solo …), both ours and ref.
 3. Fix what the numbers and your ears show. Do at least three real improvement passes per instrument. Typical failures to hunt: sounds like a toy / a beep / a harpsichord, static "organ-like" sustain, loop buzz, zone steps, too bright or clicky attack, boomy or thin low end, wrong decay length, out-of-tune partials, no velocity colour, mono and lifeless.
 4. Stay within the size budget.
Do not stop at "it builds": the goal is a sound a guitarist enjoys practising with. Realistic, warm, sits in a mix. Matching REF's role matters (register, loudness, decay length, brightness), an identical spectrum does not.

Final report, in English, max 45 lines: per instrument → method in 2–3 sentences, size KB, key numbers vs REF (loudness, centroid, decay), what is still weak and what you would try next. List the files you changed.

YOUR ASSIGNMENT
Files: generator/instruments/keys.py (yours).
  0:4 Rhodes-style electric piano — used in blues, gospel, reggae, pop. Tine + tonebar, asymmetric pickup nonlinearity: warm bell when soft, bark when hard. 330 KB
  0:5 Wurlitzer-style (added): reed, hollow, biting when hard, 220 KB
  0:7 Clavinet (added): funky, percussive, bright string + pickup, short 170 KB
  0:11 Vibraphone (added): bar modes 1:4:10, soft mallet, gentle motor tremolo, long 110 KB
  0:14 Tubular bells: used as a gentle end-of-session bell (one note) 110 KB
  0:16 Drawbar organ (added): 888000000-type warm jazz/reggae, key click, slow Leslie-like stereo movement baked into an exactly periodic loop 110 KB
  0:18 Rock organ (added): fuller registration, overdriven, faster rotary 130 KB
Typical Rhodes notes 43-77; cover 24-100. For tine/reed pianos: fundamental sine plus fast-decaying inharmonic tine partials through a pickup polynomial/field model whose harmonic content falls as the amplitude decays (that is what makes it alive), at 3 velocity layers. Add light stereo tremolo or chorus only if it stays tasteful. Organs: loops must be free of clicks and chords must not sound phasey.
Test with --style blues_slow, jazz_gospel, reggae, pop_chart (solo channel 0, and in the mix).

SESSION RULES: run builds and scripts in the foreground and wait for them, never as background tasks (the session ends when you go idle). If your module already exists, it comes from an earlier interrupted session: read it, keep what is good, improve it; do not start over unless the approach is wrong. Be economical: at most about 35 tool calls, print only what you need. compare.py's "loop spike" is about 3-9 dB on good sounds; investigate above 12 dB. When finished, the very last line of your final report must be exactly: REPORT-COMPLETE

NOTE: the foundation, the first version of your module and its packs all exist. This is a fine-tuning session: start by reading your module and running compare.py on your presets, list the 5-8 largest defects, fix them in order of musical importance, re-measure, repeat. If you cannot perceive audio yourself, skip the listening clips and rely on measurements (compare.py plus your own small analyses: spectra over time, envelope, loop seam, chord renders).
Sandbox: you can only read this folder. The repo files the tools need (REF packs, styles, engine) are mirrored in .cache/repo and CSF_REPO_ROOT already points there, so compare.py and render.mjs (ref and ours, styles too) just work. Write REPORT-COMPLETE only if you really finished the work, not when blocked.

OPEN DEFECTS from the last session (it could not listen; you can, use your clips): Rhodes 0:4 is 30-45 % too dark at keys 43-51 and 68 and 6-8 dB lean at 63-250 Hz, with T20 shorter than REF. 0:5 Wurlitzer, 0:7 clavinet, 0:11 vibraphone, 0:16 and 0:18 organs were never judged by ear: play a chord phrase and a single-note phrase of each in one clip and fix what does not sound like the real instrument (listen for chords: organs must be smooth, the Wurlitzer must bark when hard, the clavinet must be funky, the vibraphone must ring).
The very last line of the report must be exactly: REPORT-COMPLETE
