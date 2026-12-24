# בנק האקורדים, משקלים וייבוא מ-iReal Pro (2026-12-24)

## התיבה
- אקורד בלי `beats` ממלא את התיבה. אקורדים שחולקים תיבה נושאים `beats` ביחידות של המשקל (שמינית ב-7/8).
- `lib/meter.js`: משקל = `{ beats, denom, groups }`, מזהה טקסט `4+3/8`. `barGrids` = איפה מותר להתחיל אקורד: תיבה, חצאים (לפי הספירה), פעמות.
- `lib/chordEntry.js`: סמן `{ bar, beat, level }`. הלוח נותן 1 / 2 / 4 (ב-3/4: 1 / 2 / 3). `remeter()` מעביר מהלך למשקל אחר תיבה-תיבה.
- הדף מצייר תיבה שיש בה החלפות בתוך החצאים בשתי שורות, שורה לכל חצי.

## הבנק
| מדף | מקור | לשנות |
|---|---|---|
| ג'אז | `public/data/jazz-standards.json`, נבנה מתעתיק ה-Real Book (`D:\Users\Documents\music\practice\Real Book Volume I`) | `scripts/data/standards-forms.json`, ואז `node scripts/build-standards.mjs`. לא את ה-JSON |
| בלוז, רוק | `src/data/songbook.js`, טקסט אקורדים | שם. ההסבר לפורמט בראש הקובץ |

- `standards-forms.json`: `forms` = אילו תיבות מודפסות הן **קורוס אחד לסולו** (בלי פתיחה, קודה וסיומת), תחושה וטמפו. `fixes` = תיבות שהתעתיק קרא לא נכון, אחרי בדיקה מול הסריקה.
- שיר שאי אפשר לנגן בלופ (תיבה בלי אקורד, משקל שמתחלף) לא נכנס. הרשימה: `LEFT=1 node scripts/build-standards.mjs`.
- למה הוחלף: ההמרה הישנה (`scripts/parse-ireal.cjs`) שמרה רק שני אקורדים בתיבה, הפכה `-7b5` ל-m7 ו-`6` ל-add9.
- `lib/charts/chordText.js`: מפרש אחד לסימני אקורדים (iReal, ספרים, טקסט רגיל). סוג חדש: שם, ב-`utils/chordName.js`, ב-`utils/chordSymbol.js` וב-`YamChordMap.nearestType`; `unit-tests/chordText.test.js` מוודא שהלהקה והצוואר מבינים אותו אותו דבר.
- `lib/charts/songStyle.js`: איזו להקה, משקל וטמפו מתאימים לשיר. סגנון שהתלמיד כבר מנגן בו נשאר אם הוא מתאים.

## ייבוא מ-iReal Pro
- "שירים" ← "המהלכים שלי" ← כפתור הייבוא. קובץ HTML מיוצא או קישור `irealb://` / `irealbook://`. הכל במכשיר, בלי שרת.
- שיר אחד נשמר כמהלך; יותר מאחד = פלייליסט ב-IndexedDB (`lib/charts/importStore.js`).
- `lib/charts/ireal.js`: המיקום של אקורד בתיבה לפי התאים. חזרות, סיומות, D.C./D.S. נפרשות; פתיחה (`*i`), בית (`*V`) וקודה שרק מסיימת נשארים בחוץ, כי הנגן חוזר על הקורוס.
- נבדק על 273 שירים מקובץ אמיתי של `irealbook://` מול המקור, ועל קישורי `irealb://` שנבנו בטסט. **קובץ `irealb://` אמיתי מהאפליקציה עוד לא נבדק.**

## משקלים
- לשונית "טראק" ← "משקל". `data/styleMeters.js` = המשקל שבו כל סגנון נכתב. באותו משקל הסגנון מנגן בדיוק כמו תמיד; בכל משקל אחר מנגן `lib/count-engine/session.js` על הכלים של אותו סגנון.
- תופים: `lib/count-engine/counting.js`, עותק של `music\drum-corpus\algo\counting.mjs`. החוקים מוסברים שם (`HOW_IT_WORKS.md`, `RULES.md`); לשנות בשני המקומות.
- `plan.js`: מה נספר. ג'אז, שאפל וקאנטרי סופרים פעמות, רוק ולטיני סופרים שמיניות, ולכן 5/4 הוא 5 לאחד ו-10 לשני.
- הטמפו הוא תמיד ברבעים; השעון של x/8 מתקתק שמיניות (`clockRate`).
- העוצמה נלקחת מהסגנון עצמו (`strengthOf`). למדוד: `node scripts/render-meters.mjs <תיקייה> jazz_cool:own jazz_cool:5/4 --parts`.
- מכונת התופים: שורת "מקצב" משתמשת באותם חוקים (`utils/rhythm/countedPattern.js`).
- ייצוא השיעורים לווידאו (`offlineExport.js`) מנגן רק במשקל של הסגנון.
