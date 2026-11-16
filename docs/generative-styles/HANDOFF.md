# HANDOFF — המשך ריצת "מנוע סגנונות גנרטיבי"

> נכתב 2026-11-16 (אחה"צ) מתוך סשן ניהול, אחרי קריאת ה-transcript המלא של הסשן שנקטע.
> הסשן המקורי: **"FABLE Brief execution"** (`local_70a6901b-9f4a-4c1b-be17-0f9105b693db`, Claude Code session `0362fb24-5e2d-45f1-987c-1e2c68a1adba`,
> קובץ: `C:\Users\user\.claude\projects\D--Users-Documents-ear-training\0362fb24-….jsonl`, 4.6MB). הופסק ידנית ע"י מריו ב-14:56 כי נהיה כבד מדי.
>
> **הבריף המלא והסמכותי: `docs/generative-styles/FABLE_BRIEF.md`.** קרא אותו ראשון. המסמך הזה אומר רק איפה הריצה עומדת.
> הבריף נכתב ע"י אופוס; השלבים בו הם המלצה. אפשר להגיע למטרה בדרך אחרת — אבל הכללים (סעיף 0 בבריף) מחייבים.

## כללי עבודה מתוך הבריף (תזכורת קצרה)
- עובדים על `D:\Users\Documents\ear-training`, ישירות על `main`, בלי branches/worktrees. **אין push.** commit מקומי לכל שלב שהושלם (הודעה באנגלית).
- **אף פעם לא `git add .`** (קובץ `nul` + worktrees מוטמעים) — רק קבצים ספציפיים.
- לפני כל commit: `npm test`, `npm run build`, `node scripts/verify-native-parity.mjs --all`, `node scripts/verify-engine-parity.mjs`, ובנוסף `node scripts/verify-core-refactor.mjs`.
- לא נוגעים ב-SoundFont packs / prefetch. לא מכניסים לגיט אודיו, מודלים, venv, .sty, MIDI מספריות מסחריות.
- ריצה אוטונומית: לא עוצרים לשאלות; החלטות פתוחות → `docs/generative-styles/DECISIONS.md`; התקדמות → `PROGRESS.md`; פידבק ממריו → `FEEDBACK.md` (אם קיים).
- ⚠️ **ציטוט ב-shell נשבר שוב ושוב** בסשן הקודם (`node -e "..."` מרובה שורות). כתוב סקריפטי עריכה לקובץ `.mjs` ב-scratchpad והרץ אותו, או השתמש ב-Edit.

## מה קרה בסשן הקודם (ציר זמן)
| שעה | מה |
|---|---|
| 09:17 | קיבל את הבריף. קרא את מנוע הסגנונות הקיים, `useBackingTrackEngine.js`, `genreInstrumentMap`, SoundFontPlayer. |
| 09:20 | בדק סביבה: Node 24, ffmpeg 8.1.1, Python 3.11.9, **אין fluidsynth CLI**. הקים `tools/style-from-audio/.venv` (torch 2.5.1 CPU + demucs) ברקע. |
| 09:21 | גילה ספריות EZ: `C:\ProgramData\Toontrack` מכיל **187,802 קבצי .mid רגילים** (EZdrummer 174,779; EZkeys 13,016; EZbass 1). ראה "שלב 2" למטה. |
| 09:29–09:40 | demucs (htdemucs, CPU) הפריד את 3 השירים (loser_baby 189s, knockin 370s, dreamy_d_mixo 630s) — **הושלם**. |
| 09:27–09:45 | כתב את `src/lib/gen-engine/*` (rng, theory, voicing, drums, patterns, bass, comp, arranger, session) ו-4 סגנונות JSON ב-`public/styles-native/gen/`. |
| 09:46–09:49 | **רפקטור המנוע:** חילץ את הלוגיקה ל-`BackingTrackEngineCore.js` (טהור, בלי WebAudio/SFP), ו-`BackingTrackEngine.js` הפך ל-wrapper דק (53 שורות). נוספו מסלולי `kind:"generative"`. |
| 09:50 | כתב `scripts/render-style.mjs` + `scripts/lib/{offline-engine,midi-write,wav-render}.mjs`. **הגיע למכסת 5 שעות** והסשן נעצר עד 12:41. |
| 12:41–12:56 | המשיך: `progressions.mjs`, רנדור ראשון של כל 4 הסגנונות, תיקוני איכות, `schema.js` + `build-gen-index.mjs`, אינטגרציה ב-hook ובמיקסר, בדיקות תקינות, בדיקת דפדפן, unit tests, 4 "שירים" לדוגמה. 14:56 — הופסק. |

## מצב הקוד עכשיו (הכל uncommitted!)
**אין אף commit מהריצה.** `git log` עדיין ב-`06ca32e`. הכל ב-working tree:

קבצים שהשתנו: `.gitignore`, `src/components/backing-tracks/Mixer.jsx`, `src/components/backing-tracks/useBackingTrackEngine.js`, `src/constants/genreInstrumentMap.js`, `src/lib/style-engine/BackingTrackEngine.js`, `StyleLoader.js`, `StyleValidator.js`.
קבצים חדשים: `src/lib/gen-engine/` (9 קבצים, ~2,900 שורות), `src/lib/style-engine/BackingTrackEngineCore.js` (935 שורות), `src/utils/chordSymbol.js`, `scripts/render-style.mjs`, `scripts/build-gen-index.mjs`, `scripts/verify-core-refactor.mjs`, `scripts/lib/*.mjs`, `unit-tests/genEngine.test.js`, `public/styles-native/gen/*.json` (4 סגנונות + `index.json`), `docs/generative-styles/songs/*.json` (4 שירים), `docs/generative-styles/FABLE_BRIEF.md`.

**הצעד הראשון שלך:** להריץ את כל סט האימות (סעיף למעלה), ואם עבר — **לעשות commit מקומי** לשלב 1 כדי שהעבודה לא תלויה בעץ עבודה לא-שמור.

### ארכיטקטורה (בקצרה — צריך לכתוב ל-`DESIGN.md`, עדיין לא נכתב)
- `kind:"generative"` נטען דרך `StyleLoader` (הורחב) ומופיע ב-picker בקטגוריה "✨ Generative". `public/styles-native/gen/index.json` נבנה ע"י `node scripts/build-gen-index.mjs` (מריץ את `schema.js` → `validateGenStyle`).
- `BackingTrackEngineCore` = כל הלוגיקה של תזמון/חלונות/callbacks, **בלי** תלות בדפדפן; מקבל `io` (clock, emit-note) מבחוץ. ה-wrapper (`BackingTrackEngine.js`) מחבר ל-`BackingTrackClock` + `SFP`. כך `render-style.mjs` מריץ **את אותו הקוד** של האפליקציה.
- `session.js` — `GenSession`: `countIn()`, `nextBar()` → `{notes:{RHYTHM,BASS,CHORD1,CHORD2,PAD}, meta}`, `requestEnd()`. דטרמיניסטי לפי seed.
- `arranger.js` — מבנה שיר: סוגי חלקים (intro/verse/chorus/bridge/A/B/C/outro/ending…), `TRANSFORMS` (halftime, doubletime, stoptime, breakdown, build, explode, pedal, hits, drop, push, ending), עקומת אנרגיה (`TYPE_ENERGY`), "תוכנית עיבוד" כ-JSON (`plan.sections` + `plan.form`).
- מחוללי כלים: `drums.js` (groove/fill/crash/build/hits/ending), `bass.js` (walking / twofeel / pattern + hits/pump/ending), `comp.js` (keys/guitar/pad), `voicing.js` (rootless/shell/triad/quartal, צורות גיטרה אמיתיות), `patterns.js`.
- 4 סגנונות: `gen_jazz_swing` (Jazz Swing — Trio, 140), `gen_bossa` (Bossa Nova — Violão, 132), `gen_funk` (Funk 16th — Tight, 100), `gen_pop_ballad` (Pop Ballad — Piano & Band, 76).
- כלי רנדור: `node scripts/render-style.mjs <style> --progression <name|std:Title|file.json> [--passes N --seed S --energy E --plan f.json --out base --wav --mp3 --dump --json]`. תוצרי ביניים ב-`listening/_dev/` (בגיטיגנור).
- שירי דוגמה: `docs/generative-styles/songs/{jazz,bossa,funk,ballad}_song.json`, מרונדרים עם `--progression <קובץ>` (למשל `ballad_song.json` = 59 תיבות, 189 שניות, intro→verse→chorus→verse→chorus halftime→bridge breakdown→last chorus explode→outro→ending; Autumn Leaves 99 תיבות, 158 שניות עם two-feel, stop-time, double-time, pedal, breakdown).

## מה נבדק ועובד (מאומת בסשן)
- `npm test`: 66/66 עברו; `npm run build` עבר (12:48).
- `node --test unit-tests/genEngine.test.js`: **14/14 עוברים** (נבדק שוב עכשיו): schema, דטרמיניזם לפי seed, טווחי כלים, בס=שורש בהחלפת אקורד (תוקן באג ב-`bass.js`: `'RrA'` במקום `'RrAx'`), בס מונופוני, walking בצעדים, voicing עם 3 ו-7, comping רק מאקורד נוכחי/צפוי, צורות גיטרה אמיתיות, fills רק בסוף משפט, אין שני פגיעות תוף באותו רגע, swing, אנרגיה, **זמן יצירת תיבה: ~55–186ms לשיר שלם** (לא חוסם).
- `verify-core-refactor.mjs`: **96 ריצות, 470,471 אירועים — המנוע החדש מנגן סגנונות Yamaha זהה לגמרי למנוע שלפני הרפקטור** (השוואה מול `06ca32e`).
- בדפדפן (`/backing-tracks`): הקטגוריה "✨ Generative" מופיעה עם 4 הסגנונות; בחירת "Jazz Swing — Trio" והנגינה עובדות (AudioContext running, peak 0.836); אין שגיאות JS.

## מה לא מאומת / בעיות פתוחות
1. ⚠️ `verify-native-parity.mjs --all` נתן **5/48 בלבד** כי **43 קבצי `.sty` המקוריים חסרים** ב-`public/styles/` (הם לא בגיט, רק מקומית). זה לא כשל של הקוד; החלפה: `verify-core-refactor` כיסה את כל הסגנונות. תעד ב-REPORT. (`verify-engine-parity.mjs` — PASSED.)
2. קונסולת הדפדפן הראתה 15 אזהרות fluidsynth: `No preset found on channel 11–15 [bank=0 prog=0]`. כנראה לא-מזיקות (ערוצים שלא נטענו להם כלי בז'אנר הגנרטיבי), **לא נבדק**. לבדוק: האם ערוצים 11–15 בשימוש ב-gen, ואם כן — לטעון program או לדלג על תווים.
3. **לא נבדק:** סנכרון האקורד/beat המוצגים ב-UI עם מה שנשמע בסגנון גנרטיבי (דרישה בבריף), ושהקולבקים של תרגילי האוזן ממשיכים לעבוד (`onBeat`, `onChordChange`, `onPhaseChange`) — להריץ גם תרגיל ריאקטיבי.
4. `scripts/lib/wav-render.mjs` נכתב, אבל **לא נבדק** רנדור WAV/MP3 (אין fluidsynth CLI; המימוש אמור להשתמש ב-FluidSynth WASM + SF3 מהאפליקציה). כרגע קיימים רק MIDI ב-`listening/_dev/`.
5. **UI שלב 1ב לא נבנה:** סימון חלקים על תיבות ב-`ChordProgressionEditor`, בחירת טרנספורמציה לחלק, תצוגת החלק הנוכחי בזמן נגינה. (המנוע והמעבד קיימים; חסר חיבור ל-UI.)
6. איכות מוזיקלית: תוקנו בסשן צורות גיטרה לא טבעיות, anticipation מוגזם בפופ, passing tones כרומטיים בבלדה. ה-fix האחרון (הכפלת אורך בתיבות half-time/double-time ב-`session.js` ליד שורה 536: `late = p >= bpb - 0.06`) הוחל ב-12:56 ו-**לא נבדק בהאזנה**. בלי אוזן אנושית צריך להסתמך על dump (`--dump`) וסטטיסטיקות.
7. לא נכתבו עדיין: `PROGRESS.md`, `DECISIONS.md`, `DESIGN.md`, `REPORT.md`, `listening/INDEX.md`, עדכון `CLAUDE.md`.

## מה נשאר לפי הבריף (בסדר עדיפות)
**שלב 1 — לסיים (העיקרי):**
- commit (אחרי סט האימות).
- לייצר `listening/phase1/` — MIDI (ואם אפשר WAV) לכל 4 הסגנונות × פרוגרסיות בדיקה (ii-V-I במפתחות, 12-bar blues ג'אז ורוק, rhythm changes, Autumn Leaves, So What, Giant Steps ראשונות, I-V-vi-IV) × 2–3 רמות אנרגיה, עם `INDEX.md` שאומר למריו למה להקשיב.
- בדיקות קבלה שנותרו: סנכרון UI (סעיף 3), console נקי (סעיף 2).

**שלב 1ב — UI + שירים:**
- `listening/phase1b/` עם ≥3 שירים מלאים (2–4 דקות) בשני סגנונות לפחות + `INDEX.md` עם חותמות זמן ("כאן ה-halftime", "כאן ה-build"). יש כבר JSONים ב-`docs/generative-styles/songs/`.
- UI מינימלי בשפת Workshop (`src/styles/workshop-theme.css`): סימון חלקים, בחירת טרנספורמציה, תצוגת חלק נוכחי. unit tests ל-1ב: מעבר חלק על גבול תיבה, fill רק לפני מעבר, halftime לא משנה קצב אקורדים, stop-time משאיר hits על הפעמות, seed→אותו עיבוד (חלק כבר מכוסה ב-`genEngine.test.js`; לבדוק מה חסר).

**שלב 2 — MIDI → סגנון (מנתח):** לא התחיל.
- **ממצא חשוב:** ספריות EZ **נגישות כ-.mid רגילים** תחת `C:\ProgramData\Toontrack\EZdrummer\MIDI` (174,779 קבצים), `EZkeys\MIDI` (13,016, מאורגנים לפי ספרייה/סגנון/מפתח), `EZbass` (1 קובץ בלבד). לפי הבריף מותר להשתמש בהם **ללמידה** (חוקים/סטטיסטיקות), לא להעתיק patterns תו-בתו ל-`public/`. כל סגנון רושם `provenance`.
- round-trip על 48 סגנונות ה-`.sty` (ב-`public/styles-native/`): `.sty`→מנתח→גנרטיבי→רנדור→מדדים (היסטוגרמת onset, swing, velocity, צפיפות, אינטרוולי בס) + טבלה ב-REPORT.
- ≥2 סגנונות חדשים מ-EZ/BIAB; פלט עובר `StyleValidator`/`validateGenStyle`.

**שלב 3 — שיר (אודיו) → סגנון:** הוכנה תשתית בלבד.
- `tools/style-from-audio/.venv` מוכן (torch 2.5.1 CPU, demucs). `work/audio/*.wav` + `work/stems/htdemucs/{loser_baby,knockin,dreamy_d_mixo}/` — **ההפרדה הושלמה**. אין GPU, הכל CPU.
- נשאר: beat/downbeat tracking, תופים → groove, בס (basic-pitch), אקורדים (מריו נותן עדיפות), סגמנטציה למבנה, חיבור לשלב 2, הערכה סינתטית עם אמת מוחלטת, סקיל `~/.claude/skills/song-to-style/SKILL.md` (frontmatter תקין, `description` בבלוק `>-`). לא להוריד שירים מהאינטרנט.

**סיום (סעיף 5 בבריף):** `REPORT.md` בעברית, `listening/INDEX.md`, `DESIGN.md`, עדכון קצר ל-`CLAUDE.md` (סעיף Backing Tracks), commits מקומיים.

## הצעה לסדר עבודה
1. לאמת + commit (שלב 1 כפי שהוא).
2. לכתוב `PROGRESS.md` + `DECISIONS.md` מיד (בריף דורש) — כולל ההחלטה על 43 ה-.sty החסרים והרפקטור ל-Core.
3. `listening/phase1/` + `INDEX.md`; לסגור UI 1ב; commit.
4. במקביל (subagents): שלב 2 (חילוץ מדדים מקורפוס ה-.sty ו-EZ) ושלב 3 (pipeline אודיו על ה-stems שכבר קיימים). אף פעם לא שני כותבים על אותם קבצים.
5. `REPORT.md` + `DESIGN.md` + `CLAUDE.md`, commit סופי.
