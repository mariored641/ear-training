"""Make all styles equally loud. Plays every catalogue style (.work/stems, see stems.mjs) with its kit, power chords, room and
master bus, measures integrated loudness (LUFS) and writes the per-style trim the app applies before its limiter.

    node tools/stems.mjs                       # what the styles play
    python tools/loudness.py [--write]         # measure; --write updates src/constants/styleLoudness.js

Run it after every change of packs, levels, kits or master bus.
"""
import argparse, json, os, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np
import soundfile as sf
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from recorded.build import APP, KIT_OF
from recorded.calibrate import integrated

TARGET, ROUNDS, LOW, HIGH = -16.0, 3, -6.0, 9.0          # LUFS; the limiter keeps every style below -1 dBFS
REVERB = [.5, .35, 1, .3]                                # SoundFontRegistry.js, custom-v1
WORK = ROOT / '.work' / 'loudness'


def warmth(style):
    """The app's own rule (WARM_STYLES, WARM_DB in styleLoudness.js)."""
    t = (APP / 'src/constants/styleLoudness.js').read_text(encoding='utf8')
    return float(re.search(r'WARM_DB = ([\d.]+)', t)[1]) if re.match(re.search(r'WARM_STYLES = /(.+?)/', t)[1], style) else 0.0


def job(style, trim, secs, out, packs='packs'):
    return dict(stem=style, packs=[packs], kit=f'128:{KIT_OF.get(style, 0)}', power=[29, 30], reverb=REVERB, master=dict(trimDb=trim, warmDb=warmth(style)), seconds=secs, out=str(out))


def render(jobs, workers=6):
    WORK.mkdir(parents=True, exist_ok=True)
    def run(i):
        f = WORK / f'jobs-{os.getpid()}-{i}.json'
        f.write_text(json.dumps(jobs[i::workers]))
        r = subprocess.run(['node', 'tools/play-stems.mjs', str(f)], cwd=ROOT, capture_output=True, text=True)
        f.unlink()
        if r.returncode:
            raise RuntimeError(r.stderr[-600:])
    with ThreadPoolExecutor(workers) as ex:
        list(ex.map(run, range(min(workers, len(jobs)))))


def measure(trims, secs):
    render([job(s, t, secs, WORK / f'{s}.wav') for s, t in trims.items()])
    out = {}
    for s in trims:
        x, sr = sf.read(WORK / f'{s}.wav', always_2d=True)
        out[s] = (integrated(x), 20 * np.log10(np.abs(x).max() + 1e-9))
        (WORK / f'{s}.wav').unlink()
    return out


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--write', action='store_true'); ap.add_argument('--seconds', type=float, default=40)
    ap.add_argument('--styles', default='', help='only these, comma separated; the others keep their value')
    a = ap.parse_args()
    f = APP / 'src/constants/styleLoudness.js'
    table = {k: float(v) for k, v in re.findall(r'^  (\w+): (-?[\d.]+),', f.read_text(encoding='utf8'), re.M)}
    every = sorted(p.stem for p in (ROOT / '.work/stems').glob('*.json') if not p.stem.startswith('zz'))
    styles = [s for s in every if s in a.styles.split(',')] if a.styles else every
    trims = {s: table.get(s, 0.0) for s in styles}                  # start from the table in use: mostly one round is enough
    for r in range(ROUNDS + 1):
        res = measure(trims, a.seconds)
        L = np.array([v[0] for v in res.values()])
        off = {s: v[0] for s, v in res.items() if abs(v[0] - TARGET) > .3 and LOW < trims[s] < HIGH}
        print(f'round {r}: loudness {L.min():.1f} to {L.max():.1f} LUFS, mean {L.mean():.1f}; highest peak {max(v[1] for v in res.values()):.2f} dBFS; {len(off)} to correct', flush=True)
        if not off or r == ROUNDS:
            break
        trims.update({s: float(np.clip(trims[s] + TARGET - res[s][0], LOW, HIGH)) for s in off})
    print('  left over:', ', '.join(f'{s} {v[0]:.1f}' for s, v in res.items() if abs(v[0] - TARGET) > .5) or 'nothing over 0.5 dB')
    if a.write:
        t = f.read_text(encoding='utf8')
        table.update(trims)
        body = ''.join(f'  {s}: {table[s]:.1f},\n' for s in sorted(table) if s in every)
        f.write_text(re.sub(r'(STYLE_TRIM_DB = Object\.freeze\(\{\n).*?(\}\))', lambda m: m[1] + body + m[2], t, flags=re.S), encoding='utf8', newline='\n')
        print('written', f)
