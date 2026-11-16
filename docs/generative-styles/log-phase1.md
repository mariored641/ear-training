# Phase 1/1b log — arranger (agent P1, night run 2026-11-16)

Resume notes: files I own are listed in `tickets/P1_arranger.md`. No commits (orchestrator commits).
Metrics tool: `node scripts/render-style.mjs <style> --progression docs/generative-styles/songs/<x>_song.json --json --out <base>` then `node scripts/gen-metrics.mjs <base>.events.json [--md] [--bars]`.
Columns: dr/b drum notes per bar · K S hat ride cr tom per bar · bb = beats where the loud snares sit · bs/b bass notes per bar · bsDur mean bass note length (beats) · ky/gt att = chord attacks per bar · v* mean velocity · reg = mean (min–max) MIDI · sync% = share of off-beat attacks in bass+comping · fills = bar:length.

## Step 1 — BEFORE (commit 4315056, seed 1)

```

### jazz.events.json — 99 bars, tempo 150

bar  section                             tr          E     n  dr/b  K    S    hat  ride  cr   tom  bb  bs/b  bsDur  ky att  gt att  pad/b  vDr  vBs  vKy  vGt  bass reg    keys reg    sync%  fills      
1    Chorus 1 · A1 — two-feel                        0.42  8  11.8  2.5  1.4  2    5.9   0    0    -   2.8   1.4    1.3     0       0      63   86   71   0    45 (36–55)  60 (53–67)  28     4:1b 8:1.3b
9    Chorus 1 · A2 — two-feel                        0.46  8  12.8  3.5  1.1  2    6     0.1  0    -   2.6   1.4    1.8     0       0      63   87   72   0    44 (36–55)  58 (48–65)  34     16:2b      
17   Chorus 1 · B — walking                          0.58  8  13.5  3.6  1.6  2    6.1   0.1  0    -   4.4   0.8    1.4     0       0      67   94   76   0    43 (37–48)  59 (48–67)  30     20:1b 24:2b
25   Chorus 1 · C                                    0.56  8  12.8  2.8  1.8  2    6.1   0.1  0    -   4.6   0.8    1.9     0       0      67   90   75   0    41 (35–46)  58 (50–65)  35     28:1b 32:2b
33   Chorus 2 · A1 — stop-time           stoptime    0.62  8  4.8   1.3  1.4  2    0     0.1  0    1   1     0.3    1       0       0      83   103  81   0    34 (29–39)  55 (36–65)  0      40:2b      
41   Chorus 2 · A2 — walking                         0.66  8  13.1  3.3  1.8  2    6     0.1  0    -   4.5   0.8    2.3     0       0      65   96   78   0    42 (32–47)  58 (50–65)  35     48:2b      
49   Chorus 2 · B — double-time feel     doubletime  0.70  8  29.5  9.3  3.8  4    12.4  0.1  0    -   9     0.4    4.8     0       0      62   95   79   0    43 (32–50)  60 (48–67)  63     56:2b      
57   Chorus 2 · C                                    0.70  8  13.9  3.4  2.3  2    6.1   0.1  0    -   4.3   0.9    2.5     0       0      65   96   80   0    42 (37–47)  58 (48–67)  37     60:1b 64:1b
65   Chorus 3 · A1 — bass & drums        breakdown   0.40  8  7.1   0.8  0.5  1.8  4.1   0    0    -   2.6   1.4    0       0       0      59   86   0    0    44 (34–55)  -           0      72:4b      
73   Chorus 3 · A2 — dominant pedal, b…  pedal       0.62  8  14.1  2.9  3    2    6.1   0.1  0    -   2.9   1.4    2       0       0      74   91   82   0    42 (38–50)  60 (50–67)  51                
81   Chorus 3 · B — shout chorus         explode     0.92  8  17.1  5.9  4.4  0    6.6   0.3  0    4   4.1   0.9    2.3     4       0      79   106  84   59   41 (33–47)  58 (50–65)  13                
89   Chorus 3 · C — out                              0.80  8  16.1  4.8  3.1  1.8  6     0.1  0.4  4   4.8   0.8    2.5     4       0      79   96   83   56   43 (32–50)  57 (48–64)  27     96:3b      
97   Ending                                          0.80  2  2     0.5  0    0    0     1    0.5  -   0.5   7      3       1       0      106  101  84   71   31 (31–31)  56 (43–65)  56                

### funk.events.json — 71 bars, tempo 100

bar  section                             tr         E     n  dr/b  K    S    hat   ride  cr   tom  bb   bs/b  bsDur  ky att  gt att  pad/b  vDr  vBs  vKy  vGt  bass reg    keys reg    sync%  fills      
1    Intro                                          0.40  4  11.8  2.3  2.3  7     0     0    0.3  2 4  2.3   0.5    0       2       0      63   90   0    70   29 (28–38)  -           29     4:2b       
5    Verse 1                                        0.52  8  22    3.5  3.8  13.9  0     0.1  0.8  2 4  6.3   0.3    1       7       0      72   82   65   52   35 (28–47)  61 (55–68)  65     12:4b      
13   Chorus 1                                       0.80  8  28.3  5    6    17.1  0     0.1  0    2 4  7.5   0.2    3       6       0      82   97   66   67   36 (28–48)  62 (55–68)  62     20:1b      
21   Verse 2 — whole band on the hits    hits       0.57  8  10.3  4.9  4.8  0     0     0.1  0.5  1 4  5     0.2    5       5       0      101  105  71   84   31 (28–35)  57 (40–68)  60     28:3b      
29   Chorus 2                                       0.85  8  30.5  4.8  4.9  16.9  0     0.1  0    2 4  8     0.2    4       6       0      83   88   69   69   36 (28–48)  62 (55–68)  61     36:1b      
37   Bridge — bass & drums, then build…  breakdown  0.40  8  17.6  2.8  3.5  1.9   9.5   0    0    2 4  3.4   0.6    0.5     0.4     0      67   91   60   77   33 (28–38)  62 (55–68)  47     44:roll    
45   Verse 3 — stop-time                 stoptime   0.60  8  4.9   1.1  1.1  1.8   0     0.1  0.8  1    1     0.3    1       1       0      84   109  72   86   31 (28–35)  57 (40–68)  0      52:3b      
53   Chorus 3 — everything               explode    0.92  8  31.8  5.4  5.6  16.3  0     0.4  0.4  2 4  7.5   0.2    4       7       0      84   88   75   60   36 (28–48)  61 (40–68)  72     56:1b 60:1b
61   Outro chorus — half-time            halftime   0.85  8  25.4  2.8  3.6  14.5  0     0    1    3    4     0.4    1.9     2.9     0      81   92   68   62   36 (28–48)  61 (55–68)  31     64:1b 68:3b
69   Ending                                         0.85  2  2     0.5  0    0     0     1    0.5  -    0.5   7      3       1       0      106  108  75   89   28 (28–28)  58 (40–67)  33                

### bossa.events.json — 83 bars, tempo 138

bar  section                          tr         E     n  dr/b  K    S    hat  ride  cr   tom  bb     bs/b  bsDur  ky att  gt att  pad/b  vDr  vBs  vKy  vGt  bass reg    keys reg    sync%  fills        
1    Intro · A — guitar & bass only   breakdown  0.40  8  0     0    0    0    0     0    0    -      2     1.4    0       2.5     0      0    87   0    54   37 (29–44)  -           22                  
9    Intro · B — guitar & bass only   breakdown  0.40  8  0     0    0    0    0     0    0    -      2.1   1.3    0       2.5     0      0    86   0    53   38 (31–46)  -           24                  
17   Chorus 1 · A — band in (hi-hat)             0.50  8  14.5  3.8  2.5  8    0     0    0.3  1 2 4  3.9   0.9    0       3.5     0      62   87   0    57   35 (29–43)  -           47     24:1.5b      
25   Chorus 1 · B — ride                         0.62  8  31    3.6  2.8  2    7.9   0.1  0.1  1 2 4  3.5   1.1    0.5     3.5     0      49   89   65   57   36 (31–44)  64 (58–70)  50     28:0.5b 32:2b
33   Chorus 2 · A — piano joins                  0.64  8  29.5  3.8  2.5  7.9  0     0.1  0.3  1 2 4  3.5   1      1.1     3       0      49   89   64   59   38 (29–44)  63 (56–68)  61     40:1.5b      
41   Chorus 2 · B                                0.72  8  33    4    3    2    7.9   0.1  0    1 2 4  3.4   1.1    1.1     3       0      50   94   66   60   38 (31–46)  64 (58–70)  62                  
49   Chorus 3 · A — stop-time         stoptime   0.60  8  4.5   1    1.1  2    0     0.1  0.3  1      1     0.3    1       1       0      79   100  67   78   34 (29–38)  58 (36–68)  0      56:2b        
57   Chorus 3 · B — strings, full     explode    0.92  8  32    3.8  3.3  2    7.8   0.3  0    1 2 4  3.5   1.1    1.1     2.5     3.4    53   97   71   65   36 (31–44)  64 (58–70)  51     60:1b 64:1b  
65   Out · A — coming down                       0.50  8  14.5  3.8  2.8  8    0     0    0    1 4    3.8   0.9    0       2.5     0      61   86   0    56   35 (29–43)  -           48     68:0.5b 72:1b
73   Out · B                                     0.44  8  16.6  3.9  2.8  2    8     0    0    2 4    3.5   1.1    0       2.5     0      59   84   0    54   38 (31–46)  -           54     80:1.2b      
81   Ending                                      0.55  2  1.5   0.5  0    0    0     1    0    -      0.5   6.9    0       2       0      105  95   0    75   36 (36–36)  -           20                  

### ballad.events.json — 59 bars, tempo 76

bar  section                         tr         E     n  dr/b  K    S    hat  ride  cr   tom  bb   bs/b  bsDur  ky att  gt att  pad/b  vDr  vBs  vKy  vGt  bass reg    keys reg    sync%  fills      
1    Intro                                      0.30  4  0     0    0    0    0     0    0    -    0     0      8       0       0      0    0    57   0    -           64 (36–76)  50                
5    Verse 1                                    0.42  8  10.8  1    2    7    0     0    0.8  2 4  1.3   2.9    8       0       0      56   87   59   0    32 (28–38)  63 (36–76)  46     12:4b      
13   Chorus 1                                   0.80  8  17    3.9  3.1  2    7.9   0.1  0    2 4  6.5   0.6    8       13      3.4    93   94   67   58   34 (28–43)  67 (36–76)  45     20:1b      
21   Verse 2                                    0.47  8  12.9  2.8  2.3  7.5  0     0    0.4  2 4  3.5   1.1    4.3     0       0      73   87   59   0    34 (28–50)  65 (36–74)  19     24:1b 28:3b
29   Chorus 2 — half-time            halftime   0.85  8  15    2.3  1.8  3    7.9   0.1  0    3    4     1      4       5.5     3.4    89   95   69   61   34 (28–43)  68 (36–76)  0      36:1b      
37   Bridge — breakdown, then build  breakdown  0.40  8  11    1.9  4.5  3.9  0     0    0    -    3.8   0.4    7.8     0       1.5    81   87   62   0    33 (28–38)  66 (36–76)  50     44:roll    
45   Last chorus — everything        explode    0.92  8  24.3  4.1  2.1  2    7.8   0.3  0    2 4  6.5   0.6    6       11      3.4    87   100  70   62   34 (28–43)  69 (36–76)  35                
53   Outro                                      0.42  4  11    1    2    8    0     0    0    2 4  1.3   2.8    8       0       0      55   86   60   0    32 (28–36)  67 (36–79)  54     56:1.2b    
57   Ending                                     0.55  2  2     0.5  0    0    0     1    0.5  -    0.5   6.9    2.5     0       0      104  89   74   0    31 (31–31)  67 (43–79)  33                
```

Diagnosis from the before numbers + `--dump`:
- half-time (funk bar 61–68, ballad 29–36): bass and comping are the normal pattern stretched ×2 → ballad bass = 4 stiff quarter notes, funk bass = staccato eighths (dur 0.4), comp anticipations land a whole beat early, 16th swing becomes a swung eighth against the real-time hat (flam at 0.50/0.54). That is the "not human" part.
- `hits` section has no timekeeping at all (hat 0).
- ending: every style gets the same fff crash + kick + floor tom, also after a ballad ritardando at energy 0.42 (vel 104 vs 55 in the outro).
- drop/push leave `anticipated`/`tied` state behind → the next downbeat can go missing.
- jazz has no intro and no real ending (single hit).

## Step 2 — changes (all in my files; nothing committed)

Engine (`src/lib/gen-engine/`):
- **half-time rewritten** (`session._halfTime`, `bass.bassHalfTime`, `regridHalfTime`). Only the drummer's kick/snare/ghost lanes are generated at half tempo (one pattern bar over two real bars → backbeat on 3) on a straight grid, then put back on the real eighth grid (swung "and" in swing feels; no more 0.50/0.54 flams). Cymbal/perc lanes stay in real time (`arrange.halftimeTime: 'quarter'` thins them to quarters). Bass is written natively: root held (whole / dotted half + answer on 4 / half-note answer bar), root on every real chord change, step/chromatic approach on the last eighth; walking styles play two-feel. Keys/guitar comp in real time from a calmer tier (`arrange.halftimeComp`, default −0.3) so chords and anticipations sit where the chart says. An odd last bar is also half-time (was: normal groove).
- **double-time** kept as the virtual frame (it is right for that feel: walking eighths, ride at double speed, same harmonic rhythm) — checked in dump, no change.
- **hits**: hi-hat keeps quiet time between the band hits (`arrange.hitsKeepTime`, default on). Hits/stop-time clear leftover anticipation/tie state.
- **build**: `secEnergy` ramps too, so bass/keys/guitar climb through their tiers (density), not only velocity; floor tom under the last beat of the roll; styles without a snare roll (`buildRoll:false`: jazz, bossa) end the build with a size-3 fill. Crash on the next downbeat was already there (tested now).
- **push**: fixed — the pushed chord/bass was the *current* chord in straight feels (offset 0.45 → 0.51 in `bassHits`/`compHits`). Pushed bass note now defines how long the next bar's bass stays out; into half-time it is held as that bar's long note. `arrange.autoPush` (probability) lets a style push into a clearly bigger section on its own.
- **drop / push** reset `anticipated`/`tied` state (a cut anticipation used to swallow the next downbeat).
- **section boundary**: into stop-time/hits, or when a part is silent in the next section, nothing rings past the bar line and no anticipation is played.
- **form awareness**: `_peakFp` = last occurrence of the biggest section; on the final pass it gets +0.08 energy (`meta.section.peak`) and always a size-3 fill into it; fill into `explode` always 3, into half/double-time at least 2. `explode` switches on every part.
- **endings** (`session._ending`, `drums.drumEnding(kind)`, `arranger.turnaroundBar/chartKey`): `hit` (band hit scaled by the energy the song ends at; `ending.hold` beats), `rit` → soft cymbal swell, no kick+tom thud, `tag` (jazz) → one bar ii–V (iiø–V7b9 in minor) with a fill and a slight broadening, then the final chord with a cymbal roll; the turnaround bar is skipped when the chart already ends on its dominant. `endingChord` now builds a tonic triad when the chart never plays its tonic (was: first chord of the chart).
- **auto intro** (opt-in: `plan.intro: "auto" | bars | {bars, from, only, stagger, energy}`, or `style.intro.auto: true`): a synthetic intro section in front of the form, first pass only, `meta.section.index = -1`, planned sections keep their indices. Family defaults: jazz = last 4 bars; latin = guitar+bass on the first 4; funk = vamp on bar 1, drums → +bass → +guitar; ballad = keys alone.

Styles: jazz `ending.type: tag`, `autoPush 0.3`; funk `autoPush 0.45`, `halftimeComp −0.45`, `ending.hold 3`, bridge energy 0.58 → 0.46; ballad bridge 0.55 → 0.40; all four got an `intro` block (auto:false). Jazz song plan: `intro: auto`, `ending: tag`.

Schema: no change needed (`schema.js` untouched) — new keys are optional and unvalidated: `arrange.{autoPush, halftimeTime, halftimeComp, hitsKeepTime}`, `ending.{type: tag, hold}`, `intro{}`; plan: `intro`, `ending: "tag"`.

Tests: `unit-tests/genArranger.test.js` 6 → 18 tests (half-time ×2, hits, push, drop, boundary, build, peak, tonic ending, endings by family, auto intro, walking approach). The old "half-time does not move the chord changes" test now allows an eighth anticipation.

## Step 3 — AFTER (working tree, seed 1; jazz now has a 4-bar intro, so its bar numbers moved by 4)

```

### jazz.events.json — 104 bars, tempo 150

bar  section                             tr          E     n  dr/b  K    S    hat  ride  cr   tom  bb  bs/b  bsDur  ky att  gt att  pad/b  vDr  vBs  vKy  vGt  bass reg    keys reg    sync%  fills       
1    Intro                                           0.44  4  13    3.5  1.5  2    6     0    0    -   2.5   1.5    2       0       0      61   87   72   0    45 (38–50)  58 (50–65)  39     4:2b        
5    Chorus 1 · A1 — two-feel                        0.42  8  12.6  3.4  1.4  2    5.8   0.1  0    -   2.8   1.4    0.9     0       0      60   86   71   0    44 (33–50)  59 (53–65)  21     12:1.7b     
13   Chorus 1 · A2 — two-feel                        0.46  8  11.8  2.9  0.9  2    5.9   0.1  0    -   2.5   1.5    1.9     0       0      64   88   73   0    43 (33–48)  55 (48–63)  37     20:2b       
21   Chorus 1 · B — walking                          0.58  8  12.8  2.9  1.5  2    6.3   0.1  0    -   4.5   0.8    1.4     0       0      68   92   76   0    43 (36–51)  59 (50–65)  30     24:1b 28:2b 
29   Chorus 1 · C                                    0.56  8  12.4  2.3  1.8  2    6.3   0.1  0    -   4.1   0.9    2       0       0      67   94   75   0    43 (35–50)  58 (50–64)  24     36:1.7b     
37   Chorus 2 · A1 — stop-time           stoptime    0.62  8  4.4   1    1.3  2    0     0.1  0    1   1     0.3    1       0       0      82   104  81   0    34 (29–39)  52 (36–62)  0      44:1.3b     
45   Chorus 2 · A2 — walking                         0.66  8  15    4.8  2.1  2    6     0.1  0    -   4.3   0.9    2.4     0       0      60   98   78   0    43 (37–48)  58 (50–65)  32     52:2b       
53   Chorus 2 · B — double-time feel     doubletime  0.70  8  27.1  7.3  3.6  4    12.1  0.1  0    -   9.1   0.4    4.5     0       0      65   96   79   0    44 (29–52)  59 (48–67)  64     56:1b 60:2b 
61   Chorus 2 · C                                    0.70  8  12.5  2.1  2.3  2    6     0.1  0    -   4.3   0.9    2.4     0       0      70   97   79   0    42 (37–47)  59 (52–66)  34     64:1b 68:1b 
69   Chorus 3 · A1 — bass & drums        breakdown   0.40  8  7.4   0.6  0.5  1.8  4.5   0    0    -   2.4   1.6    0       0       0      58   85   0    0    43 (34–51)  -           0      76:3b       
77   Chorus 3 · A2 — dominant pedal, b…  pedal       0.62  8  14.9  4.6  2.3  1.8  5.6   0.1  0.5  -   2.4   1.6    2.3     0       0      74   94   80   0    40 (38–50)  58 (50–65)  38     84:3b       
85   Chorus 3 · B — shout chorus         explode     0.92  8  17    4.9  4.9  0    7     0.3  0    4   4.5   0.8    2.5     4       0      81   101  85   58   39 (33–46)  58 (48–65)  23                 
93   Chorus 3 · C — out                              0.80  8  15.6  4.3  3.1  2    6     0.3  0    4   4     0.9    2.5     4       0      84   103  83   56   42 (37–50)  57 (48–64)  19     96:1b 100:2b
101  Ending                                          0.80  3  11.7  2    2    0.7  6     0.7  0.3  -   2     1.7    2.7     2.7     0      81   96   84   58   44 (31–50)  58 (43–65)  50     101:2.1b    

### funk.events.json — 71 bars, tempo 100

bar  section                             tr         E     n  dr/b  K    S    hat   ride  cr   tom  bb   bs/b  bsDur  ky att  gt att  pad/b  vDr  vBs  vKy  vGt  bass reg    keys reg    sync%  fills      
1    Intro                                          0.40  4  11.8  2.3  2.3  7     0     0    0.3  2 4  2.3   0.5    0       2       0      63   90   0    70   29 (28–38)  -           29     4:2b       
5    Verse 1                                        0.52  8  22    3.5  3.8  13.9  0     0.1  0.8  2 4  6.3   0.3    1       7       0      72   82   65   52   35 (28–47)  61 (55–68)  65     12:4b      
13   Chorus 1                                       0.80  8  28.3  5    6    17.1  0     0.1  0    2 4  7.5   0.2    3       6       0      82   97   66   67   36 (28–48)  62 (55–68)  62     20:1b      
21   Verse 2 — whole band on the hits    hits       0.57  8  13.9  4.9  4.8  3.6   0     0.1  0.5  1 4  5     0.2    5       5       0      88   105  71   84   31 (28–35)  57 (40–68)  60     28:3b      
29   Chorus 2                                       0.85  8  30.5  4.8  4.9  16.9  0     0.1  0    2 4  8     0.2    4       6       0      83   88   69   69   36 (28–48)  62 (55–68)  61     36:1b      
37   Bridge — bass & drums, then build…  breakdown  0.40  8  17.6  2.8  3.5  1.9   9.5   0    0    2 4  3.4   0.6    0.6     1.1     0      67   91   65   73   33 (28–38)  62 (55–68)  56     44:roll    
45   Verse 3 — stop-time                 stoptime   0.60  8  4.9   1.1  1.1  1.8   0     0.1  0.8  1    1     0.3    1       1       0      84   109  72   86   31 (28–35)  57 (40–68)  0      52:3b      
53   Chorus 3 — everything               explode    0.98  8  31.1  5.5  5.5  15.8  0     0.4  0.4  2 4  7.5   0.3    4       7       0      86   90   77   61   36 (28–48)  61 (36–68)  71     56:1b 60:2b
61   Outro chorus — half-time            halftime   0.85  8  25.4  2.8  3.6  14.5  0     0    1    3    1.9   1.8    1.9     2       0      81   101  64   83   36 (28–47)  61 (55–68)  59     64:1b 68:3b
69   Ending                                         0.85  2  2     0.5  0    0     0     1    0.5  -    0.5   3      3       1       0      106  108  75   89   28 (28–28)  58 (40–67)  33                

### bossa.events.json — 83 bars, tempo 138

bar  section                          tr         E     n  dr/b  K    S    hat  ride  cr   tom  bb     bs/b  bsDur  ky att  gt att  pad/b  vDr  vBs  vKy  vGt  bass reg    keys reg    sync%  fills        
1    Intro · A — guitar & bass only   breakdown  0.40  8  0     0    0    0    0     0    0    -      2     1.4    0       2.5     0      0    87   0    54   37 (29–44)  -           22                  
9    Intro · B — guitar & bass only   breakdown  0.40  8  0     0    0    0    0     0    0    -      2.1   1.3    0       2.5     0      0    86   0    53   38 (31–46)  -           24                  
17   Chorus 1 · A — band in (hi-hat)             0.50  8  14.5  3.8  2.5  8    0     0    0.3  1 2 4  3.9   0.9    0       3.5     0      62   87   0    57   35 (29–43)  -           47     24:1.5b      
25   Chorus 1 · B — ride                         0.62  8  31    3.6  2.8  2    7.9   0.1  0.1  1 2 4  3.5   1.1    0.5     3.5     0      49   89   65   57   36 (31–44)  64 (58–70)  50     28:0.5b 32:2b
33   Chorus 2 · A — piano joins                  0.64  8  29.5  3.8  2.5  7.9  0     0.1  0.3  1 2 4  3.5   1      1.1     3       0      49   89   64   59   38 (29–44)  63 (56–68)  61     40:1.5b      
41   Chorus 2 · B                                0.72  8  33    4    3    2    7.9   0.1  0    1 2 4  3.4   1.1    1.1     3       0      50   94   66   60   38 (31–46)  64 (58–70)  62                  
49   Chorus 3 · A — stop-time         stoptime   0.60  8  4.5   1    1.1  2    0     0.1  0.3  1      1     0.3    1       1       0      79   100  67   78   34 (29–38)  58 (36–68)  0      56:2b        
57   Chorus 3 · B — strings, full     explode    0.92  8  32    3.8  3.3  2    7.8   0.3  0    1 2 4  3.5   1.1    1.1     2.5     3.4    53   97   71   65   36 (31–44)  64 (58–70)  51     60:1b 64:1b  
65   Out · A — coming down                       0.50  8  14.5  3.8  2.8  8    0     0    0    1 4    3.8   0.9    0       2.5     0      61   86   0    56   35 (29–43)  -           48     68:0.5b 72:1b
73   Out · B                                     0.44  8  16.6  3.9  2.8  2    8     0    0    2 4    3.5   1.1    0       2.5     0      59   84   0    54   38 (31–46)  -           54     80:1.2b      
81   Ending                                      0.44  2  4.5   0.5  0    0    3.5   0.5  0    -      0.5   6.9    0       2       0      35   83   0    72   36 (36–36)  -           20                  

### ballad.events.json — 59 bars, tempo 76

bar  section                         tr         E     n  dr/b  K    S    hat  ride  cr   tom  bb   bs/b  bsDur  ky att  gt att  pad/b  vDr  vBs  vKy  vGt  bass reg    keys reg    sync%  fills      
1    Intro                                      0.30  4  0     0    0    0    0     0    0    -    0     0      8       0       0      0    0    57   0    -           64 (36–76)  50                
5    Verse 1                                    0.42  8  10.8  1    2    7    0     0    0.8  2 4  1.3   2.9    8       0       0      56   87   59   0    32 (28–38)  63 (36–76)  46     12:4b      
13   Chorus 1                                   0.80  8  17    3.9  3.1  2    7.9   0.1  0    2 4  6.5   0.6    8       13      3.4    93   94   67   58   34 (28–43)  67 (36–76)  45     20:1b      
21   Verse 2                                    0.47  8  12.9  2.8  2.3  7.5  0     0    0.4  2 4  3.5   1.1    4.3     0       0      73   87   59   0    34 (28–50)  65 (36–74)  19     24:1b 28:3b
29   Chorus 2 — half-time            halftime   0.85  8  15    2.3  1.8  3    7.9   0.1  0    3    2.5   1.5    4.3     6       3.4    89   92   68   63   36 (28–50)  65 (36–72)  28     36:1b      
37   Bridge — breakdown, then build  breakdown  0.40  8  11    1.9  4.5  3.9  0     0    0    -    3.8   0.4    6.3     0       1.5    81   88   63   0    33 (28–38)  66 (36–74)  46     44:roll    
45   Last chorus — everything        explode    0.98  8  24.3  4.1  2.1  2    7.8   0.3  0    2 4  6.5   0.6    6       11      3.4    88   101  72   63   34 (28–43)  69 (36–76)  35                
53   Outro                                      0.42  4  11    1    2    8    0     0    0    2 4  1.3   2.8    8       0       0      55   86   60   0    32 (28–36)  67 (36–79)  54     56:1.2b    
57   Ending                                     0.42  2  4.5   0.5  0    0    3.5   0.5  0    -    0.5   6.9    2.5     0       0      39   77   71   0    31 (31–31)  67 (43–79)  33                
```

Before → after, the numbers that matter:
| what | before | after |
|---|---|---|
| ballad half-time chorus: bass notes/bar · mean length | 4.0 · 1.0 beat (stiff quarters) | 2.5 · 1.5 beats (dotted half + answer) |
| ballad half-time chorus: off-beat attacks | 0 % | 28 % |
| funk half-time outro: bass notes/bar · mean length | 4.0 · 0.4 | 1.9 · 1.8 |
| funk half-time outro: guitar attacks/bar | 2.9 (stretched) | 2.0 (sparse real-time stabs) |
| half-time backbeat | 3 | 3 (kept), ghosts now on the real eighth grid |
| funk `hits` verse: hat strokes/bar | 0 | 3.6 |
| funk push into the outro (bar 60): pushed bass note | E (old chord) | C (the chord it lands on) |
| last chorus energy (ballad, funk) | 0.92 | 0.98 (peak), always a size-3 lead-in |
| ballad ending: drum velocity / instruments | 104, crash+kick+floor tom | 39, soft crash + ride swell |
| bossa ending drum velocity | 105 | 35 |
| jazz ending | 1 bar: hit | tag: ii–V bar (rit to 0.84) + final chord with cymbal roll |
| jazz intro | none | 4 bars (chart bars 29–32), two-feel |
| section contrast, ballad drums notes/bar: verse / chorus / half-time / bridge / last chorus | 10.8 / 17 / 15 / 11 / 24.3 | same shape, last chorus louder (vBs 100→101, vKy 70→72) |

Gates (all green at the end of the run): `npm test` 104/104, `node --test unit-tests/genEngine.test.js unit-tests/genArranger.test.js` 32/32, `npm run build`, `verify-engine-parity`, `verify-core-refactor` (96 runs identical), `build-gen-index` (4 styles valid).
Fuzz (not kept in the repo): 800 random plans × 4 styles, 26 888 bars, every transform/drop/push/intro/ending combination, loop mode + requestEnd — no exception, no NaN, no note outside its bar.

## What to listen for (bar numbers as in `--dump`; bar 0 = count-in)

**jazz_song (gen_jazz_swing, 150 bpm, 104 bars)**
- 1–4 intro = the tune's last four bars, two-feel; bar 4 fill, piano anticipates Cm7 on the and-of-4.
- 5–20 two-feel head → 21 the bass starts walking (does the change of gear read?).
- 37–44 stop-time: band hit on 1, hi-hat foot on 2 and 4, fill in bar 44.
- 53–60 double-time feel: bass in eighths, ride twice as fast, chords at normal speed.
- 69–76 bass & drums only → 77–84 dominant pedal that builds (no snare roll in jazz: crescendo + 3-beat fill in bar 84).
- 85 shout chorus: crash, guitar four-to-the-bar. 100 last fill.
- 101 tag: Am7b5–D7b9 once more, slowing slightly → 102 final Gm with a cymbal roll.
**funk_song (gen_funk, 100 bpm, 71 bars)**
- 12 whole-bar fill into chorus 1. 21–28 band hits: is the quiet hi-hat between the hits right, or too much?
- 37–44 bass & drums; 43–44 snare-roll build + bass pump, silence on beat 4 of bar 44, 45 stop-time.
- 53–60 everything (peak). Bar 60: push on the and-of-4 — must sound like the Cmaj7 arriving early, bass tied into bar 61.
- 61–68 half-time: snare on 3, 16th hat unchanged, bass on long notes with a quarter answer on 4, guitar two stabs a bar. This is the main thing to judge. 68 fill → 69 short final hit (3 beats).
**bossa_song (gen_bossa, 138 bpm, 83 bars)**
- 1–16 guitar + bass; 17 band in. 49–56 stop-time. 57 strings + full band.
- 80 ritardando, 81 soft last chord: light crash + ride swell (was a loud crash).
**ballad_song (gen_pop_ballad, 76 bpm, 59 bars)**
- 13–20 first chorus (ride). 29–36 half-time chorus: snare on 3, ride eighths, bass dotted half + answer, piano quarter chords, strummed guitar ringing. Compare with 13–20.
- 37–40 piano + pad; 41–44 build: snare quarters → eighths → sixteenths with floor tom on the last beat, bass eighths, piano climbing; silence on beat 4 of 44.
- 45 last chorus (peak): crash, everything. 56 ritardando → 57 soft final G.

## Open decisions / proposals for other phases
- **Auto intro is opt-in** (`plan.intro: "auto"`). I did not switch it on by default (`style.intro.auto` is false in all 4 styles) because in loop/practice mode an intro on every Play would annoy. Proposal for the UI owner: an "Intro" toggle in the structure editor that sets `plan.intro`; `planEdit.js` must pass `intro` through (not my file — check it does not strip unknown plan keys). Ending choices should offer `tag` too.
- **P2 analyzer** can emit: `arrange.autoPush` (share of section changes with an anticipated downbeat), `arrange.halftimeComp`, `arrange.halftimeTime` (`quarter` when the cymbal thins out in half-time sections), `ending.type` (`hit | rit | tag`), `ending.hold`, `intro{bars, from, only, stagger, energy}`. All optional.
- `DESIGN.md` (not mine) should get: the new keys above, half-time description (drums-only virtual frame + native bass/comp), endings table. Text is in "Step 2" of this log.
- jazz/bossa styles still exclude `halftime` from `arrange.transforms`; it works there now (swing regrid tested) — enable if wanted.
- Not done: ritardando inside the jazz tag is one bar only; fills inside a double-time section are still at normal speed; no auto intro for 3/4 styles was tested (no 3/4 gen style exists).
- Tiny pre-existing bass overlaps (≤ 0.02 beat, humanisation) remain inside double-time bars.

## Exact next step
Orchestrator: render the four songs with `--mp3` into `listening/`, build `listening/INDEX.md` from the list above, commit my files (list in the ticket + `scripts/gen-metrics.mjs`, this log).
