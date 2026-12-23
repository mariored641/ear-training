# קאנטרי · עיבודים ושיעורים

[גרסת ההאזנה](https://github.com/mariored641/ear-training/commit/417180c8b6cb1b226f9b78fed13f15e62738a05a) אושרה ב־21.12.2026. בוחרים קאנטרי בבאקינג טראקס, בוחרים הרכב ואז לוחצים על ״טען מהלך לדוגמה״ כדי לשמוע את מהלך הבית. בחירת סגנון לבדה משאירה את האקורדים שכתבת. החשמלית או הבנג׳ו מקבלים פיידר משלהם. כדאי לנסות לנגן במקומם במשך סיבוב.

## שני מבחני האזנה

ב־`Country-Sessions.mp3` כל הרכב מנגן פעמיים שמונה תיבות וסיום. ב־`Country-Same-Chords.mp3` כולם מנגנים פעמיים את `G | D/F# | Em | C` ב־108 BPM. נסו לנגן אותו משפט בכל פעם ולשמוע איפה היד רוצה להקדים או לחכות. בקבצים הנפרדים יש ספירה וקרוב לשלוש דקות נגינה.

| בית | השוואה | הרכב | BPM | מה לנגן מעליו |
|---|---|---|---:|---|
| 0:00 | 0:00 | Freight Train · `country_freight` | 94 | נסו לענות לסנר בשתי שש־עשריות חסומות ובצליל פתוח. הבס מתחלף בכל רבע והסנר מדגיש את ה״ו״. |
| 0:46 | 0:22 | Western Swing · `country_western` | 144 | נגנו סקסטות בשמיניות סווינג. הגיטרה מקצרת רבעים מול בס מהלך, והפסנתר מקדים את הפעמה. |
| 1:17 | 0:44 | Bluegrass Breakdown · `country_bluegrass` | 164 | התחילו בפלאטפיקינג על המיתרים הנמוכים מול גלגול הבנג׳ו. אחרי הספירה אין תופים. שתי פריטות גבוהות באקוסטית מסמנות 2 ו־4. |
| 1:45 | 1:06 | Nashville Ballad · `country_nashville` | 72 | החזיקו בנד מעל הבס היורד רה–דו דיאז–סי. האקוסטית מחלקת את הפעמה לשלוש, החשמלית פותרת השהיה מעל צליל משותף. |
| 2:45 | 1:28 | 90s Country Rock · `country_highway` | 98 | משכו משפט על פני קו התיבה. האקוסטית מקדימה את 3, הבס נצמד לקיק והחשמלית עוברת מצליל חסום לשני צלילים יחד. |

מ־23.12.2026 מנגנת מנדולינה את שתי הפריטות הגבוהות בבלוגראס, והבנג׳ו בנוי מהקלטות של בנג׳ו אמיתי. בקובצי ההאזנה של 21.12 עוד שומעים שם גיטרה אקוסטית ובנג׳ו מסונתז.

## שחזור

הריצו אחרי התקנת התלויות עם FFmpeg. הסקריפט יוצר את קטעי המקור כולל הסיומות. בקובצי המסירה הותאמה עוצמת כל קטע לכ־‎−20 LUFS תוך שמירת מרווח לשיאים, ותחילת כל קטע יושרה לשנייה שלמה.

```bash
node --input-type=module <<'NODE'
import { BAND_STYLES } from './src/lib/band/styles.js'
import { renderToFiles } from './scripts/render-style.mjs'
import { parseChart } from './scripts/lib/progressions.mjs'
for (const style of BAND_STYLES.filter(s => s.family === 'country')) {
  const out = 'listening/' + style.id
  const base = { style, seed: 113, passes: 2, countIn: false, mp3: true }
  await renderToFiles({ ...base, out })
  await renderToFiles({ ...base, out: out + '-common', tempo: 108,
    progression: { chords: parseChart('G | D/F# | Em | C') } })
  await renderToFiles({ ...base, out: out + '-play', countIn: true, passes: Math.round(style.tempo / 12) })
}
NODE
```

## שיבוץ בשיעורים

מתוך 337 גרסאות השיעורים הוחלף הליווי של 60 גרסאות, ב־26 פריטי שיעור וב־13 ליוויים. 277 הגרסאות האחרות נשמרו ללא שינוי לעומת גרסת ההאזנה. בשיעורים 2 ו־3 אפשר לתרגל את אותו מהלך דו–סול שבע מול סנר הרכבת או מול הפריטה המשולשת של הבלדה. Western Swing ו־Bluegrass Breakdown נשארו לנגינה חופשית בגלל הטמפו. [מפרט השיעורים המלא](../lesson-backing-tracks-spec.md).

| הרכב וגרסאות | מזהי הליוויים |
|---|---|
| Nashville · 30 | `amg7-easy-country`, `amg7-country`, `blues-Fm`, `cam-easy`, `cg7-easy-folk`, `amdmem-countryballad` |
| Freight · 16 | `cg7-easy-country`, `blues-F`, `cfg-country` |
| Highway · 14 | `cg7-country`, `blues-E`, `blues-Em`, `amdmem-country` |

### שמירות ישנות

[מפת הכינויים](../../src/components/backing-tracks/useBackingTrackEngine.js) משחזרת גם מהלכים אישיים. ואלס עובר ל־Jazz Waltz כדי לשמור על 3/4. בשחזור שיעור קודם נקבעת הלהקה לפי מזהה הליווי. לדוגמה, `country_folkball` עובר בדרך כלל לבלדת נאשוויל, ובתרגיל `blues-Em` הוא עובר לקאנטרי־רוק כדי להבדיל אותו מהתרגיל בסולם הסמוך. טמפו אישי נשמר.

## משימות סאונד פתוחות

[במסמך ספריית הסאונד](../../custom-soundfont-v1/docs/PROJECT.md) וב[לוח המשימות](../../custom-soundfont-v1/docs/tasks.json) נרשמה יצירת פדל סטיל עבור הבלדה. שיפור הבנג׳ו בבלוגראס נסגר ב־23.12.2026 ([דוח המהדורה](../../custom-soundfont-v1/docs/RELEASE-2026-12-23.md)).

## אימות

- [בדיקות השיבוץ](../../unit-tests/countrySessions.test.js) מריצות את רצף האירועים המלא של כל 60 הגרסאות. משך הנגינה כולל ספירה וסיום נע בין 7:55 ל־8:15 בקירוב. נשמרו שתי תיבות לאקורד בשיעורים 1–3 ועד 100 BPM בשיעורים 1–4.
- [בדיקות הנגן](../../e2e/country-sessions.spec.js) כוללות את כל חמשת ההרכבים. [בדיקות הייצוא](../../e2e/offline-export.spec.js) עוברות על כל 75 הליוויים ומרנדרות קטעי שמע מכל 13 ההרכבים המשובצים בשיעורים. הבדיקות אינן יוצרות סרטון לכל גרסה.
