"""Basses, pianos, strings and other pitched instruments from CC0 recordings.

    python recorded/melodic.py 0:32 0:33 ...     -> .work/next/000-032.sf3

One recipe for all: pick recordings per key and dynamic, clean, tune, shape, level, map. Level comes from velocity (the synth plays
(v/127)^2), so all layers of a note are normalised to the same loudness and only the tone changes with force.
"""
from __future__ import annotations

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

OUT = ROOT / '.work' / 'next'
CACHE = ROOT / '.cache' / 'melodic'
SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']


def nm(key, off=1, sharp='#', low=False):
    n = SHARP[key % 12].replace('#', sharp) + str(key // 12 - off)
    return n.lower() if low else n


FLAT = ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'b']


def fl(key, off=1):
    return FLAT[key % 12] + str(key // 12 - off)


def shape(path, key, dur, fade, chain, tune, start_frac):
    """One finished note: attack found, tuned, processed, cut with a natural fade."""
    x = load(path, dur=dur + 1.2)
    o = onset(x, start_frac)
    x = x[max(0, o - 20):]
    if tune:
        c = cents_off(x, key, .08, min(.6, len(x) / R - .1))
        if abs(c) < 60:
            x = retune(x, c)
    for fn, kw in chain:
        x = FX[fn](x, **kw)
    return cut(x, 0, min(dur, len(x) / R), fade=min(fade, len(x) / R * .7), lead=0)


def fx_align(x):
    """Spaced microphones arrive in opposite polarity on some notes: that sounds hollow and cancels on a phone speaker."""
    y = eq(x[:R], ('hp', 150), ('lp', 3000))
    return x * np.array([1.0, -1.0]) if float((y[:, 0] * y[:, 1]).sum()) < 0 else x


def fx_room(x, wet=-16.0, rt=.6, bright=.45, pre=9, size=1.1, seed=21, lowcut=140):
    from recorded.drums import room_ir
    x = stereo(x) if x.ndim == 1 else x
    ir = room_ir(rt=rt, bright=bright, pre=pre, size=size, seed=seed)
    return x + np.stack([signal.fftconvolve(eq(x[:, c], ('hp', lowcut)), ir[:, c])[:len(x)] for c in (0, 1)], 1) * lin(wet)


THIRD = np.array([50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000])

# How a picked dreadnought dies away in front of a microphone, by register: dB in five time windows and seven bands
# (lib.DECAY_*). Our own rounded tone goal; every steel-string note is shaped towards it.
STEEL_LOW = [[-5, -6, -12, -12, -13, -16, -23], [-3, -4, -9, -12, -18, -28, -40], [-4, -6, -11, -18, -28, -42, -55], [-7, -10, -16, -27, -44, -60, -73], [-14, -17, -25, -38, -58, -76, -88]]
STEEL_HIGH = [[-5, -3, -8, -4, -8, -7, -14], [-14, -9, -7, -4, -10, -12, -22], [-34, -19, -11, -9, -16, -22, -38], [-39, -24, -15, -17, -25, -39, -59], [-48, -34, -25, -29, -40, -58, -78]]


def fx_decay(x, key, low, high, strength=.85):
    w = float(np.clip((key - 50) / 7, 0, 1))
    return reshape_decay(mono(x), np.array(low) * (1 - w) + np.array(high) * w, strength=strength)


FX = {
    'room': fx_room, 'pluck': pluck, 'decay': fx_decay,
    'match': lambda x, target_db: match_eq(x, np.array(target_db), THIRD, limit=14),
    'align': fx_align,
    'eq': lambda x, bands: eq(x, *bands), 'comp': comp, 'transient': transient, 'sat': sat,
    'width': lambda x, amount: width(x, amount), 'mono': lambda x: mono(x), 'mono_below': lambda x, f=150: mono_below(x, f),
    'gain': lambda x, db_: x * lin(db_),
    'norm': lambda x: x * (.16 / rms(x[:int(.5 * R)])),
}


def _job(a):
    return shape(*a)


def notes_for(jobs):
    """Finished notes, cached by recipe. jobs: list of shape() argument tuples."""
    CACHE.mkdir(parents=True, exist_ok=True)
    me = Path(__file__).read_text(encoding='utf8').split('# ── instruments')[0] + (Path(__file__).parent / 'lib.py').read_text(encoding='utf8')
    src = hashlib.sha1(me.encode()).hexdigest()
    fs = [CACHE / (hashlib.sha1(json.dumps([src, *map(str, j)]).encode()).hexdigest() + '.npy') for j in jobs]
    miss = [i for i, f in enumerate(fs) if not f.exists()]
    if miss:
        with ProcessPoolExecutor(min(8, len(miss))) as ex:
            for i, x in zip(miss, ex.map(_job, [jobs[i] for i in miss], chunksize=2)):
                np.save(fs[i], x.astype(np.float32))
    return [np.load(f).astype(np.float64) for f in fs]


def spans(roots, lo=0, hi=127):
    r = sorted(roots)
    cut_ = [(a + b) // 2 for a, b in zip(r, r[1:])]
    return {k: ((lo if i == 0 else cut_[i - 1] + 1), (hi if i == len(r) - 1 else cut_[i])) for i, k in enumerate(r)}


def fundamental_tail(x, key, loop_at, rate, periods_s=.12, xfade=.12, harmonics=16):
    """Endless continuation without beating: fit the harmonics just before `loop_at` and repeat a whole number of cycles
    (Astra's method from guitars.py, for one channel). Returns samples, loop, measured decay in dB/s."""
    f = hz(key)
    end = int(loop_at * rate)
    cyc = np.arange(max(4, int(periods_s * f * .6)), int(periods_s * f * 1.6) + 6)
    n = np.rint(cyc * rate / f).astype(int)
    b = int(np.argmin(np.abs(cyc * rate / n - f)))
    size, pitch = int(n[b]), rate * cyc[b] / n[b]
    k = int(xfade * rate)
    t = np.arange(-k, size + int(.03 * rate)) / rate
    w = np.hanning(k)
    seg = x[end - k:end] * w
    y = np.zeros(len(t))
    for h in range(1, min(harmonics, int(.4 * rate / f)) + 1):
        osc = np.exp(2j * np.pi * h * pitch * t)
        y += (np.vdot(osc[:k], seg) * 2 / w.sum() * osc).real
    win = int(max(.09, 4 / f) * rate)
    lv = [db(rms(x[end - (i + 1) * win:end - i * win])) for i in (0, 3, 6)]
    slope = float(np.clip((lv[2] - lv[0]) / (6 * win / rate), .5, 40))
    y *= np.clip(rms(x[end - win:end]) / (rms(y[:k]) + 1e-12), .5, 1.6)
    y *= 10 ** (-slope * np.minimum(t, 0) / 20)
    fi = np.sin(np.linspace(0, np.pi / 2, k)) ** 2
    y[:k] = y[:k] * fi + x[end - k:end] * (1 - fi)
    return np.r_[x[:end - k], y], (end, end + size), slope


class Inst:
    def __init__(self, program, name, quality=4.0, rate=R, gain_db=0.0, bank=0):
        self.p = Patch(bank, program, name, [], quality=quality, gain_db=gain_db)
        self.rate, self.n = rate, 0

    def note(self, x, root, keys, vels, target=-20.0, win=.4, loop_at=None, ceiling=-.3, max_limit=5, pan=0.0, rate=None, quality=None, wide=1.0, tail_key=None, harmonics=16, **zone):
        """Add one finished note. keys (lo, hi), vels: list of (v0, v1). target = loudness at velocity 127 before the patch gain.
        loop_at: seconds after which the recording goes on as a decaying harmonic tail (tail_key: its exact pitch, if not root)."""
        rate = rate or self.rate
        x = x / (np.abs(x).max() + 1e-12)
        need = target - loud(x, win)
        if need > ceiling:                                   # not loud enough at full scale: shave peaks a little
            step = min(max_limit, need - ceiling + .2)
            x = limit(x, -step, look=1.2, rel=60)
            x /= np.abs(x).max()
        g = min(target - loud(x, win), 0.0) if x.ndim == 2 else min(target - loud(x, win), 0.0)
        chans = [x] if x.ndim == 1 else [x[:, 0], x[:, 1]]
        pans = [pan] if x.ndim == 1 else [-wide, wide]
        slope = None
        for c, (y, pn) in enumerate(zip(chans, pans)):
            if rate != R:
                y = soxr.resample(y, R, rate, 'VHQ')
            env, loop = {}, None
            if loop_at and loop_at * rate < len(y) - 10:
                y, loop, s = fundamental_tail(y, root if tail_key is None else tail_key, loop_at, rate, harmonics=harmonics)
                slope = s if slope is None else slope             # both channels must decay together
                env = dict(hold=loop_at, decay=100 / max(slope, 1.0), sustain_db=-100)
            self.n += 1
            sm = Sample(f'{self.p.name[:8]}{root}_{self.n}'[:20], y, rate, root, loop=loop, quality=quality)
            mono_fix = 3.01 if x.ndim == 1 and abs(pn) < .5 else 0     # a centred mono zone loses 3 dB per side in the pan law
            for v in vels:
                for k in (keys if isinstance(keys, list) else [keys]):
                    self.p.zones.append(Zone(sm, key=k, vel=v, gain_db=g + mono_fix * 0, pan=pn, **env, **zone))
        return self

    def write(self):
        OUT.mkdir(parents=True, exist_ok=True)
        f = OUT / f'{self.p.bank:03d}-{self.p.program:03d}.sf3'
        info = write_sf3(self.p, f)
        errs = validate_sf3(f)
        print(f'{f.name} {self.p.name}: {info["bytes"] / 1024:.0f} KB, {info["samples"]} samples, {len(self.p.zones)} zones' + (f' ERRORS {errs[:3]}' if errs else ''), flush=True)
        return f


# ── instruments ─────────────────────────────────────────────────────────────


def upright():
    """1958 double bass, finger pizzicato, four real dynamics. Mono, close, with the finger noise that makes a line walk."""
    I = Inst(32, 'Upright Bass', quality=4.2, rate=32000, gain_db=0)
    roots = [21, 24, 27, 30, 33, 36, 39, 42, 45, 48, 51, 54, 57, 60]
    chain = [('eq', {'bands': [('hp', 32), ('bell', 85, .9, 1.0), ('bell', 230, 1.0, -2.5), ('bell', 750, .9, 1.0), ('bell', 2000, .8, 3.0), ('high', 5000, 1.5)]}),
             ('norm', {}), ('comp', dict(thr=-18, ratio=2.4, att=22, rel=160)), ('sat', dict(drive=2.0, asym=.12, wet=.5))]
    layers = [(1, (0, 46), (1,)), (2, (47, 70), (1, 2)), (3, (71, 98), (1, 2, 3)), (4, (99, 127), (1, 2))]
    jobs, meta = [], []
    for k in roots:
        core = 26 <= k <= 46
        for vl, (a, b), rr in layers:
            if not core:
                if vl in (1, 4) and k not in (48, 51):
                    continue
                a, b = ((0, 70) if vl == 2 else (71, 127)) if k not in (48, 51) else (a, b)
                rr = rr[:1]
            for i, r in enumerate(rr):
                d = 2.4 if k < 36 else 1.9 if k < 48 else 1.3
                jobs.append((str(SRC / f'upright/Samples/pizz/{fl(k)}_vl{vl}_rr{r}.wav'), k, d + .2, .3, chain, True, .06))
                meta.append((k, (a, b), i, len(rr), d))
    sp = spans(roots)
    for x, (k, (a, b), i, n, d) in zip(notes_for(jobs), meta):
        v = [r for t, r in stripes(a, b, n, 3) if t == i]
        I.note(mono(x), k, sp[k], v, target=-16, loop_at=d - .1, release=.09, reverb=.05, attack=.0008)
    return I


def ebass(program, name, style, gain=0.0):
    """Fender Jazz Bass through a REDDI and an Ampeg V4. Every fret was recorded, so the neighbour's note, one semitone away,
    serves as the second take: repeated notes alternate at no cost in size."""
    I = Inst(program, name, quality=4.0, rate=32000, gain_db=gain)
    chain = [('mono', {}), ('eq', {'bands': [('hp', 30), ('bell', 210, 1.0, -2.5), ('bell', 780, .8, 4.5 if style == 'Finger' else 1.5), ('bell', 2000, .8, 4.0 if style == 'Finger' else 2.0)]}),
             ('norm', {}), ('comp', dict(thr=-18, ratio=2.6, att=16, rel=140))]
    jobs, keys = [], list(range(28, 56))
    for k in keys:
        s, base = next((s, b) for s, b in (('G', 43), ('D', 38), ('A', 33), ('E', 28)) if k >= b and (k < b + 5 or s == 'G'))
        jobs.append((str(SRC / f'meta-bass/INSBassElectric_String{s}_{style}_{nm(k, 1, "s")}_01.wav'), k, 2.5, .3, chain, True, .06))
    xs = notes_for(jobs)
    for k, x in zip(keys, xs):
        lo = 0 if k == 28 else k
        hi = 127 if k == 55 else k
        rng = [(v * 10, min(127, v * 10 + 9)) for v in range(13)]
        first = [v for i, v in enumerate(rng) if i % 2 == 0]
        second = [v for i, v in enumerate(rng) if i % 2 == 1]
        I.note(x, k, (lo, hi), first if k < 55 else rng, target=-16, loop_at=2.2, release=.085, reverb=.02, cutoff_hz=14000, vel_to_cutoff_cents=-2600)
        n = 1 if x.ndim == 1 else 2
        if k > 28:                                             # this note also plays the key below on the other stripes
            for z in list(I.p.zones[-len(first if k < 55 else rng) * n:])[:1]:
                from dataclasses import replace
                I.p.zones += [replace(z, key=(0 if k == 29 else k - 1, k - 1), vel=v) for v in second]
    return I


STRING = ((64, 'HighE'), (59, 'B'), (55, 'G'), (50, 'D'), (45, 'A'), (40, 'LowE'))


def narrow(lo, hi, n, step=6):
    """Like lib.stripes, but as narrow as the engine's velocity humanising (+-5), for instruments with room for the zones."""
    if n == 1:
        return [(0, (lo, hi))]
    edges = list(range(lo, hi + 1, step)) + [hi + 1]
    if edges[-1] - edges[-2] < step // 2:
        edges.pop(-2)
    return [(i % n, (a, b - 1)) for i, (a, b) in enumerate(zip(edges, edges[1:]))]


def meta_steel(key, layer):
    for b, n in STRING:
        if key >= b:
            f = SRC / f'meta-steel/INSGuitarSteel_String{n}_Vel0{layer}_{nm(key, 1, "s")}_01.wav'
            if f.exists():
                return str(f)
    raise KeyError(key)


def in_phase(a, b, up_a, up_b, f, near=.009, reach=.0055):
    """How late the second take of a doubled note should start, in seconds, near 9 ms: where its first three harmonics add to
    those of the first take. On headphones any delay will do, but a phone plays both sides through one speaker, and there an
    unlucky delay cancels the note (the fundamental of D4 lost 19 dB). a, b: the takes; up_a, up_b: their pitch ratios."""
    n = int(.42 * R)
    w = np.hanning(2 * n)[n:]
    X, Y = (np.fft.rfft(np.interp(np.arange(n) * up, np.arange(len(x)), x) * w, 1 << 16) for x, up in ((a, up_a), (b, up_b)))
    fr = np.fft.rfftfreq(1 << 16, 1 / R)
    d = np.arange(near - reach, near + reach, 2 / R)
    score = -.15 * np.abs(d - near) / reach
    for h, g in ((1, 1.0), (2, .7), (3, .4)):
        m = (fr > (h - .2) * f) & (fr < (h + .2) * f)
        cross = X[m].conj() * Y[m]
        score += g * (cross[None] * np.exp(-2j * np.pi * fr[m][None] * d[:, None])).sum(1).real / np.sqrt((np.abs(X[m]) ** 2).sum() * (np.abs(Y[m]) ** 2).sum())
    return float(d[np.argmax(score)])


def steel(lo=40, hi=84, width_=.7, target=-21, quality=3.2):
    """Strummed steel-string: two different takes of every note, left and right and some 9 ms apart, like a guitarist who doubles
    the part. The second take is the neighbouring fret. Neighbouring velocities swap the takes, so no two strums are the same."""
    I = Inst(25, 'Steel Acoustic', quality=quality)
    layers = [(2, 0, 84), (3, 85, 127)]
    secs = lambda k: 1.9 if k < 53 else 1.6 if k < 65 else 1.2 if k < 77 else .9
    keys = [(k, l) for k in range(lo, hi + 1) for l, _, _ in layers]
    xs = notes_for([(meta_steel(k, l), k, secs(k) + .3, .3, [('mono', {}), ('pluck', {}), ('decay', dict(key=k, low=STEEL_LOW, high=STEEL_HIGH)), ('eq', {'bands': [('hp', 85), ('bell', 1050, .8, -1.5), ('high', 6500, 3.0)]}), ('norm', {})], True, .02) for k, l in keys])
    bank_ = {}
    for x, (k, l) in zip(xs, keys):
        x = x / np.abs(x).max()
        need = target - loud(x)
        if need > -.2:
            x = limit(x, -min(3, need + .4), look=.6, rel=25)
            x /= np.abs(x).max()
        g = min(0, target - loud(x))
        y, loop, slope = fundamental_tail(x, k, secs(k) - .12, R, harmonics=16)
        I.n += 1
        lead = int(.016 * R)                             # silence the later take can start in: exact to the sample, unlike a delay
        bank_[k, l] = (Sample(f'steel{k}_{l}', np.r_[np.zeros(lead), y], R, k, loop=(loop[0] + lead, loop[1] + lead)), g, dict(hold=secs(k) - .12, decay=100 / max(slope, 6), sustain_db=-100))
    clip_ = lambda k: min(hi, max(lo, k))
    delays = {}
    for key in range(0, 128):
        if key < lo - 1 or key > hi + 1:
            if key not in (0, hi + 2):
                continue
            span = (0, lo - 2) if key == 0 else (hi + 2, 127)
            pairs = [(clip_(key), clip_(key + (1 if key == 0 else -1)))]
        else:
            span, pairs = (key, key), [(clip_(key), clip_(key + 1)), (clip_(key - 1), clip_(key))]
            pairs = [p if p[0] != p[1] else (hi, hi - 1) if key >= hi else (lo, lo + 1) for p in pairs]     # the two ends of the neck
        for l, v0, v1 in layers:
            for i, v in narrow(v0, v1, len(pairs)):
                ups = [2 ** ((clip_(key) - r) / 12) for r in pairs[i]]
                if (key, l, i) not in delays:
                    delays[key, l, i] = in_phase(*(bank_[r, l][0].data[lead:] for r in pairs[i]), *ups, hz(clip_(key)))
                for side_, r, up in zip((-width_, width_), pairs[i], ups):
                    sm, g, env = bank_[r, l]
                    late = delays[key, l, i] if side_ > 0 else 0.0
                    I.p.zones.append(Zone(sm, key=span, vel=v, gain_db=g, pan=side_, start=lead - round(late * up * R), **env,
                                          release=.28, reverb=.09, attack=.0006, cutoff_hz=19000, vel_to_cutoff_cents=-1200))
    return I


BANJO = SRC / 'ganjo/Common'


def banjo_takes():
    """{key: [file, ...]}: a real banjo, recorded note by note, a quarter tone sharp. Identical files are dropped."""
    out, seen = {}, set()
    for f in sorted(BANJO.glob('*.wav')):
        m = re.search(r'- ([A-G]#?)(\d)(?:_\d+)?$', f.stem)
        digest = hashlib.sha1(f.read_bytes()).hexdigest()
        if m and digest not in seen:
            seen.add(digest)
            out.setdefault(SHARP.index(m[1]) + 12 * (int(m[2]) + 1), []).append(str(f))
    return out


def pick_noise(index):
    """The first 20 ms of a metal finger pick (CC0, see sources.json), high-passed: no pitch, only the contact."""
    x = mono(load(str(SRC / 'banjo-pick/9036.mp3')))
    a = round((2.51, 2.81, 5.88, 6.19)[index % 4] * R)
    z = eq(x[a:a + round(.109 * R)], ('hp', 1600))
    z = z[max(0, int(np.argmax(np.abs(z) > .14 * np.abs(z).max())) - 20):]
    return z / np.abs(z).max() * np.exp(-np.arange(len(z)) / (.012 * R))


def banjo(lo=45, hi=88, secs=1.3):
    """Real banjo head and strings. Every key has up to four takes, its own and those of the neighbouring frets, so a
    three-finger roll never repeats a note exactly."""
    I = Inst(105, 'Banjo', quality=3.6)
    takes = banjo_takes()
    bank_ = {}
    for r, files in takes.items():
        for i, f in enumerate(files):
            x = pluck(mono(load(f, dur=secs + 1)))
            x = retune(x, cents_off(x, r, .03, .25, span=90))
            x = eq(x, ('hp', 170), ('bell', 400, 1.1, -3.0), ('bell', 2300, .9, 3.0), ('high', 4800, 4.5))
            x = x / rms(x[:int(.08 * R)])
            p = pick_noise(r + i) * .55 * np.abs(x[:int(.02 * R)]).max()
            n = min(len(p), len(x))
            x[:n] += p[:n]
            x = cut(comp(x * .16, -14, 2.0, 4, 90, wet=.5), 0, min(secs, len(x) / R), fade=min(.5, len(x) / R * .5), lead=0)
            x /= np.abs(x).max()
            x = limit(x, -2.5, look=.5, rel=15)
            x /= np.abs(x).max()
            I.n += 1
            bank_[r, i] = (Sample(f'banjo{r}_{i}', x, R, r), -loud(x, .1))
    roots = sorted(takes)
    top = min(g for _, g in bank_.values())
    for key in range(0, 128):
        if lo <= key <= hi or key in (0, hi + 1):
            span = (0, lo - 1) if key == 0 else (hi + 1, 127) if key > hi else (key, key)
            near = sorted(roots, key=lambda r: (abs(r - min(hi, max(lo, key))), r))
            use = [(r, i) for r in near if abs(r - key) <= 1 for i in range(len(takes[r]))][:4] or [(near[0], i) for i in range(min(3, len(takes[near[0]])))]
            for i, v in narrow(0, 127, len(use)):
                sm, g = bank_[use[i]]
                I.p.zones.append(Zone(sm, key=span, vel=v, gain_db=g - top - 9, release=.38, reverb=.07, attack=.0005, cutoff_hz=17000, vel_to_cutoff_cents=-1400))
    return I


def mandolin(lo=55, hi=88, secs=1.1):
    """Pairs of short steel strings on a small body, for the off-beat chop of a string band. Every note is a course: two
    recordings of the strumstick (another dynamic, or the next fret), a few cents and milliseconds apart."""
    I = Inst(106, 'Mandolin', quality=3.6)
    folder = SRC / 'strumstick/Chordophones/Composite Chordophones/Strumstick/Finger'
    notes_ = {}
    for f in sorted(folder.glob('*_vl[23]_rr*.wav')):
        m = re.search(r'Main_([A-G]#?)(\d)_vl(\d)', f.stem)
        k = SHARP.index(m[1]) + 12 * (int(m[2]) + 2)
        x = pluck(mono(load(str(f), dur=secs + .6)))
        x = retune(x, cents_off(x, k, .03, .3, span=95))
        x = eq(x, ('hp', 185), ('bell', 330, 1.2, -3.0), ('bell', 620, 1.1, 2.0), ('bell', 2700, .8, 4.5), ('high', 5500, 5.0))
        notes_.setdefault(k, []).append(x / rms(x[:int(.06 * R)]))
    roots = sorted(notes_)
    bank_ = {}
    for r in roots:
        for i in (0, 1):
            a = notes_[r][i % len(notes_[r])]
            near = min((q for q in roots if q != r), key=lambda q: abs(q - r))
            b = notes_[near][(i + 1) % len(notes_[near])]
            b = soxr.resample(b, R * 2 ** (((r - near) + (.055 if i else -.05)) / 12), R)
            late = int((.0035 + .0015 * i) * R)
            n = int(secs * R)
            y = pad_to(a, n)[:n] + .85 * np.r_[np.zeros(late), pad_to(b, n)][:n]
            p = pick_noise(r + i) * .4 * np.abs(y[:int(.01 * R)]).max()
            y[:len(p)] += p
            y = cut(y, 0, secs, fade=.45, lead=0)
            y = limit(y / np.abs(y).max(), -3, look=.5, rel=15)
            y /= np.abs(y).max()
            I.n += 1
            bank_[r, i] = (Sample(f'mando{r}_{i}', y, R, r), -loud(y, .06))
    top = min(g for _, g in bank_.values())
    for key in (0, *range(lo, hi + 1), hi + 1):
        span = (0, lo - 1) if key == 0 else (hi + 1, 127) if key > hi else (key, key)
        near = sorted(roots, key=lambda r: (abs(r - min(hi, max(lo, key))), r))
        use = [(r, i) for r in near[:2] if abs(r - near[0]) <= 2 for i in (0, 1)]
        for i, v in narrow(0, 127, len(use)):
            sm, g = bank_[use[i]]
            I.p.zones.append(Zone(sm, key=span, vel=v, gain_db=g - top - 6, release=.10, reverb=.08, attack=.0005, cutoff_hz=17500, vel_to_cutoff_cents=-1200))
    return I


def volume_pedal(x, falls=((900, 1.4), (2800, 3.0), (99999, 6.0)), rise=.12, pick=.07, most=28):
    """The foot of a steel player: closed for the pick, then opening further and further while the strings die away, so the note
    sings on. In three bands, because a steel bar lets the high partials ring longer than a finger does: falls = (up to Hz, dB per
    second that remain)."""
    t = np.arange(len(x)) / R
    out, lo = np.zeros(len(x)), 0
    win = np.hanning(int(.16 * R)); win /= win.sum()
    ref = rms(x[int(.10 * R):int(.30 * R)])
    for hi, fall in falls:
        band = x if (lo, hi) == (0, 99999) else eq(x, *([('hp', lo, 4)] if lo else []), *([('lp', hi, 4)] if hi < 20000 else []))
        env = np.sqrt(np.maximum(signal.fftconvolve(band ** 2, win, 'same'), 0)) + 1e-9
        at = int(.12 * R)
        env[:at] = env[at]                                      # do not follow the pick
        want = env[at] * lin(-fall * np.maximum(t - .12, 0))
        g = np.minimum(want / env, lin(most))
        out += band * signal.fftconvolve(g, win, 'same')
        lo = hi
    s = np.clip(t / rise, 0, 1)
    return out * (pick + (1 - pick) * s * s * (3 - 2 * s)) / ref


def pedal_steel(lo=48, hi=87, secs=3.7, shake=9, tone=(('hp', 115), ('bell', 1500, .9, -2.0), ('bell', 3000, .8, 1.5), ('high', 5200, 1.0), ('lp', 7800))):
    """Pedal steel for ballads: a solid-body guitar recorded direct (CC0), played as a steel is played.

    Keys 48-87: a picked string under the volume pedal, with the slow shake of the bar.
    Key - 48 (0-39): the same pitch reached from a semitone above, without a new pick: the fourth that resolves to the third.
    Key + 48 (96-127): reached from a tone below: a pedal pressed while the string rings. The app writes them (pedalSteel.js)."""
    from recorded import amp
    I = Inst(107, 'Pedal Steel', quality=3.8)
    folder = SRC / 'fsbs-direct/samples/bridge'
    takes = {}
    for f in sorted(folder.glob('*.wav')):
        m = re.match(r'([A-G]#?)(\d)_s(\d)', f.stem)
        k = SHARP.index(m[1]) + 12 * (int(m[2]) + 1)
        if lo <= k <= hi and 'soft' not in f.stem:
            takes.setdefault(k, []).append(f)
    roots = sorted(takes)
    bank_ = {}
    for r in roots:
        best = max({f.stem.split('_')[1] for f in takes[r]})            # the thinnest string that has the note
        fs = [f for f in takes[r] if f.stem.split('_')[1] == best][:2]
        for i in (0, 1):
            x = mono(load(str(fs[i % len(fs)]), dur=secs + 1.4))
            x = pluck(x)
            x = retune(x, cents_off(x, r, .10, .6, span=95))
            x = volume_pedal(eq(x, ('hp', 90)))
            y = amp.amplify(x, 'open', .62, 1.05, -26)
            y = eq(y, *tone, ('bell', 1.1 * hz(r), 1.0, 4.0))             # the string itself, under all that ringing metal
            y = comp(y, -20, 2.0, 30, 260)
            y = y / np.abs(y).max()
            g = -loud(y[int(.1 * R):int(1.1 * R)], .4)
            y, loop, slope = fundamental_tail(y, r, secs - .15, R, harmonics=18)
            I.n += 1
            bank_[r, i] = (Sample(f'psteel{r}_{i}', y, R, r, loop=loop), g, dict(hold=secs - .15, decay=100 / max(slope, 1.5), sustain_db=-100))
    top = min(g for _, g, _ in bank_.values())
    bar = dict(vib_hz=5.3, vib_cents=shake, vib_delay=.55, reverb=.34, chorus=.05, cutoff_hz=15000, vel_to_cutoff_cents=-900)
    skip = int(.30 * R)
    for a, b, r in [(a, b, r) for r, (a, b) in spans(roots, lo, hi).items()]:
        for i, v in narrow(0, 127, 2):
            sm, g, env = bank_[r, i]
            args = dict(vel=v, gain_db=g - top - 9, **env, **bar)
            I.p.zones.append(Zone(sm, key=(40 if a == lo else a, 95 if b == hi else b), attack=.002, release=.22, **args))
            late = dict(args, hold=env['hold'] - .30)
            I.p.zones.append(Zone(sm, key=(a - 48, b - 48), root=r - 48, start=skip, attack=.035, release=.22, glide_cents=100, glide_time=.13, **late))
            if a + 48 <= 127:
                I.p.zones.append(Zone(sm, key=(a + 48, min(127, b + 48)), root=r + 48, start=skip, attack=.035, release=.22, glide_cents=-200, glide_time=.15, **late))
    return I


def bowed(x, secs, rate=R):
    """From just before the bow catches, slow swells reduced but not removed."""
    m = np.sqrt((x ** 2).mean(axis=1)) if x.ndim == 2 else np.abs(x)
    n = int(.04 * rate)
    e = np.convolve(m, np.ones(n) / n, mode='same')
    med = np.median(e[len(e) // 5:len(e) * 3 // 4])
    a = max(0, int(np.argmax(e > .33 * med)) - int(.035 * rate))
    y = x[a:a + int(secs * rate)]
    k = int(.5 * rate)
    p2 = y ** 2 if y.ndim == 1 else (y ** 2).mean(1)
    lv = np.sqrt(signal.fftconvolve(np.pad(p2, k, mode='reflect'), np.hanning(2 * k + 1) / k, mode='valid')) + 1e-6
    g = np.clip(np.median(lv) / lv, .5, 3.0) ** .8
    tt = np.arange(len(y)) / rate
    g = 1 + (g - 1) * np.clip((tt - .05) / .25, 0, 1)
    g[:int(.3 * rate)] = np.maximum(g[:int(.3 * rate)], np.clip(np.median(lv) / lv[int(.3 * rate)], .7, 2.2))
    return y * (g if y.ndim == 1 else g[:, None])


def pad_loop(y, start, length, xfade=.7, rate=R):
    """Loop a dense, uncorrelated sound: equal-power crossfade, best-matching splice."""
    a, n, k = int(start * rate), int(length * rate), int(xfade * rate)
    best, off = -9, 0
    ref = mono(y[a - k:a]) if y.ndim == 2 else y[a - k:a]
    for d in range(-int(.12 * rate), int(.12 * rate), 7):
        j = a + n + d
        if j > len(y):
            break
        s = mono(y[j - k:j]) if y.ndim == 2 else y[j - k:j]
        c = float((ref * s).sum() / (np.sqrt((ref ** 2).sum() * (s ** 2).sum()) + 1e-12))
        if c > best:
            best, off = c, d
    j = a + n + off
    w = np.linspace(0, 1, k)[:, None] if y.ndim == 2 else np.linspace(0, 1, k)
    p = .5 if best < .3 else .5 + .5 * min(1, (best - .3) / .5)            # equal power for noise-like, linear for matching waves
    z = y[:j].copy()
    z[j - k:j] = y[j - k:j] * (1 - w) ** p + y[a - k:a] * w ** p
    return np.concatenate([z, z[a:a + int(.03 * rate)]]), (a, j), best


V = 'vsco/Strings/'
SECTIONS = {
    'violin': ([(k, f'{V}Violin Section/susVib/VlnEns_susVib_{{}}_v2.wav') for k in (55, 57, 59, 62, 66, 69, 72, 76, 79, 83, 86)]),
    'cello': ([(k, f'{V}Cello Section/susvib/susvib_{{}}_v3_1.wav') for k in (36, 40, 43, 47, 50, 53, 57, 60, 64, 67, 71, 74, 77)]),
}


def _section_note(root, pat, secs=5.6):
    """One recorded section note, left as it is: natural bow start, a hall around it, only very slow swells evened out.
    (Blind tests, 2026-12-23: the plain violin section scored 7.0, layering several sections or a multiplied solo cello 2-5.)"""
    from recorded.drums import room_ir
    x = load(pat)
    x = x[max(0, onset(x, .2) - int(.06 * R)):][:int((secs + .6) * R)]
    x = retune(x, cents_off(x, root, .8, 1.5, span=60))
    x = stereo(x)
    k = int(.8 * R)
    lv = np.sqrt(signal.fftconvolve(np.pad((x ** 2).mean(1), k, mode='reflect'), np.hanning(2 * k + 1) / k, mode='valid')) + 1e-6
    t = np.arange(len(x)) / R
    g = 1 + (np.clip(np.median(lv) / lv, .6, 1.7) - 1) * np.clip((t - .6) / .8, 0, 1)
    x = x * g[:, None] / rms(x)
    ir = room_ir(rt=1.9, bright=.4, pre=16, size=1.9, seed=77)
    wet = np.stack([signal.fftconvolve(eq(x[:, c], ('hp', 140)), ir[:, c])[:len(x)] for c in (0, 1)], 1)
    y = x + wet * lin(-6)
    return eq(y, ('hp', max(45, .7 * hz(root))), ('bell', 290, .9, -1.5), ('bell', 3300, 1.0, -1.5), ('high', 9000, 1.5))


def _sjob(a):
    return _section_note(*a)


def strings():
    I = Inst(48, 'String Section', quality=3.0)
    rows = [(k, str(SRC / pat.format(nm(k, 2)))) for k, pat in SECTIONS['cello'] if k <= 53] + [(k, str(SRC / pat.format(nm(k, 2)))) for k, pat in SECTIONS['violin']]
    rows = [r for r in rows if r[0] != 57]
    with ProcessPoolExecutor(8) as ex:
        xs = list(ex.map(_sjob, rows))
    sp = spans([k for k, _ in rows])
    for (k, _), x in zip(rows, xs):
        x, loop, q = pad_loop(x, 1.5, 2.5, xfade=.85)
        x = x / np.abs(x).max()
        g = min(0, -17 - loud(x, 1.0))
        rate = 32000
        for c, pan in ((0, -1), (1, 1)):
            y = x[:, c] if rate == R else soxr.resample(x[:, c], R, rate, 'VHQ')
            lp = loop if rate == R else tuple(int(round(v * rate / R)) for v in loop)
            I.n += 1
            s = Sample(f'str{k}_{c}', y, rate, k, loop=lp)
            # firm strokes start further into the bow: short accents speak at once, soft chords swell in
            for vel, skip in (((0, 62), 0), ((63, 92), .045), ((93, 127), .085)):
                I.p.zones.append(Zone(s, key=sp[k], vel=vel, start=int(skip * rate), gain_db=g, pan=pan, attack=.02 if not skip else .008, release=1.15, reverb=.14,
                                      cutoff_hz=16000, vel_to_cutoff_cents=-1700))
    return I


BUILD = {
    '0:0': lambda: __import__('recorded.piano_lab', fromlist=['x']).final('stein2'),
    '0:3': lambda: __import__('recorded.piano_lab', fromlist=['x']).final('knight2'),
    '0:25': steel, '0:32': upright, '0:48': strings, '0:105': banjo, '0:106': mandolin, '0:107': pedal_steel,
    '0:33': lambda: ebass(33, 'Finger Bass', 'Finger'), '0:34': lambda: ebass(34, 'Pick Bass', 'Pick'),
}

if __name__ == '__main__':
    for key in sys.argv[1:]:
        t = time.time()
        BUILD[key]().write()
        print(f'  {time.time() - t:.0f} s')
