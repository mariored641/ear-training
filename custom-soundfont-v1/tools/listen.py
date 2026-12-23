"""Blind listening panel: anonymous, loudness-matched, shuffled clips judged by an audio model (Gemini through agy).

    python tools/listen.py spec.json [--model gemini-4-neon-high] [--runs 1]

spec: [{"q": "Drum kit, medium swing, ride and hi-hat", "clips": {"old": "a.wav", "new": "b.wav", "pro": "c.wav"}, "start": 0, "dur": 10}, ...]
Prints, per question, the scores by real name and what the listener heard. Everything is saved in .work/listen/<id>/.
The listener's folder holds only the clips and the question. The key stays outside it.
Several runs reshuffle the order; the median counts. Treat differences under 0.7 as noise.
"""
import argparse, json, os, random, re, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
import soundfile as sf
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from recorded.calibrate import integrated
AGY = os.path.expandvars(r'%LOCALAPPDATA%/agy/bin/agy.exe')

ASK = """You are a mastering engineer and session musician with 25 years in studios, judging sounds for a commercial backing-track app.
Listen with your file-view tool to the audio files in this folder, once each. Do not look for any other file and do not run commands.
Every group below plays the same musical part. Files are level-matched, so ignore loudness.
Each file opens with a few short beeps. The number of beeps is the file's number inside its group. Count them, report the
count, and make sure that what you write describes the music that follows exactly those beeps.

{groups}

For every file give:
 beeps    how many beeps you counted at its start
 real     1-10  how much it sounds like real recorded instruments (10 = a real session, 1 = cheap MIDI)
 polish   1-10  how finished and pleasant it sounds, as if from a released record
 heard    one short sentence: what stands out, good and bad
 fix      the one most useful change an engineer should make (frequency and direction if tonal), or "none"
Use the whole scale and be strict. Reply with JSON only, no other text:
{{"files": {{"<name>": {{"beeps": n, "real": n, "polish": n, "heard": "...", "fix": "..."}}, ...}}, "best": {{"<group>": "<name>", ...}}}}
"""


def beeps(n, sr):
    one = np.sin(2 * np.pi * 1000 * np.arange(int(.09 * sr)) / sr) * np.hanning(int(.09 * sr)) * .25
    return np.repeat(np.concatenate([np.concatenate([one, np.zeros(int(.16 * sr))]) for _ in range(n)] + [np.zeros(int(.45 * sr))])[:, None], 2, 1)


def clip(src, dst, start, dur, number, rate=48000):
    x, sr = sf.read(src, always_2d=True)
    x = x[int(start * sr):int((start + dur) * sr)]
    if x.shape[1] == 1:
        x = np.repeat(x, 2, 1)
    k = int(.02 * sr)
    x[:k] *= np.linspace(0, 1, k)[:, None]; x[-k * 8:] *= np.linspace(1, 0, k * 8)[:, None]
    x = x * 10 ** ((-19 - integrated(x)) / 20)
    p = np.abs(x).max()
    if p > .97:                                      # rare: keep the level match, shave the peaks softly
        x = np.tanh(x / .97 * 1.0) * .97 / np.tanh(1.0) if p < 1.3 else x * .97 / p
    x = np.concatenate([beeps(number, sr), x])
    r = subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'f64le', '-ar', str(sr), '-ac', '2', '-i', '-', '-b:a', '192k', str(dst)], input=x.astype('<f8').tobytes())
    if r.returncode:
        raise RuntimeError('ffmpeg')


def once(spec, model, tag, seed):
    rnd = random.Random(seed)
    d = ROOT / '.work' / 'listen' / tag
    d.mkdir(parents=True)
    key, groups, n = {}, [], 0
    for gi, g in enumerate(spec, 1):
        names = list(g['clips'])
        rnd.shuffle(names)
        files = []
        for number, who in enumerate(names, 1):
            n += 1
            f = f'{rnd.getrandbits(32):08x}.mp3'      # unique across runs, in case anything caches by file name
            clip(ROOT / g['clips'][who], d / f, g.get('start', 0), g.get('dur', 10), number)
            key[f] = (gi, who, number); files.append(f)
        groups.append(f'Group g{gi}: {g["q"]}. Files: {", ".join(files)}')
    (ROOT / '.work' / 'listen' / f'{tag}.key.json').write_text(json.dumps(key))
    (d / 'ask.md').write_text(ASK.format(groups='\n'.join(groups)), encoding='utf8')
    r = subprocess.run([AGY, '-p', 'Read ask.md in this folder and do exactly what it says. Answer with the JSON only.', '--model', model, '--mode', 'auto', '--sandbox', '--print-timeout', '600s'],
                       cwd=d, capture_output=True, stdin=subprocess.DEVNULL, timeout=700)
    out = r.stdout.decode('utf8', 'replace')
    (ROOT / '.work' / 'listen' / f'{tag}.out.txt').write_text(out, encoding='utf8')
    m = re.search(r'\{.*\}', out, re.S)
    return key, json.loads(m.group(0)) if m else {'files': {}, 'raw': out[-400:]}


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('spec'); ap.add_argument('--model', default='gemini-4-neon-high'); ap.add_argument('--runs', type=int, default=1)
    a = ap.parse_args()
    spec = json.loads(Path(a.spec).read_text(encoding='utf8'))
    t0 = f"{time.strftime('%d-%H%M%S')}-{os.getpid()}"        # panels often run in parallel: never share a folder
    with ThreadPoolExecutor(3) as ex:
        res = list(ex.map(lambda i: once(spec, a.model, f'{t0}-{i}', i * 7919 + os.getpid() + int(time.time())), range(a.runs)))
    def heard(key, v, gi):
        """{who: answer} of one run for one group, matched by the beeps heard inside the audio. {} when the listener lost track."""
        want = {num: who for k, who, num in key.values() if k == gi}
        got = [v['files'][f] for f, (k, _, _) in key.items() if k == gi and f in v.get('files', {})]
        if sorted(int(r.get('beeps', 0)) for r in got) != sorted(want):
            return {}
        return {want[int(r['beeps'])]: r for r in got}
    for gi, g in enumerate(spec, 1):
        runs = [heard(key, v, gi) for key, v in res]
        moved = sum(1 for key, v in res for f, (k, _, num) in key.items() if k == gi and int(v.get('files', {}).get(f, {}).get('beeps', num)) != num)
        print(f'\n## {g["q"]}   ({sum(map(bool, runs))}/{len(runs)} runs usable, {moved} names mixed up)')
        for who in g['clips']:
            rows = [r[who] for r in runs if r]
            if not rows:
                print(f'  {who:8} no answer'); continue
            v = [float(r["real"]) for r in rows]
            print(f'  {who:8} real {np.median(v):.1f}  polish {np.median([float(r["polish"]) for r in rows]):.1f}   runs {" ".join(f"{x:g}" for x in v)}')
            for r in rows:
                print(f'           {r["heard"]}  FIX: {r["fix"]}')
    for _, v in res:
        if 'raw' in v:
            print('UNPARSED', v['raw'])
