# MASTER — מנוע סגנונות גנרטיבי: הכל במקום אחד

> נכתב 2026-11-16 בערב. **זה הקובץ היחיד שסשן חדש צריך לקרוא** כדי להמשיך. הוא מחליף את `HANDOFF.md` (שנשאר רק כארכיון) ומסכם את `FABLE_BRIEF.md`, את שני הסשנים שרצו, ואת ההחלטות.
> מסמכי עומק (לקרוא רק כשצריך): `DESIGN.md` (סכמת סגנון, ארכיטקטורה, חוזה "חבילת ניתוח"), `DECISIONS.md`, `PROGRESS.md`, `FABLE_BRIEF.md` (הבריף המקורי, 148 שורות).

---

## 1. המטרה
חטיבת Backing Tracks ב-ear-training מנגנת היום patterns קבועים מ-48 סגנונות Yamaha. המטרה: סוג סגנון חדש `kind:"generative"` שמייצר את התווים בזמן אמת מפרמטרים, יודע לאן הוא הולך (אקורד הבא, סוף משפט, מבנה שיר), ומנגן **שיר מעובד**: בית, פזמון ב-halftime, גשר דליל, build, פזמון אחרון מפוצץ, ending אמיתי. אחר כך: ללמוד סגנונות מ-MIDI (שלב 2) ומאודיו של שיר (שלב 3).
EZdrummer/EZkeys/BIAB הם **מורים**: לומדים חוקים והבדלים בין חלקי שיר; לא מעתיקים patterns תו-בתו ל-`public/`. כל סגנון רושם `provenance`.

## 2. כללי עבודה (חלים על כל סשן ועל כל סוכן)
- נתיב: `D:\Users\Documents\ear-training` (נייח; להתעלם מנתיבי `C:/Users/DELL/...` ב-CLAUDE.md). ישירות על `main`, בלי branches/worktrees.
- **commit מקומי בלבד, בלי push.** הודעות commit באנגלית. **לעולם לא `git add .`** (קובץ `nul` + worktrees מוטמעים) — רק קבצים ספציפיים.
- לפני כל commit כל אלה חייבים לעבור: `npm test`, `npm run build`, `node scripts/verify-engine-parity.mjs`, `node scripts/verify-core-refactor.mjs`. (`verify-native-parity --all` נותן 5/48 — חסרים 43 קבצי `.sty` מקומית; ראה DECISIONS 2, לא כשל.)
- לא נוגעים ב-SoundFont packs/prefetch. לא מכניסים לגיט: אודיו, מודלים, venv, `.sty`, MIDI שנגזר מספריות מסחריות (`listening/`, `tools/style-from-audio/{input,work,.venv}` כבר ב-`.gitignore`).
- לא שוברים את 48 הסגנונות הקיימים. UI: מינימלי, בשפת Workshop (`src/styles/workshop-theme.css`).
- ריצה אוטונומית: לא עוצרים לשאלות. החלטה פתוחה → שורה ב-`DECISIONS.md` ממשיכים. מבוי סתום >45 דקות → מתעדים, בוחרים פתרון פשוט יותר. עדיפות: שלב 1+1ב > 2 > 3.
- מריו עשוי להשאיר הערות ב-`docs/generative-styles/FEEDBACK.md` (כרגע לא קיים).
- **טיפ טכני:** ציטוט ב-shell נשבר (`node -e` מרובה שורות). כתוב סקריפט עריכה ל-`.mjs` זמני והרץ אותו, או Edit. קבצי `BackingTracksPage.css` ו-`ChordProgressionEditor.jsx` הם CRLF.

## 3. מה קרה — ציר זמן של הסשנים (כל הזמנים מקומיים, 2026-11-16)
| סשן | זמן | מה |
|---|---|---|
| **FABLE Brief execution** (`local_70a6901b…`, jsonl `0362fb24…`, 4.6MB) | 11:17–11:50, אחרי הפסקה 14:41–14:56 (מכסה) | קרא את הבריף והמנוע, **בנה את כל שלב 1**: `src/lib/gen-engine/` + רפקטור `BackingTrackEngineCore` + 4 סגנונות + כלי רנדור + unit tests. demucs הפריד את 3 השירים. נחתך אחרי ~33 דקות עבודה במכסת 5 השעות; חודש ונקטע ידנית. כלום לא נעשה commit. |
| **Generative styles handoff** (`local_85964ad3…`, jsonl `37b860af…`) | 20:38–20:49 | אימת הכל, **commit `7975496`** (שלב 1), כתב `DESIGN/DECISIONS/PROGRESS`, שיגר **שני סוכני Fable במקביל** (שלב 2, שלב 3), בנה UI מבנה שיר (`SongStructure.jsx` + `planEdit.js`) ונחתך אחרי **11 דקות** במכסה. שני הסוכנים מתו מאותה שגיאה (429). |
| סשן ניהול (זה) | 14:57 ואילך | סיכום, `HANDOFF.md`, וקובץ זה. |

**ממצא על העלות:** שני הסשנים נחתכו מהר מאוד (33 דקות, 11 דקות). בשני המקרים `Agent` נקרא בלי `model`, ולכן סוכני המשנה ירשו את Fable (`model sent to the API: claude-fable-5-2`). הסשן השני קרא במלואם ~2,900 שורות של `gen-engine` רק כדי לכתוב תיעוד, ושיגר שני סוכנים שכל אחד קורא ~8KB הנחיות + תיעוד. החשבון הוא Pro; חלון 5 שעות נשרף תוך דקות. (אין לי פירוט טוקנים לכל סשן — המסקנה מבוססת על שעות, גדלי קבצים והשגיאה.)

## 4. מצב הקוד
**ב-git (commit `7975496`):** כל שלב 1 — `src/lib/gen-engine/` (rng, theory, voicing, drums, patterns, bass, comp, arranger, schema, session), `BackingTrackEngineCore.js` (ליבה בלי דפדפן; `BackingTrackEngine.js` הוא עטיפה של 53 שורות), 4 סגנונות ב-`public/styles-native/gen/` (`gen_jazz_swing`, `gen_bossa`, `gen_funk`, `gen_pop_ballad` + `index.json`), `scripts/render-style.mjs` + `scripts/lib/*`, `verify-core-refactor.mjs`, `unit-tests/genEngine.test.js`, 4 שירי דוגמה ב-`docs/generative-styles/songs/`.

**לא ב-git (working tree, ייתכן חלקי — לא נבדק):**
- UI שלב 1ב: `src/components/backing-tracks/SongStructure.jsx`, `src/lib/gen-engine/planEdit.js`, שינויים ב-`BackingPlayer.jsx`, `BackingTracksPage.css`, `ChordProgressionEditor.jsx`, `i18n/locales/{he,en}.js`. הסשן נעצר באמצע בדיקת דפדפן: צ'יפ של חלק נבחר אבל פאנל העריכה (`.ss-editor`) לא הופיע — באג פתוח.
- שלב 2: `scripts/lib/gen-analyzer/midi-io.mjs` (קובץ אחד, 7KB; הסוכן מת מוקדם).
- שלב 3: `tools/style-from-audio/work/{synth,stems_synth,scratch}`, לוגי pip של `beat_this` ו-`adtof` — התקנת ספריות בלבד, אין עדיין פייפליין.
- `DESIGN.md`, `DECISIONS.md`, `PROGRESS.md`.

**מאומת (בסשן 2, 20:38):** `npm test` 80/80, `npm run build`, `verify-engine-parity`, `verify-core-refactor` (96 ריצות, 470,471 אירועים זהים). `genEngine.test.js` 14/14. רנדור אודיו אופליין (MP3) עובד, שיא ‎-0.6dB. בדפדפן: ה-picker מציג "✨ Generative" והנגינה עובדת.

## 5. מה נשאר — רשימה מסודרת
**שלב 1/1ב (עיקר):**
1. ✅ (2026-11-16, Opus) UI מבנה שיר נבדק בדפדפן ונעשה לו commit. באג `.ss-editor` לא שוחזר (גם בקליק אמיתי) — כנראה מצב HMR ישן. נבדק: סימון תיבות → פיצול חלקים, שינוי סוג, transform (swing בצדק בלי halftime), איפוס, ובזמן נגינה צ'יפ/תווית חלק/תיבה מסונכרנים. אזהרות `No preset found on channel 5–15 [prog=0]` מופיעות באתחול fluidsynth לערוצים שלא בשימוש — לא מזיקות.
2. בדיקת דפדפן: ~~סנכרון חלק/תיבה ב-UI~~ (נבדק); קולבקים של תרגילי האוזן (`onBeat/onChordChange/onPhaseChange`, תרגיל ריאקטיבי); האזהרות `fluidsynth: No preset found on channel 11–15` (לא נבדק אם הן תקינות).
3. `listening/phase1/` (4 סגנונות × פרוגרסיות בדיקה × 2–3 רמות אנרגיה) ו-`listening/phase1b/` (≥3 שירים של 2–4 דקות, שני סגנונות לפחות) עם `INDEX.md` שאומר למריו למה להקשיב וחותמות זמן ("כאן ה-halftime"). פרוגרסיות: ii-V-I במפתחות, בלוז 12 תיבות (ג'אז+רוק), rhythm changes, Autumn Leaves, So What, Giant Steps ראשונות, I-V-vi-IV.
4. unit tests חסרים ל-1ב (halftime לא משנה קצב אקורדים, stop-time שומר hits, fill רק לפני מעבר).
5. איכות מוזיקלית: התיקון האחרון בהכפלת אורך תיבות half/double-time (`session.js` ~שורה 536) לא נשמע אנושית. אין בדיקת האזנה אוטומטית — להסתמך על `--dump` ומדדים.

**שלב 2 — MIDI→סגנון** (חוזה הפלט: `DESIGN.md` סעיף 6): מנתח ב-`scripts/analyze-to-gen-style.mjs`; round-trip על 48 ה-`.sty` (היסטוגרמת onset לכל צעד, swing, velocity, צפיפות, אינטרוולי בס; טבלת סטיות ב-REPORT עם טולרנס מנומק); ≥2 סגנונות חדשים מ-EZ/BIAB; הפלט עובר `validateGenStyle`. **ספריות EZ הן `.mid` רגילים** ב-`C:\ProgramData\Toontrack` (EZdrummer 174,779; EZkeys 13,016; EZbass 1) — מותר ללמוד מהם; פורמט קנייני לא לפענח. ללמוד במיוחד: מה משתנה בין verse ל-chorus (צפיפות, timekeeping, רגיסטר, velocity, קיק), איך בנויים fills/builds/endings → חוקי טרנספורמציה למעבד.

**שלב 3 — אודיו→סגנון:** `tools/style-from-audio/`, Python 3.11 venv (torch 2.5.1 CPU, demucs). **ההפרדה כבר גמורה** לשלושת השירים (`work/stems/htdemucs/{loser_baby,knockin,dreamy_d_mixo}`). נשאר: beat/downbeat (beat_this), תופים→groove, בס→אינטרוולים יחסית לאקורד, אקורדים (של מריו עדיפים), סגמנטציה לחלקים והבדלים ביניהם, פלט "חבילת ניתוח" (`analysis.json` + `transcription.mid` על גריד הפעמות), הערכה סינתטית עם אמת מוחלטת (רנדור סגנון קיים → אודיו → פייפליין → השוואה), רנדור כל שיר על פרוגרסיה אחרת לגמרי, וסקיל `~/.claude/skills/song-to-style/SKILL.md` (frontmatter תקין, `description` בבלוק `>-`). אסור להוריד שירים מהאינטרנט. אין GPU.

**סיום:** `REPORT.md` (עברית: מה נבנה/עובד/לא, טבלאות, החלטות פתוחות כולל רישיונות, המלצה), `listening/INDEX.md`, עדכון קצר לסעיף Backing Tracks ב-`CLAUDE.md`, commits.

## 6. מבנה עבודה מוצע — כדי לא לשרוף את המכסה (הצעה, לא החלטה)
**עיקרון:** Fable הוא שופט ומתכנן, לא פועל. הוא יקר פי כמה ובסשנים שלמעלה שרף חלון 5 שעות תוך דקות.

| תפקיד | מי | מה עושה | מה לא עושה |
|---|---|---|---|
| מתכנן/שופט | **Fable**, סשן קצר ב-effort נמוך-בינוני | כותב/מעדכן מפרט ובדיקות קבלה; שופט על סמך **סיכום + תוצאות בדיקות + diff**, לא על סמך קריאת קבצים; החלטות מוזיקליות קשות (חוקי מעבד) | לא קורא קוד שלם, לא כותב boilerplate, לא מנהל סוכנים |
| אורקסטרטור | **Opus או Sonnet** | מפרק ל-tickets, מריץ עובדים, מריץ את שערי האימות, מתעד ב-`PROGRESS.md` | לא מחליט על מוזיקה |
| פועלים | **OpenCode** (v2.3.0, מותקן, בלי התחברות): `opencode run -m opencode/<model> "..."` — נבדק 2026-11-16, עובד לא-אינטראקטיבית. מודלים חינמיים: `deepseek-v4.1-flash-free`, `glm-5.3-flash-free`, `minimax-m3.1-flash-free`, `mimo-v2.6-flash-free`, `longcat-2.5-free`, `nemotron-3.5-super-vl-free` ועוד (`opencode models`). דגלים: `--auto` (אישור הרשאות), `--format json`, `-f` לצירוף קובץ. + **Codex CLI** (v0.158) + סוכני Sonnet/Haiku פנימיים | משימה סגורה אחת בכל ריצה, עם קבצים מפורשים ושער אימות | לא נוגעים בקבצים של פועל אחר; לא שולחים מפתחות/`.env` |

**כללים:**
1. כל `Agent` נקרא עם `model` מפורש. בלי זה הוא יורש את המודל היקר.
2. כל משימה לפועל = קובץ ticket קצר: מטרה, קבצים לכתיבה (בלעדיים), קבצים לקריאה, פקודת אימות שחייבת לעבור, "אל תקרא קבצים שלמים שלא ברשימה".
3. שער אימות אוטומטי לפני שהתוצאה מגיעה לשופט: `npm test`, build, parity, `verify-core-refactor`, ובמדדי שלב 2/3 סקריפט שמדפיס טבלה.
4. **פרטיות (החלטת מריו, 2026-11-16):** תוכן הפרויקט והמוזיקה חסר ערך מבחינתו, אז מותר לשלוח למודלי OpenCode ה-`-free` קוד, MIDI ואודיו. **היחיד שאסור: מפתחות, טוקנים, `.env`, ותוכן `~/.claude`.** התוצאה של פועל נבדקת בשער האימות לפני שמקבלים אותה. פועל חיצוני לא מקבל סודות; התוצאה היא הצעה שהאורקסטרטור בודק ומיישם (כללי `~/.claude/CLAUDE.md`). OpenRouter חסום עד שמריו יאשר ZDR (ראה שם).
5. משימות לפי מי מתאים: UI+i18n+CSS, unit tests, סקריפט הערכה, מנתח שלב 2 (מוגדר היטב, נבדק במדדים) → פועלים. תכנון הסכמה, חוקי מעבד, וחוזה חבילת הניתוח → Fable, בקצרה. שלב 3 (DSP) הכי ספקולטיבי והכי יקר — **מועמד לדחייה** עד ששלב 1/1ב/2 גמורים.
6. סשנים קצרים וממוקדים עם handoff (כמו הקובץ הזה) במקום ריצה ארוכה אחת: ה-context נשלח מחדש בכל קריאה.

### ניסוי פועל חינמי — 2026-11-16 (הושלם)
- **טיקט:** כתיבת `unit-tests/genArranger.test.js` (6 בדיקות למעבד: גבולות חלקים, דטרמיניזם, halftime לא מזיז אקורדים, stop-time, fills רק במעבר, אנרגיה). מפרט מלא: קובץ הטיקט היה 40 שורות — מבנה מומלץ: מטרה, "קרא רק את אלה", רשימת בדיקות, חוקים (קובץ אחד לכתיבה, אל תתקן `src/`, סמן `todo` אם מצאת באג), שער אימות, פורמט דיווח.
- **הרצה:** `opencode run -m opencode/deepseek-v4.1-flash-free --auto -f <ticket> "Carry out the attached ticket exactly."` — 5 דקות (21:10–21:15), יציאה 0, ללא שגיאות מכסה.
- **תוצאה:** 6/6 עוברות (אומת בנפרד), `genEngine` 14/14 לא נשבר, **נוצר קובץ אחד בלבד** ושום קובץ אחר לא שונה. הבדיקות אמיתיות (יש sanity assertions, לא ריקות), עם הערת "Protects" לכל אחת. לא נמצאו באגים ב-`src/`.
- **מסקנה:** מודל חינמי מצוין לבדיקות יחידה ולמשימות סגורות עם שער אימות. עדיין לא נוסה על UI/באג דפדפן/DSP.

## 7. צעד ראשון לסשן הבא
```
קרא את docs/generative-styles/MASTER.md ופעל לפי סעיפים 5–6. התחל בסעיף 5, פריט 1.
```
