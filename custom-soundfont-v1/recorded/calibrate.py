"""Match a pack's loudness to a reference pack on the parts the app really plays.

    python recorded/calibrate.py 0:32 packs/000-032.sf3 [.work/edition-2026-12-22/packs/000-032.sf3]

Renders each style's part for that instrument with both packs (dry) and prints the K-weighted difference per style,
the mean (= gain to add to the new pack) and the spread. The styles are balanced; keep each instrument where it was.
"""
import json, sys
from pathlib import Path
import numpy as np
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from recorded.lib import loud, R
from recorded.play import render_many

STEMS = ROOT / '.work' / 'stems'
SILENT = -60.0                                # a part this quiet did not play at all: a measuring fault, never a level


def parts(program, limit=None, seconds=20):
    """[(style, events)] for a melodic program, or the drum parts for 'drums'."""
    out = []
    for f in sorted(STEMS.glob('*.json')):
        s = json.loads(f.read_text())
        ev = [e for ch, c in s['channels'].items() for e in c['events']
              if (ch == '9' if program == 'drums' else ch != '9' and c['program'] == program) and e['on'] < seconds]
        if ev:
            out.append((s['id'], ev))
    return out[:limit]


def integrated(x):
    """Gated mean loudness (simplified BS.1770) so sparse parts compare fairly."""
    from recorded.lib import _kw
    from scipy import signal
    y = x
    for b, a in _kw(R):
        y = signal.lfilter(b, a, y, axis=0)
    p = (y ** 2).sum(axis=1)
    n = int(.4 * R); h = n // 4
    c = np.cumsum(np.r_[0, p])
    w = np.array([(c[i + n] - c[i]) / n for i in range(0, max(1, len(p) - n), h)]) + 1e-15
    l = -0.691 + 10 * np.log10(w)
    g = l[l > -60]
    if not len(g):
        return -90.0
    rel = -0.691 + 10 * np.log10(np.mean(10 ** ((g + .691) / 10))) - 10
    return float(-0.691 + 10 * np.log10(np.mean(10 ** ((g[g > rel] + .691) / 10))))


def compare(key, new, ref, seconds=20):
    bank, prog = map(int, key.split(':'))
    todo = parts('drums' if bank == 128 else prog, seconds=seconds)
    # A pack holds one preset, named by its file: the reference of a drum kit may be another kit (128-000.sf3 for 128:16).
    held = lambda p: ':'.join(str(int(x)) for x in Path(p).stem.split('-'))
    jobs = [(p, held(p), {'events': ev, 'dry': True, 'tail': 1.0}) for _, ev in todo for p in (new, ref)]
    r = render_many(jobs)
    out = {s: (integrated(r[2 * i]), integrated(r[2 * i + 1])) for i, (s, _) in enumerate(todo)}
    silent = [s for s, v in out.items() if min(v) < SILENT]
    if silent:
        raise SystemExit(f'{key}: silent in {silent[:4]} (new {new}, reference {ref}); nothing was levelled')
    return out


if __name__ == '__main__':
    key, new = sys.argv[1:3]
    ref = sys.argv[3] if len(sys.argv) > 3 else str(ROOT / '.work/edition-2026-12-22/packs' / Path(new).name)
    res = compare(key, new, ref)
    d = [b - a for a, b in res.values()]
    for s, (a, b) in res.items():
        print(f'{s:22} new {a:6.1f}  ref {b:6.1f}  add {b - a:+5.1f}')
    print(f'ADD {np.mean(d):+.2f} dB  (spread {np.std(d):.1f}, worst {max(d, key=lambda v: abs(v - np.mean(d))) - np.mean(d):+.1f})')
