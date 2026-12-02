# דוח ניתוח סגנונות באקינג

## סיכום

הקטלוג מנגן **49 סגנונות** מקבצי Yamaha (JSON ילידי) ועוד **4 מיטות אמביינט** בלי קובץ סגנון. הרשימה ארוכה כי הרבה פריטים הם אותו גרוב בטמפו אחר, או אותו קובץ בשתי מגירות. הדוגמה הברורה: `jazz_gospel` ו-`blues_gospel` הם אותו `GospelSwing`. בוסה רגועה ובוסה מהירה מתכנסות לאותו קלאבה אחרי המיינ הראשון. רוק סטנדרטי, פופ־רוק ופאוור רוק יושבים על אותו בקביט של 2 ו-4.

המנוע כבר יודע לפתח סגנון בזמן: אחרי כל שני סיבובים של הפרוגרשן הוא עובר Main A → B → C → D, עם פיל ביניהם, ובפרוגרשן ארוך מ-8 תיבות הוא גם מחליף מיין כל 8 תיבות. רגאיי מנצל את זה: ארבעה גרובים אמיתיים (וואן־דרופ, רוקרס, סטפרס, סטפרס מלא) בתוך סגנון אחד. כמעט כל השאר רק מוסיפים תווים על אותו תבנית.

עוד סיבה שהסגנונות נשמעים דומים: ערוץ הפראזה (חצוצרות, סקסופון, מקהלה, שירה) מתנגן בפועל **כפסנתר**, והפד תמיד **מיתרים**. ביג בנד וסלסה לא מקבלים את הכלים שכתובים בקובץ.

**ההצעה:** בכל ז'אנר 3–4 סגנונות עם זהות קצבית אחרת, לא רק מספר BPM אחר. רגאיי הקיים נשאר כמו שהוא ונכנס לקבוצה. הרשימה הישנה נשארת לבחירה לצידה, לבדיקת A/B על הענף הזה בלבד.

| ז'אנר | הסגנונות המאוחדים | נזרק / נבלע |
|---|---|---|
| ג'אז | בלדה 72, סווינג בינוני 126, סווינג צועני 200, ואלס 168 ב-3/4 | ביבופ וביג־בנד ומועדון נבלעים בסווינג הבינוני; גוספל יוצא (כפיל של הבלוז) |
| רוק | רוק בלדה 72 שמתפתחת, הארד רוק 120, פופ־רוק 104, פאנק־רוק 100 | חמשת סגנונות הפופ/דאנס/היפ־הופ יוצאים מהרוק; בריט־פופ נבלע בפופ־רוק |
| בלוז | בלוז איטי 60 עם עצירות, שאפל 96, בוגי מהיר 144, סול ישר 92 | מר מק + סלואו בלוז מתמזגים; פאנק ו-16־ביט יוצאים מהבלוז |
| עולם | בוסה 132, סמבה 100, צ'ה־צ'ה 120, רגאיי 84 (הקיים) | שתי הבוסות הופכות לאחת; ממבו וסלסה נבלעים בצ'ה־צ'ה; 5/4 נשאר רק ברשימה הישנה |
| קאנטרי | רכבת 96, פריטת אצבעות 70, שאפל 120, ואלס 84 ב-3/4 | בלדות הפופ והגיטרה של שנות ה-90 יוצאות |
| אמביינט | מיתרים, פד חם, מקהלה | קשת סינתטית נבלעת בפד |

---

# Style analysis

Playback tempo after a genre change is the **tempo inside the native JSON**, not the number printed in the style menu. `setGenre` first copies `GENRE_CATALOG.bpm`, then `ensureStyle` replaces it with `style.tempo` whenever that field is positive. Four styles disagree with their menu number: `blues_rock60s` (menu 132, file 170), `blues_koolfunk` (96 vs 104), `country_90sgpop` (96 vs 100), `rock_16beat2` (72 vs 66). Everywhere else the two numbers match. Tempos below are the file tempos, which are what you hear.

Division is musical, not cosmetic. `EIGHTH_SHUFFLE` and `EIGHTH_TRIPLET` swing the grid. `BINARY` is straight 8ths/16ths. Several Latin styles are tagged shuffle even though the rhythm they are imitating is straight. That smear is part of why mambo and salsa do not sit in their own pocket.

Channel map actually heard (from `useBackingTrackEngine`):

| Style role | MIDI channel | Sound |
|---|---|---|
| CHORD1 | 0 | piano (or the genre's piano override) |
| BASS | 1 | bass override |
| CHORD2 | 2 | guitar override |
| PAD | 3 | strings, program 48, for every genre |
| PHRASE1 and PHRASE2 | 4 | acoustic piano, program 0 |
| RHYTHM and SUBRHYTHM | 9 | drum kit; the kit program is not switched per genre |

Horn stabs, vocal pads, flute lines and choir notes in the Yamaha files are piano notes at playback. A consolidated style should be written for drums, bass, keys and guitar. A pad is useful as a quiet sustain. A phrase channel is only useful if it is honestly a piano fill.

Humanization is one preset per family (`jazz`, `bossa`, `blues`, `latin`, `rock`, `reggae` in `Humanizer.js`). Eleven rock/pop styles share the same tight rock preset. Instrument overrides are also mostly per category, so a rock ballad still gets the power kit's musical neighbors: overdriven guitar and pick bass (`genreInstrumentMap.js`).

Method: every native file under `public/styles-native/` was fingerprinted (Main A–D kick/snare/hat grid, bass attack beats, comping density and duration, which parts exist). Ambient has no file; it is a held GM pad.

## Jazz — 9 styles

All nine are 4/4 shuffle except `jazz_waltz` (3/4 shuffle) and `jazz_gospel` (4/4 triplet). All have the full part set: four mains, four same-letter fills, `Fill_In_BA`, three intros, three endings. Intro A is a drum count-in (empty bass and chords) except where noted. That intro is what Play starts on.

| Id | Label | BPM | Main A groove | What changes by Main D |
|---|---|---|---|---|
| `jazz_swing` | Jazz Vocal | 192 | Two-feel bass on beats 1 and 3. Hats on 2 and 4, no kick. Jazz guitar comp + a vocal pad (plays as piano). | Ride enters. Bass walks. |
| `jazz_cool` | LA Cool Swing | 126 | Ride on 1 and 3, bass anticipates beat 3. Electric piano and jazz guitar held for about 3 beats. | Bass walks in straight 8ths. The only medium-swing file with real space. |
| `jazz_waltz` | Jazz Waltz Fast | 194 | 3/4. Bass on beat 1. Guitar shells, piano held, hats on 2 and 3. | Ride and a busier guitar. Still one bar of waltz, repeated. |
| `jazz_bebop` | Bebop | 240 | Walking quarter-note bass, piano left and right hand, hats on 2 and 4. Mains are 16 or 32 bars, with 8–24 distinct drum bars. | The only jazz file whose drum part is a phrase, not a one-bar loop. Main C drops into long piano voicings. |
| `jazz_bigband` | Big Band Fast | 180 | Two-feel, kick on 1 and 3, hats on 2 and 4. Short "brass" figures that play as piano. | Four-on-the-floor plus a backbeat. Reads as loud swing, not as a band. |
| `jazz_club` | Jazz Club | 164 | Snare (brush) on every quarter, two-feel bass, quiet guitar, piano, vibes-as-piano. | Main B is 9 bars and is the only jazz main whose drum bar actually changes inside the phrase. |
| `jazz_gypsy` | Gypsy Swing | 232 | Brushes, two-feel bass, two guitar channels chopping the pompe. No kick. | Main D opens the guitar (notes near 2 beats long) and thins the chop. |
| `jazz_ballad` | Orch Jazz Ballad | 72 | Kick on 1 and 3, hats on 2 and 4, half-note bass, strings + electric piano. | Main D walks. The arrangement idea is right; the drum part never leaves "kick, hat". |
| `jazz_gospel` | Gospel Swing | 110 | Triplet snare chatter, piano, guitar, choir-as-piano. **Same notes as `blues_gospel`.** | Claps, organ pad, an 8-bar Main D. This is gospel, not swing. |

Overlap: `jazz_swing`, `jazz_cool`, `jazz_gypsy` and `jazz_bebop` share the hat-on-2-and-4 swing skeleton and a two-feel or walking bass. At the tempos they are assigned (192, 232, 240) the first three collapse into "fast hats". `jazz_ballad` Main A and `jazz_bigband` Main A are the same kick-and-two-feel; only tempo and the pad differ. `jazz_waltz` is the only 3/4. `jazz_gypsy` is the only pompe. `jazz_bebop` is the only long, varying drum phrase. `jazz_club`'s brush-on-every-beat is worth stealing for a ballad or a medium swing verse, not worth a ninth menu entry.

Weakness: comping polyphony in bebop sits around 12 notes per attack, so the transposer stacks a thick cluster. Gypsy guitar is the right instrument for this app; the vocal and brass layers are not, because they do not sound like vocals or brass.

## World — 8 styles plus reggae

The picker category id is still `latin`. The label is World. Reggae lives in this menu and in its own folder.

| Id | Label | BPM | Meter / division | Main A groove |
|---|---|---|---|---|
| `latin_bossa` | Cool Bossa | 168 | 4/4 straight | Cross-stick clave (bar 1: 1, & of 2, 4; bar 2: 2, & of 3). Bass on 1, & of 2, 3, & of 4. Guitar + piano. |
| `latin_fastbossa` | Fast Bossa | 175 | 4/4 straight | Thinner Main A (bass on 1, & of 2, 3; hats only on 2 and 4). Main B grows the same clave and the same bass as Cool Bossa. |
| `latin_samba` | Brazilian Samba | 96 | 4/4 straight | Surdo on every 8th, partido cross-stick, 16th hats, nylon guitar. Main D thins the surdo. This one is a real samba. |
| `latin_samba2` | Samba 3 | 110 | 4/4 **triplet** | Kick only on 2 and 4, then later a kick on every 8th. Nylon + electric grand. Main C and Main D are the same part. A triplet grid is the wrong feel for samba. |
| `latin_mambo` | Mambo | 104 | 4/4 **shuffle** | Kick, clap on the "e", and percussion all at once. Mains are 1 or 2 bars. Shuffle division fights a straight Afro-Cuban groove. |
| `latin_salsa` | Salsa 1 | 92 | 4/4 **shuffle** | Tumbao bass (1, & of 1, & of 2, & of 3, & of 4), piano montuno copied on three channels, brass-as-piano. Dense, and swung by mistake. |
| `latin_chacha` | Organ Cha-Cha | 132 | 4/4 straight | Bass on 1, 2, & of 2, 3, & of 4. Ride on quarters. Organ, guitar, brass-as-piano. The Cuban pocket is audible. The four mains do not change the rhythm, only the note count. |
| `latin_54` | Five-Four | 168 | 5/4 shuffle | Jazz logic in 5: piano comp, bass on 1 and 4, hats on 2, 3 and 5. The only odd meter in the app. |
| `reggae` | Reggae | 84 | 4/4 straight | Hand-written. See `docs/reggae-styles.md`. Main A one drop (kick on 3 only), B rockers, C steppers, D steppers with offbeat kicks. Guitar skank on every "&", Rhodes bubble, cabasa. Fills and endings match the groove they leave. |

Bossa overlap is the important one: after Main A, fast bossa and cool bossa are the same style 7 BPM apart, and 168–175 is fast for bossa (the pocket wants about 120–144). Samba vs samba-3 only differ because one is straight and one is triplet; the triplet one should not survive. Mambo and salsa are both "lots of percussion and a montuno" with a wrong division; cha-cha already states the Cuban bass more clearly. Five-four is distinct and should stay on the old list for odd-meter charts. It is not a fourth World *feel* next to bossa, samba, cha-cha and reggae.

Reggae is the quality bar: four grooves, one tempo, skank that stays off the beat, bass tones that the transposer can follow, count-in with no harmony, endings that land on the drop.

## Blues — 10 styles

| Id | Label | BPM | Division | Main A groove | Problem |
|---|---|---|---|---|---|
| `blues_shuffle` | Mr Mac's Blues | 63 | triplet | Cross-stick on 2 and 4, triplet hats, walking triplet bass, piano and Tele. Very full comping (about 27 chord notes per beat). | The best slow-blues material, buried under piano clusters. Intro A already includes the band, unlike the other styles. |
| `blues_slow` | Slow Blues | 49 | triplet | Kick on 1, the last triplet of 2, and 3; cross-stick on 2 and 4; sparse bass; same piano-right-hand pattern as Mr Mac. | Same style as Mr Mac, slower, with a fatter kick. |
| `blues_kool` | Kool Shuffle | 90 | triplet | Shuffle kick (1, last triplet of 2, 3) and a cross-stick. Electric piano + guitar. Main D is 4 bars and finally varies the snare. | The useful medium shuffle. |
| `blues_simple` | Simple Shuffle | 132 | shuffle | Kick on 1 and 3, clap on 2 and 4, snare playing the shuffle 8ths, boogie guitar (root and fifth split across channels). | Fast and clear. Little dynamics. |
| `blues_rock60s` | 60's Rock & Roll | 170 heard | straight | Main A is almost empty (kick on 1, hat, one bass note). Main B is a straight rock beat with quarter-note bass. | A rockabilly sketch, and the menu lies about the tempo. |
| `blues_soul` | Soul Shuffle | 98 | **straight** | Kick on 1 and 3, snare on 2 and 4, 8th hats, clavi + solid guitar. | Named shuffle, written straight. Useful as soul, not as shuffle. |
| `blues_gospel` | Gospel Swing | 110 | triplet | Identical to `jazz_gospel`. | Duplicate. |
| `blues_funk` | Jazz Funk | 120 | straight | 16th funk, organ, guitar, horns-as-piano, two bass layers. Mains are 4 bars. Main A kick grid did not resolve to a simple backbeat (the pattern is 16ths, not a blues shuffle). | Funk, filed under blues. |
| `blues_koolfunk` | Kool Funk | 104 heard | straight | Four-on-the-floor, snare on 2 and 4, slap-bass pitches, electric piano. | Same drawer as Jazz Funk. |
| `blues_16beat` | 16 Beat Ferna | 80 | straight | Kick on 1, & of 2 and 3, cross-stick on 4, straight hats, a pad held for 8 beats. | A 16th ballad, not a blues. |

What is worth keeping: Mr Mac's slow triplet space and its turnaround energy; Kool Shuffle's medium kick; Simple Shuffle's root-fifth boogie; Soul Shuffle's straight backbeat and guitar chop. Stops and band hits are rare. Main D of the slow blues adds ghost snares, which is the seed of a break, but the band never actually stops.

## Rock & Pop — 11 styles

All 4/4 straight. All have four mains and the usual fills, intros and endings.

| Id | Label | BPM | Main A drums | Comping | Distinct? |
|---|---|---|---|---|---|
| `rock_standard` | Standard Rock | 110 | Kick on 1, 3, & of 3, & of 4; snare 2 and 4; open hats. | Three guitars at once (about 32 chord notes per beat, polyphony ~16). | The classic rock kick is here, under a pile of notes. |
| `rock_pop` | Pop Rock | 94 | Same family: kick on 1, 3, & of 3, & of 4; snare 2 and 4. | Piano 8ths, muted guitar, a little overdrive. | Tempo and the piano, not the groove. |
| `rock_power` | Power Rock | 112 | Kick on every quarter, snare 2 and 4, 8th hats. Bass in quarters, then 8ths. | Short Tele + solid-guitar chords (duration ~0.2). | The loud one. Mains barely change the backbeat. |
| `rock_brit` | Brit Rock Pop | 124 | Snare on 1, & of 2 and 4 — not a normal backbeat. Bass plays every 8th. | Guitar, piano, organ, strings, all sustained. | A different snare pattern, muddy harmony. |
| `rock_funkpop` | Funk Pop Rock | 100 | Syncopated kick (1, & of 2, 3, & of 3, & of 4), snare 2 and 4, 8th hats. | Strat + piano. Main C/D add ghost snares. | The only rock style whose kick is not a rock beat. Keep this. |
| `rock_16beat2` | 16 Beat Ballad 2 | 66 heard | Kick on 1 and 3, cross-stick on 4, 8th hats. Bass three notes a bar. | Electric piano held, muted guitar. Later mains open into 16th hats. | The only ballad. It gets busier; it does not *arrive* anywhere. |
| `pop_chart` | Chart Pop | 92 | Clap on 2 and 4, kick on 1, & of 2 and 3. | Electric piano, steel, a flute line (piano). | Modern pop, close to hip-hop's kick. |
| `pop_hiphop` | Hip Hop Pop | 104 | Same kick shape as chart pop. Synth bass. | Electric piano + clavi. | Overlaps chart pop. |
| `pop_retro` | Retro Pop | 128 | Clap on 2 and 4, **no kick in Main A**, bass only on the "&". Organ stabs. | Organ. | Actually distinct (offbeat bass, no downbeat kick). It is disco, not rock. |
| `pop_80s` | 80's Dance | 120 | Hats on the "&" only in Main A. Synth pad held. | Piano + muted guitar. | An 80s hat pattern. Not a rock band. |
| `pop_uk` | UK Pop | 124 | Clap on 2 and 4, no kick in the Main A grid, 16th guitar, quarter bass. | Acoustic-guitar density (~13 notes/beat). | Strumming pop. Overlaps the brit entry. |

Mario's request maps cleanly onto four of these and away from the other seven. The ballad should be built from `rock_16beat2`'s space and 16th-hat opening, but with a real verse → lift → chorus → break. The loud rock should be built from `rock_power`'s quarter kick and short power chords, plus `rock_standard`'s pushed kick on the "&" of 3, at one tempo, with a stop. Pop rock is the straight 8th muted-guitar band at a medium tempo, without the 16-note clusters. Funk rock is `rock_funkpop`'s kick and ghost snares, cleaned up. Chart, hip-hop, retro, 80s and UK pop stay on the old list so they can be A/B'd, and they are not part of the rock set.

## Country — 10 styles

| Id | Label | BPM | Meter / division | Main A | Worth keeping? |
|---|---|---|---|---|---|
| `country_train` | Country Train Bt | 80 | 4/4 straight | Kick on every quarter, snare on every 16th (the freight train), bass on the beat and the "&" of the beat. | Yes. Nothing else in the app sounds like this. |
| `country_finger` | Finger Pickin | 68 | 4/4 straight | Fingerstyle split into bass strings, a low guitar and an arpeggio, 16th hats, kick on 1, the "&" of 1, and 2. | Yes. The guitar writing is the point. |
| `country_modern` | Mod Pickin! | 96 | 4/4 straight | **Main A has no drums and no bass.** Tele, steel and a high string. Later mains add a ghost-snare train and a quarter bass. | The chicken-pick texture belongs inside the train style's later mains, not as its own menu row. |
| `country_shuffle` | Country Shuffle | 126 | shuffle | Kick on 1 and 3, cross-stick on 2 and 4, two-feel bass, 12-string chops. | Yes. The only country shuffle. |
| `country_waltz` | Swing Waltz | 74 | 3/4 shuffle | Bass on 1 and 3, kick on 1, guitar and electric piano. | Yes, because it is the only country 3/4. |
| `country_brothers` | Cntry Brothers | 92 | 4/4 straight | Twin guitars, kick on 1 and the "&" of 2, hats. | Southern rock. The twin-guitar idea can color the train chorus. |
| `country_folkball` | Folk Ballad | 72 | 4/4 straight | Steel guitar, fretless, kick on 1, & of 2 and 3. Long sustains. | Folds into fingerpicking. |
| `country_modpop` | Mod Cntry Pop | 68 | 4/4 straight | Ride pattern, one bass note per bar, nylon + steel + strings. | A pop ballad. |
| `country_ballad` | Pop Ballad | 77 | 4/4 straight | Cross-stick, 16th hats, pad chords held ~10 beats. | Same ballad family as modpop, not country. |
| `country_90sgpop` | 90's Guitar Pop | 100 | 4/4 straight | 12-string and strings; Main A has no kick. | Pop, filed under country. |

## Ambient — 4 beds

No style file. `isAmbientGenre` holds a single GM program: strings (48), warm pad (89), choir (52), synth strings (50). Tempos 75 / 70 / 65 / 72. The chord preset is the same I–VI–IV–V maj7 loop for all four. They differ by timbre only. Synth strings and the string section are the overlap. Three beds are enough: strings, warm pad, choir.

## What to extract

- **Reggae's form.** Four mains that are different grooves, fills that quote the groove they exit, a drum-only count-in, endings that cadence on the style's strong beat. One tempo.
- **Bebop's long ride and walking bass**, scaled down to a 2-bar phrase so it does not become a 32-bar loop the engine cannot line up with an 8-bar chart. The *variation* is the lesson, not the 128-beat part.
- **Gypsy pompe:** guitar chops on the swing offbeats, two-feel bass, brushes, no drum kit backbeat.
- **Ballad dynamics:** start with cross-stick or brushes and long chords, add the snare, then the hats, then a peak. `rock_16beat2` and `jazz_ballad` gesture at this and stop at "more notes".
- **Slow blues stops.** A bar where the band hits beat 1 and leaves the rest empty, then a turnaround. Mr Mac's piano triplets and Kool Shuffle's kick are the raw material.
- **Boogie bass:** root–fifth–sixth–fifth, straight or shuffle, from Simple Shuffle.
- **Bossa clave and anticipated bass**, at a tempo near 132, once, not twice.
- **Samba surdo on the 8ths**, straight, from `latin_samba`.
- **Cha-cha bass** (1, 2, & of 2, 3, & of 4), straight, from `latin_chacha`.
- **Freight-train snare** from `country_train`, and the fingerstyle split from `country_finger`.
- **Hard-rock quarter kick and short chords** from `rock_power`, with one pushed "&" of 3 borrowed from `rock_standard`, and a full-band hit in the fill.
- **Funk-rock ghost snares** from `rock_funkpop`.

## Shared weaknesses

1. Menu length duplicates the engine. A→B→C→D already provides variation. Shipping eight shuffles that each do "sparse, then busier" spends the menu on dynamics.
2. One duplicated file (`GospelSwing`) occupies two genres.
3. Styles are filed by marketing name. Funk, 16th ballads, hip-hop and 80s dance sit in Blues or Rock. Two sambas do not share a division.
4. Phrase and pad channels do not play the instrument the part was written for.
5. Comping is often a stack (polyphony 8–16). On a guitar student's backing track that becomes mud, especially after the chord transposer.
6. Breaks, stops and arranged hits are scarce outside reggae.
7. Bass lines in many files sit on one or two pitches (root and fifth). The transposer cannot invent a walking line that was never written.
8. Intro C is sometimes a long arrangement (up to 9 bars) that Play never starts. Only Intro A is the count-in.

## Consolidated set

Ids below are the ones to add **beside** the current catalog, on this branch only. Each rhythm style is one native file: 4/4 or 3/4 as noted, four mains, same-letter fills, at least one cross-fill, a drum-only Intro A, two longer intros, three endings. Default tempo is stored once, in the file and in the catalog, so the menu and the player agree. Notes are C-major chord tones so the existing transposer follows the chart. Instrument overrides are per id, so a ballad is not an overdriven power kit.

Reggae is not rewritten. `reggae_cx` points at the existing `public/styles-native/reggae/reggae.json`.

### Jazz

| Id | Name | Tempo | Feel | Identity |
|---|---|---|---|---|
| `jazz_cx_ballad` | Jazz Ballad / בלדת ג׳אז | 72 | shuffle, brushes | Half-time brushes and a still piano; the snare and a walking bass arrive only in the later mains. |
| `jazz_cx_swing` | Medium Swing / סווינג בינוני | 126 | shuffle, ride | Ride plays 1 and 3, bass walks, piano comps on the swing "&". The chorus mains add a kick and a short piano fill. |
| `jazz_cx_gypsy` | Gypsy Swing / סווינג צועני | 200 | shuffle, pompe | Guitar chops the pompe, bass is a two-feel, brushes only. No ride-cymbal swing. |
| `jazz_cx_waltz` | Jazz Waltz / ואלס ג׳אז | 168 | 3/4 shuffle | Bass on beat 1, guitar on 2 and 3, a later main that walks. |

Dropped into these: `jazz_cool` and `jazz_club` → medium swing. `jazz_bebop` and `jazz_bigband` → the later mains of medium swing (walk + a piano shout, not a fake horn section). `jazz_swing` → medium swing at a sane tempo instead of 192. `jazz_ballad` → jazz ballad. `jazz_gypsy` → gypsy. `jazz_waltz` → waltz, slower than 194. `jazz_gospel` → removed (duplicate of the blues gospel file).

### Rock

| Id | Name | Tempo | Feel | Identity |
|---|---|---|---|---|
| `rock_cx_ballad` | Rock Ballad / רוק בלדה | 72 | straight, develops | Cross-stick and piano; snare enters; 16th hats and guitar arrive; the last main is a half-time chorus with a break. |
| `rock_cx_hard` | Hard Rock / הארד רוק | 120 | straight, loud | Quarter-note kick, snare on 2 and 4, open hats, short power chords, a stop-hit in the fill. |
| `rock_cx_pop` | Pop Rock / פופ־רוק | 104 | straight 8ths | Closed-hat backbeat, muted-guitar 8ths, piano stabs, bass that moves but does not funk. |
| `rock_cx_funk` | Funk Rock / פאנק־רוק | 100 | straight 16ths | Syncopated kick, ghost snares, muted guitar on the 16ths. |

Dropped: `rock_16beat2` → ballad. `rock_power` + the pushed kick of `rock_standard` → hard rock. `rock_pop` + the strum of `rock_brit` and `pop_uk` → pop rock. `rock_funkpop` → funk rock. `pop_chart`, `pop_hiphop`, `pop_retro`, `pop_80s` stay on the old list only.

### Blues

| Id | Name | Tempo | Feel | Identity |
|---|---|---|---|---|
| `blues_cx_slow` | Slow Blues / בלוז איטי | 60 | triplet, 12/8 | Space, a side-stick, piano triplets, and arranged stops (band hits beat 1 and gets out of the way). |
| `blues_cx_shuffle` | Blues Shuffle / שאפל בלוז | 96 | triplet shuffle | The medium pocket: shuffle kick, snare on 2 and 4, guitar chop, a one-bar break before the next main. |
| `blues_cx_fast` | Fast Boogie / בוגי מהיר | 144 | shuffle 8ths | Root–fifth boogie bass, snare on 2 and 4, a straight-ahead drive. Not a slow blues played faster. |
| `blues_cx_soul` | Soul Blues / סול בלוז | 92 | straight 16ths | Backbeat, no triplet, guitar and keys answering each other. |

Dropped into these: `blues_shuffle` + `blues_slow` → slow blues. `blues_kool` → shuffle. `blues_simple` + `blues_rock60s` → fast boogie (and the tempo stops jumping between 132 and 170). `blues_soul` → soul blues, honestly straight. `blues_gospel` removed as a duplicate. `blues_funk`, `blues_koolfunk`, `blues_16beat` stay on the old list only; they are not blues feels.

### World

| Id | Name | Tempo | Feel | Identity |
|---|---|---|---|---|
| `latin_cx_bossa` | Bossa Nova / בוסה נובה | 132 | straight | One bossa: clave, anticipated bass, nylon and piano, room in the bar. |
| `latin_cx_samba` | Samba / סמבה | 100 | straight | Surdo, partido stick, 16th hats. Not a triplet. |
| `latin_cx_chacha` | Cha-Cha / צ׳ה־צ׳ה | 120 | straight | The cha-cha bass, güiro/maracas on the "&", organ and guitar on the offbeats. |
| `reggae_cx` | Reggae / רגאיי | 84 | straight | The existing reggae file, unchanged. |

Dropped into these: `latin_bossa` + `latin_fastbossa` → one bossa, slower. `latin_samba` → samba; `latin_samba2` removed (triplet, and its last two mains are copies). `latin_chacha` → cha-cha; `latin_mambo` and `latin_salsa` removed from the new set (wrong division, same montuno family). `latin_54` stays on the old list only.

### Country

| Id | Name | Tempo | Feel | Identity |
|---|---|---|---|---|
| `country_cx_train` | Country Train / רכבת קאנטרי | 96 | straight 16th snare | Freight-train snare, two-beat bass, later mains add the Tele chicken-pick. |
| `country_cx_finger` | Fingerpicking / פריטת אצבעות | 70 | straight, sparse | Travis-style guitar, a quiet kick, no backbeat until the later mains. |
| `country_cx_shuffle` | Country Shuffle / שאפל קאנטרי | 120 | shuffle | Two-beat bass, stick on 2 and 4, 12-string chop. |
| `country_cx_waltz` | Country Waltz / ואלס קאנטרי | 84 | 3/4 | Bass on 1, guitar on 2 and 3. |

Dropped into these: `country_train` + the pickin' of `country_modern` and the twin guitars of `country_brothers` → train. `country_finger` + `country_folkball` → fingerpicking. `country_shuffle` → shuffle. `country_waltz` → waltz. `country_modpop`, `country_ballad`, `country_90sgpop` stay on the old list only.

### Ambient

| Id | Name | Tempo | Identity |
|---|---|---|---|
| `ambient_cx_strings` | Strings / כלי קשת | 72 | The existing string pad. |
| `ambient_cx_pad` | Warm Pad / פד חם | 68 | The existing warm pad. Synth strings fold into this. |
| `ambient_cx_choir` | Choir / מקהלה | 64 | The existing choir pad. |

These stay procedural. They are not drum-machine styles.

## How the old list maps

Nothing in the old catalog is deleted on this branch. Lessons, saved progressions and the current menu keep their ids. The new ids are a second group in the same picker.

| Old id | Consolidated home |
|---|---|
| `jazz_ballad` | `jazz_cx_ballad` |
| `jazz_cool`, `jazz_club`, `jazz_swing`, `jazz_bebop`, `jazz_bigband` | `jazz_cx_swing` |
| `jazz_gypsy` | `jazz_cx_gypsy` |
| `jazz_waltz` | `jazz_cx_waltz` |
| `jazz_gospel`, `blues_gospel` | dropped (duplicate) |
| `rock_16beat2` | `rock_cx_ballad` |
| `rock_power`, `rock_standard` | `rock_cx_hard` |
| `rock_pop`, `rock_brit`, `pop_uk` | `rock_cx_pop` |
| `rock_funkpop` | `rock_cx_funk` |
| `pop_chart`, `pop_hiphop`, `pop_retro`, `pop_80s` | old list only |
| `blues_shuffle`, `blues_slow` | `blues_cx_slow` |
| `blues_kool` | `blues_cx_shuffle` |
| `blues_simple`, `blues_rock60s` | `blues_cx_fast` |
| `blues_soul` | `blues_cx_soul` |
| `blues_funk`, `blues_koolfunk`, `blues_16beat` | old list only |
| `latin_bossa`, `latin_fastbossa` | `latin_cx_bossa` |
| `latin_samba` | `latin_cx_samba` |
| `latin_samba2` | dropped |
| `latin_chacha`, `latin_mambo`, `latin_salsa` | `latin_cx_chacha` |
| `latin_54` | old list only |
| `reggae` | `reggae_cx` (same file) |
| `country_train`, `country_modern`, `country_brothers` | `country_cx_train` |
| `country_finger`, `country_folkball` | `country_cx_finger` |
| `country_shuffle` | `country_cx_shuffle` |
| `country_waltz` | `country_cx_waltz` |
| `country_modpop`, `country_ballad`, `country_90sgpop` | old list only |
| `ambient_strings` | `ambient_cx_strings` |
| `ambient_pad`, `ambient_synthstr` | `ambient_cx_pad` |
| `ambient_choir` | `ambient_cx_choir` |

The set is selectable on this branch only. See `docs/consolidated-styles.md`.
