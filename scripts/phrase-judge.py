"""Blind musical judgement of rendered clips by an audio model (Gemini through agy).

    python scripts/phrase-judge.py <round> name=clip.mp3 ...

Clips are copied under random names, so the listener does not know which one is ours and which one is
the random control (phrase-render.mjs --random). Scores mean something only next to that control.
One clip per version proves nothing: the same engine moves by about 1.5 points between seeds. Compare several seeds,
and check a verdict against the tab (.txt next to the clip) before acting on it.
"""
import json, os, random, re, shutil, subprocess, sys
from pathlib import Path

base = Path('listening/phrases/judge') / sys.argv[1]
base.mkdir(parents=True)
clips = dict(a.split('=', 1) for a in sys.argv[2:])
names = list(clips)
random.shuffle(names)
key = {}
for n in names:
    f = f'{random.getrandbits(32):08x}.mp3'
    key[f] = n
    shutil.copy(clips[n], base / f)
(base.parent / f'{sys.argv[1]}.key.json').write_text(json.dumps(key))
(base / 'ask.md').write_text("""You are a master improvisation teacher (blues, rock, jazz, country guitar). In each audio file a lead instrument improvises
short phrases (about two bars each, back to back) over a backing band. The sounds are MIDI samples: IGNORE sound quality, tone and mixing.
Judge ONLY the lead's musical content: note choice against the chords, rhythm and phrasing, idiom, motif development, tension and release.
Listen to every audio file in this folder with your file-view tool, once each. Do not run commands or open other files.
For each file: genre (what genre the lead's vocabulary belongs to), human 1-10 (could this be a decent human improviser? 1 = random notes),
idiom 1-10, phrasing 1-10, good (one sentence with a time), bad (two concrete weaknesses with times), fix (the single most useful change to the algorithm that writes the lines).
Files: """ + ', '.join(key) + """
Reply with JSON only: {"<file>": {"genre": "", "human": n, "idiom": n, "phrasing": n, "good": "", "bad": "", "fix": ""}}""", encoding='utf8')
r = subprocess.run([os.path.expandvars(r'%LOCALAPPDATA%/agy/bin/agy.exe'), '-p', 'Read ask.md in this folder and do exactly what it says. Answer with the JSON only.',
                    '--model', 'gemini-4-neon-high', '--mode', 'auto', '--sandbox', '--print-timeout', '500s'],
                   cwd=base, capture_output=True, stdin=subprocess.DEVNULL, timeout=560)
out = r.stdout.decode('utf8', 'replace')
(base.parent / f'{sys.argv[1]}.out.txt').write_text(out, encoding='utf8')
m = re.search(r'\{.*\}', out, re.S)
if not m:
    sys.exit('NO JSON ' + out[-800:] + r.stderr.decode('utf8', 'replace')[-500:])
for f, v in sorted(json.loads(m.group(0)).items(), key=lambda kv: key.get(kv[0], '')):
    print(f"\n## {key.get(f, f)}  human {v['human']} idiom {v['idiom']} phrasing {v['phrasing']} ({v['genre']})\n + {v['good']}\n - {v['bad']}\n > {v['fix']}")
