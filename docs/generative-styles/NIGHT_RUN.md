# Night run 2026-11-16 → 17 (orchestrated by Opus)

Goal (Mario): use Fable on the hardest part of each phase while it is on the subscription (until the morning of 2026-11-17); everything mechanical goes to free OpenCode workers. If this run is cut by quota, a new session resumes from here.

| Agent | Model | Ticket | Writes (exclusive) | Log |
|---|---|---|---|---|
| P1 — arranger musicality | Fable | `tickets/P1_arranger.md` | `src/lib/gen-engine/{session,arranger,drums,bass,comp,patterns,voicing}.js`, the 4 `public/styles-native/gen/gen_*.json`, `unit-tests/genEngine.test.js`, `unit-tests/genArranger.test.js` | `log-phase1.md` |
| P2 — MIDI → style analyzer | Fable | `tickets/P2_analyzer.md` | `scripts/analyze-to-gen-style.mjs`, `scripts/lib/gen-analyzer/**`, new `public/styles-native/gen/gen_*` styles it creates (not `index.json`), `docs/generative-styles/phase2/**`, `unit-tests/genAnalyzer.test.js` | `log-phase2.md` |
| P3 — audio → bundle | Fable | `tickets/P3_audio.md` | `tools/style-from-audio/**` (code + README; `work/` is ignored), `~/.claude/skills/song-to-style/SKILL.md` | `log-phase3.md` |
| W1 — callback contract test | OpenCode free | `tickets/W1_callbacks.md` | `unit-tests/genCallbacks.test.js` | — |

Shared rules for the Fable agents: `tickets/FABLE_RULES.md`.

## After the agents finish (orchestrator or next session)
1. Read the three logs + final reports. Run the gates (`npm test`, `npm run build`, `verify-engine-parity`, `verify-core-refactor`) and `node scripts/build-gen-index.mjs`.
2. Commit per phase (specific files only).
3. Listening folder (`listening/phase1`, `listening/phase1b`, `INDEX.md`) — render AFTER P1 lands, via a free worker (ticket W2, not yet written): `node scripts/render-style.mjs <style> --progression <p> --mp3`.
4. Integrate P2's section-transformation rules into the arranger if P1 didn't (proposal lives in `log-phase2.md` / `phase2/`).
5. `REPORT.md`, short update of the Backing Tracks section in `CLAUDE.md`.

## Status
(orchestrator appends here)
- 2026-11-16 ~22:00: UI committed (4315056). P1, P2, P3 launched as parallel Fable background agents; W1 launched on OpenCode `deepseek-v4.1-flash-free`. Nothing from this run is committed yet — if the run dies, check `git status` and the three `log-phase*.md` files.
- A few minutes later, at Mario's call: **switched to sequential**. Parallel only burns the 5h window 3× faster and gets all three cut at once. P2 and P3 were stopped before writing anything. Order: P1 → (commit) → P2 → (commit) → P3. If an agent dies from quota (429), after the reset resume it with SendMessage to the same agent (context intact) or, in a new session, launch a fresh Fable agent with its ticket + "resume from log-phaseN.md".
- W1 done → found + fixed identical-chord onChordChange bug (448ab65). P1 done → 6b4b5a2 (gates green, 104 tests). W2 done → `listening/phase1` (22 mp3), `listening/phase1b` (4 songs), `listening/INDEX.md` (Hebrew, timestamps), DESIGN.md keys.
- 21:4x: P2 hit the 5h limit (resets 02:00) before writing anything; resumed via SendMessage. Then P3.
- P1 leftovers (for a later session, cheap/worker-able): UI toggle for `plan.intro:"auto"` + check `planEdit.js` passes `plan.intro` through; offer `tag` in ending choices; allow `halftime` in jazz/bossa transforms; fills inside double-time run at normal speed; ≤0.02-beat bass overlaps in double-time.
