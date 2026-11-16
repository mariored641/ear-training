# Rules for every Fable agent in the night run (2026-11-16/17)

You are one of three Fable agents running in parallel in the same checkout `D:\Users\Documents\ear-training` (branch `main`). An Opus orchestrator launched you. Your time is valuable: spend your own reasoning on the hard, judgement-heavy part of your ticket (musical rules, analysis design, DSP choices). Push mechanical work out.

## Budget discipline (most important)
- Do NOT read whole large files. Use `grep -n`, `sed -n 'a,bp'`, `wc -l`. Read only what your ticket needs.
- Do NOT spawn Agent/subagents (they eat the same Claude quota). For boilerplate, test scaffolding, docs, repetitive scripts, use the free OpenCode worker through Bash:
  `opencode run -m opencode/deepseek-v4.1-flash-free --auto -f <ticket.md> "Carry out the attached ticket exactly."`
  (other free models: `glm-5.3-flash-free`, `minimax-m3.1-flash-free`). Write the ticket file under `docs/generative-styles/tickets/` with: goal, files it may write (exclusive), files it may read, a verification command that must pass, "do not read files not listed", report format. Run it with `run_in_background` if it is long. Check its output with the verification command before accepting it. Never send keys, tokens, `.env` or anything from `~/.claude`.
- Long CPU jobs (rendering, Python analysis): run in background, don't poll in tight loops.

## Survive a quota cut
The Claude quota may run out mid-run and kill you without warning. So:
- Keep a running log in your own file `docs/generative-styles/log-<phase>.md` (Hebrew or English, terse). Append after every meaningful step: what you changed, what you measured, what's next. Someone must be able to resume from it.
- Don't leave files half-edited for long; make changes in small, complete steps.

## Repo rules
- Work directly on `main`. **Do not commit** (three agents share one git index; the orchestrator commits). Never `git add .`, never push, never create branches/worktrees.
- Only write the files your ticket lists as yours. If you need a change in someone else's files, write it as a proposal in your log.
- Don't touch SoundFont packs/prefetch. Don't put audio, MIDI derived from commercial libraries, models, venvs or `.sty` in git-tracked paths (`listening/`, `tools/style-from-audio/{input,work,.venv}` are ignored).
- The 48 existing Yamaha-derived styles must keep working. Gates the orchestrator will run (keep them green for anything you touch): `npm test`, `npm run build`, `node scripts/verify-engine-parity.mjs`, `node scripts/verify-core-refactor.mjs`.
- Shell quoting of multi-line `node -e` breaks on this Windows box: write a temp `.mjs` file and run it. `BackingTracksPage.css` and `ChordProgressionEditor.jsx` are CRLF.
- Don't stop to ask questions. Open decision → a line in your log, pick the simpler option, continue. Stuck > 45 min → document and choose a simpler path.

## Background you may read (only the parts you need)
- `docs/generative-styles/MASTER.md` sections 1, 5 (goal, what's left).
- `docs/generative-styles/DESIGN.md` (schema, arrangement plan, tools, analysis-bundle contract in section 6).
- `docs/generative-styles/FABLE_BRIEF.md` (original brief; read only if your ticket is ambiguous).

## Final report (your last message)
≤ 25 lines: what now works (with numbers), files you wrote, what you measured, what is left / proposals for other phases, exact next step. The orchestrator relays it; keep it factual.
