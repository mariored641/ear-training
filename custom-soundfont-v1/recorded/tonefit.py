"""Fit the smooth tone curve of a guitar pack on the parts the app really plays.

    python recorded/tonefit.py 24 26 27 28 [--rounds 3]      # goal: how the owner's approved versions sat (22.12.2026)

Only average spectra are compared, in third octaves smoothed over an octave. Result: recorded/curves.json, used by guitars.balance().
"""
import collections, glob, json, subprocess, sys
from pathlib import Path
import numpy as np
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from recorded.lib import ROOT, THIRD, sf, signal
GOAL = '.work/edition-2026-12-22/packs'
FILE = Path(__file__).parent / 'curves.json'


def parts(program, limit=8):
    out = []
    for f in sorted(glob.glob(str(ROOT / '.work/stems/*.json'))):
        s = json.loads(Path(f).read_text())
        out += [(Path(f).stem, int(c)) for c, v in s['channels'].items() if v.get('program') == program and len(v['events']) > 20 and not Path(f).stem.startswith('zz')]
    return out[:limit]


def spectra(todo, folder, tag):
    """{program: [third-octave spectrum per part]}, dry, relative to the part's own level"""
    jobs = [dict(stem=s, packs=['packs', folder], solo=[c], dry=True, seconds=26, out=f'.work/ab/fit-{s}-{c}-{tag}.wav') for _, s, c in todo]
    f = ROOT / '.work/tonefit.json'
    f.write_text(json.dumps(jobs))
    subprocess.run(['node', 'tools/play-stems.mjs', str(f)], cwd=ROOT, check=True, capture_output=True)
    out = collections.defaultdict(list)
    for (p, _, _), j in zip(todo, jobs):
        x, sr = sf.read(ROOT / j['out'])
        fr, P = signal.welch(x.mean(1), sr, nperseg=8192)
        band = np.array([10 * np.log10(P[(fr >= b * 2 ** (-1 / 6)) & (fr < b * 2 ** (1 / 6))].sum() + 1e-15) for b in THIRD])
        out[p].append(band - 10 * np.log10(P[(fr > 70) & (fr < 11000)].sum()))
    return out


if __name__ == '__main__':
    a = sys.argv[1:]
    rounds = int(a[a.index('--rounds') + 1]) if '--rounds' in a else 3
    programs = [int(x) for x in a if x.isdigit() and x != str(rounds)] if '--rounds' in a else [int(x) for x in a]
    todo = [(p, s, c) for p in programs for s, c in parts(p)]
    goal = spectra(todo, GOAL, 'goal')
    curves = {p: np.zeros(len(THIRD)) for p in programs}
    win = np.hanning(7)[1:-1] / np.hanning(7)[1:-1].sum()
    for r in range(rounds + 1):
        all_ = json.loads(FILE.read_text()) if FILE.exists() else {}
        all_.update({f'0:{p}': [round(float(v), 2) for v in c] for p, c in curves.items()})
        FILE.write_text(json.dumps(all_))
        subprocess.run([sys.executable, 'recorded/build.py', *[f'0:{p}' for p in programs]], cwd=ROOT, check=True, capture_output=True)
        now = spectra(todo, '.work/next', 'now')
        for p in programs:
            err = np.median(np.array(goal[p]) - np.array(now[p]), 0)
            print(f'{p} round {r}: off by {np.abs(err[3:22]).mean():.1f} dB on average', flush=True)
            if r < rounds:
                curves[p] = np.clip(curves[p] + .85 * np.convolve(np.pad(err, 2, mode='edge'), win, mode='valid'), -10, 10)
    # a fit is a direction, not a law: take most of it, never more than 7 dB, and do not lift hiss
    all_ = json.loads(FILE.read_text())
    for p in programs:
        c = np.clip(.85 * curves[p], -7, 7)
        c = np.where(THIRD >= (5000 if p == 26 else 8000), np.minimum(c, 4 if p == 26 else 7 if p == 28 else 5), c)
        all_[f'0:{p}'] = [round(float(v), 2) for v in c]
        curves[p] = c
    FILE.write_text(json.dumps(all_))
    for p in programs:
        print(p, dict(zip(THIRD.tolist(), np.round(curves[p], 1).tolist())))
