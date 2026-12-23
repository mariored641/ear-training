"""Drum kits from CC0 multi-microphone recordings.

    python recorded/drums.py 128:32 [128:0 ...]      -> .work/next/128-032.sf3 (validated, sizes printed)

How a kit is made
  1. Every articulation is mixed from its microphones like a studio session (close + overhead + room, polarity and
     arrival times aligned), then processed per kit.
  2. Takes are chosen by their *natural* loudness: velocity v plays a take that really was played about that hard.
     Level itself comes from the synth ((v/127)^2), so the takes are normalised.
  3. Neighbouring velocities use different takes. The app humanises velocity, so repeated hits do not repeat.
  4. Cymbals: many short attacks share a few long tails (cross-faded inside the wash), which is where the size is.
"""
from __future__ import annotations

import functools
import hashlib
import json
import re
import sys
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from recorded.lib import *  # noqa: E402,F403

CACHE = ROOT / '.cache' / 'drums'
OUT = ROOT / '.work' / 'next'

# ── takes ───────────────────────────────────────────────────────────────────


def files(pattern):
    """All takes of an articulation, as {take id: path}. The id is the part after the articulation name."""
    d, name = pattern.rsplit('/', 1)
    rx = re.compile('^' + name.replace('*', r'(.*)') + r'\.(flac|wav)$')
    out = {}
    for p in sorted((SRC / d).iterdir()):
        m = rx.match(p.name)
        if m:
            out[m.group(1)] = p
    if not out:
        raise FileNotFoundError(pattern)
    return out


def _measure(path):
    x = load(path)
    o = onset(x)
    return loud(x[o:], .08), len(x) / R


def survey(pattern):
    """[(loudness, take id)] sorted, measured once and cached."""
    fs = files(pattern)
    h = hashlib.sha1((pattern + ''.join(fs)).encode()).hexdigest()[:16]
    f = CACHE / f'survey-{h}.json'
    if not f.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        with ProcessPoolExecutor(8) as ex:
            r = list(ex.map(_measure, map(str, fs.values()), chunksize=4))
        f.write_text(json.dumps(sorted([v[0], k] for k, v in zip(fs, r))))
    return [tuple(v) for v in json.loads(f.read_text())]


def shift(x, ms):
    """Move a microphone earlier (negative ms) or later."""
    n = int(round(ms * R / 1000))
    if n == 0:
        return x
    if n < 0:
        return x[-n:]
    return np.concatenate([np.zeros((n,) + x.shape[1:]), x])


def mix_take(mics, take, dur, fade, post):
    """One finished hit: mix the microphones, find the attack, cut, process. mics: [(pattern, dB, polarity, ms, pan, eq)]."""
    parts = []
    for pattern, gain, pol, ms, pan, bandlist in mics:
        x = load(str(SRC / pattern.replace('*', take)) + '.flac' if (SRC / (pattern.replace('*', take) + '.flac')).exists()
                 else str(SRC / pattern.replace('*', take)) + '.wav')
        if bandlist:
            x = eq(x, *bandlist)
        x = stereo(x, pan) if x.ndim == 1 else x
        parts.append((shift(x, ms) * pol, gain))
    x = mix(*parts)
    o = onset(x, .05)
    x = cut(x, o, dur + .35, fade=.01)
    for fn, kw in post:
        x = FX[fn](x, **kw)
    return cut(x, 0, dur, fade=fade, lead=0)


@functools.lru_cache
def room_ir(rt=.5, bright=.5, pre=8.0, size=1.0, seed=7):
    """Our own live room: discrete early reflections, then a dense tail whose highs die first."""
    rng = np.random.default_rng(seed)
    n = int((rt * 1.3 + .05) * R)
    t = np.arange(n) / R
    out = np.zeros((n, 2))
    edges = [90, 250, 700, 1800, 4500, 14000]
    for i, (a, b) in enumerate(zip(edges[:-1], edges[1:])):
        r = rt * [1.05, 1.0, .92, .72 + .2 * bright, .38 + .35 * bright][i]
        g = [.55, .9, 1.0, .75 + .25 * bright, .35 + .45 * bright][i]
        w = rng.normal(size=(n, 2))
        w = signal.sosfilt(signal.butter(2, [a, b], 'bandpass', fs=R, output='sos'), w, axis=0)
        w /= rms(w)
        out += w * (g * 10 ** (-3 * t / r))[:, None]
    out *= np.clip((t * 1000) / (12 * size), 0, 1)[:, None] ** .7          # density builds up
    for k in range(14):
        d = pre * .4 + 26 * size * rng.random() ** 1.4
        i = int(d * R / 1000)
        pan = rng.uniform(-.9, .9)
        out[i] += stereo(np.array([1.0]), pan)[0] * 7.0 * 10 ** (-d / 38) * rng.choice([-1, 1])
    out = np.concatenate([np.zeros((int(pre * R / 1000), 2)), out])
    return out / np.sqrt((out ** 2).sum(axis=0)).mean()


def fx_room(x, wet=-14.0, lowcut=180, **kw):
    ir = room_ir(**kw)
    y = np.stack([signal.fftconvolve(eq(x[:, c], ('hp', lowcut)), ir[:, c])[:len(x)] for c in (0, 1)], 1)
    return x + y * lin(wet)


def fx_gate(x, hold=.12, fall=.25, floor=-60):
    """Smooth shortening: after `hold` s fall to `floor` dB within `fall` s."""
    t = np.arange(len(x)) / R
    g = np.interp(t, [0, hold, hold + fall], [0, 0, floor])
    return x * (10 ** (g / 20))[:, None]


def fx_beater(x, level=-14.0, tone=3100):
    """The knock of a wooden beater, synthesised, under a kick that was played with felt. Slightly different for every take."""
    m = np.abs(x).max(1)
    peak = m.max()
    at = int(np.argmax(m > .12 * peak))
    rng = np.random.default_rng(int(1e6 * rms(x)) % 99991)
    t = np.arange(int(.03 * R)) / R
    f = tone * rng.uniform(.94, 1.06)
    knock = np.sin(2 * np.pi * f * t) * np.exp(-t / .0032) + .7 * np.sin(2 * np.pi * f * 1.47 * t + .8) * np.exp(-t / .0022) + .5 * np.sin(2 * np.pi * f * .56 * t) * np.exp(-t / .005)
    skin = eq(rng.standard_normal(len(t)), ('hp', 1500), ('lp', 7500)) * np.exp(-t / .0045)
    c = knock / np.abs(knock).max() + .8 * skin / np.abs(skin).max()
    c *= np.minimum(1, t / .0004) * peak * lin(level) / np.abs(c).max()
    y = x.copy()
    n = min(len(c), len(y) - at)
    y[at:at + n] += c[:n, None]
    return y


def fx_knock(x, level=0.0):
    """The clear "tock" of our own synthesised cross-stick (edition of 2026-12-20, the one the owner preferred), slightly
    different for every take, on top of the recorded stick."""
    from generator.instruments.drumkits import synth_sidestick_v2
    m = np.abs(x).max(1)
    at = max(0, int(np.argmax(m > .12 * m.max())) - 12)
    seed = int(1e6 * rms(x)) % 9973
    s = synth_sidestick_v2(sr=R, base_hz=510.0 * (1 + .012 * ((seed % 7) - 3) / 3), bright_db=2.8, room_mix=.05, seed=seed)
    s = s[max(0, int(np.argmax(np.abs(s) > .1 * np.abs(s).max())) - 12):]
    n = min(len(s), len(x) - at)
    y = x.copy()
    y[at:at + n] += (s[:n] / np.abs(s).max() * m.max() * lin(level))[:, None]
    return y


FX = {
    'beater': fx_beater, 'knock': fx_knock,
    'eq': lambda x, bands: eq(x, *bands),
    'comp': comp, 'transient': transient, 'sat': sat,
    'limit': lambda x, over: limit(x / np.abs(x).max(), -over) * np.abs(x).max(),       # shave `over` dB off the peak
    'width': lambda x, amount: width(x, amount),
    'mono_below': lambda x, f=150: mono_below(x, f),
    'room': fx_room, 'gate': fx_gate,
    'norm': lambda x: x / (np.abs(x).max() + 1e-9),
}


@functools.lru_cache
def _pool():
    return ProcessPoolExecutor(8)          # one pool for the whole run: starting Python eight times is the slow part


def _job(a):
    return mix_take(*a)


def render_takes(mics, takes, dur, fade, post):
    """Finished hits for a list of take ids (cached by recipe)."""
    CACHE.mkdir(parents=True, exist_ok=True)
    src = hashlib.sha1((Path(__file__).read_text(encoding='utf8').split('# ── kits')[0]
                        + (Path(__file__).parent / 'lib.py').read_text(encoding='utf8')).encode()).hexdigest()
    names = [CACHE / (hashlib.sha1(json.dumps([src, mics, t, dur, fade, post], default=str).encode()).hexdigest() + '.npy') for t in takes]
    miss = [i for i, f in enumerate(names) if not f.exists()]
    if miss:
        ex = _pool()
        if True:
            for i, x in zip(miss, ex.map(_job, [(mics, takes[i], dur, fade, post) for i in miss])):
                np.save(names[i], x.astype(np.float32))
    return [np.load(f).astype(np.float64) for f in names]


# ── choosing takes by velocity ──────────────────────────────────────────────

def choose(pattern, layers, top=127, hot=0.0):
    """layers: [(v_lo, v_hi, number of takes)]. Returns [(v_lo, v_hi, [take ids])].

    The natural loudness wanted at velocity v is loudest + 40*log10(v/top) + hot. Each layer takes the recordings
    closest to its own centre. `hot` > 0 plays harder takes at the same velocity (rock).
    """
    s = survey(pattern)
    peak = np.mean([v for v, _ in s[-max(2, len(s) // 12):]])
    out, used = [], {}
    for lo, hi, n in layers:
        c = max(lo, (lo + hi) / 2)
        want = min(peak, peak + 40 * np.log10(c / top) + hot)
        ranked = sorted(s, key=lambda t: abs(t[0] - want) + 1.5 * used.get(t[1], 0))[:n]
        for t in ranked:
            used[t[1]] = used.get(t[1], 0) + 1
        out.append((lo, hi, [t[1] for t in ranked]))
    return out


class Kit:
    """Collects zones. `level` is the loudness of a piece at velocity 100 through the app's synth (80 ms, K-weighted),
    the scale of the balance the styles were mixed with. Peaks that would need more than full scale are limited."""

    # dB between a zone's own loudness and what the synth plays at velocity 100, CC7 108, less the library's 3.5 dB headroom
    # (see build.py). Working below full scale is what lets sticks and hands keep their real transients.
    SYNTH = 3.45 - 3.5

    def __init__(self, bank, program, name, quality=4.0, gain_db=0.0):
        self.patch = Patch(bank, program, name, [], quality=quality, gain_db=gain_db)
        self.log = []

    def add_raw(self, tag, keys, hits, layers, level, step=3, quality=None, channels=2, excl=0, win=.08, width_=1.0, **zone):
        """Ready-made hits: hits = [array, ...], layers = [(v_lo, v_hi, [indices])]."""
        keys = keys if isinstance(keys, dict) else {k: {} for k in keys}
        level += self.SYNTH
        top_gain = max([k.get('gain', 0) for k in keys.values()] + [0])
        hits = [self._fit(x, level + top_gain, win) for x in hits]
        reel = Reel(tag, quality or self.patch.quality, channels=channels)
        ids = [reel.add(x if channels == 2 else mono(x)) for x in hits]
        L = [loud(x if channels == 2 else mono(x) * 2 ** -.5, win) for x in hits]
        for lo, hi, idx in layers:
            for take, vel in stripes(lo, hi, len(idx), step):
                i = idx[take]
                for key, k in keys.items():
                    self.patch.zones += reel.zones(ids[i], key, vel=(vel[0] if vel[0] > 1 else 0, vel[1]), gain_db=min(0.0, level + k.get('gain', 0) - L[i]),
                                                   tune_cents=k.get('tune', 0), excl=k.get('excl', excl), width=width_, **zone)
        self.log.append((tag, len(hits), 0))
        return self

    def add(self, tag, keys, mics, layers, dur, level, fade=.06, post=(), hot=0.0, step=3, quality=None, excl=0,
            reverb=0.0, width_=1.0, pan=0.0, tail=None, survey_on=None, channels=2, rate=R, win=.08, top=127, one_shot=True, release=.1):
        """keys: {key: dict(tune=cents, gain=dB, hot=..)} or a list. tail: dict(at, dur, takes=[...per layer...], quality)."""
        keys = keys if isinstance(keys, dict) else {k: {} for k in keys}
        plan = choose(survey_on or mics[0][0], layers, top, hot)
        ids = list(dict.fromkeys(t for _, _, ts in plan for t in ts))
        post = list(post)
        body = render_takes(mics, ids, tail['at'] + tail['x'] if tail else dur, fade if not tail else tail['x'], post)
        level = level + self.SYNTH
        top_gain = max([k.get('gain', 0) for k in keys.values()] + [0])
        body = [self._fit(x, level + top_gain, win) for x in body]
        L = {t: loud(x if channels == 2 else mono(x) * 2 ** -.5, win) for t, x in zip(ids, body)}
        reel = Reel(tag, quality or self.patch.quality, rate, channels=channels)
        hit = {t: reel.add(x if channels == 2 else mono(x)) for t, x in zip(ids, body)}
        zones = []
        tails = {}
        if tail:
            tr = Reel(tag + 'T', tail.get('quality', 3.0), R, channels=2)
            i0, i1 = int(tail['at'] * R), int((tail['at'] + tail['x']) * R)
            for t in tail['takes'](plan):
                long = render_takes(mics, [t], dur, fade, post)[0]
                seg = long[i0:].copy()
                k = i1 - i0
                seg[:k] *= np.sin(np.linspace(0, np.pi / 2, k))[:, None]
                tails[t] = (tr.add(seg), rms(long[i0:i1]))
        for lo, hi, ts in plan:
            for take, vel in stripes(lo, hi, len(ts), step):
                t = ts[take]
                for key, k in keys.items():
                    g = min(0.0, level + k.get('gain', 0) - L[t])    # one peaky piece must not pull the whole kit down
                    v = (max(0, vel[0]) if vel[0] > 1 else 0, vel[1])
                    kw = dict(vel=v, gain_db=g, tune_cents=k.get('tune', 0), width=width_, excl=k.get('excl', excl), reverb=reverb, pan=pan if channels == 1 else 0.0,
                              one_shot=one_shot, release=release)
                    zones += reel.zones(hit[t], key, **kw)
                    if tail:
                        # same loudness as this attack at the splice
                        own = rms(body[ids.index(t)][i0 - 2000:i0])
                        best = min(tails, key=lambda q: abs(db(tails[q][1]) - db(own)))
                        idx, lvl = tails[best]
                        zones += tr.zones(idx, key, delay=tail['at'], **{**kw, 'gain_db': g + np.clip(db(own) - db(lvl), -9, 9)})
        self.patch.zones += zones
        self.log.append((tag, len(ids), len(zones)))
        return self

    def _fit(self, x, level, win):
        """Full scale, and loud enough for `level` without boosting: shave peaks (at most 7 dB) where needed."""
        x = x / (np.abs(x).max() + 1e-12)
        total = 0.0
        for _ in range(4):
            need = level - loud(x, win) + .1
            if need <= 0 or total >= 7:
                break
            step = min(need + .3, 7 - total)
            x = limit(x, -step, look=1.0, rel=45)
            x /= np.abs(x).max()
            total += step
        if total > 4:
            self.hot = max(getattr(self, 'hot', 0), total)
        return x

    def write(self):
        OUT.mkdir(parents=True, exist_ok=True)
        p = OUT / f'{self.patch.bank:03d}-{self.patch.program:03d}.sf3'
        info = write_sf3(self.patch, p)
        errs = validate_sf3(p)
        by = ' '.join(f'{t}:{n}' for t, n, _ in self.log)
        print(f'{p.name} {info["bytes"] / 1024:.0f} KB, {len(self.patch.zones)} zones, takes {by}' + (f'  ERRORS {errs[:4]}' if errs else ''), flush=True)
        return p


def loudest(n):
    """Tail takes: the first take of the n loudest layers."""
    return lambda plan: list(dict.fromkeys(ts[0] for _, _, ts in plan))[-n:]


# ── kits ────────────────────────────────────────────────────────────────────

J, RK, B = 'jazzkit/Samples/', 'rockkit/Samples/', 'brushkit/Samples/'
AIR = ('high', 9500, 2.0)


AMBIENCE = [0.0]                              # extra dB on the front and room pairs, see rock()


def jazz_mics(piece, art, close=None, close_db=-8.0, oh=0.0, mid=-9.0, room=-11.0, close_eq=(), oh_eq=(('hp', 45),), pan=0.0):
    """Boston studio kit: stereo overheads, a stereo pair in front, a stereo room pair, plus kick and snare close mics."""
    mid, room = mid + .6 * AMBIENCE[0], room + AMBIENCE[0]
    m = [(f'{J}oh/{piece}/oh_{piece}_{art}*', oh, 1, -1.9, 0.0, oh_eq),
         (f'{J}mid/{piece}/mid_{piece}_{art}*', mid, 1, -1.9, 0.0, (('hp', 60),)),
         (f'{J}room/{piece}/room_{piece}_{art}*', room, 1, -1.9, 0.0, (('hp', 90),))]
    if close:
        m.append((f'{J}{close}/{piece}/{close}_{piece}_{art}*', close_db, -1 if close == 'kickmic' else 1, 0.0, pan, close_eq))
    return m


def rock_mics(folder, name, a, a_db=0.0, oh=0.0, b=None, b_db=-8.0, b_pol=-1, a_eq=(), oh_eq=(('hp', 40),), b_eq=(('hp', 120),), pan=0.0, oh_ms=-2.6):
    """Big rock kit: a close mic, an optional second one (snare bottom, kick from the snare side) and stereo overheads."""
    m = [(f'{RK}{folder}/{a}/{name}*', a_db, 1, 0.0, pan, a_eq), (f'{RK}{folder}/oh/{name}*', oh, 1, oh_ms, 0.0, oh_eq)]
    if b:
        m.append((f'{RK}{folder}/{b}/{name}*', b_db, b_pol, 0.0, pan, b_eq))
    return m


def brush_mics(folder, name, dry=0.0, wet=-9.0, pan=0.0, suffix='', dry_eq=(('hp', 60),)):
    m = [(f'{B}{folder}/{name}*{suffix}', dry, 1, 0.0, pan, dry_eq)]
    if wet is not None:
        m.append((f'{B}wet/{folder}/{name}*{suffix}', wet, 1, 0.0, 0.0, (('hp', 90),)))
    return m


CYM = [('eq', {'bands': [('hp', 220), ('bell', 480, 1.0, -2.0), AIR]})]
HAT = [('eq', {'bands': [('hp', 330), ('bell', 900, 1.0, -2.0), AIR]}), ('width', {'amount': .8})]


BHAT = HAT + [('room', dict(wet=-15, rt=.4, bright=.6, seed=9, lowcut=400))]


def jazz_kick(k, level=-16.5):
    k.add('kick', {36: {}, 35: {'tune': -40, 'gain': -.5}, 33: {'gain': -2.0, 'tune': 30}},
          jazz_mics('kick', 'snoff_', 'kickmic', close_db=-13, oh=0, mid=-7, room=-13, close_eq=(('bell', 62, .9, 2), ('bell', 300, 1, -4), ('high', 3000, 9))),
          [(1, 45, 2), (46, 80, 3), (81, 127, 4)], .62, level, fade=.25, hot=4,
          post=[('eq', {'bands': [('hp', 34), ('bell', 74, 1.0, 2.5), ('bell', 175, 1.0, -3.0), ('bell', 340, .9, -4.0), ('bell', 3200, .8, 5.0)]}),
                ('comp', dict(thr=-30, ratio=2.2, att=12, rel=120)), ('mono_below', {'f': 160})])


def pop_kick(k, level=-15.0):
    """The Boston kick for pop, blues and country: beater up (it has to reach a phone speaker), boxiness out, tail tightened."""
    k.add('kick', {36: {}, 35: {'tune': -40, 'gain': -.5}, 33: {'gain': -2.0, 'tune': 30}},
          jazz_mics('kick', 'snoff_', 'kickmic', close_db=-8, oh=-2, mid=-8, room=-15, close_eq=(('bell', 62, .9, 2), ('bell', 300, 1, -5), ('high', 2500, 10))),
          [(1, 45, 2), (46, 80, 3), (81, 127, 4)], .5, level, fade=.2, hot=4,
          post=[('eq', {'bands': [('hp', 34), ('bell', 70, 1.0, 3.0), ('bell', 175, 1.0, -2.5), ('bell', 380, .9, -5.0), ('bell', 3300, .8, 3.0)]}), ('beater', dict(level=-12)),
                ('transient', dict(attack=1.5, sustain=-3)), ('comp', dict(thr=-28, ratio=2.4, att=14, rel=110)),
                ('gate', dict(hold=.12, fall=.3)), ('mono_below', {'f': 160})])


def jazz_xstick(k, level=-20.5):
    k.add('xs', [37], jazz_mics('snare', 'crossstick_', 'snaremic', close_db=-6, mid=-10, room=-10, close_eq=(('hp', 160),)),
          [(1, 45, 2), (46, 80, 3), (81, 127, 4)], .3, level, fade=.12, hot=3,
          post=[('eq', {'bands': [('hp', 170), ('bell', 1700, 1.2, 1.5), ('high', 7000, 1.5)]})])


def pop_xstick(k, level=-21.0, room=-17, hold=.010, fall=.075):
    """Cross-stick for ballads: the same Boston snare, turned into the short, clear "tock" of a ballad record. The shell's low
    ring goes, the knock of stick on rim comes forward, and a small bright room carries it."""
    k.add('xs', [37], jazz_mics('snare', 'crossstick_', 'snaremic', close_db=-3, mid=-12, room=-14, close_eq=(('hp', 220),)),
          [(1, 45, 2), (46, 80, 3), (81, 127, 4)], .34, level, fade=.14, hot=3,
          post=[('eq', {'bands': [('hp', 260), ('bell', 330, 1.0, -7.0), ('bell', 700, 1.2, -2.0), ('bell', 1350, 1.0, 5.5), ('bell', 2700, .9, 5.5), ('high', 8000, 2.0)]}),
                ('transient', dict(attack=4, sustain=-6)), ('gate', dict(hold=hold, fall=fall)), ('knock', dict(level=1.0)),
                ('room', dict(wet=room, rt=.55, bright=.6, pre=10, size=1.1, seed=17, lowcut=350))])


def jazz_hats(k, closed=-22.5, pedal=-23.5, open_=-20.5):
    k.add('hc', [42], jazz_mics('hh', 'closed_', oh=0, mid=-14, room=-15), [(1, 40, 3), (41, 75, 4), (76, 127, 5)], .3, closed, fade=.14, hot=5, excl=1, step=2, post=HAT)
    k.add('hp', [44], jazz_mics('hh', 'pedal_', oh=0, mid=-14, room=-15), [(1, 55, 3), (56, 127, 4)], .3, pedal, fade=.12, hot=6, excl=1, post=HAT)
    k.add('ho', [46], jazz_mics('hh', 'half_', oh=0, mid=-13, room=-14), [(1, 60, 1), (61, 95, 2), (96, 127, 2)], 1.1, open_, fade=.6, hot=4, excl=1, quality=3.4, post=HAT)


def jazz_ride(k, ride=-23.5, bell=-22.0, full=True):
    post = [('eq', {'bands': [('hp', 220), ('bell', 480, 1.0, -2.0), ('bell', 3600, 1.2, 1.5), ('high', 10000, 2.0)]})]
    k.add('rd', {51: {}, 59: {'tune': -70, 'gain': -.5}} if full else [51],
          jazz_mics('ride', 'ride_', oh=0, mid=-12, room=-13), [(1, 40, 4), (41, 70, 5), (71, 127, 6)] if full else [(1, 60, 3), (61, 127, 4)], 3.4, ride, fade=1.6, hot=6, step=2,
          quality=3.6, tail=dict(at=.34, x=.16, takes=loudest(3 if full else 1), quality=2.6), post=post)
    k.add('rb', [53], jazz_mics('ride', 'bell_', oh=0, mid=-12, room=-13), [(1, 70, 1), (71, 127, 2)], 1.9, bell, fade=1.1, hot=5, quality=3.4,
          tail=dict(at=.34, x=.16, takes=loudest(1), quality=2.6), post=post)


def jazz_crash(k, level=-18.0):
    k.add('cr', {49: {}, 57: {'tune': -160, 'gain': -.5}, 55: {'tune': 420, 'gain': -1}, 52: {'tune': -420, 'gain': -1}},
          jazz_mics('crash', 'crash_', oh=0, mid=-11, room=-11), [(1, 70, 2), (71, 104, 2), (105, 127, 2)], 4.0, level, fade=2.2, hot=8, quality=3.4,
          tail=dict(at=.45, x=.2, takes=loudest(2), quality=2.4), post=CYM)


def jazz_toms(k, level=-17.5):
    post = [('eq', {'bands': [('hp', 52), ('bell', 110, .9, 1.5), ('bell', 420, .9, -3.5), ('bell', 3800, .8, 2.5)]}), ('comp', dict(thr=-26, ratio=2, att=12, rel=140))]
    k.add('tl', {41: {'tune': -330}, 43: {'tune': 0}, 45: {'tune': 260, 'gain': -.3}}, jazz_mics('ltom', 'center_', 'snaremic', close_db=-20, mid=-7, room=-10),
          [(1, 70, 1), (71, 100, 2), (101, 127, 2)], .9, level, fade=.5, hot=3, post=post, quality=3.4)
    k.add('th', {47: {'tune': -210}, 48: {'tune': 0}, 50: {'tune': 230}}, jazz_mics('htom', 'center_', 'snaremic', close_db=-20, mid=-7, room=-10),
          [(1, 70, 1), (71, 100, 2), (101, 127, 2)], .7, level, fade=.35, hot=3, post=post, quality=3.4)


def jazz_snare(k, level=-15.5):
    post = [('eq', {'bands': [('hp', 90), ('bell', 205, 1.1, -1.5), ('bell', 480, 1.0, -2.0), ('bell', 4200, .9, 1.5), ('high', 7500, 3.0)]}),
            ('comp', dict(thr=-26, ratio=2.0, att=8, rel=110, wet=.7))]
    k.add('sn', {38: {}, 31: {'gain': -4, 'tune': -30}, 29: {'gain': -8}},
          jazz_mics('snare', 'center_', 'snaremic', close_db=-5, mid=-9, room=-10, close_eq=(('hp', 110), ('high', 5000, 2))),
          [(1, 26, 3), (27, 46, 4), (47, 66, 4), (67, 86, 4), (87, 104, 5), (105, 127, 4)], .52, level, fade=.2, hot=2, step=2, post=post)
    k.add('snr', {40: {}, 34: {'gain': 1.0}},
          jazz_mics('snare', 'rimshot_', 'snaremic', close_db=-6, mid=-9, room=-10, close_eq=(('hp', 110),)),
          [(1, 60, 2), (61, 95, 3), (96, 127, 3)], .55, level - .5, fade=.22, hot=2, post=post)


def pop_snare(k, level=-14.8, body=1.0, room=-20):
    """The same Boston snare for pop, blues and country: close microphone up, a little compression, a short bright room."""
    post = [('eq', {'bands': [('hp', 85), ('bell', 200, 1.0, body), ('bell', 480, 1.0, -3.0), ('bell', 4200, .9, 2.0), ('high', 7500, 2.5)]}),
            ('transient', dict(attack=2.0, sustain=0)), ('comp', dict(thr=-24, ratio=2.6, att=9, rel=110, wet=.8)),
            ('room', dict(wet=room, rt=.4, bright=.5, pre=7, size=.9, seed=11, lowcut=220))]
    k.add('sn', {38: {}, 31: {'gain': -4, 'tune': -30}},
          jazz_mics('snare', 'center_', 'snaremic', close_db=-2, mid=-8, room=-10, close_eq=(('hp', 95), ('high', 5000, 2))),
          [(1, 26, 3), (27, 50, 4), (51, 74, 4), (75, 94, 5), (95, 127, 6)], .5, level, fade=.2, hot=3, step=2, post=post)
    k.add('snr', {40: {}, 34: {'gain': 1.0}},
          jazz_mics('snare', 'rimshot_', 'snaremic', close_db=-3, mid=-8, room=-10, close_eq=(('hp', 95),)),
          [(1, 70, 2), (71, 127, 4)], .5, level - .5, fade=.2, hot=3, step=2, post=post)


def brush_hits(k, level=-23.0, tap=25, slap=27, tapswirl=28, swirl=26, snare=()):
    """Brush strokes on a coated head, and real circular stirs cut into single sweeps."""
    post = [('eq', {'bands': [('hp', 110), ('bell', 240, 1.0, -1.5), ('high', 7000, 2.0)]}), ('comp', dict(thr=-28, ratio=1.8, att=6, rel=90))]
    mics = brush_mics('snare_main', 'snare_hit_', wet=-7, suffix='_top')
    if tap:
        k.add('bt', [tap], mics, [(1, 40, 4), (41, 80, 5), (81, 127, 4)], .3, level, fade=.12, hot=-3, step=2, post=post)
    k.add('bs', {**({slap: {}} if slap else {}), **{n: g for n, g in snare}}, mics, [(1, 40, 3), (41, 75, 4), (76, 100, 4), (101, 127, 4)], .42, level + 1.0, fade=.16, hot=5, step=2, post=post)
    dry = [load(f'{B}snare_stir/stir_dl3_rr{i}.wav') for i in (1, 2, 3)]
    wet = [load(f'{B}wet/snare_stir/stir_dl3_rr{i}.wav') for i in (1, 2, 3)]
    sweeps = []
    for d, w in zip(dry, wet):
        m = mix((d, 0), (w, -8))
        m = eq(m, ('hp', 180), ('bell', 420, .9, -2.5), ('high', 6000, 3.0))
        e = signal.sosfiltfilt(signal.butter(2, 3.0, fs=R, output='sos'), np.abs(mono(m)))
        pk = [i for i in signal.find_peaks(e, distance=int(.45 * R))[0] if .6 * R < i < len(m) - 1.2 * R]
        for i in sorted(pk, key=lambda j: -e[j])[:2]:
            s = m[i - int(.17 * R):i + int(.5 * R)].copy()
            a, z = int(.13 * R), int(.38 * R)
            s[:a] *= (np.sin(np.linspace(0, np.pi / 2, a)) ** 2)[:, None]
            s[-z:] *= (np.cos(np.linspace(0, np.pi / 2, z)) ** 2)[:, None]
            sweeps.append(s)
    n = list(range(len(sweeps)))
    if swirl:
        k.add_raw('sw', [swirl], sweeps, [(1, 127, n)], level + .5, step=2, quality=3.0, win=.3)
    if tapswirl:
        plan = choose(mics[0][0], [(1, 127, 4)], hot=-4)
        taps = render_takes(mics, plan[0][2], .3, .12, post)
        both = [mix((h / loudness(h), 0), (np.concatenate([np.zeros((int(.05 * R), 2)), s]) / loudness(s), -5)) for h, s in zip(taps, sweeps)]
        k.add_raw('ts', [tapswirl], both, [(1, 127, list(range(len(both))))], level + .5, step=2, quality=3.4)


def loudness(x):
    return 10 ** (loud(x, .1) / 20)


# Percussion: small, dry-ish, several takes each. (close mic + overhead) from the same session as the jazz kit.
P = J + 'perc/'


def perc_mics(folder, name, oh=-3.0, close=0.0):
    return [(f'{P}close/{folder}/{name}*_Close', close, 1, 0.0, 0.0, (('hp', 70),)), (f'{P}oh/{folder}/{name}*_Overhead', oh, 1, -1.5, 0.0, (('hp', 120),))]


def percussion(k, full=True, latin=False):
    """full=False: the pieces that pop and rock styles really play. full='lite': also every other General MIDI key, two takes each,
    so that no part is ever silent. full=True: all dynamics, for the Latin kit."""
    pq, lite = 3.4, full == 'lite'
    few = lambda layers: [(1, 127, 2)] if lite and sum(n for _, _, n in layers) > 2 else layers
    one = lambda tag, keys, mics, layers, dur, level, **kw: k.add(tag, keys, mics, few(layers) if tag not in ('tam', 'shk', 'cab', 'mar', 'cow') else layers, dur, level,
                                                                  quality=pq, **{'fade': dur * .4, 'hot': 4, 'channels': 1, 'reverb': .06, **kw})
    one('tam', [54], perc_mics('tambourine', 'Tamb1_Shake_'), [(1, 127, 6)], .3, -19.5, step=2, pan=0.35)
    one('shk', [82], perc_mics('shaker', 'LShaker_Shake1'), [(1, 127, 10)], .2, -22.0, step=2, pan=-0.4)
    one('cab', [69], perc_mics('cabasa', 'Cabasa1_Rub_'), [(1, 70, 4), (71, 127, 5)], .22, -21.0, step=2, pan=0.45)
    one('mar', [70], perc_mics('shaker', 'LShaker_Shake1'), [(1, 127, 5)], .11, -23.5, step=2, post=[('eq', {'bands': [('hp', 2500), ('high', 8000, 3)]})], pan=-0.45)
    one('cow', [56], perc_mics('cowbell', 'Cowbell1_Normal_'), [(1, 70, 3), (71, 127, 4)], .32, -23.5, step=2, pan=0.2)
    v = 'vcsl/Idiophones/Struck Idiophones/'
    k.add('clp', [39], [(f'{v}Claps/Clap_*', 0, 1, 0, 0, (('hp', 250),))], few([(1, 127, 5)]), .32, -19.5, fade=.16, step=2, quality=pq, channels=1, pan=.1, reverb=.08)
    if not full:
        return
    for tag, key, f, n, lv, d, pan in (('boh', 60, 'bongoh', 'BongoH_Hit1_', -23.5, .3, -.4), ('bol', 61, 'bongol', 'BongoL_Hit1_', -23.5, .34, -.28)):
        one(tag, [key], perc_mics(f, n), [(1, 60, 3), (61, 95, 4), (96, 127, 3)], d, lv, step=2, pan=pan)
    one('com', [62], perc_mics('conga', 'Conga_17_HitHM1_'), [(1, 70, 4), (71, 127, 4)], .2, -24.0, step=2, pan=0.3)
    one('coh', [63], perc_mics('conga', 'Conga_22_HitN_'), [(1, 60, 3), (61, 95, 3), (96, 127, 3)], .5, -21.5, step=2, pan=0.3)
    one('tum', [64], perc_mics('tumba', 'Tumba_24_HitN_'), [(1, 60, 3), (61, 95, 3), (96, 127, 3)], .6, -19.0, step=2, pan=0.22)
    for tag, key, f, lv in (('tih', 65, 'timb13_', -22.5), ('til', 66, 'timb14_', -22.0)):
        k.add(tag, [key], [(f'{P}oh/timbales/{f}*', 0, 1, 0, 0, (('hp', 130),))], few([(1, 70, 3), (71, 127, 4)]), .5, lv, fade=.25, hot=3, quality=pq, channels=1, pan=.12, reverb=.06)
    one('agh', [67], perc_mics('agogo', 'Agogo_High_'), [(1, 127, 4)], .5, -20.5, pan=0.35)
    one('agl', [68], perc_mics('agogo', 'Agogo_Low_'), [(1, 127, 4)], .55, -20.5, pan=0.35)
    one('gus', [73], perc_mics('guiro', 'Guiro_Fast_'), [(1, 127, 5)], .16, -21.5, step=2, pan=-0.35)
    one('gul', [74], perc_mics('guiro', 'Guiro_Med_'), [(1, 127, 4)], .5, -21.5, step=2, pan=-0.35)
    one('clv', [75], perc_mics('claves', 'Claves1_Hit_'), [(1, 70, 2), (71, 127, 4)], .22, -19.0, pan=-0.2)
    for tag, key, f in (('wbh', 76, 'woodblock_hi_'), ('wbl', 77, 'woodblock_lo_')):
        k.add(tag, [key], [(f'{P}oh/woodblock/{f}*', 0, 1, 0, 0, (('hp', 200),))], few([(1, 70, 2), (71, 127, 3)]), .22, -19.5, fade=.1, hot=3, quality=pq, channels=1, pan=-.25, reverb=.06)
    one('trm', [80], perc_mics('triangle', 'Triangle1_HitM_'), [(1, 127, 4)], .22, -23.0, excl=5, pan=0.4)
    one('tro', [81], perc_mics('triangle', 'Triangle1_Hit_'), [(1, 127, 4)], 1.6, -21.0, fade=1.0, excl=5, pan=0.4)
    one('vib', [58], perc_mics('vibraslap', 'Vibraslap1_1_Hit_'), [(1, 127, 2)], 1.1, -20.5, fade=.5, pan=-0.3)
    one('jin', [83], perc_mics('sleighbells', 'Sleighbells_Hit_'), [(1, 127, 3)], .45, -18.0, pan=0.3)
    one('btr', [84], perc_mics('belltree', 'BellTree_Stroke_'), [(1, 127, 1)], 2.6, -19.0, fade=1.2, pan=0.2)
    k.add('whs', [71], [(f'{P}oh/whistle/Overhead_BallWhistle_Short-00*', 0, 1, 0, 0, (('hp', 400),))], [(1, 127, 2)], .3, -16, fade=.05, quality=pq, channels=1)
    k.add('whl', [72], [(f'{P}oh/whistle/Overhead_BallWhistle_Long-00*', 0, 1, 0, 0, (('hp', 400),))], [(1, 127, 1)], .7, -15, fade=.08, quality=pq, channels=1)
    k.add('cui', {78: {'tune': 500}, 79: {'tune': 0}}, [(f'{P}oh/cuica/Long_p2_Main_*', 0, 1, 0, 0, (('hp', 200),))], few([(1, 127, 3)]), .4, -18, fade=.15, quality=pq, channels=1)
    if latin:
        hand_drums(k)


def hand_drums(k):
    """Hand technique on congas and bongos on keys 88-105. Four styles were written for a Latin kit whose notes 22-47 mean
    these strokes; src/lib/style-engine/latinKit.js moves them here."""
    M = 'vcsl/Membranophones/Struck Membranophones/'
    v = lambda f, n: [(f'{M}{f}/{n}*_Sum' if f == 'Conga' else f'{M}{f}/{n}*_Mid', 0, 1, 0, 0, (('hp', 60),))]
    q = dict(quality=3.6, step=2, channels=1, reverb=.06, pan=.3)
    low, bon = {**q, 'pan': .2}, {**q, 'pan': -.35}
    soft = [('eq', {'bands': [('bell', 260, 1, 1.5), ('lp', 5200)]})]
    crack = [('eq', {'bands': [('hp', 180), ('bell', 900, .9, 2.0), ('high', 3500, 5.0)]}), ('transient', dict(attack=4, sustain=-5))]
    half = perc_mics('conga', 'Conga_17_HitHM1_')
    k.add('ctp', [88], half, [(1, 127, 5)], .13, -27.0, fade=.07, hot=-6, post=soft, **q)                                   # tip
    k.add('chl', [89], half, [(1, 127, 5)], .16, -25.0, fade=.08, hot=-2, post=[('eq', {'bands': [('low', 220, 4.0), ('lp', 3200)]})], **q)   # heel
    k.add('cop', [90], perc_mics('conga', 'Conga_22_HitN_'), [(1, 70, 4), (71, 127, 5)], .5, -20.0, fade=.25, hot=4, **q)          # open
    k.add('cmt', [91], v('Conga', 'Conga_HitFM_'), [(1, 127, 4)], .16, -23.0, fade=.08, **q)                                   # mute
    k.add('cso', [92], perc_mics('conga', 'Conga_22_HitN_101_127_'), [(1, 127, 4)], .4, -20.0, fade=.2, post=[('eq', {'bands': [('hp', 150), ('high', 3000, 5.0)]})], **q)   # open slap
    k.add('csl', {93: {}, 94: {'gain': -1}}, v('Conga', 'Quinto_HitFM1_'), [(1, 127, 4)], .13, -20.5, fade=.06, post=crack, **q)        # slap, muted slap
    k.add('lth', {95: {'gain': -2}, 96: {}}, half, [(1, 127, 4)], .15, -25.5, fade=.08, hot=-3, post=[('eq', {'bands': [('low', 200, 4.0), ('lp', 2600)]})], **low)
    k.add('lop', [97], perc_mics('tumba', 'Tumba_24_HitN_'), [(1, 70, 4), (71, 127, 4)], .6, -19.0, fade=.3, hot=4, **low)
    k.add('lmt', [98], v('Conga', 'Tumba_HitFM_'), [(1, 127, 4)], .18, -23.0, fade=.09, **low)
    k.add('brm', [99], v('Bongos', 'BongoH_HitMuted1_'), [(1, 127, 4)], .12, -23.0, fade=.06, hot=4, post=crack, **bon)              # rim
    k.add('btp', {100: {'gain': -2}, 101: {'tune': -60}}, v('Bongos', 'BongoH_HitMuted1_'), [(1, 127, 4)], .1, -26.0, fade=.05, hot=-5, post=soft, **bon)   # tip, heel
    k.add('bsl', [102], v('Bongos', 'BongoH_Hit1_'), [(1, 127, 4)], .2, -21.0, fade=.1, post=crack, **bon)
    k.add('pai', {103: {'tune': -150}, 104: {}}, [(f'{P}oh/woodblock/woodblock_hi_*', 0, 1, 0, 0, (('hp', 900), ('bell', 3200, 1.2, 5)))], [(1, 127, 5)], .12, -25.0, fade=.07, **bon)   # timbale shells
    k.add('cam', [105], v2('Cowbells', 'Cowbell2_Normal_'), [(1, 127, 2)], .3, -23.0, fade=.15, **bon)                                # hand bell


def v2(folder, name):
    return [(f'vcsl/Idiophones/Struck Idiophones/{folder}/{name}*_Mid', 0, 1, 0, 0, (('hp', 200),))]


def oddments(k):
    """The remaining low keys of the XG map: finger snap, clicks, sticks."""
    k.add('stk', {32: {}, 30: {'tune': 700, 'gain': -1}, 19: {'tune': 900, 'gain': -8}, 16: {'tune': -500, 'gain': 6}}, [(f'{P}oh/woodblock/woodblock_hi_*', 0, 1, 0, 0, (('hp', 700),))], [(1, 127, 3)], .09, -25.0, fade=.05, quality=3.6, channels=1)
    t = np.arange(int(.05 * R)) / R
    tick = np.sin(2 * np.pi * 1850 * t) * np.exp(-t * 150)
    k.add_raw('tck', {21: {'gain': -8}, 23: {'gain': -2}, 24: {'gain': -2, 'tune': 400}, 20: {'tune': 200}, 22: {'tune': 700, 'gain': -10}, 15: {'tune': -300}, 17: {'gain': -6}, 18: {'gain': -4}},
              [stereo(tick)], [(1, 127, [0])], -17, channels=1)


def rock_core(k, big=False):
    """The 24-inch kit. big=False: a tight, warm studio sound for pop, blues, country, funk. big=True: hits played harder, more room, more punch."""
    rm = dict(rt=.62 if big else .34, bright=.55 if big else .45, pre=12 if big else 7, size=1.3 if big else .8, seed=11)
    kpost = [('eq', {'bands': [('hp', 32), ('bell', 58 if big else 66, 1.1, 5.0 if big else 3.5), ('bell', 210, 1.0, -3.5), ('bell', 390, .9, -6.0), ('bell', 3600, .8, 6.5 if big else 4.5), ('high', 8000, 2.0)]}),
             ('transient', dict(attack=3 if big else 2, sustain=-2)), ('comp', dict(thr=-24, ratio=3, att=14, rel=110)),
             ('gate', dict(hold=.16 if not big else .2, fall=.3)), ('room', dict(wet=-19 if big else -23, lowcut=150, **rm)), ('mono_below', {'f': 170})]
    k.add('kick', {36: {}, 35: {'tune': 45, 'gain': -.6}, 33: {'gain': -1.5, 'tune': -25}},
          rock_mics('kick_24/kick', 'k_', 'kick', a_db=0, oh=-7, b='sn', b_db=-14, b_pol=1, a_eq=(('bell', 3500, .8, 3),)),
          [(1, 45, 2), (46, 80, 3), (81, 127, 5)], .5, -13.8 if big else -14.8, fade=.2, hot=5 if big else 0, post=kpost)
    spost = [('eq', {'bands': [('hp', 85), ('bell', 195, 1.1, 2.5 if big else 1.5), ('bell', 430, 1.0, -4.0), ('bell', 950, 1.2, -1.5), ('bell', 4800, .8, 3.0 if big else 2.0), ('high', 9000, 3.0)]}),
             ('transient', dict(attack=2.5, sustain=1.5 if big else 0)), ('comp', dict(thr=-22, ratio=3 if big else 2.4, att=9, rel=120, wet=.8)),
             ('room', dict(wet=-11 if big else -16, lowcut=220, **rm))]
    sn = lambda art, oh=-4: rock_mics('snare_14/' + art[0], art[1], 'top', a_db=0, oh=oh, b='btm', b_db=-9, a_eq=(('hp', 80),), b_eq=(('hp', 180), ('high', 5000, 2)))
    ln = [(1, 26, 3), (27, 50, 4), (51, 74, 4), (75, 94, 5), (95, 127, 6)]
    if big:
        k.add('sn', {38: {}, 31: {'gain': -4}}, sn(('rimshot', 'sn_rims_'), -2), [(1, 60, 3), (61, 90, 4), (91, 127, 7)], .62, -13.2, fade=.28, hot=6, step=2, post=spost)
        k.add('sng', {40: {}, 34: {'tune': 60}}, sn(('center', 'sn_center_'), -2), [(1, 50, 4), (51, 90, 4), (91, 127, 4)], .55, -14.0, fade=.24, hot=5, step=2, post=spost)
    else:
        k.add('sn', {38: {}, 31: {'gain': -4}}, sn(('center', 'sn_center_')), ln, .45, -13.9, fade=.2, hot=3, step=2, post=spost)
        k.add('snr', {40: {}, 34: {'tune': 40}}, sn(('rimshot', 'sn_rims_')), [(1, 70, 3), (71, 127, 5)], .45, -14.8, fade=.2, hot=3, step=2, post=spost)
    k.add('xs', [37], sn(('sidestick', 'sn_ss_'), -3), [(1, 60, 3), (61, 127, 5)], .28, -20.8, fade=.12, hot=4, post=[('eq', {'bands': [('hp', 190), ('bell', 480, 1, 1.5), ('bell', 2000, 1.2, 2.0), ('high', 7000, 2)]}), ('room', dict(wet=-20, **rm))])
    hat = [('eq', {'bands': [('hp', 380), ('bell', 750, 1.0, -3.0), ('bell', 3300, 1.4, -1.5), AIR]}), ('width', {'amount': .75})]
    hm = lambda a, n: rock_mics('hihat_14/' + a, n, 'cl', a_db=-3, oh=0, a_eq=(('hp', 300),), pan=.25)
    k.add('hc', [42], hm('tc', 'ht_tc_'), [(1, 36, 3), (37, 60, 4), (61, 86, 5), (87, 127, 4)], .26, -22.0, fade=.12, hot=5, excl=1, step=2, post=hat)
    k.add('hp', [44], hm('chik', 'ht_chik_'), [(1, 60, 3), (61, 127, 3)], .24, -23.8, fade=.1, hot=2, excl=1, post=hat)
    k.add('ho', [46], hm('ho' if big else 'qo', 'ht_ho_' if big else 'ht_qo_'), [(1, 70, 3), (71, 127, 4)], 1.3 if big else .95, -19.0 if big else -20.0, fade=.6, hot=5, excl=1, quality=3.4, post=hat)
    cym = lambda a, n: rock_mics(a, n, 'cl', a_db=-8, oh=0, a_eq=(('hp', 250),))
    k.add('rd', {51: {}, 59: {'tune': 120, 'gain': -.5}}, cym('ride_22/rd', 'rd_'), [(1, 55, 3), (56, 84, 4), (85, 127, 4)], 3.2, -23.5, fade=1.5, hot=5, step=2, quality=3.6,
          tail=dict(at=.32, x=.16, takes=loudest(2), quality=2.6), post=[('eq', {'bands': [('hp', 230), ('bell', 500, 1.0, -2.5), ('bell', 3500, 1.2, 1.0), AIR]})])
    k.add('rb', [53], cym('ride_22/bl', 'rd_bl_'), [(1, 127, 4)], 2.2, -22.5, fade=1.2, hot=2, quality=3.6, tail=dict(at=.32, x=.16, takes=loudest(1), quality=2.6), post=CYM)
    k.add('c1', {49: {}, 55: {'tune': 450, 'gain': -.5}}, cym('crash_17/cr', 'cr_'), [(1, 80, 2), (81, 127, 4)], 4.0, -17.2, fade=2.2, hot=6, quality=3.4,
          tail=dict(at=.45, x=.2, takes=loudest(2), quality=2.4), post=CYM)
    k.add('c2', {57: {}, 52: {'tune': -300}}, cym('crash_sizzle_17/cr', 'crs_'), [(1, 80, 1), (81, 127, 3)], 3.6, -18.0, fade=2.0, hot=6, quality=3.4,
          tail=dict(at=.45, x=.2, takes=loudest(1), quality=2.4), post=CYM)
    tpost = [('eq', {'bands': [('hp', 48), ('bell', 95, 1.0, 3.0), ('bell', 400, .8, -5.5), ('bell', 3800, .8, 4.0)]}), ('transient', dict(attack=2.5, sustain=0)),
             ('comp', dict(thr=-24, ratio=2.6, att=12, rel=140)), ('gate', dict(hold=.45, fall=.5)), ('room', dict(wet=-14 if big else -19, lowcut=160, **rm))]
    for tag, f, n, keys, pan in (('t18', 'tom_18', 't18_', {41: {'tune': -60}, 43: {'tune': 180}}, -.5), ('t15', 'tom_15', 't15_', {45: {'tune': -80}, 47: {'tune': 130}}, -.05),
                                 ('t14', 'tom_14', 't14_', {48: {'tune': -40}, 50: {'tune': 190}}, .4)):
        k.add(tag, keys, rock_mics(f + '/center', n, 'cl', a_db=0, oh=-4, pan=pan * .6), [(1, 75, 2), (76, 104, 3), (105, 127, 2)], .85, -16.8 if big else -17.5, fade=.45, hot=5, post=tpost, quality=3.6)


def only(k, build, tags):
    """Run a kit recipe but keep just these pieces."""
    real = k.add
    k.add = lambda tag, *a, **kw: real(tag, *a, **kw) if tag in tags else k
    build()
    k.add = real


def studio():
    """Pop, blues, country, funk: the Boston kit with more kick and close snare, and a short, clear cross-stick."""
    k = Kit(128, 0, 'Studio Kit')
    pop_kick(k)
    pop_snare(k)
    pop_xstick(k)
    jazz_hats(k, closed=-22.0, pedal=-23.5, open_=-20.0)
    jazz_ride(k)
    jazz_crash(k, level=-17.6)
    jazz_toms(k, level=-17.2)
    percussion(k, full='lite')
    oddments(k)
    return k


def rock():
    """24-inch kick, snare and toms hit hard in a room, with the Boston hats and cymbals."""
    k = Kit(128, 16, 'Rock Kit')
    only(k, lambda: rock_core(k, big=True), ('kick', 'sn', 'sng', 'xs', 't18', 't15', 't14'))
    AMBIENCE[0] = 6.0                         # cymbals in the same big room as the drums (blind duel: 5 of 6)
    jazz_hats(k, closed=-21.5, pedal=-23.0, open_=-18.8)
    jazz_ride(k, ride=-22.8)
    jazz_crash(k, level=-16.6)
    AMBIENCE[0] = 0.0
    percussion(k, full=False)
    oddments(k)
    return k


def jazz():
    k = Kit(128, 32, 'Jazz Kit')
    for f in (jazz_kick, jazz_snare, jazz_xstick, jazz_hats, jazz_ride, jazz_crash, jazz_toms):
        f(k)
    percussion(k, full=False)
    oddments(k)
    return k


def brush():
    k = Kit(128, 40, 'Brush Kit')
    jazz_kick(k, level=-17.5)
    brush_hits(k, snare=((38, {'gain': 4.0}), (40, {'gain': 4.0, 'tune': 40}), (31, {'gain': 1.0}), (34, {'gain': 4.0, 'tune': 80})))
    jazz_xstick(k)
    k.add('hc', [42], brush_mics('hat_closed', 'hh_closed_', wet=None, pan=.3, dry_eq=(('hp', 300),)), [(1, 45, 3), (46, 80, 3), (81, 127, 3)], .3, -23.0, fade=.14, hot=4, excl=1, step=2, post=BHAT)
    k.add('hp', [44], brush_mics('hat_foot', 'hh_foot_', wet=None, pan=.3, dry_eq=(('hp', 250),)), [(1, 60, 3), (61, 127, 4)], .3, -23.5, fade=.12, hot=0, excl=1, post=BHAT)
    k.add('ho', [46], brush_mics('hat_half', 'hh_half_', wet=None, pan=.3, dry_eq=(('hp', 280),)), [(1, 80, 2), (81, 127, 3)], 1.0, -21.0, fade=.5, hot=4, excl=1, quality=3.4, post=BHAT)
    k.add('rd', {51: {}, 59: {'tune': -90, 'gain': -.5}}, brush_mics('ride', 'ride_', dry=-2, wet=0, pan=-.25, dry_eq=(('hp', 250),)), [(1, 45, 3), (46, 80, 4), (81, 127, 4)], 3.0, -23.5, fade=1.5, hot=6, step=2,
          quality=3.6, tail=dict(at=.32, x=.16, takes=loudest(2), quality=2.6), post=[('eq', {'bands': [('hp', 230), ('bell', 480, 1, -2), ('bell', 3500, 1.2, 2.0), AIR]})])
    k.add('rb', [53], jazz_mics('ride', 'bell_', oh=0, mid=-12, room=-13), [(1, 127, 3)], 2.2, -23.0, fade=1.2, hot=3, quality=3.6, tail=dict(at=.34, x=.16, takes=loudest(1), quality=2.6), post=CYM)
    k.add('cr', {49: {}, 57: {'tune': -140, 'gain': -.5}, 55: {'tune': 430}, 52: {'tune': -350}}, brush_mics('crash', 'crash_', dry=0, wet=None, pan=.15, dry_eq=(('hp', 220),)), [(1, 90, 2), (91, 127, 2)], 3.4, -18.8, fade=1.8, hot=6,
          quality=3.4, tail=dict(at=.45, x=.2, takes=loudest(1), quality=2.4), post=CYM)
    tp = [('eq', {'bands': [('hp', 52), ('bell', 400, .9, -3.0), ('high', 4000, 2.0)]}), ('comp', dict(thr=-28, ratio=2, att=10, rel=140)), ('room', dict(wet=-17, rt=.45, seed=5))]
    for tag, f, keys, pan in (('tf', 'tom_floor', {41: {'tune': -150}, 43: {'tune': 80}}, -.35), ('tm', 'tom_mlow', {45: {'tune': -60}, 47: {'tune': 150}}, 0), ('th', 'tom_mhi', {48: {'tune': -40}, 50: {'tune': 190}}, .3)):
        k.add(tag, keys, brush_mics(f, f + '_', wet=None, pan=pan), [(1, 80, 2), (81, 127, 3)], .8, -18.0, fade=.4, hot=4, post=tp, quality=3.6)
    percussion(k, full=False)
    oddments(k)
    return k


def latin():
    """Light sticks kit plus the whole percussion section, with hand technique on congas and bongos."""
    k = Kit(128, 48, 'Latin Kit')
    jazz_kick(k, level=-15.8)
    jazz_snare(k, level=-15.0)
    jazz_xstick(k, level=-20.0)
    jazz_hats(k)
    jazz_ride(k, ride=-24, full=True)
    jazz_crash(k)
    jazz_toms(k)
    percussion(k, latin=True)
    oddments(k)
    return k


KITS = {'128:0': studio, '128:16': rock, '128:32': jazz, '128:40': brush, '128:48': latin}

if __name__ == '__main__':
    for key in sys.argv[1:] or KITS:
        t = time.time()
        k = KITS[key]()
        k.write()
        print(f'  {time.time() - t:.0f} s, most limiting {getattr(k, "hot", 0):.1f} dB')
