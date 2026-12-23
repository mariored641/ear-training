"""Electro-mechanical and analog instruments, modelled from their physics. Nothing here comes from a recording.

    python recorded/synths.py 0:4 0:18 0:89 ...        build packs into .work/next
    python recorded/synths.py fit-ep                   re-tune the electric piano's voicing against band/time yardsticks
"""
from __future__ import annotations

import json
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from recorded.lib import *  # noqa: E402,F403
from recorded.melodic import Inst, fundamental_tail, spans, pad_loop  # noqa: E402

VOICE = Path(__file__).parent / 'voicing.json'

# ── tine electric piano ─────────────────────────────────────────────────────
# A felt-tipped hammer strikes a steel tine that is coupled to a tuned bar. The tine swings in front of a small magnetic
# pickup: the flux is a bell-shaped function of its position, the output is the flux's rate of change. Small swings give a
# nearly pure tone, big swings run over the top of the bell: that is the bark.
EP = dict(swing=1.15, swing_key=-.020, force=1.35, offset=.42, width=1.0, tine2=.16, tine2_vel=1.6, tine2_t=.22, tine3=.05, thump=.05,
          t_long=5.2, t_key=-.030, t_short=.9, short=.45, beat=.35, tone=4300., drive=2.0, low=2.0, mid=0.0, high=-2.0)


def tine_piano(key, vel, secs=3.6, p=EP, seed=0):
    rng = np.random.default_rng(1000 * key + int(vel) + seed)
    f, n = hz(key), int(secs * R)
    t = np.arange(n) / R
    o = 2 if key > 70 else 1                                    # oversample low notes less: they have room above
    v = vel / 127
    A = p['swing'] * v ** p['force'] * np.exp(p['swing_key'] * (key - 60))
    tl = p['t_long'] * np.exp(p['t_key'] * (key - 60))
    ts = p['t_short'] * np.exp(.6 * p['t_key'] * (key - 60))
    s = p['short']
    det = p['beat'] * rng.uniform(.7, 1.3)                       # tone bar and tine are never perfectly in tune
    ph = 2 * np.pi * f * t
    x = (1 - s) * np.exp(-t / tl) * np.sin(ph) + s * np.exp(-t / ts) * np.sin(ph + 2 * np.pi * det * t)
    # tine overtones: a clamped bar with a tuning spring on it
    for ratio, amp, tau in ((7.11 - .004 * (key - 60), p['tine2'], p['tine2_t']), (20.2, p['tine3'], p['tine2_t'] * .3)):
        fr = f * ratio
        if fr < 14000:
            x = x + amp * v ** p['tine2_vel'] / max(A, .05) * A * np.exp(-t / (tau * (400 / max(fr, 400)) ** .35)) * np.sin(2 * np.pi * fr * t + rng.uniform(0, 6.28))
    x = x * np.clip(t / .0007, 0, 1)
    pos = A * x + p['offset']
    flux = 1 / (1 + (pos / p['width']) ** 2)
    y = np.gradient(flux) * R / (2 * np.pi * f)
    knock = eq(rng.normal(size=n), ('hp', 90), ('lp', 900)) * np.exp(-t / .012)
    y = y + p['thump'] * v ** 1.4 * knock
    y = eq(y, ('hp', 45), ('low', 220, p['low']), ('bell', 1100, .8, p['mid']), ('lp', p['tone'] * (.65 + .5 * v), 2), ('high', 3000, p['high']))
    pk = np.abs(y).max() + 1e-9
    y = np.tanh(y / pk * lin(p['drive']) * (.35 + .65 * v) + .12) - np.tanh(.12)
    return eq(y, ('hp', 30))


BANDS = [(60, 180), (180, 400), (400, 900), (900, 1800), (1800, 3600), (3600, 8000)]
WINDOWS = [(0, .03), (.03, .12), (.12, .5), (.5, 1.4)]


def fingerprint(x):
    """Energy per band and time window, relative to the loudest cell: broad strokes only."""
    y = mono(x)
    out = []
    for a, b in WINDOWS:
        s = y[int(a * R):int(b * R)]
        S = np.abs(np.fft.rfft(s * np.hanning(len(s)), 1 << 16)) ** 2 / len(s)
        fr = np.fft.rfftfreq(1 << 16, 1 / R)
        out.append([10 * np.log10(S[(fr >= lo) & (fr < hi)].sum() + 1e-14) for lo, hi in BANDS])
    m = np.array(out)
    return np.maximum(m - m.max(), -60)


GRID = [(k, v) for k in (41, 50, 59, 67, 76) for v in (45, 80, 115)]


def _cost(a):
    vec, names, goal = a
    p = {**EP, **dict(zip(names, vec))}
    e = [np.abs(fingerprint(tine_piano(k, v, 1.5, p)) - g) for (k, v), g in zip(GRID, goal)]
    w = np.array([1.2, 1.2, 1, .7])[:, None]
    return float(np.mean([(np.minimum(d, 25) * w).mean() for d in e]))


def fit_ep(ref):
    """Search the voicing whose band/time fingerprint is closest to a good electric piano's."""
    from recorded.play import render_many, notes
    xs = render_many([(ref, '0:4', notes([(k, 0, 1.6, v)], dry=True, tail=.2)) for k, v in GRID])
    goal = [fingerprint(x[onset(x, .03):]) for x in xs]
    names = ['swing', 'swing_key', 'force', 'offset', 'tine2', 'tine2_vel', 'tine2_t', 'tine3', 'thump', 't_long', 't_key', 't_short', 'short', 'tone', 'drive', 'low', 'mid', 'high']
    lo = np.array([.3, -.05, .7, .1, .01, .5, .05, 0, 0, 1.2, -.06, .2, .1, 1500, -4, -4, -8, -10])
    hi = np.array([2.6, .01, 2.2, .9, .6, 3, .8, .3, .4, 12, 0, 2.5, .8, 9000, 9, 8, 6, 6])
    rng = np.random.default_rng(4)
    best = np.array([EP[n] for n in names])
    with ProcessPoolExecutor(10) as ex:
        score = _cost((best, names, goal))
        print('start', round(score, 2), flush=True)
        sig, pop = .28 * (hi - lo), 40
        t0 = time.time()
        for it in range(60):
            c = np.clip(best + rng.normal(size=(pop, len(names))) * sig * (rng.random((pop, len(names))) < .5), lo, hi)
            r = list(ex.map(_cost, [(v, names, goal) for v in c], chunksize=2))
            order = np.argsort(r)[:8]
            if r[order[0]] < score:
                score = r[order[0]]; best = .6 * c[order[0]] + .4 * c[order].mean(0)
                s2 = _cost((best, names, goal))
                if s2 > score:
                    best = c[order[0]]
                else:
                    score = s2
            sig *= .945
            if time.time() - t0 > 170:
                break
    d = json.loads(VOICE.read_text()) if VOICE.exists() else {}
    d['ep'] = {n: round(float(v), 4) for n, v in zip(names, best)}
    VOICE.write_text(json.dumps(d, indent=1))
    print('end', round(score, 2), d['ep'])


def _ep_job(a):
    key, vel, secs, p = a
    return tine_piano(key, vel, secs, p)


def electric_piano(p=None):
    p = p or {**EP, **(json.loads(VOICE.read_text()).get('ep', {}) if VOICE.exists() else {})}
    from recorded.drums import room_ir
    I = Inst(4, 'Tine Piano', quality=4.0, rate=32000)
    roots = [29, 34, 39, 43, 47, 51, 55, 59, 63, 67, 71, 75, 80, 86, 93]
    layers = [(40, 0, 52), (66, 53, 78), (92, 79, 102), (118, 103, 127)]
    jobs = [(k, v, 3.7 if k < 70 else 2.8, p) for k in roots for v, _, _ in layers]
    with ProcessPoolExecutor(8) as ex:
        xs = list(ex.map(_ep_job, jobs, chunksize=2))
    ir = room_ir(rt=.45, bright=.4, pre=7, size=.9, seed=41)
    air, later = Reel('epair', quality=2.4, channels=2, gap=.02), []
    sp = spans(roots)
    for (k, v, d, _), x in zip(jobs, xs):
        i = [l[0] for l in layers].index(v)
        head = eq(x[:int(.45 * R)], ('hp', 220))
        amb = np.stack([signal.fftconvolve(head, ir[:, c])[:len(head)] for c in (0, 1)], 1)
        amb = cut(amb * lin(-15) * rms(head) / (rms(amb) + 1e-12), 0, .45, fade=.22, lead=0)
        pk = np.abs(x).max()
        x, amb = x / pk, amb / pk
        g = -19 - loud(x)
        if g > -.3:
            q = limit(x, -(g + .6), look=1, rel=60); m = np.abs(q).max(); x = q / m; g = -19 - loud(x)
        y, loop, slope = fundamental_tail(soxr.resample(x, R, 32000, 'VHQ'), k, d - .2, 32000, harmonics=8)
        I.n += 1
        kw = dict(key=sp[k], vel=(layers[i][1], layers[i][2]), release=.42, reverb=.10, attack=.0006, cutoff_hz=15000, vel_to_cutoff_cents=-1500)
        I.p.zones.append(Zone(Sample(f'ep{k}_{i}', y, 32000, k, loop=loop), gain_db=min(g, 0), hold=d - .2, decay=100 / max(slope, 2), sustain_db=-100, **kw))
        kw.pop('key')
        later.append((air.add(amb), sp[k], dict(gain_db=min(g, 0), one_shot=False, scale_tuning=100, tune_cents=(60 - k) * 100, **kw)))
    for h, keys, kw in later:                                    # a reel can only be mapped once it is complete
        I.p.zones += air.zones(h, keys, **kw)
    return I


# ── tonewheel organ with rotary speaker ─────────────────────────────────────
PIPES = [.5, 1.5, 1, 2, 3, 4, 5, 6, 8]


def tonewheel(key, bars, secs, loop_s, rng, chorus=True):
    """Nine drawbars of a tonewheel generator, every partial snapped to the loop grid so the sustain repeats perfectly."""
    n = int(secs * R)
    t = np.arange(n) / R
    grid = 1 / loop_s
    x = np.zeros(n)
    for pipe, bar in zip(PIPES, bars):
        if not bar:
            continue
        f = hz(key) * pipe
        while f > 5950:                                              # the generator folds back above its top wheel
            f /= 2
        f = round(f / grid) * grid
        a = 10 ** ((bar - 8) * 3 / 20) * rng.uniform(.85, 1.12)
        start = rng.uniform(0, .005)                                 # nine contacts never close together: the key click
        on = np.clip((t - start) / .0006, 0, 1)
        ph = rng.uniform(0, 2 * np.pi)
        x += a * on * np.sin(2 * np.pi * f * t + ph)
        for leak, g in ((2 ** (1 / 12), -44), (2 ** (-1 / 12), -46), (2, -42)):    # neighbours bleed into the pickup
            x += a * on * lin(g) * np.sin(2 * np.pi * round(f * leak / grid) * grid * t + ph * 1.7)
    click = eq(rng.normal(size=n), ('hp', 1200), ('lp', 6000)) * np.exp(-t / .0035)
    x += .35 * click * rms(x[int(.1 * R):int(.3 * R)]) / (rms(click[:300]) + 1e-9)
    if chorus:                                                       # scanner vibrato mixed with the dry signal (C3)
        rate = round(6.8 / grid) * grid
        d = (.55 + .5 * np.sin(2 * np.pi * rate * t)) * .001 * R
        x = .6 * x + .6 * np.interp(np.arange(n) - d, np.arange(n), x)
    return x


def rotary(x, loop_s, fast=True, drive=6.0, seed=3):
    """Two-way rotating speaker: horn and drum turn at different speeds, each seen by a stereo pair of microphones.
    Doppler from the moving mouth, level and colour from its direction, and the cabinet's own reflections."""
    n = len(x)
    t = np.arange(n) / R
    grid = 1 / loop_s
    y = soxr.resample(x / np.abs(x).max(), R, 4 * R, 'VHQ')
    y = np.tanh(y * lin(drive) + .18) - np.tanh(.18)
    y = soxr.resample(y, 4 * R, R, 'VHQ')[:n]
    lo = eq(y, ('lp', 800, 4), ('hp', 45)); hi = eq(y, ('hp', 800, 4), ('lp', 6200, 2), ('bell', 2300, 1.0, 3.5))
    fh, fd = (6.67, 5.83) if fast else (.83, .69)
    fh, fd = round(fh / grid) * grid or grid, round(fd / grid) * grid or grid
    out = np.zeros((n, 2))
    idx = np.arange(n)
    for c, ang in enumerate((-.95, .95)):
        th = 2 * np.pi * fh * t + ang
        for refl, delay, g in ((0, 0, 1.0), (2.1, .0021, .42), (4.0, .0043, .28)):
            d = (.00055 * np.cos(th + refl) + .001 + delay) * R
            s = np.interp(idx - d, idx, hi)
            facing = .5 + .5 * np.cos(th + refl)
            dull = np.interp(idx - d, idx, eq(hi, ('lp', 2200, 1)))
            out[:, c] += g * ((.34 + .66 * facing) * (facing * s + (1 - facing) * dull))
        td = -2 * np.pi * fd * t + ang                                    # the drum turns the other way
        out[:, c] += np.interp(idx - (.00022 * np.cos(td) + .001) * R, idx, lo) * (.80 + .20 * np.cos(td)) * 1.25
    return out


def organ(program, name, bars, drive, fast=True, chorus=True, tone=(), target=-20):
    I = Inst(program, name, quality=3.6)
    loop_s = 2.4
    roots = [28, 33, 38, 43, 48, 52, 56, 60, 64, 68, 72, 77, 82, 88, 94]
    sp = spans(roots)
    from recorded.drums import room_ir
    ir = room_ir(rt=.55, bright=.45, pre=9, size=1.1, seed=19)
    for k in roots:
        rng = np.random.default_rng(700 + k)
        x = tonewheel(k, bars, .5 + loop_s + .4, loop_s, rng, chorus)
        x = rotary(x, loop_s, fast, drive)
        x = eq(x, ('hp', 50), *tone)
        x = x + np.stack([signal.fftconvolve(eq(x[:, c], ('hp', 180)), ir[:, c])[:len(x)] for c in (0, 1)], 1) * lin(-15)
        x = x[80:]
        a = int(.9 * R) if False else int(.48 * R)
        b = a + int(round(loop_s * R))
        x = x[:b + int(.03 * R)]
        x[:40] *= np.linspace(0, 1, 40)[:, None]
        x /= np.abs(x).max()
        g = target - loud(x, 1.0)
        for c, pan in ((0, -.85), (1, .85)):
            I.n += 1
            I.p.zones.append(Zone(Sample(f'org{k}_{c}', x[:, c], R, k, loop=(a, b)), key=sp[k], gain_db=min(g, 0), pan=pan, attack=.001, release=.16, reverb=.12, vel_att_cb=420))
    return I


# ── analog pads ─────────────────────────────────────────────────────────────

def saws(f, t, rng, voices, spread, pulse=0.0):
    """Band-limited saws (or pulses) from drifting oscillators."""
    out = np.zeros(len(t))
    for i in range(voices):
        c = spread * (2 * (i + .5) / voices - 1) + rng.normal() * spread * .12
        drift = 1.6 * np.sin(2 * np.pi * rng.uniform(.07, .25) * t + rng.uniform(0, 6.28))
        fr = f * 2 ** ((c + drift) / 1200)
        ph = (np.cumsum(fr) / R + rng.random()) % 1.0
        dt = fr / R
        def blep(p):
            y = np.zeros_like(p)
            a = p < dt; q = p[a] / dt[a]; y[a] = q + q - q * q - 1
            b = p > 1 - dt; q = (p[b] - 1) / dt[b]; y[b] = q * q + q + q + 1
            return y
        s = 2 * ph - 1 - blep(ph)
        if pulse:
            w = .5 + pulse * np.sin(2 * np.pi * rng.uniform(.25, .6) * t + rng.uniform(0, 6.28))
            p2 = (ph + w) % 1.0
            s = s - (2 * p2 - 1 - blep(p2))
        out += s
    return out / np.sqrt(voices)


def analog_pad(key, secs, seed, recipe):
    rng = np.random.default_rng(seed * 1000 + key)
    t = np.arange(int(secs * R)) / R
    f = hz(key)
    sides = []
    for ch in (0, 1):
        x = saws(f, t, rng, recipe['voices'], recipe['spread'], recipe.get('pulse', 0))
        if recipe.get('oct'):
            x += recipe['oct'] * saws(2 * f, t, rng, max(2, recipe['voices'] // 2), recipe['spread'] * .8)
        if recipe.get('sub'):
            x += recipe['sub'] * np.sin(2 * np.pi * f * t + rng.random()) * 1.4
        fc = recipe['cut'] * (f / 262) ** recipe.get('track', .45)
        x = eq(x, ('lp', min(fc, 15000), 2), ('lp', min(fc * 1.35, 16000), 2), ('hp', max(40, .55 * f), 2))
        sides.append(x)
    x = np.stack(sides, 1)
    # three-phase bucket-brigade ensemble
    m = mono(x); idx = np.arange(len(t)); wet = np.zeros_like(x)
    for i in range(3):
        for c in (0, 1):
            d = (6.5 + 1.6 * np.sin(2 * np.pi * .55 * t + 2 * np.pi * (i / 3 + c * .17)) + .22 * np.sin(2 * np.pi * 5.6 * t + 2 * np.pi * (i / 3 + c * .25))) * .001 * R
            wet[:, c] += np.interp(idx - d, idx, m) / 3 ** .5
    x = x * recipe.get('dry', .6) + eq(wet, ('lp', 7500, 1)) * recipe.get('ens', .8)
    return eq(np.tanh(x * .5) * 2, *recipe.get('tone', ()))


def pad(program, name, recipe, attack, release, seed, target=-17.5, send=.2, fenv=None, rate_=32000):
    from recorded.drums import room_ir
    I = Inst(program, name, quality=3.0)
    ir = room_ir(rt=2.2, bright=.4, pre=20, size=2.0, seed=88)
    roots = list(range(31, 100, 5))
    sp = spans(roots)
    for k in roots:
        x = analog_pad(k, 5.4, seed, recipe)
        x = x + np.stack([signal.fftconvolve(eq(x[:, c], ('hp', 180)), ir[:, c])[:len(x)] for c in (0, 1)], 1) * lin(recipe.get('hall', -13))
        x = x[int(.8 * R):]
        x, loop, _ = pad_loop(x, 1.0, 2.9, xfade=.85)
        x /= np.abs(x).max()
        g = target - loud(x, 1.5)
        rate = rate_ if k < 84 else 32000
        for c, pan in ((0, -1), (1, 1)):
            y = x[:, c] if rate == R else soxr.resample(x[:, c], R, rate, 'VHQ')
            lp = loop if rate == R else tuple(int(round(v * rate / R)) for v in loop)
            I.n += 1
            I.p.zones.append(Zone(Sample(f'pad{k}_{c}', y, rate, k, loop=lp), key=sp[k], gain_db=min(g, 0), pan=pan, attack=attack, release=release, reverb=send,
                                  cutoff_hz=recipe.get('open', 9000), vel_to_cutoff_cents=-3000, **(fenv or {})))
    return I


BUILD = {
    '0:4': electric_piano,
    '0:16': lambda: organ(16, 'Drawbar Organ', [8, 8, 8, 0, 0, 0, 0, 0, 3], 1.0, fast=False),
    '0:18': lambda: organ(18, 'Rock Organ', [8, 8, 8, 6, 0, 4, 0, 0, 4], 8.0, tone=(('bell', 250, .8, 1.5), ('bell', 2800, .9, -2.0), ('high', 5000, -3.0))),
    '0:89': lambda: pad(89, 'Warm Pad', dict(voices=5, spread=9, sub=.5, cut=1500, track=.5, ens=.9, dry=.55, tone=(('bell', 320, .8, -2.0), ('high', 5000, 2.0))), .28, 1.8, 9, rate_=22050),
    '0:50': lambda: pad(50, 'String Machine', dict(voices=4, spread=7, oct=.45, pulse=.12, cut=4200, track=.35, ens=1.0, dry=.35, tone=(('hp', 120), ('bell', 1800, .9, -1.5), ('high', 5500, 1.5))), .12, 1.1, 5),
}

if __name__ == '__main__':
    for key in sys.argv[1:]:
        t0 = time.time()
        if key == 'fit-ep':
            import os
            fit_ep(os.environ['CSF_REPO_ROOT'] + '/public/soundfonts/packs-v1/000-004.sf3')
        else:
            BUILD[key]().write()
        print(f'  {time.time() - t0:.0f} s')
