# מאיפה מגיע כל צליל

**הכלל של מריו (23.12.2026): הספרייה 100% שלנו, בלי שום חובה לאף ספרייה אחרת.** לכן נכנסים אליה רק שלושה סוגי חומר:

1. הקלטות ברישיון **CC0** (ויתור מלא על זכויות: כל אחד יכול לקחת, לשנות, למכור, בלי קרדיט).
2. הקלטות של מריו עצמו.
3. סינתזה שלנו.

לא נכנסים: CC-BY (קרדיט הוא חובה), GPL, "חינם לשימוש במוזיקה", וצליל שעבר דרך תוסף מסחרי. `recorded/fetch.py` בודק את נוסח הרישיון של כל מקור ומסרב להוריד מקור שאינו CC0. בדיקת היחידה `unit-tests/backingSound.test.js` מוודאת שלכל כלי רשום מקור כזה.

## המקורות שבשימוש

הרשימה היא תיעוד לעצמנו. אין חובת קרדיט.

<!-- sources -->
| מקור | מה הוקלט | כלים | רישיון |
|---|---|---|---|
| [jazzkit](https://github.com/sfzinstruments/virtuosity_drums/tree/9f04cf9a734527edfbb0a4eee1f674e45bbf71bc) | Jazz kit with sticks and hand percussion, 6 microphones (Boston, 2021) | Studio Kit, Rock Kit, Jazz Kit, Brush Kit, Latin Kit | CC0-1.0 |
| [rockkit](https://github.com/sfzinstruments/karoryfer.big-rusty-drums/tree/f07ce00df34a46b6b08375be56fe116cf15782bc) | 24-inch rock and pop kit, close, bottom and overhead microphones | Rock Kit | CC0-1.0 |
| [brushkit](https://github.com/sfzinstruments/karoryfer.swirly-drums/tree/c40dafe0011cb2e54c0c220ff0fa308a11fc60f5) | Brush kit with recorded stirs | Brush Kit | CC0-1.0 |
| [upright](https://github.com/sfzinstruments/karoryfer.meatbass/tree/ac9e859564bda286ab5ec672d00ff1aa2fef2895) | 1958 double bass, pizzicato, 4 dynamics x 4 takes | Upright Bass | CC0-1.0 |
| [archtop](https://github.com/sfzinstruments/karoryfer.shinyguitar/tree/57243cca85277dbcc120ce17c6178032f93c80f3) | Archtop guitar, pickup and microphone at once | Jazz Guitar | CC0-1.0 |
| [hollow](https://github.com/sfzinstruments/karoryfer.black-and-green-guitars/tree/b3b3249d37dc977a1a297bd2dc053e6d9b6b805c) | Hollow-body Hofner Club and Gretsch Anniversary, direct | Clean Guitar, Muted Guitar | CC0-1.0 |
| [emily](https://github.com/sfzinstruments/karoryfer.emilyguitar/tree/b4920dc662fd9cad6dcaccdeecffdd91c8725d8c) | Solid-body electric, flatwound strings, direct | Muted Guitar | CC0-1.0 |
| [ganjo](https://github.com/sfzinstruments/ganjo/tree/ccff5cd5cd3b513873a48994c07724d9d3c39e1c) | Six-string banjo | Banjo | CC0-1.0 |
| [vcsl](https://github.com/sgossner/VCSL/tree/c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e) | Pianos, vibraphone, bells and hand percussion | Studio Grand, Studio Kit, Rock Kit, Jazz Kit, Brush Kit, Latin Kit | CC0-1.0 |
| [vsco](https://github.com/sgossner/VSCO-2-CE/tree/440300901dfe9275fd84e0b7763af1f8443ae62e) | Orchestral strings, brass and woodwinds | String Section, Brass Section | CC0-1.0 |
| [fsbs-direct](https://github.com/freepats/electric-guitar-FSBS-direct/tree/4c1d54601836c3e1a262b0bb0f3dea0c0a881ad3) | Electric guitar, direct, pickup selection noted per file | Overdrive Guitar, Distortion Guitar, Pedal Steel | CC0-1.0 |
| [meta-steel](https://github.com/facebookincubator/Meta-open-sound/tree/a35af6ccc89efbb119778d41d12db03ecafb3889) | Steel-string acoustic guitar, six strings chromatic, 3 dynamics | Steel Acoustic Guitar | CC0-1.0 |
| [meta-nylon](https://github.com/facebookincubator/Meta-open-sound/tree/a35af6ccc89efbb119778d41d12db03ecafb3889) | Classical guitar, six strings, two picked dynamics and one with fingers | Nylon Guitar | CC0-1.0 |
| [meta-bass](https://github.com/facebookincubator/Meta-open-sound/tree/a35af6ccc89efbb119778d41d12db03ecafb3889) | Fender Jazz Bass through a REDDI and an Ampeg V4: pick, finger and vintage | Finger Bass, Pick Bass | CC0-1.0 |
| [pianos](https://github.com/sgossner/VCSL/tree/c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e) | Two upright pianos | Upright Piano | CC0-1.0 |
| [banjo-pick](https://freesound.org/people/MisterTood/sounds/9036/) | One banjo recording; only the noise of the metal pick is used (20 ms, no pitch) | Banjo, Mandolin | CC0-1.0 |
| [strumstick](https://github.com/sgossner/VCSL/tree/c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e) | Strumstick: three steel strings on a small wooden body, 3 dynamics | Mandolin | CC0-1.0 |
<!-- /sources -->

כל מקור נעול לגרסה מדויקת ב־`recorded/sources.json`. הכלים שלא מופיעים כאן הם סינתזה שלנו.

נבדקו ולא נכנסו לספרייה: 
<!-- spare -->
[upright-soft](https://github.com/sfzinstruments/karoryfer.sneakybass/tree/cc1a67e5c913678b85eaad1a3b5cb180d3be3e2d), [jbass](https://github.com/sfzinstruments/karoryfer.growlybass/tree/4f483268fc66b5a6d5781d421c0d11b8d08d3fc6), [flatbass](https://github.com/sfzinstruments/karoryfer.swagbass/tree/9d10fcae71af1975988ddecd5af1c95d372c7355), [bass6](https://github.com/sfzinstruments/karoryfer.pastabass/tree/90135cd026db5d4fa0fe538240b4203f085f5244), [bluebass](https://github.com/sfzinstruments/karoryfer.black-and-blue-basses/tree/6e7d674cdb41be7a54dbccb15472401ad01099b9), [cello](https://github.com/sfzinstruments/karoryfer-bigcat.cello/tree/6fd75fbfc1dbb3109bf26220ba1adea46188a18b), [voice](https://github.com/sfzinstruments/legato_vocal_tutorial/tree/fac6461ee4c7f498b23246eced644616fa58d2ec), [fsbs-jazz](https://github.com/freepats/electric-guitar-FSBS-jazz/tree/9a5430a220725ee26f272f62de1381de8da982ed), [fsbs-clean](https://github.com/freepats/electric-guitar-FSBS-clean/tree/192cf0d9bf2c4ba6ead8e3524ba3f78818e4fe91), [fsbs-dist1](https://github.com/freepats/electric-guitar-FSBS-dist1/tree/bbae17f0ad16f5edd7ec22178d181f3e3f6696fa), [nylon](https://github.com/freepats/spanish-classical-guitar/tree/6f4eb1b092acc88f5448cea1a0001bd07b971af8), [meta-piano](https://github.com/facebookincubator/Meta-open-sound/tree/a35af6ccc89efbb119778d41d12db03ecafb3889), [osiris](https://github.com/sfzinstruments/Osiris_Piano/tree/18c6afccb60cff458edbf7c394571783e074e1e9), [kw](https://github.com/freepats/upright-piano-KW/tree/570f6c60ed2eff67accad3b85d5b452e57a3ad28), [martin](https://github.com/sfzinstruments/Discord-SFZ-GM-Bank/tree/7a9c478fe331f94f246d33332f0adedb25bbbe27)
<!-- /spare -->

## מה יצא מהספרייה

מהדורת 22.12.2026 (מקומית, לא הופצה) הכילה שני כלים עם הקלטות GPL (גיטרת פלדה ובנג'ו) וארבע גיטרות חשמליות שעברו דרך תוסף מגבר מסחרי. כולן הוחלפו. המסמכים של אותן הקלטות נשמרו מחוץ לגיט, ב־`.work/edition-2026-12-22/sound-sources`.
