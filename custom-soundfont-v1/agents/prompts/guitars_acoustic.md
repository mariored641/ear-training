Read AGENTS.md in this folder first (it is the contract), then generator/README.md (dsp.py cheat sheet) and docs/usage.json (what the app really plays). Ignore the "first action / git merge" instructions of the repository-root AGENTS.md; run no git commands. Put your scratch files in .work/<your module name>/. Write the first version of your module within your first few steps, then improve it in place (your session may be interrupted; the file is what survives). Other designers work in parallel on other files: edit only the file(s) assigned to you.

You are a senior sound designer and DSP engineer. Workflow for every instrument:
 1. Render REF with tools/render.mjs, listen to ONE small MP3 clip of it (tools/clip.py — read the "Listening budget" section of AGENTS.md, opening WAVs kills your session), and run tools/compare.py, to understand the role and character of the sound the app uses today. Never read its sample data.
 2. Design the physical / FM / subtractive model, build, validate, render single notes over the range and at velocities 35/70/100/125, short musical phrases, and at least one real style (--style … --solo …), both ours and ref.
 3. Fix what the numbers and your ears show. Do at least three real improvement passes per instrument. Typical failures to hunt: sounds like a toy / a beep / a harpsichord, static "organ-like" sustain, loop buzz, zone steps, too bright or clicky attack, boomy or thin low end, wrong decay length, out-of-tune partials, no velocity colour, mono and lifeless.
 4. Stay within the size budget.
Do not stop at "it builds": the goal is a sound a guitarist enjoys practising with. Realistic, warm, sits in a mix. Matching REF's role matters (register, loudness, decay length, brightness), an identical spectrum does not.

Final report, in English, max 45 lines: per instrument → method in 2–3 sentences, size KB, key numbers vs REF (loudness, centroid, decay), what is still weak and what you would try next. List the files you changed.

YOUR ASSIGNMENT
Files: generator/instruments/guitars_acoustic.py (yours). The owner is a guitarist: these will be judged by an expert ear.
  0:24 Nylon guitar (bossa, gypsy, ballads; typical notes 46-84) 330 KB
  0:25 Steel-string acoustic (country, folk, pop; strummed and picked; typical 48-79) 520 KB
  0:105 Banjo (added): bright, short, membrane body 130 KB
Cover 34-100. Model: dual-polarisation waveguide/KS strings with fractional tuning, stiffness dispersion, per-string gauge differences (wound vs plain: different brightness and decay), excitation from finger/nail or pick release shape + pick noise, pluck position comb, commuted body: a synthetic modal guitar-body impulse response (air mode ~100 Hz, top modes ~190-220, 250-450 Hz, dense higher modes) — the body is what separates a guitar from a harpsichord. Light strum-friendly dynamics: chords of 4-6 notes are played together, so the single note must not be too bright or too dense; chord renders must sound like a guitar, not a music box. 2 velocity layers (finger-soft vs. pick-hard) plus vel_to_cutoff. Small stereo width. Natural decay ~2-4 s, release ~100-150 ms.
Test with --style latin_bossa, jazz_gypsy, country_folkball, country_train, country_finger (solo channel 2, and in the mix).

SESSION RULES: run builds and scripts in the foreground and wait for them, never as background tasks (the session ends when you go idle). If your module already exists, it comes from an earlier interrupted session: read it, keep what is good, improve it; do not start over unless the approach is wrong. Be economical: at most about 35 tool calls, print only what you need. compare.py's "loop spike" is about 3-9 dB on good sounds; investigate above 12 dB. When finished, the very last line of your final report must be exactly: REPORT-COMPLETE

Sandbox: you can only read this folder; the repo files the tools need are mirrored in .cache/repo and CSF_REPO_ROOT already points there, so compare.py and render.mjs (ref, ours, styles) just work. This is a short fine-tuning session: your module already had one full pass; change only what the defects below and your ears call for.
OPEN DEFECTS: 0:24 nylon is 5-6 dB too quiet at velocity 50 (keys 46-62) but 1-4 dB too loud at velocity 110 (keys 62-84): the soft layer must be raised so that loudness follows REF at 50/90/120; keys 73+ are 45-60 % darker than REF and die too fast (T20 0.4 s): more sparkle and sustain in the treble. 0:25 steel: loudness differs -3..+3.7 dB from REF across keys: even it out; check strummed chords in country styles by ear (must sound like a wooden acoustic guitar, not a harpsichord). 
The very last line of the report must be exactly: REPORT-COMPLETE
