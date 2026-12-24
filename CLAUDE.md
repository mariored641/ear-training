# CLAUDE.md — Ear Training App
# קרא קובץ זה בתחילת כל סשן. הוא מחליף את הצורך לסרוק את הפרויקט.

---

## ⚠️ פעולה ראשונה חובה — בכל סשן, לפני כל דבר אחר

Claude Code פותח כל סשן בתוך git worktree מבודד. זה גורם לבעיות — שינויים לא מגיעים ל-main, והסשן הבא לא רואה אותם.

**לכן: הפעולה הראשונה בכל סשן היא:**

```bash
# 1. בדוק איפה אתה
git branch --show-current

# 2. אם אתה בworktree (branch שמתחיל ב-claude/ או worktree-) — בצע:
cd C:/Users/DELL/Documents/ear-training

# 3. בדוק אם יש שינויים לא-ממוזגים מworktrees קודמים
git log --oneline --all | head -20

# 4. אם יש commits בbranches שטרם הגיעו ל-main — מזג אותם:
git merge <branch-name>

# 5. עבוד מכאן ישירות על main — כל השינויים הולכים לתיקיה הראשית
```

**כלל עבודה:** כל עריכת קבצים תהיה על הנתיב `C:/Users/DELL/Documents/ear-training/src/...` — לא על נתיבי worktree.

---

## מה האפליקציה

אפליקציית אימון אוזן לתלמידי גיטרה של מריו. שם: "אלתור בהישג יד — האפליקציה".
Stack: React + Vite + Tone.js → deployed on Vercel via GitHub (main branch).
Local dev: `npm run dev` → `localhost:5173`
Production: https://ear-training-rose.vercel.app

**עיצוב פעיל (2026-05):** Workshop / Wood Vintage — שולחן עץ אגוז כהה + פליז + נייר Real Book.
- 3 חטיבות עברו מיגרציה: HomePage, Positions, Backing Tracks.
- שאר החטיבות (Ear Training, Dictation, Rhythm, Feedback) — נשארות זמנית ב-Aurora הכחול.
- **עמוד הבית בלבד** מציג שולחן אגוז **מצויר בקוד** (לא תמונה — התמונה הישנה `desk-walnut.png` של ג'מיני, 8MB עם סימן מים, נמחקה) + SVG grain overlay. שאר ה-2 — רקע צבע אחיד כהה (radial-gradient של `--wood-darkest`).
  - `src/components/common/walnutDeskSvg.js` — SVG סטטי: מפת אור 33×19 (גרדיאנטים לכל שורה + מסכת fade = אור בילינארי), קשרים במקומות של התמונה המקורית, וגרעין מפילטרים (feTurbulence + feDisplacementMap) שממופה לצבעי אגוז ב-feComponentTransfer.
  - `common/WalnutDeskLayer.jsx` שם אותו כ-**background-image (data URI)** על שכבה קבועה (z-index -1). ⚠️ לא inline SVG: ככה הפילטרים רצו מחדש בכל פריים של האנימציות בעמוד הבית. כ-background הוא מצויר פעם אחת ומופיע באותו פריים של הכפתורים, בלי טעינה.
  - טסטים: `unit-tests/walnutDeskSvg.test.js`.
- ניהול ניתוב: `src/components/common/GrainOverlay.jsx` — מוסיף `body.workshop-active` ב-3 הנתיבים (לפלטה), ו-`body.home-wood-bg` רק ב-`/` (לתמונה+grain).
- ה-tokens: `src/styles/workshop-theme.css` — wood/brass/paper/leather/glass + פונטים (RealBook + Special Elite + Patrick Hand).
- צוואר הגיטרה: wood-grain פרוצדורלי על Canvas, יובא מ-`fretboard-realtime/src/fretboard/woodGrain.ts` → `src/utils/woodGrain.js`.

**עיצוב קודם:** Aurora — כחול עמוק עם blobs ניאוניים. עדיין פעיל בשאר החטיבות.
קבצי mockup מקוריים: `design-mockup/redesign-v2.html`, `design-mockup/v2-sections/backing-tracks.html` (לא בבילד).

**אופציה עתידית — Theme Toggle (Modern/Classic):**
הארכיטקטורה מוכנה לתמיכה ב-2 ערכות עיצוב מתחלפות (Aurora=Modern, Workshop=Classic).
שני העיצובים משתמשים באותם selectors (`.center-hub`, `.chord-bar-btn`, `.fretboard`...) — מה שמשתנה זה רק CSS variables + רקע body + מעט overrides.
**כדי לממש**: לרכז את שני ערכות הטוקנים תחת `[data-theme="modern"]` / `[data-theme="classic"]` ב-CSS, להעביר את ה-toggle ל-`useLocation` ל-`useTheme` hook עם localStorage, ולהוסיף UI לבחירה בעמוד הבית או בהגדרות. הזמן המוערך: יום עבודה.

**השלב הבא ב-Backing Tracks:** Strum Filter (שלב 2 בתוכנית) — פילטור נוטות גיטרה על פי כיוון strum; נוגע ב-noteOn callbacks, לא לבצע בלי חקירה מקדימה.

---

## מבנה החטיבות — שמות רשמיים

האפליקציה מחולקת ל-7 חטיבות. השמות הבאים הם הרשמיים — השתמש בהם תמיד:

### חטיבות תרגול (לתלמידים)

**1. שמיעה מוזיקלית / Musical Ear Training** ← חטיבת-על מאוחדת (17 תרגילים)
- Hub Route: `/category/ear-training` → `ear-training/hub/EarTrainingHub.jsx`
- ⚠️ הכרטיסים הישנים `melodic` + `harmonic` הוסרו מ-HomePage. Routes ישנים נשמרו כ-fallback.

**תת-חטיבות ותרגילים:**

| תת-חטיבה | Route SubScreen | תרגילים | Files |
|---|---|---|---|
| 🎵 מלודיה (M) | `/category/ear-training/melodic` → `MelodicSubScreen` | M1 זיהוי דרגה (17 שלבים), M2 כיוון תנועה, M3 זיהוי סולם | `melodic/ExerciseM1/2/3.jsx` |
| 🎹 הרמוניה מבודדת (H) | `/category/ear-training/harmonic-isolated` → `HarmonicIsolatedSubScreen` | H1 אופי אקורד (6), H2 היפוך, H3 סוג אקורד, H4 טנשנים (7) | `harmonic-isolated/ExerciseH1-4.jsx` |
| 🎼 הרמוניה פונקציונלית (F) | `/category/ear-training/functional` → `FunctionalSubScreen` | F0 דרגת אקורד, F1 קדנצה, F2 הכתבה הרמונית (9), F3 ריתמוס, F4 מהלך מוכר | `functional/ExerciseF0-4.jsx` |
| 🎶 תנועת קול (V) | `/category/ear-training/voice-leading` → `VoiceLeadingSubScreen` | V1 קו בס, V2 קו סופרן | `voice-leading/ExerciseV1-2.jsx` |
| 🎤 סולפז' (S) | `/category/ear-training/solfege` → `SolfegeSubScreen` | S1 שירה מתווים, S2 זיהוי תיווי | `solfege/ExerciseS1-2.jsx` |
| 🎸 גיטרה (G) | `/category/ear-training/guitar` → `GuitarSubScreen` | G1 מיפוי צוואר (7 שלבים) | `guitar/ExerciseG1.jsx` |
| ⚡ ריאקטיבי (R) | `/category/ear-training/reactive` → `ReactiveSubScreen` | R1, R2 — שמיעה ריאקטיבית בזמן אמת | `reactive/ExerciseR1.jsx`, `reactive/ExerciseR2.jsx` |

**Routes תרגילים:** `/exercise/M1`, `/exercise/M2`, ... `/exercise/S2`, `/exercise/R1`, `/exercise/R2` (19 סה"כ)

**Shared components** (`ear-training/shared/`):
- `EarTrainingHeader` — כותרת עם LevelNavigator drawer, progress bar, כפתור חזרה
- `LevelNavigator` — drawer בחירת שלב + שמירה ב-localStorage
- `MultipleChoiceShell` — shell גנרי לתרגילי multiple-choice (רוב התרגילים)
- `FeedbackOverlay`, `SessionSummary`, `QuestionsCounter`
- `DegreeNameToggle` (I/IV/V ↔ C/F/G), `BinaryToggle`, `TernaryToggle`, `ChipSelector`
- `ReferencePlayer` — נגינת קדנצה/אקורד/תו כרפרנס

**Constants חדשים** (`src/constants/`):
- `cadenceDefinitions.js` — `chordAtDegree()`, `getCadence()`, 5 סוגי קדנצה × 12 מפתחות
- `progressionLibrary.js` — `KNOWN_PROGRESSIONS` (10 מהלכים), `PROGRESSIONS_BY_DIFFICULTY()`
- `scaleQualities.js` — `SCALE_INTERVALS` (23 סולמות), `SCALES_BY_LEVEL`, `SCALE_HEBREW_NAMES`
- `voicedProgressions.js` — 4 פרוגרשנים עם bass + soprano לתרגילי V1/V2
- `harmonicDefaults.js` הורחב: `EXTENDED_CHORDS` (264 אקורדים — 22 איכויות × 12 שורשים)

**HarmonicAudioPlayer** הורחב: `playCadence()`, `playInversion()`, `playWithEmphasis()`, `playWithTensions()`
**AudioPlayer** הורחב: `playScaleAscending(scaleName, tonic)`

**Fallback routes שנשמרו (לא לגעת!):**
- `/category/melodic`, `/category/harmonic`, `/exercise/1`, `/exercise/2`, `/exercise/4a/b/c`

---

**2. הכתבה / Dictation**
- Route: `/category/dictation` → `category/DictationCategoryScreen.jsx`
- תרגילים:
  - **Rhythmic Dictation** — `/rhythm-training` → `rhythm-training/RhythmTraining.jsx`
  - **Melodic Dictation** — `/exercise/3` → `exercise3/Exercise3.jsx`

---

### חטיבות כלים

**4. קצב / Rhythm Training**
- Route: `/exercise/4` (ישיר, ללא category screen)
- Component: `exercise4/Exercise4.jsx` (Rhythm Explorer)
- זהו: מטרונום + polyrhythm + rhythm explorer — כלי נגן, לא תרגיל הכתבה
- 4 טאבים: Explorer, Polyrhythm, Advanced Subdivisions, **מכונת תופים** (`exercise4/drum/`)
  - לוגיקה טהורה: `utils/rhythm/drumModel.js` (+ `drumPresets.js`); אודיו: `utils/rhythm/DrumPlayer.js` (משתמש ב-`RhythmScheduler`)
  - אורך מערך של ליין בפעמה = החלוקה שלו (שונה מ-`beat.d` = פוליריתם). תכנית ומודל: `docs/drum-machine-plan.md`
  - טסטים: `unit-tests/drumModel.test.js`, `e2e/drum-machine.spec.js`

**5. פוזיציות / Scale Positions**
- Route: `/positions`
- Component: `positions/ScalePositionsPage.jsx`
- כולל: Positions tab, Arpeggios tab, All Scales tab (under development)

**6. באקינג טראקס / Backing Tracks**
- Route: `/backing-tracks`
- Component: `backing-tracks/BackingTracksPage.jsx`
- ז'אנרים: Jazz (6), World (8+reggae), Blues (4), Rock & Pop (7), Country (8)
- **אוצרות 2026-12** (`docs/style-curation.md`): ג'אז/בלוז/רוק עברו לוח האזנה; סגנונות אוחדו/הוסרו. כל קובץ ג'אז/בלוז/רוק ב-`public/styles-native` נבנה ע"י `node scripts/curate-styles.mjs` (קורא את המקורות מ-git `e960a8c`) — לשנות את ה-recipe שם, לא את ה-JSON. סגנון שהוסר → `REMOVED_STYLE_ALIASES` ב-hook. לפני הסרת סגנון — למפות מחדש את `lessonBackingTracks.js`.
- **משימות פתוחות של האוצרות** (לפי הסדר): `docs/style-curation.md` → "Round 2". להעיף Chart Pop (קודם למפות 8 טראקי שיעורים), להוריד את הקולות מ-Jazz Swing, לתקן מעבר B→C ב-Slow Blues (C ישר מול A/B/D בטריולות), גרוב גיטרה מתפתח ב-16 Beat Ballad. אחר כך: MIDI ארוך מ-BIAB על CMaj7.
- לוח האזנה (מקומי, לא בגיט): `node scripts/render-audition.mjs` → `listening/audition/`, שרת: `node scripts/audition-server.mjs` (launch: `audition`, פורט 5199), דירוגים ב-`ratings.json`
- Audio engine: BackingTrackEngine (FluidSynth WASM + Custom SF3 + native JSON style format)
- **ספריית הסאונד הפעילה** ב־`custom-soundfont-v1/packs`: 37 חבילות SF3 (מהדורת [23.12.2026](custom-soundfont-v1/docs/RELEASE-2026-12-23.md) והסבב של [24.12](custom-soundfont-v1/docs/RELEASE-2026-12-24.md), שניהם אושרו ובאוויר; מה שעוד פתוח: [PROJECT.md](custom-soundfont-v1/docs/PROJECT.md), "החלטות פתוחות"), 100% שלנו: רק הקלטות CC0 וסינתזה עצמית. אסור להכניס CC-BY, ‏GPL או צליל שעבר דרך תוסף מסחרי (`unit-tests/backingSound.test.js` בודק). `scripts/custom-soundfont.mjs` מפיק כתובת לפי התוכן בזמן הפעלת Vite, אז אחרי התקנת חבילות מפעילים מחדש את שרת הפיתוח. JJazzLab נשמר להשוואה.
- **הדרך לרמקול:** מנוע ← `lib/style-engine/powerChords.js` (שורש+קווינטה באוברדרייב/דיסטורשן = תו אחד על מקש שורש+48) ← FluidSynth בחלל של הספרייה ← `lib/soundfont/masterBus.js` (AudioWorklet: איזון, קומפרסור, לימיטר ‎-1dBFS) ← analyser. הייצוא לווידאו עובר אותה שרשרת (`SFP.masterRecording`).
  - `constants/drumKits.js`: ערכת תופים לכל סגנון (bank 128: ‏0 סטודיו, 16 רוק, 32 ג'אז, 40 מברשות, 48 לטיני). `constants/styleLoudness.js`: תיקון עוצמה לכל סגנון (נמדד ב־`python custom-soundfont-v1/tools/loudness.py --write`) וחימום קל ללהקות הגיטרה (`WARM_STYLES`). **סגנון חדש צריך שורה בשניהם.**
  - `lib/style-engine/pedalSteel.js`: פדל סטיל (0:107), תו עם `slide` נשלח למקש שגולש אליו. `lib/style-engine/ambient.js`: סגנונות האמביינט, בלי עיבוד.
  - שינוי סולם או טמפו בין סיבובים: רק ב־`engine.onBeforePass`, לפני שהתווים נכתבים. ב־`onBeat` זה כבר מאוחר.
  - אקורדים אל המנוע רק דרך `chartForBand(chords, beatsPerBar)`: תיבה על המסך = תיבה של הלהקה, גם ב־3/4 עם שני אקורדים (`chordBeats` ב־`utils/backingState.js`). שינוי של אקורד או סולם באמצע נגינה נכנס בתיבה הבאה, בכל סוגי הסגנונות (`engine.setChordProgression`).
  - מספר החזרות (`engine.setPlannedPasses`) נספר במנוע, בכל סוגי הסגנונות. כל `await` בתוך `play()` ב־hook צריך אחריו `if (cancelled()) return false`, אחרת הלהקה מתחילה לנגן אחרי שהתלמיד כבר יצא.
  - `lib/style-engine/latinKit.js`: ארבעה סגנונות ימאהה נכתבו לקיט לטיני וממופים מחדש בטעינה.
  - ספרייה בלי קיט מסוים או בלי פסנתר עומד (0:3) נופלת לקיט הרגיל ולכנף (`presetOrFallback` ב־SoundFontRegistry).
  - כלים שלא בשימוש יוצאים מהזיכרון בין שיר לשיר (`SFP.freeUnusedPacks`), אחרת הטלפון מגיע ל־345MB.
  - את האתר החי בודקים בדפדפן אחד ולאט. מטחי בקשות מפעילים את הגנת העומס של Vercel, והיא חוסמת את הרשת (403, `X-Vercel-Mitigated: challenge`).
  - קול סולו: להישאר עד קלידה 87 ב־0:29 וב־0:30 (‏88–111 הם אקורדי פאוור שלמים). ערוץ 10 (בספירה מ־0) פנוי. כיפוף: RPN 0 דרך `SFP.midiControl`.
- לפני שינויי סאונד לקרוא `custom-soundfont-v1/docs/PROJECT.md`. אחרי שינוי: `tools/duel.py` (האזנה עיוורת), `tools/body.py` (תו רזה), `tools/mono.py` (מה נעלם בטלפון). הערות מריו ב־`docs/status.json` בשדה `ownerNote`, ב־`feedback/style-notes.json` וב־`feedback/ratings.json` קודמות למדדים. האזנה להרכבים: `node custom-soundfont-v1/tools/dashboard.mjs` ← http://localhost:5198.
- **ספריית ייחוס ישנה (2026-11)**: ה-SF2 המקורי (356MB!) הוחלף ב-19 קבצי SF3 קטנים (Ogg Vorbis, ‏0.1–3.9MB כל אחד, 23.7MB סה"כ) ב-`public/soundfonts/packs-v1/` + `manifest.json`. נטענים **לפי כלי, רק מה שהז'אנר צריך** (~6–11MB בפעם הראשונה, אח"כ IndexedDB).
  - בנייה: `node scripts/build-soundfont-packs.mjs <JJazzLab-SoundFont.sf2>` (צריך ffmpeg+libvorbis; ה-SF2 ב-GitHub release `assets-v1`). להוספת כלי: להוסיף ל-`PRESETS` בסקריפט. שינוי קידוד קיים → להעלות `PACKS_VERSION` (תיקייה חדשה, cache immutable).
  - הסקריפט מפצה על באג ב-FluidSynth 2.4.6: פענוח SF3 מנרמל כל sample לשיא מלא → מוסיף initialAttenuation לכל zone (מחולק ב-0.4 בגלל EMU_ATTENUATION_FACTOR). אומת: רמות זהות למקור ±0.2dB.
  - FluidSynth נטען בגרסת `public/libfluidsynth-2.4.6-with-libsndfile.js` (חובה ל-SF3).
  - API: `SFP.init(onProgress, { presets })`, `SFP.ensurePresets([...])`, `SFP.prefetchPresets([...])`; `SFP.programChange()` טוען pack חסר ברקע. ב-hook: `presetsForGenre(genreId, style)` / `channelProgramsForGenre()`.
  - ⚠️ אין prefetch גלובלי ב-App.jsx (הוא הוריד 356MB לכל מבקר — זה מה שפוצץ את מכסת Vercel). רק `/backing-tracks` עושה prefetch ל-packs של הז'אנר הנוכחי.
  - ה-SF2 המלא נשאר רק כאופציית A/B ב-`/test/sf2-lab` (`jjazzlab-full`). Vercel Blob כבר לא בשימוש. מחיקה של כל הספרייה הישנה מהאתר מחכה להחלטה של מריו (משימה 26 ב-`custom-soundfont-v1/docs/tasks.json`).
- ⚠️ **Yamaha .sty migration (commit 59d144a)**: production no longer parses .sty at runtime. ה-engine קורא `/styles-native/<category>/<id>.json` דרך `src/lib/style-engine/StyleLoader.js`. הקבצים הילידיים נוצרו ב-`scripts/sty-to-native.mjs` (parity verified by `scripts/verify-native-parity.mjs` — 48/48). קבצי .sty המקוריים נשארים מקומית בלבד (לא בגיט; `.gitignore` חוסם `*.sty/STY/prs/sst/bcs`). `StyleParser.js` נשאר בקוד עבור file-upload tests בלבד.
- **Skills קשורים** (ב-`~/.claude/skills/`): `sty-clone` (שכפול .sty חיצוני → JSON), `genre-style-builder` (יצירת סטייל מאפס + הנחיה לאבלטון).
- **Level 2 deferred features**: `docs/jjazzlab-engine/LEVEL2_DEFERRED.md` — מה הפרסר קולט אבל ה-engine לא משתמש (ctb2Low/High, NTT scale variants וכו'). יש script רענון: `node scripts/analyze-level2.mjs`.
- Hook מרכזי: `backing-tracks/useBackingTrackEngine.js`
- מנוע: `lib/style-engine/` (BackingTrackEngine, StyleLoader, ChordEngine, Humanizer, StyleParser ← legacy file-upload only)
- **Count-in**: תמיד פועל — הכפתור הוסר, `skipIntro` תמיד `false`
- **Genre Instrument Map**: `src/constants/genreInstrumentMap.js` — מפת GM programs לכל ז'אנר
  - jazz → Acoustic Bass (32), Jazz Guitar (26), Acoustic Grand (0), Jazz Drums (32)
  - rock → Electric Bass Pick (34), Overdriven Guitar (29), Electric Grand (2), Power Drums (16)
  - latin/blues/country — overrides דומים לפי קטגוריה + per-id overrides
  - biab ז'אנרים → מחזירים `null` (שומרים programs של ה-.sty המקורי)
  - drums (channel 9): bank 128, הקיט נבחר ב-`constants/drumKits.js` ולא במפה הזאת
  - `applyInstrumentOverrides(genreId)` נקרא ב-`play()` אחרי טעינת SF2
- **Guitar register fix** (`lib/style-engine/Transposer.js`):
  - BYPASS+ROOT_TRANSPOSITION על ערוצי CHORD1/CHORD2: מוריד את noteHighLimit ב-3st לפני clampAll
  - מבטיח שכל טונות האקורד (root/3rd/5th/7th, span ≤10st) מתקפלות לאותו octave register
  - ה-G chord שנשמע טוב נשמר בדיוק — C ו-F מתיישרים לאותו register
- **Template styles (2026-12)** — `docs/template-styles.md`: שיר שלם (MIDI רב-ערוצי + צ'רט אקורדים) הופך לסגנון שמנגן כל אקורד. `kind:"template"`, קוד ב-`src/lib/template-engine/` (analyze / session / harmony), קבצים ב-`public/styles-native/tpl/` (id מתחיל ב-`tpl_`), מקורות ב-`templates/<name>/` (spec.json + MIDI). בנייה: `node scripts/midi-to-template.mjs templates/<name>/spec.json` (בודק round-trip מדויק לפני התקנה), רנדור: `node scripts/render-template.mjs <id> --chart "…" --mp3`. כפתור "🎼 האקורדים המקוריים" טוען את הצ'רט המקורי → ה-MIDI המקורי תו בתו. טסטים: `unit-tests/templateEngine.test.js`.
- **Preset Library**: `backing-tracks/PresetLibrary.jsx` — פאנל נשלף עם 1460 Jazz Standards
  - נתונים: `public/data/jazz-standards.json` (נוצר מ-`scripts/parse-ireal.cjs`)
  - חיפוש לפי שם / מלחין, מועדפים ב-localStorage
  - auto-switch ל-jazz_waltz עבור שירי 3/4 ו-6/4
  - טמפו מחושב לפי שם הסגנון (Ballad=60, Medium Swing=130 וכו')
  - כל אקורד תומך ב-`beats: 2` (חצי בר) — מוצג side-by-side ב-ChordProgressionEditor
  - MAX_BARS הוגדל ל-64
- **משימה פתוחה**: תמיכה במשקלים 5/4, 6/8, 7/4 דורשת .sty files נוספים מ-JJazzLab
- **מסך הנגן = מגירה** (Mario, 2026-12-24): `PlayerDrawer.jsx`. צוואר או דף אקורדים, שורת נגינה, ומגירה אחת עם כל ההגדרות (צוואר, טראק, תרגול, מיקסר, שירים, עוד). המגירה אף פעם לא מכסה את הצוואר, הוא מתכווץ. במחשב ובטלפון לרוחב היא פאנל צד. **כל כפתור שפותח משהו סוגר אותו בלחיצה שנייה** (`toggle(by, …)`); מסך פנימי (פוליסקייל, רשימת סגנונות) = `page` בתוך לשונית.
- **צוואר חי**: `LiveFretboard.jsx` = `useNeck` (לוגיקה בלבד) + `NeckStage` ובוררים. האקורדים מופיעים פעם אחת, על ציר הזמן (`ChordTimeline.jsx`, `lib/chordTimeline.js`): נוכחי ירוק, הבא מהבהב באדום מאותו שעון של העיגולים (`getTransportPosition`).
  - **הצוואר שומר פרופורציות** (סריג רחב לפחות פי 1.4 מהמרווח בין המיתרים), לא נמתח לגובה המסך. בטלפון לאורך, מתחתיו `NeckMap.jsx`: כל הצוואר בקטן עם מסגרת סביב הפוזיציה, ונגיעה מעבירה לשם.
  - `useNeck` תמיד mounted, גם כשרואים את הדף. שיעור מעביר פוזיציה והדגשה דרך `lessonNeck`, לא דרך localStorage.
  - סולם לכל אקורד (`polyscale.map`) ממופה לפי **אינדקס אקורד**, לא תיבה.
- **הזנת אקורדים**: `ChordPad.jsx` (פסנתר לשורש, 24 סוגים בלחיצה אחת, הבא) מתחת לדף (`ChordProgressionEditor.jsx`) שנשאר גלוי. לוגיקה טהורה ב-`lib/chordEntry.js`: סמן `{bar, half}`, כל לחיצה נשמרת מיד, Undo. סוג האקורד מנוחש מהסולם (`withRoot`). הסולם נבחר גם בראש הלוח: `declareKey` (לא מזיז אקורדים), בניגוד ל-`setKey` בלשונית טראק שעושה טרנספוזיציה. סוג חדש → שורה ב-`CHORD_FAMILIES`; הטסט מוודא שהלהקה והצוואר מכירים אותו. שמות אקורדים: `utils/chordName.js`.
  - טסטים: `e2e/player.spec.js`, `unit-tests/chordEntry.test.js`, עזרי בדיקה ב-`e2e/helpers/player.js`. צילומים במידות ה-A52s: `scripts/theme/shot-phone.mjs`.
- **ערכות צבע: אגוז כהה / מייפל בהיר**: `src/theme.js` (`useTheme`, `setTheme`), `data-theme` על `<html>`. הכהה ב-`workshop-theme.css`, הבהיר ב-`theme-light.css` (ערכים בלבד). צבע לפי **תפקיד**, לא hex: טקסט על עץ `--on-wood*`, דיו על פליז `--control-ink`, מילוי כהה `rgb(var(--shade) / x)`, מצב נבחר `--selected-bg/ink`. חלון שנפתח ב-portal חייב להיות בתוך `.backing-tracks-page`, אחרת משתני העמוד חסרים. בדיקת ניגודיות מהירה: `node scripts/theme/contrast.mjs light 390`.
- **משפטים (Trade phrases)**: מאלתר שמלחין משפטים ומחליף תורות עם התלמיד, בתוך הפוזיציה והסולם שלו. מנוע: `src/lib/phrase-engine/`. לפני שינוי לקרוא `docs/phrase-engine.md`.
- **Key Selector**: כפתור קומפקטי "🎹 C Maj" בשורת bars/layout → dropdown לבחירת root + Major/Minor
  - state: `selectedKey = { root: 'C', type: 'major' }` ב-`useBackingTrackEngine`
  - כל הפרסטים מאוחסנים ב-C Major — `loadPreset` מטרנספוז אוטומטית לkey הנוכחי
  - Major→Minor = +3 semitones (C Maj: Dm-G-C → C Min: Fm-Bb-Eb)
  - Minor→Major = −3 semitones
  - Enharmonic naming: מפתחות שטוחים → שמות שטוחים (Db, Eb…), דיאזים → שמות דיאז (C#, D#…)
  - פונקציות עזר ב-`useBackingTrackEngine.js`: `transposeChordProgression`, `noteNamesForKey`, `transposeNoteName`
- **מודול השיעורים ("אלתור בהישג יד")**: `src/data/lessonBackingTracks.js` (מקור אמת יחיד; `docs/lesson-backing-tracks-spec.md` נוצר ממנו ב-`node scripts/gen-lesson-spec.mjs`). כללים (מריו, 2026-11), נאכפים ב-`unit-tests/lessonBackingTracks.test.js`:
  - טמפו של כל טראק = הטמפו הדיפולטי של הסגנון באפליקציה (`bpm` ב-GENRE_CATALOG, מועתק ל-`STYLE_DEFAULT_BPM`). לא קשור לטמפו של הסרטונים ביוטיוב.
  - שיעורים 1–4: רק סגנונות שהדיפולט שלהם ≤100 BPM. שיעורים 1–3: רק טראקים `easy` — 2 תיבות לכל אקורד (Am Am G7 G7 / C C G7 G7), סגנונות רגועים.
  - צוואר חי: פוזיציה אחת בכל פעם, נבחרת מכפתורים עגולים (`NECKS[...].positions/start` → `preset.live`). הצוואר הכפול (2 צווארים) רק לייצוא וידאו 🎬.
  - **שני מצבי צוואר** (`backing-tracks/neckMode.js`, 2026-12): `positions` (פוזיציה אחת, תמיד על סולם הטונליות של הטראק) ו-`free` (כל הצוואר, כל סולם, טווח סרגים). מתג בראש הפאנל, מעבר חופשי. בתפריט המשפחות רק CAGED ו-3 למיתר (אוקטבה מופיעה רק כששיעור אוקטבה פתוח עליה). שיעור פותח ב-`positions`. השיעור נשאר טעון כל עוד המהלך זהה עד כדי טרנספוזיציה (`progressionSignature`); שינוי אקורדים / סטנדרט / מהלך שמור → יוצא מהשיעור וחוזר ל-`free`. שינוי סגנון או טמפו לא מוציא. שיעור לא כותב יותר להגדרות החופשיות (סולם/שורש/הדגשה).
- **SF2 Library Lab** (נסתר): `/test/sf2-lab` → `sf2-lab/Sf2LabPage.jsx`
  - דשבורד A/B להשוואת ספריות SoundFont (Custom / JJazzLab / FluidR3 / GeneralUser / Arachno)
  - מחליף SF2 בזמן ריצה דרך `SFP.swapSoundFont(libraryConfig, onProgress)`
  - registry: `src/lib/soundfont/SoundFontRegistry.js` — להוסיף ספרייה חדשה: עדכון רשימה + `VITE_SF2_URL_<ID>` ב-`.env.local`
  - דירוגים + הערות נשמרים ב-localStorage תחת `sf2-lab:ratings:<libId>` / `sf2-lab:notes:<libId>`
  - לא משפיע על `/backing-tracks` — מנוע מקומי משלו

**7. פידבק / Feedback**
- Route: `/feedback` (ישיר, ללא category screen)
- Component: `feedback/FeedbackPage.jsx`
- מטרה: התלמיד מקליט את עצמו מנגן על גבי באקינג טראק מיוטיוב ושולח למישר
- שלושה מסכים בקובץ אחד:
  - `PrepScreen` — שדה קישור YouTube + בקשת הרשאות מצלמה/מיקרופון
  - `RecordingScreen` — YouTube IFrame API + PiP גרירה + מד רמות + כפתור REC
  - `PreviewScreen` — player + שמירה לגלריה + Web Share API
- טכנולוגיות: MediaRecorder API, getUserMedia, Web Audio AnalyserNode, YouTube IFrame API, Web Share API
- אין שרת, אין DB — הכל client-side

**8. לופר / Looper**
- Route: `/looper` (ישיר, ללא category screen)
- Component: `looper/LooperPage.jsx`
- כלי סקיצה רב-שכבתי: מטרונום, count-in, עד 6 שכבות מסונכרנות, overdub, mute/solo/volume/pan, undo וייצוא WAV
- Hook מרכזי: `looper/useLooperEngine.js`
- מנוע מבודד: `lib/looperEngine/` — כל שימוש ב-Tone.js כלוא מחוץ לקומפוננטות React
- ההקלטה נאספת כ-PCM מול שעון ה-AudioContext ונחתכת לאורך משותף, כדי למנוע drift בין שכבות
- השכבה הראשונה נועלת אורך של 1–8 תיבות; BPM ומשקל ננעלים לאחריה כדי לשמור סנכרון
- sessions נשמרים מקומית ב-IndexedDB ומשוחזרים בכניסה הבאה; אין שרת או DB חיצוני
- ייצוא MVP: WAV offline mix-down עם בחירת שכבות. MP3 נשאר הרחבה עתידית כדי לא להוסיף encoder כבד ל-bundle

---

## ארכיטקטורת Audio

| חטיבה | Player | סמפלים |
|---|---|---|
| שמיעה מוזיקלית — מלודי/סולפז'/גיטרה | `utils/AudioPlayer.js` | פסנתר וגיטרה שלנו (`constants/ownSamples.js`) |
| שמיעה מוזיקלית — הרמוניה/פונקציונלי/תנועת קול | `utils/HarmonicAudioPlayer.js` | פסנתר וגיטרה שלנו (`constants/ownSamples.js`) |
| קצב | `utils/RhythmAudioPlayer.js` | Tone.js synths (click/woodblock) |
| הכתבה ריתמית | `utils/rhythmTrainingAudio.js` | woodblock (סינתזה) / בס ותופים שלנו |
| באקינג טראקס + ריאקטיבי | `lib/style-engine/BackingTrackEngine.js` + `lib/soundfont/SoundFontPlayer.js` | Custom SF3 packs (FluidSynth WASM + libsndfile) |

**צלילי התרגילים** (`public/audio/own-v1`, ‏1.1MB): 14 תווי פסנתר, 13 גיטרה, 10 בס ו־12 תופים, מופקים ב־`python custom-soundfont-v1/recorded/exercises.py`: גיטרה ותופים מהספרייה, פסנתר בשכבה הרכה שלה עם גבוהים פתוחים, ובס ישר מההקלטות (צליל שכוון ללהקה נשמע דק לבד). שום צליל לא נטען מאתר אחר (`unit-tests/ownSamples.test.js` בודק). שינוי צליל = שם תיקייה חדש, כי הדפדפן שומר את הקבצים לשנה. הפעלת אודיו רק דרך `utils/startAudio.js`: אחרי רענון הדפדפן חוסם קול עד הנגיעה הראשונה.

**צליל שייך למסך שהתחיל אותו** (`utils/pageSounds.js`): בתרגיל לא כותבים `setTimeout` לפני נגינה אלא `later(fn, ms)` או `await pause(ms)`, והם מתים כשעוזבים את המסך. נגן חדש נרשם ב־`onLeavePage`. סמפלים מנגנים דרך `OwnSampler` ולא דרך `Tone.Sampler`: ב־Tone אי אפשר לעצור תו שכבר תוזמן.

**הכלי שעל המסך הוא הכלי שנשמע:** כל תרגיל קורא ל־`useInstrument(instrument)` (`utils/useInstrument.js`). תרגיל בלי בחירה קורא ל־`useInstrument('piano')`, כי כולם חולקים שני נגנים.

---

## 🧹 משימה פתוחה: ניקוי Vercel Blob

**רקע:** עד 2026-11 הבאקינג טראקס טענו SF2 של 356MB מ-Vercel Blob, וזה פוצץ את מכסת ה-Hobby. כיום הסאונדים מוגשים מ־`/soundfonts/custom-v1/<revision>/` (קבצים סטטיים רגילים), והאפליקציה **לא משתמשת ב-Blob בכלל**. נשאר רק לנקות.

**מצב ה-Blob store** (פרויקט `ear-training`, team `meishs-projects`):

| קובץ | גודל | שימוש | פעולה |
|---|---|---|---|
| `JJazzLab-SoundFont.sf2` | 357MB | אף אחד | **למחוק** |
| `FluidR3_GM.sf2`, `FluidR3Mono_GM.sf3`, `GeneralUser-GS.sf2`, `Antares_GM.sf2`, `LibreArachno.sf2` | ~260MB | רק `/test/sf2-lab` (השוואת ספריות) | למחוק רק אם מריו מאשר |

**איך לבצע (סשן Claude Code מקומי על המחשב של מריו — סשן בענן לא יכול: הרשת שלו חוסמת את api.vercel.com ואין לו התחברות):**

1. `npx vercel login` — אינטראקטיבי (אישור בדפדפן). אם Claude לא יכול להשלים אותו בעצמו, לבקש ממריו להריץ בטרמינל של הסשן: `! npx vercel login`
2. `npx vercel link --yes --project ear-training --scope meishs-projects`
3. משיכת טוקן ה-Blob **לקובץ זמני** (לא ל-`.env.local`, כדי לא לדרוס את הקיים):
   `npx vercel env pull .env.vercel-tmp --yes` → לקחת ממנו את `BLOB_READ_WRITE_TOKEN`
   (אם הוא לא שם: מריו מעתיק אותו מ-Dashboard → Storage → ה-store → `.env.local`)
4. לבדוק מה יש: `npx vercel blob list --rw-token <TOKEN>`
5. למחוק: `npx vercel blob del JJazzLab-SoundFont.sf2 --rw-token <TOKEN>`
6. **לשאול את מריו** לפני מחיקת 5 הספריות האחרות. אם הוא מאשר למחוק הכל:
   - למחוק אותן באותה דרך (או `npx vercel blob empty-store --rw-token <TOKEN>`)
   - להסיר משתני סביבה שכבר לא בשימוש: `npx vercel env rm VITE_SF2_URL production --yes` + `VITE_SF2_URL_JJAZZLAB` / `_FLUIDR3` / `_GENERALUSER` / `_ARACHNO` (לבדוק קודם עם `npx vercel env ls` אילו קיימים ובאילו סביבות)
   - להוריד את הספריות האלה מ-`SOUNDFONT_LIBRARIES` ב-`src/lib/soundfont/SoundFontRegistry.js` (להשאיר `jjazzlab` packs + `jjazzlab-full`, שנופל ל-GitHub release)
7. למחוק את `.env.vercel-tmp` ואת תיקיית `.vercel/` אם נוצרה (לא לעשות להם commit).
8. **להסיר את הסעיף הזה מ-CLAUDE.md** ולדחוף.

**חלופה ידנית בדשבורד:** Storage → ה-Blob store → ⋮ בסוף שורת הקובץ → Delete. אם אין: לסמן את הקובץ → ⋮ ליד המונה בכותרת. מוצא אחרון: לשונית Settings של ה-store → Delete Store (מוחק את כל הקבצים).

**מכסה:** במסלול Hobby המכסות מתחדשות כל מחזור חיוב (בערך 30 יום). התאריך מופיע ב-Dashboard → Usage. זה לא משפיע על הבאקינג טראקס, כי הם לא עוברים דרך ה-Blob.

---

## כללי עבודה

- **"דחוף לגיטהאב"** = `git add <קבצים ספציפיים> && git commit -m "..." && git push origin main` (מתוך `C:/Users/DELL/Documents/ear-training`)
- ⚠️ **אל תשתמש ב-`git add .`** — יש בפרויקט קובץ `nul` (שם שמור ב-Windows) ו-worktrees מוטמעים שגורמים לשגיאה. תמיד ציין קבצים ספציפיים
- לפני push — הרץ `npm run build`. אל תדחוף קוד שבור
- **אל תסרוק את הפרויקט בתחילת סשן** — קרא את CLAUDE.md הזה ותתחיל לעבוד
- קרא קבצים רק אם הם ישירות רלוונטיים לשינוי המבוקש
- דווח בעברית בקצרה: מה שינית + האם הבניה עברה

---

## מבנה תיקיות מרכזי

```
src/
  App.jsx                          ← Routes הראשיות (17 תרגילים + 6 sub-screens + legacy)
  components/
    home/HomePage.jsx              ← עמוד בית — עיצוב Constellation (hub + 6 satellites, aurora bg)
    category/
      MelodicCategoryScreen.jsx    ← legacy fallback (לא בשימוש מ-HomePage)
      HarmonicCategoryScreen.jsx   ← legacy fallback (לא בשימוש מ-HomePage)
      DictationCategoryScreen.jsx  ← חטיבת הכתבה
    ear-training/                  ← ⭐ החטיבה החדשה — שמיעה מוזיקלית
      hub/EarTrainingHub.jsx       ← 6 כרטיסי תת-חטיבה
      shared/                      ← רכיבים משותפים לכל 17 תרגילים
        EarTrainingHeader.jsx, LevelNavigator.jsx, MultipleChoiceShell.jsx
        FeedbackOverlay.jsx, SessionSummary.jsx, QuestionsCounter.jsx
        DegreeNameToggle.jsx, BinaryToggle.jsx, TernaryToggle.jsx
        ChipSelector.jsx, ReferencePlayer.jsx, earTrainingShared.css
      melodic/
        MelodicSubScreen.jsx, ExerciseM1.jsx, ExerciseM2.jsx, ExerciseM3.jsx
      harmonic-isolated/
        HarmonicIsolatedSubScreen.jsx, ExerciseH1.jsx, ExerciseH2.jsx
        ExerciseH3.jsx, ExerciseH4.jsx
      functional/
        FunctionalSubScreen.jsx, ExerciseF0.jsx, ExerciseF1.jsx, ExerciseF2.jsx
        ExerciseF3.jsx, ExerciseF4.jsx
      voice-leading/
        VoiceLeadingSubScreen.jsx, ExerciseV1.jsx, ExerciseV2.jsx
      solfege/
        SolfegeSubScreen.jsx, ExerciseS1.jsx, ExerciseS2.jsx
      guitar/
        GuitarSubScreen.jsx, ExerciseG1.jsx
      reactive/
        ReactiveSubScreen.jsx, ExerciseR1.jsx, ExerciseR2.jsx
    exercise1/Exercise1.jsx        ← Tonal Code (legacy)
    exercise2/Exercise2.jsx        ← Fretboard Mapping (legacy)
    exercise3/Exercise3.jsx        ← Melodic Dictation
    exercise4/Exercise4.jsx        ← Rhythm Explorer (כלי)
    exercise4a/Exercise4A.jsx      ← Relative Harmony (legacy)
    exercise4b/Exercise4B.jsx      ← Chord Tones (legacy)
    exercise4c/Exercise4C.jsx      ← Chord Progressions (legacy)
    rhythm-training/RhythmTraining.jsx  ← Rhythmic Dictation
    positions/ScalePositionsPage.jsx    ← Scale Positions
    backing-tracks/BackingTracksPage.jsx
    feedback/FeedbackPage.jsx          ← Feedback (PrepScreen + RecordingScreen + PreviewScreen)
    looper/LooperPage.jsx              ← Looper (multi-track recording + export)
  lib/backing-tracks/              ← לוגיקת Backing Tracks
  lib/looperEngine/                ← מנוע Looper מבודד + הקלטה/ייצוא/שמירה
  utils/                           ← Audio players (AudioPlayer, HarmonicAudioPlayer, ...)
  constants/
    harmonicDefaults.js            ← CHORD_DEFINITIONS + EXTENDED_CHORDS (264 אקורדים)
    cadenceDefinitions.js          ← ⭐ חדש — קדנצות לפי מפתח
    progressionLibrary.js          ← ⭐ חדש — KNOWN_PROGRESSIONS (10 מהלכים)
    scaleQualities.js              ← ⭐ חדש — SCALE_INTERVALS (23 סולמות)
    voicedProgressions.js          ← ⭐ חדש — bass + soprano לV1/V2
    allScalesData.js, notes.js, ... ← קיימים
```
