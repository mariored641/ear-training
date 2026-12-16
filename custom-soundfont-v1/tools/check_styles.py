"""Full-library check: renders every app style with OURS and REF and compares the mixes.
python tools/check_styles.py [--bars 8]  → table + docs/style-check.json"""
import argparse, json, os, subprocess, sys
from pathlib import Path
import numpy as np, soundfile as sf
R = Path(__file__).resolve().parent.parent; sys.path.insert(0, str(R))
from generator import dsp
ap = argparse.ArgumentParser(); ap.add_argument('--bars', type=int, default=8); a = ap.parse_args()
NATIVE = R.parent / 'public/styles-native'; W = R / '.work/styles'; W.mkdir(parents=True, exist_ok=True)
ids = sorted(f.stem for d in NATIVE.iterdir() if d.is_dir() for f in d.glob('*.json') if f.stem != 'index')
BANDS = ((20, 125), (125, 500), (500, 2000), (2000, 6000), (6000, 16000))
def measure(p):
    x, sr = sf.read(p); X = np.abs(np.fft.rfft(x.mean(1))) ** 2; f = np.fft.rfftfreq(len(x), 1 / sr)
    return dsp.k_weighted_loudness(x, sr), float(np.abs(x).max()), [10 * np.log10(X[(f >= l) & (f < h)].sum() / X.sum() + 1e-12) for l, h in BANDS]
out = {}
for s in ids:
    m = {}
    for lib in ('ref', 'ours'):
        w = W / f'{s}_{lib}.wav'
        r = subprocess.run(['node', 'tools/render.mjs', '--lib', lib, '--style', s, '--bars', str(a.bars), '--raw', '--out', str(w)], cwd=R, capture_output=True, text=True, encoding='utf8')
        if not w.exists() or 'Rendered' not in r.stdout: print(s, lib, 'FAILED', (r.stderr or r.stdout)[-200:]); break
        m[lib] = measure(w); w.unlink()
    if len(m) < 2: out[s] = None; continue
    d = m['ours'][0] - m['ref'][0]; b = [o - q for o, q in zip(m['ours'][2], m['ref'][2])]
    out[s] = {'loudness_diff_db': round(d, 1), 'band_diff_db': [round(v, 1) for v in b], 'peak': round(m['ours'][1], 2), 'ref_peak': round(m['ref'][1], 2)}
    print(f'{s:20s} loud {d:+5.1f}  bands ' + ' '.join(f'{v:+5.1f}' for v in b) + f"  peak {m['ours'][1]:.2f} (ref {m['ref'][1]:.2f})")
(R / 'docs/style-check.json').write_text(json.dumps(out, indent=1))
