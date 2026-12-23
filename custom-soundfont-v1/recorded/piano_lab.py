"""Piano bake-off: the same minimal recipe for every public-domain piano, tone-matched (broad strokes only) to a yardstick mix.

    python recorded/piano_lab.py stein knight ...   -> .work/try/<name>/000-000.sf3
The yardstick is a render of the same parts by an installed instrument; only its average spectrum is measured.
"""
import json, subprocess, sys
from pathlib import Path
import numpy as np
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from recorded.lib import *
import recorded.melodic as M
from recorded.melodic import nm, notes_for, spans, Inst
from recorded.calibrate import integrated

Z = 'vcsl/Chordophones/Zithers/'
W = [24, 30, 34, 38, 42, 46, 50, 54, 58, 62, 66, 70, 74, 78, 82, 88, 94, 102]
LIBS = {
    'stein': dict(f=lambda k, l: SRC / f'{Z}Grand Piano, Steinway B/NoSus/JHPiano_NoSus_Close_{nm(k)}_vl{l}_rr1.wav', vel=[(2, 0, 74), (3, 75, 104), (4, 105, 127)]),
    'kawai': dict(f=lambda k, l: SRC / f'{Z}Grand Piano, Kawai/Sustains/GPiano_sus_{nm(k, 2)}_v{l}_rr1_Player.wav', vel=[(2, 0, 44), (3, 45, 88), (4, 89, 127)]),
    'knight': dict(f=lambda k, l: SRC / f'pianos/Chordophones/Zithers/Upright Piano, Knight/Sustains/Player_vl{l}_rr1_{nm(k, 2)}.wav', vel=[(1, 0, 74), (2, 75, 127)]),
    'yama': dict(f=lambda k, l: SRC / f'pianos/Chordophones/Zithers/Upright Piano, Yamaha/Sustains/Upright1_Sus_{nm(k, 2)}_vl{l}_rr1.wav', vel=[(1, 0, 50), (2, 51, 92), (3, 93, 127)]),
    'meta': dict(f=lambda k, l: SRC / f'meta-piano/INSPiano_Vel0{l}_{nm(k, 1, "s")}_01.wav', vel=[(1, 0, 40), (2, 41, 72), (3, 73, 102), (4, 103, 127)]),
    'osiris': dict(f=lambda k, l: SRC / f'osiris/UC/A/Piano_UC_MicA_{nm(k, 2)}_vl{l}.flac', vel=[(1, 0, 74), (2, 75, 127)]),
    'kw': dict(f=lambda k, l: SRC / f'kw/samples/{nm(k)}v{l}.flac', vel=[('L', 0, 74), ('H', 75, 127)]),
}
THIRD = np.array([50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000])


def ltas(p):
    x, sr = sf.read(p)
    x = x * 10 ** ((-20 - integrated(x)) / 20)
    f, s = signal.welch(x.T, sr, nperseg=16384)
    s = s.sum(0) if s.ndim == 2 else s
    return np.array([10 * np.log10(s[(f >= c / 2 ** (1 / 6)) & (f < c * 2 ** (1 / 6))].sum() + 1e-20) for c in THIRD])


def render(tag, parts=('gen_pop_ballad', 'jazz_bebop')):
    jobs = [dict(stem=st, packs=[f'.work/try/{tag}'], solo=[0], seconds=13, reverb=[.5, .35, 1, .3], out=f'.work/ab/{st}-0-{tag}.wav') for st in parts]
    f = ROOT / '.work' / f'jobs-{tag}.json'
    f.write_text(json.dumps(jobs))
    subprocess.run(['node', 'tools/play-stems.mjs', str(f)], cwd=ROOT, check=True, capture_output=True)


# ── dynamics that behave like a piano ───────────────────────────────────────
# Average spectrum of a well-regulated concert piano at seven playing forces (measured once from a yardstick render of
# our own test piece, .work/stems/zz_piano*.json). From soft to loud, 5 kHz rises 33 dB while the level rises 22 dB.
FORCES = (30, 45, 60, 75, 90, 105, 120)


def forces(tag):
    jobs = [dict(stem=f'zz_piano{v}', packs=[f'.work/try/{tag}'], solo=[0], reverb=[.5, .35, 1, .3], out=f'.work/ab/zz_piano{v}-0-{tag}.wav') for v in FORCES]
    f = ROOT / '.work' / f'jobs-{tag}-f.json'
    f.write_text(json.dumps(jobs))
    subprocess.run(['node', 'tools/play-stems.mjs', str(f)], cwd=ROOT, check=True, capture_output=True)
    return np.array([ltas(f'.work/ab/zz_piano{v}-0-{tag}.wav') for v in FORCES])


def cents(f):
    return 1200 * np.log2(f / 8.1757989156)


def build2(name, layers, curves, tag, rel=.6, send=.1, room=None, step=4, secs=1.0, quality=3.6, out=None, program=0, title=None, target=-19):
    """layers: [(source layer, v0, v1, cutoff at v1, cutoff at v0)]. The filter opens with force inside each layer and closes
    on release like a felt damper: highs die first."""
    f = LIBS[name]['f']
    roots = [k for k in range(21, 109) if all(f(k, l).exists() for l, *_ in layers)]
    keep, last = [], -9
    for k in roots:
        if k - last >= (step if 46 <= k <= 77 else step + 2):
            keep.append(k); last = k
    I = Inst(program, title or 'Piano ' + tag, quality=quality)
    dur = lambda k: secs * (4.4 if k < 66 else 3.4 if k < 78 else 2.2 if k < 90 else 1.2)
    jobs, meta = [], []
    for k in keep:
        for i, (l, a, b, f1, f0) in enumerate(layers):
            chain = [('align', {})] + ([('match', dict(target_db=[round(float(v), 2) for v in curves[i]]))] if curves is not None else []) + [('norm', {})] + ([('room', room)] if room else [])
            jobs.append((str(f(k, l)), k, dur(k), .04 if k < 90 else dur(k) * .35, chain, False, .04)); meta.append((k, i))
    sp = spans(keep)
    for x, (k, i) in zip(notes_for(jobs), meta):
        l, a, b, f1, f0 = layers[i]
        x = stereo(x) if x.ndim == 1 else x
        c = cents_off(x, k, .08, .6)
        slope = (cents(f1) - cents(f0)) / max(1, b - a)                 # cents per velocity step
        base = cents(f1) + slope * (127 - b)
        if base > 13500:
            slope = (13500 - cents(f1)) / max(1, 127 - b); base = 13500
        D = 2600 if k < 90 else 0
        kw = dict(cutoff_hz=8.1757989156 * 2 ** ((base - D) / 1200), vel_to_cutoff_cents=-slope * 127)
        if D:
            kw.update(fenv_cents=D, fenv_attack=.0005, fenv_sustain=1.0)
        I.note(x, k, sp[k], [(a, b)], target=target, rate=32000 if k < 60 else R, release=rel if k < 90 else 1.0, reverb=send, attack=.0005,
               loop_at=dur(k) - .16 if k < 90 else None, tail_key=k + c / 100, harmonics=14,
               tune_cents=-c if abs(c) > 9 else 0.0, **kw)
    M.OUT = out or ROOT / '.work' / 'try' / tag
    return I


def match_layers(name, layers, tag, rounds=3, strength=.9, **kw):
    pro = np.array([ltas(f'.work/ab/zz_piano{v}-0-pro.wav') for v in FORCES])
    curves = np.zeros((len(layers), len(THIRD)))
    win = np.hanning(7)[1:-1]
    for r in range(rounds + 1):
        build2(name, layers, curves, tag, **kw).write()
        mine = forces(tag)
        err = pro - mine
        if r == rounds:
            break
        for i, (l, a, b, *_ ) in enumerate(layers):
            sel = [j for j, v in enumerate(FORCES) if a <= v <= b] or [int(np.argmin([abs(v - (a + b) / 2) for v in FORCES]))]
            d = np.convolve(np.pad(err[sel].mean(0), 2, mode='edge'), win / win.sum(), mode='valid')
            curves[i] = np.clip(curves[i] + strength * d, -14, 11)
    s = lambda v: ' '.join(f'{x:5.1f}' for x in v)
    print(tag, 'remaining error by force (250 500 1k 2k 3.15k 5k):')
    for v, e in zip(FORCES, err):
        print(f'   v{v:<3}', s(e[[7, 10, 13, 16, 18, 20]]))
    np.save(ROOT / 'recorded' / f'curves-{tag}.npy', curves)
    render(tag)
    return curves


LAYERS = {
    'stein2': ('stein', [(2, 0, 62, 5200, 3000), (3, 63, 100, 9500, 4200), (4, 101, 127, 19000, 9000)]),
    'knight2': ('knight', [(1, 0, 70, 6500, 3000), (2, 71, 127, 19000, 5500)]),
}

def final(which):
    """The two shipped pianos: a studio grand and an upright, dynamics matched, natural damper release."""
    name, layers = LAYERS[which]
    curves = np.load(ROOT / 'recorded' / f'curves-{which}.npy')
    program, title = {'stein2': (0, 'Studio Grand'), 'knight2': (3, 'Upright Piano')}[which]
    return build2(name, layers, curves, which, room=dict(wet=-17), step=4, secs=.86, quality=2.8, out=ROOT / '.work' / 'next', program=program, title=title)


if __name__ == "__main__":
    for n in sys.argv[1:]:
        if n in LAYERS:
            match_layers(LAYERS[n][0], LAYERS[n][1], n, room=dict(wet=-17))
            continue
        f = LIBS[n]['f'](LIBS[n].get('probe', next(k for k in range(55, 75) if LIBS[n]['f'](k, LIBS[n]['vel'][-1][0]).exists())), LIBS[n]['vel'][-1][0])
        k = next(k for k in range(55, 75) if LIBS[n]['f'](k, LIBS[n]['vel'][-1][0]) == f)
        x = mono(load(str(f), dur=2)); s = np.abs(np.fft.rfft(x[4000:4000 + R] * np.hanning(R)))
        e = [sum(s[int(hz(k + o) * h) - 4:int(hz(k + o) * h) + 5].max() / h ** .5 for h in (1, 2, 3)) for o in (-12, 0, 12)]
        print(n, f.name, 'octave check (down, as named, up):', [round(float(v / max(e)), 2) for v in e], flush=True)
        tune_tone(n, room=dict(wet=-17))
