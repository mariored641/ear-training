"""Independent blind judge: shuffled A/B MP3 pairs for an audio model (or a person), plus the answer key.

    python tools/judge.py spec.json            -> .work/judge/p1_A.mp3 ... , .work/judge/pairs.md, .work/judge/key.json
    python tools/judge.py --score              -> reads .work/judge/verdict.md and prints right/wrong per pair
    python agents/queue.py 1 judge=gemini-4-neon-high   (prompt: agents/prompts/judge.md)

spec.json: [{"context": "drums alone, rock groove", "kind": "ref",      "x": "a.wav", "xlabel": "ref",  "y": "b.wav", "ylabel": "ours"},
            {"context": "overdrive riff",           "kind": "versions", "x": "c.wav", "xlabel": "old",  "y": "d.wav", "ylabel": "new"}, ...]
kind "ref": one clip is the current library, the judge says which is synthetic. kind "versions": two versions of ours, the
judge says which is more realistic. Optional "start"/"dur" seconds (default 0 / 10). Render the WAVs first with tools/render.mjs.
Why: agents grade their own work far too kindly (Dec 2026: "near coin flip" in their report, 6 of 6 caught by this judge).
"""
import json, random, re, subprocess, sys, os
J = '.work/judge'
if sys.argv[1:] == ['--score']:
    key = json.load(open(f'{J}/key.json')); v = open(f'{J}/verdict.md', encoding='utf8').read()
    for p, k in key.items():
        row = next((l for l in v.splitlines() if re.match(rf'\|\s*{p}\s*\|', l)), '')
        m = re.search(r'\*\*([AB])\*\*', row); pick = m.group(1) if m else '?'
        if k['kind'] == 'ref':
            ok = pick in 'AB' and k[pick] != 'ref'
            print(f"{p} {k['context']}: judge picked {pick} as synthetic -> {'caught ours' if ok else 'fooled'}")
        else:
            print(f"{p} {k['context']}: more realistic = {pick} = {k.get(pick, '?')}")
    sys.exit()
spec = json.load(open(sys.argv[1], encoding='utf8'))
os.makedirs(J, exist_ok=True)
for f in os.listdir(J): os.remove(os.path.join(J, f))
rnd = random.Random(); key = {}; lines = []
for i, s in enumerate(spec, 1):
    pair = [(s['x'], s['xlabel']), (s['y'], s['ylabel'])]; rnd.shuffle(pair)
    for tag, (f, _) in zip('AB', pair):
        subprocess.run(['python', 'tools/clip.py', f, '--out', f'{J}/p{i}_{tag}.mp3', '--start', str(s.get('start', 0)), '--dur', str(s.get('dur', 10))], check=True)
    key[f'p{i}'] = {'context': s['context'], 'kind': s['kind'], 'A': pair[0][1], 'B': pair[1][1]}
    what = 'one is the sampled commercial soundfont, one is synthesized: which is synthesized?' if s['kind'] == 'ref' else 'two versions of the same synthesized instrument: which is more realistic?'
    lines.append(f'- p{i} ({s["context"]}): {what}')
open(f'{J}/pairs.md', 'w', encoding='utf8').write('\n'.join(lines) + '\n')
json.dump(key, open(f'{J}/key.json', 'w'), indent=1)
print(f'{len(spec)} pairs in {J}. Next: python agents/queue.py 1 judge=gemini-4-neon-high, then python tools/judge.py --score')
