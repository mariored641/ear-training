"""Blind duels: two clips at a time, the listener says which one sounds like the real instrument.

    python tools/duel.py "question" a.wav b.wav[,c.wav,...] [--runs 6] [--start 0] [--dur 10]

The first file is compared with each of the others, separately. A panel of many clips confuses the listener (one clip got 8 and 2
in different runs); two clips per session do not. Half of the runs play a first, half play b first.
"""
import argparse, json, os, random, re, subprocess, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from listen import AGY, ROOT, clip

ASK = """You are a mastering engineer and session musician with 25 years in studios, choosing sounds for a commercial backing-track app.
Listen with your file-view tool to the two audio files in this folder, {one} first and then {two}. Do not run commands.
Both play the same part at the same loudness: {q}.
The first opens with one beep, the second with two beeps.

Which one sounds more like a real instrument recorded in a studio, and which one would you put on a record?
Reply with JSON only:
{{"beeps1": {{"real": 1-10, "heard": "one short sentence"}}, "beeps2": {{"real": 1-10, "heard": "one short sentence"}}, "more_real": 1 or 2, "better_for_the_record": 1 or 2}}
"""


def once(q, a, b, start, dur, tag, flip, model):
    d = ROOT / '.work' / 'listen' / tag
    d.mkdir(parents=True)
    pair = [(b, 'b'), (a, 'a')] if flip else [(a, 'a'), (b, 'b')]
    names = [f'{random.getrandbits(32):08x}.mp3' for _ in pair]
    for i, (p, _) in enumerate(pair):
        clip(ROOT / p, d / names[i], start, dur, i + 1)
    (d / 'ask.md').write_text(ASK.format(one=names[0], two=names[1], q=q), encoding='utf8')
    r = subprocess.run([AGY, '-p', 'Read ask.md in this folder and do exactly what it says. Answer with the JSON only.', '--model', model, '--mode', 'auto', '--sandbox', '--print-timeout', '400s'],
                       cwd=d, capture_output=True, stdin=subprocess.DEVNULL, timeout=500)
    m = re.search(r'\{.*\}', r.stdout.decode('utf8', 'replace'), re.S)
    if not m:
        return None
    try:
        v = json.loads(m.group(0))
        who = [w for _, w in pair]
        return dict(real=who[int(v['more_real']) - 1], record=who[int(v['better_for_the_record']) - 1],
                    **{who[i]: (float(v[f'beeps{i + 1}']['real']), v[f'beeps{i + 1}']['heard']) for i in (0, 1)})
    except Exception:
        return None


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('q'); ap.add_argument('a'); ap.add_argument('b')
    ap.add_argument('--runs', type=int, default=6); ap.add_argument('--start', type=float, default=0); ap.add_argument('--dur', type=float, default=10)
    ap.add_argument('--model', default='gemini-4-neon-high'); ap.add_argument('--say', type=int, default=1)
    o = ap.parse_args()
    t0 = f"duel-{time.strftime('%d-%H%M%S')}-{os.getpid()}"
    jobs = [(b, i) for b in o.b.split(',') for i in range(o.runs)]
    with ThreadPoolExecutor(4) as ex:
        res = list(ex.map(lambda j: (j[0], once(o.q, o.a, j[0], o.start, o.dur, f'{t0}-{Path(j[0]).stem[-12:]}-{j[1]}', j[1] % 2 == 1, o.model)), jobs))
    print('#', o.q)
    for b in o.b.split(','):
        r = [x for k, x in res if k == b and x]
        if not r:
            print(f'  {Path(o.a).stem} vs {Path(b).stem}: no answers'); continue
        w = sum(x['real'] == 'b' for x in r); z = sum(x['record'] == 'b' for x in r)
        A, B = sorted(x['a'][0] for x in r), sorted(x['b'][0] for x in r)
        print(f'  {Path(b).stem} beats {Path(o.a).stem}: real {w}/{len(r)}, record {z}/{len(r)}   scores {B} against {A}')
        for x in r[:o.say]:
            print(f'      {Path(b).stem}: {x["b"][1][:170]}\n      {Path(o.a).stem}: {x["a"][1][:170]}')
