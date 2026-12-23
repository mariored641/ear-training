"""Studio tools for turning raw recordings into small, playable packs.

Audio is float64, shape (n,) for mono or (n, 2) for stereo, at R = 44100 unless a function says otherwise.
Every processor accepts both shapes and links the channels (the stereo image never wanders).
"""
from __future__ import annotations

import functools
import json
import math
import sys
from pathlib import Path

import numba as nb
import numpy as np
import soundfile as sf
import soxr
from scipy import signal
from scipy.optimize import minimize_scalar

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
from generator.sf3 import Patch, Sample, Zone, validate_sf3, write_sf3  # noqa: E402,F401

SRC = ROOT / '.cache' / 'sources'
R = 44100
NOTE = {'c': 0, 'c#': 1, 'db': 1, 'd': 2, 'd#': 3, 'eb': 3, 'e': 4, 'f': 5, 'f#': 6, 'gb': 6, 'g': 7, 'g#': 8, 'ab': 8, 'a': 9, 'a#': 10, 'bb': 10, 'b': 11}


def key_of(name, octave_shift=1):
    """'eb2' -> 39 (c4 = 60). octave_shift=2 for libraries that call middle C 'c3'."""
    i = 2 if len(name) > 2 and name[1] in '#b' else 1
    return NOTE[name[:i].lower()] + 12 * (int(name[i:]) + octave_shift)


def hz(key):
    return 440.0 * 2 ** ((key - 69) / 12)


def lin(db):
    return 10 ** (db / 20)


def db(x):
    return 20 * math.log10(max(float(x), 1e-12))


# ── files ───────────────────────────────────────────────────────────────────

def load(path, rate=R, start=0.0, dur=None):
    """Read a file (path relative to the source cache or absolute) and resample it with soxr VHQ."""
    p = Path(path)
    p = p if p.is_absolute() else SRC / p
    with sf.SoundFile(p) as f:
        f.seek(int(start * f.samplerate))
        x = f.read(-1 if dur is None else int(dur * f.samplerate), always_2d=True)
        sr = f.samplerate
    if sr != rate:
        x = soxr.resample(x, sr, rate, 'VHQ')
    return x[:, 0] if x.shape[1] == 1 else x


def mono(x):
    return x if x.ndim == 1 else x.mean(axis=1)


def stereo(x, pan=0.0):
    """Mono -> stereo with a constant-power pan (-1..1); stereo in -> balance."""
    a = (pan + 1) * math.pi / 4
    gl, gr = math.cos(a) * math.sqrt(2), math.sin(a) * math.sqrt(2)
    if x.ndim == 1:
        return np.stack([x * gl, x * gr], 1)
    return x * np.array([min(gl, 1.0), min(gr, 1.0)]) if pan else x


def width(x, amount):
    """0 = mono, 1 = as recorded, >1 = wider."""
    m, s = (x[:, 0] + x[:, 1]) / 2, (x[:, 0] - x[:, 1]) / 2 * amount
    return np.stack([m + s, m - s], 1)


def mono_below(x, f=140):
    """Keep the bottom end in the centre."""
    s = (x[:, 0] - x[:, 1]) / 2
    m = (x[:, 0] + x[:, 1]) / 2
    s = _sos(s, signal.butter(2, f, 'highpass', fs=R, output='sos'))
    return np.stack([m + s, m - s], 1)


def pad_to(x, n):
    return x if len(x) >= n else np.concatenate([x, np.zeros((n - len(x),) + x.shape[1:])])


def mix(*parts):
    """Sum of (signal, gain_db) of any lengths; mono parts are centred when any part is stereo."""
    st = any(p[0].ndim == 2 for p in parts)
    n = max(len(p[0]) for p in parts)
    out = np.zeros((n, 2) if st else n)
    for x, g in parts:
        y = stereo(x) if st and x.ndim == 1 else x
        out[:len(y)] += y * lin(g)
    return out


# ── time ────────────────────────────────────────────────────────────────────

def envelope(x, ms=1.0, rate=R):
    """Peak-ish envelope, linked across channels."""
    a = np.abs(x) if x.ndim == 1 else np.abs(x).max(axis=1)
    n = max(1, int(ms * rate / 1000))
    return signal.lfilter([1.0], [1, -math.exp(-1 / n)], a) * (1 - math.exp(-1 / n)) if n > 1 else a


def onset(x, frac=0.06, within=1.5, rate=R):
    """Index where the hit really starts: the first crossing of `frac` of the peak, walked back to quiet."""
    a = np.abs(x) if x.ndim == 1 else np.abs(x).max(axis=1)
    a = a[:int(within * rate)]
    i = int(np.argmax(a > frac * a.max()))
    floor = frac * 0.12 * a.max()
    lo = max(0, i - int(0.004 * rate))
    quiet = np.flatnonzero(a[lo:i] < floor)
    return lo + (int(quiet[-1]) if len(quiet) else 0)


def pluck(x, frac=.3, lead=.0012, rate=R):
    """Cut at the real pluck. A pick or finger touches the string 10 to 45 ms before it lets go, and onset() stops at that
    touch: every note then speaks late by a different amount and chords smear. Here: the 1.5 ms envelope passes `frac` of its
    peak, then back at most 6 ms to the quietest point before it."""
    m = np.abs(x.mean(1)) if x.ndim == 2 else np.abs(x)
    n = int(.0015 * rate)
    e = np.sqrt(np.convolve(m ** 2, np.ones(n) / n, 'same'))[:int(.3 * rate)]
    i = int(np.argmax(e >= frac * e.max()))
    lo = max(0, i - int(.006 * rate))
    j = lo + int(np.argmin(e[lo:i + 1])) if i > lo else i
    y = x[max(0, max(j, i - int(.004 * rate)) - int(lead * rate)):].copy()
    f = int(.0008 * rate)
    y[:f] *= np.linspace(0, 1, f) if x.ndim == 1 else np.linspace(0, 1, f)[:, None]
    return y


DECAY_EDGES = (180, 400, 800, 1600, 3200, 6400)
DECAY_WINDOWS = ((0, .03), (.03, .15), (.15, .5), (.5, 1.2), (1.2, 2.2))


def decay_bands(m, rate=R):
    """Seven bands that add up exactly to the input (differences of linear-phase low-passes, half an octave wide)."""
    n = 1
    while n < len(m) + 4096:
        n *= 2
    X, f = np.fft.rfft(m, n), np.fft.rfftfreq(n, 1 / rate)
    low = [np.fft.irfft(X * np.cos(np.clip((np.log2(np.maximum(f, 1) / e) + .25) / .5, 0, 1) * np.pi / 2) ** 2, n)[:len(m)] for e in DECAY_EDGES]
    return [low[0]] + [b - a for a, b in zip(low, low[1:])] + [m - low[-1]]


def decay_levels(m, rate=R):
    """dB of each band in each time window, relative to the first half second of the note."""
    ref = rms(m[:int(.5 * rate)]) + 1e-12
    bands = decay_bands(m, rate)
    return np.array([[20 * np.log10(rms(b[int(a * rate):int(c * rate)]) / ref + 1e-6) if int(a * rate) < len(m) - 64 else np.nan for b in bands] for a, c in DECAY_WINDOWS])


def reshape_decay(m, goal, strength=.85, up=9, down=-24, rounds=3, rate=R):
    """Give a mono note the decay of `goal` (5 windows x 7 bands, dB): how fast each part of the spectrum dies away is most of
    what tells a guitar in a room from a pickup or a synth. Gains move slowly between the window centres, so nothing pumps."""
    t, centres = np.arange(len(m)) / rate, [0, .07, .30, .80, 1.7]
    bands, gain, y = decay_bands(m, rate), np.zeros((5, 7)), m.copy()
    for _ in range(rounds):
        d = (goal - decay_levels(y, rate)) * strength
        gain = np.clip(gain + np.nan_to_num(d), down, up)
        y = sum(b * 10 ** (np.interp(t, centres, gain[:, i]) / 20) for i, b in enumerate(bands))
        y *= rms(m[:int(.5 * rate)]) / rms(y[:int(.5 * rate)])
    return y


def cut(x, start, dur, fade=0.03, lead=0.0004, rate=R):
    """Slice from an onset (keeping `lead` seconds before it) and fade the end smoothly to zero."""
    s = max(0, start - int(lead * rate))
    y = x[s:s + int(dur * rate)].copy()
    k = min(len(y), max(8, int(fade * rate)))
    w = np.cos(np.linspace(0, np.pi / 2, k)) ** 2
    y[-k:] *= w if y.ndim == 1 else w[:, None]
    j = min(len(y), max(4, int(lead * rate)))
    r = np.sin(np.linspace(0, np.pi / 2, j)) ** 2
    y[:j] *= r if y.ndim == 1 else r[:, None]
    return y


def decay_to(x, t0, t1, rate=R):
    """Extra exponential damping from t0 so the sound is 60 dB down at t1 (shorter ring, still natural)."""
    t = np.arange(len(x)) / rate
    g = np.where(t > t0, 10 ** (-3 * (t - t0) / max(1e-3, t1 - t0)), 1.0)
    return x * (g if x.ndim == 1 else g[:, None])


# ── tone ────────────────────────────────────────────────────────────────────

def _sos(x, sos):
    return signal.sosfilt(sos, x, axis=0)


def _rbj(kind, f, q=0.707, gain=0.0, rate=R):
    w = 2 * math.pi * min(f, rate * 0.49) / rate
    c, s = math.cos(w), math.sin(w)
    a = s / (2 * q)
    A = 10 ** (gain / 40)
    if kind == 'bell':
        b, d = (1 + a * A, -2 * c, 1 - a * A), (1 + a / A, -2 * c, 1 - a / A)
    elif kind in ('low', 'high'):
        k = 2 * math.sqrt(A) * a
        z = c if kind == 'low' else -c
        b = (A * ((A + 1) - (A - 1) * z + k), 2 * A * ((A - 1) - (A + 1) * z), A * ((A + 1) - (A - 1) * z - k))
        d = ((A + 1) + (A - 1) * z + k, -2 * ((A - 1) + (A + 1) * z), (A + 1) + (A - 1) * z - k)
        if kind == 'high':
            b, d = (b[0], -b[1], b[2]), (d[0], -d[1], d[2])
    elif kind == 'hp':
        b, d = ((1 + c) / 2, -(1 + c), (1 + c) / 2), (1 + a, -2 * c, 1 - a)
    elif kind == 'lp':
        b, d = ((1 - c) / 2, 1 - c, (1 - c) / 2), (1 + a, -2 * c, 1 - a)
    else:
        raise ValueError(kind)
    return np.array([[*(v / d[0] for v in b), *(v / d[0] for v in d)]])


def eq(x, *bands, rate=R):
    """bands: ('hp', f[, order]) ('lp', f[, order]) ('low', f, dB) ('high', f, dB) ('bell', f, q, dB). Minimum phase."""
    for band in bands:
        kind, f = band[0], band[1]
        if kind in ('hp', 'lp'):
            x = _sos(x, signal.butter(band[2] if len(band) > 2 else 2, min(f, rate * 0.49), {'hp': 'highpass', 'lp': 'lowpass'}[kind], fs=rate, output='sos'))
        elif kind in ('low', 'high'):
            x = _sos(x, _rbj(kind, f, 0.707, band[2], rate))
        else:
            x = _sos(x, _rbj('bell', f, band[2], band[3], rate))
    return x


def match_eq(x, target_db, freqs, rate=R, limit=9.0, taps=2049):
    """Linear-phase correction by the curve target_db(freqs), clipped to ±limit dB. For gentle tone matching."""
    g = np.clip(np.interp(np.linspace(0, rate / 2, 1025), freqs, target_db), -limit, limit)
    h = signal.firwin2(taps, np.linspace(0, 1, 1025), 10 ** (g / 20))
    y = signal.fftconvolve(x, h if x.ndim == 1 else h[:, None], axes=0)
    return y[taps // 2:taps // 2 + len(x)]


THIRD = np.array([50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000])
_CURVES = Path(__file__).parent / 'curves.json'
CURVES = json.loads(_CURVES.read_text()) if _CURVES.exists() else {}


def tone_curve(x, target_db, freqs, rate=R, limit=12.0, size=4096):
    """match_eq() without pre-ringing: the same smooth curve as a minimum-phase filter, so a pick stays a pick."""
    f = np.fft.rfftfreq(size, 1 / rate)
    g = np.clip(np.interp(f, freqs, target_db), -limit, limit) * np.log(10) / 20
    c = np.fft.irfft(g)
    c[1:size // 2] *= 2
    c[size // 2 + 1:] = 0
    h = np.fft.irfft(np.exp(np.fft.rfft(c)))[:size // 2]
    return signal.fftconvolve(x, h if x.ndim == 1 else h[:, None], axes=0)[:len(x)]


# ── dynamics ────────────────────────────────────────────────────────────────

@nb.njit(cache=True)
def _smooth(level, att, rel):
    out = np.empty_like(level)
    e = level[0]
    for i in range(len(level)):
        k = att if level[i] > e else rel
        e = level[i] + (e - level[i]) * k
        out[i] = e
    return out


def comp(x, thr, ratio=3.0, att=5.0, rel=90.0, knee=6.0, wet=1.0, makeup=0.0, rate=R):
    """Feed-forward compressor in the log domain (times in ms). wet < 1 = parallel compression."""
    a = np.abs(x) if x.ndim == 1 else np.abs(x).max(axis=1)
    lv = 20 * np.log10(np.maximum(a, 1e-7))
    over = lv - thr
    gr = np.where(over <= -knee / 2, 0.0, np.where(over >= knee / 2, over, (over + knee / 2) ** 2 / (2 * knee))) * (1 - 1 / ratio)
    g = -_smooth(gr, math.exp(-1 / (att * rate / 1000)), math.exp(-1 / (rel * rate / 1000))) + makeup
    g = 10 ** (g / 20)
    y = x * (g if x.ndim == 1 else g[:, None])
    return y if wet >= 1 else x * (1 - wet) + y * wet


def transient(x, attack=0.0, sustain=0.0, fast=1.0, slow=25.0, rate=R):
    """Transient designer: dB added to the attack and to the body, driven by two envelope followers."""
    a = np.abs(x) if x.ndim == 1 else np.abs(x).max(axis=1)
    c = lambda ms: math.exp(-1 / (ms * rate / 1000))
    f, s = _smooth(a, c(fast * 0.3), c(60)), _smooth(a, c(slow), c(60))
    r = np.clip((20 * np.log10((f + 1e-6) / (s + 1e-6))) / 12, 0, 1)
    g = 10 ** ((attack * r + sustain * (1 - r)) / 20)
    g = signal.lfilter([1 - c(0.4)], [1, -c(0.4)], g)
    return x * (g if x.ndim == 1 else g[:, None])


def sat(x, drive=6.0, asym=0.0, wet=1.0, rate=R):
    """Tape/tube-like soft saturation, 4x oversampled. drive in dB into tanh; level is kept roughly constant."""
    n = len(x)
    y = signal.resample_poly(x, 4, 1, axis=0)
    p = np.abs(y).max() + 1e-12
    k = lin(drive)
    z = np.tanh((y / p) * k + asym) - math.tanh(asym)
    z = signal.resample_poly(z, 1, 4, axis=0)[:n]
    z -= z.mean(axis=0)
    z *= rms(x) / (rms(z) + 1e-12)
    return x * (1 - wet) + z * wet


def limit(x, ceiling=0.0, look=1.5, rel=60.0, rate=R):
    """Look-ahead peak limiter (dB ceiling)."""
    a = np.abs(x) if x.ndim == 1 else np.abs(x).max(axis=1)
    n = max(1, int(look * rate / 1000))
    need = np.minimum(1.0, lin(ceiling) / np.maximum(a, 1e-9))
    from scipy.ndimage import minimum_filter1d
    g = minimum_filter1d(need, 2 * n + 1)
    g = 1 - _smooth(1 - g, 0.0, math.exp(-1 / (rel * rate / 1000)))
    w = np.hanning(2 * n + 3)[1:-1]
    g = np.minimum(np.convolve(np.pad(g, n, mode='edge'), w / w.sum(), mode='valid'), 1.0)
    return x * (g if x.ndim == 1 else g[:, None])


# ── measuring ───────────────────────────────────────────────────────────────

def rms(x):
    return float(np.sqrt(np.mean(np.square(x))) + 1e-20)


@functools.lru_cache
def _kw(rate):
    from generator.dsp import _k_weight_filters
    return _k_weight_filters(rate)


def loud(x, win=0.4, rate=R):
    """Loudest K-weighted window in dB (LUFS-like, channels summed as in BS.1770). win=0.08 suits drums."""
    y = x if x.ndim == 2 else x[:, None]
    for b, a in _kw(rate):
        y = signal.lfilter(b, a, y, axis=0)
    p = (y ** 2).sum(axis=1)
    n = min(len(p), int(win * rate))
    c = np.cumsum(np.concatenate([[0.0], p]))
    return -0.691 + 10 * math.log10(max((c[n:] - c[:-n]).max() / n, 1e-14)) if len(p) else -140.0


def cents_off(x, key, at=0.06, dur=0.5, rate=R, span=80):
    """Tuning error in cents against `key`, from a harmonic comb (safe when the fundamental is weak)."""
    y = mono(x)[int(at * rate):int((at + dur) * rate)]
    n = 1 << 18
    spec = np.abs(np.fft.rfft(y * np.hanning(len(y)), n))
    spec = np.sqrt(spec)
    top = min(12, int(0.4 * rate / hz(key)))
    h = np.arange(1, max(2, top + 1))

    def score(c):
        return -float(np.interp(hz(key + c / 100) * h * n / rate, np.arange(len(spec)), spec).sum())
    grid = np.arange(-span, span + 1, 2.0)
    best = grid[int(np.argmin([score(c) for c in grid]))]
    return float(minimize_scalar(score, bounds=(best - 3, best + 3), method='bounded').x)


def retune(x, cents):
    """Resample so that a sound `cents` sharp comes down to pitch."""
    if abs(cents) < 0.3:
        return x
    return soxr.resample(x, R, R * 2 ** (cents / 1200), 'VHQ')


def bands(x, edges=(20, 60, 120, 250, 500, 1000, 2000, 4000, 8000, 16000), rate=R):
    """Energy per band in dB relative to the total: a quick look at the tone."""
    y = mono(x)
    s = np.abs(np.fft.rfft(y)) ** 2
    f = np.fft.rfftfreq(len(y), 1 / rate)
    e = np.array([s[(f >= a) & (f < b)].sum() for a, b in zip(edges[:-1], edges[1:])]) + 1e-20
    return np.round(10 * np.log10(e / e.sum()), 1)


# ── packing ─────────────────────────────────────────────────────────────────

class Reel:
    """Many short hits in one Ogg stream per channel (saves ~4 KB of codebook headers per hit).

    reel = Reel('sn', quality=4)
    h = reel.add(stereo_or_mono_hit)            # each hit is normalised; its level comes back through `gain`
    zones += reel.zones(h, key=38, vel=(80, 95), gain_db=-6)
    """

    def __init__(self, name, quality=4.0, rate=R, gap=0.012, channels=2):
        self.name, self.quality, self.rate, self.gap, self.channels = name, quality, rate, gap, channels
        self.parts, self.pos, self.hits, self._samples = [[] for _ in range(channels)], 0, [], None

    def add(self, x):
        assert self._samples is None, 'reel already closed'
        x = np.stack([x] * self.channels, 1) if self.channels == 2 and x.ndim == 1 else x
        x = x[:, None] if x.ndim == 1 else x
        if self.rate != R:
            x = soxr.resample(x, R, self.rate, 'VHQ')
        peak = float(np.abs(x).max()) + 1e-12
        n = len(x)
        for c in range(self.channels):
            self.parts[c] += [x[:, c] / peak * 0.97, np.zeros(int(self.gap * self.rate))]
        self.hits.append((self.pos, self.pos + n, db(peak / 0.97)))
        self.pos += n + int(self.gap * self.rate)
        return len(self.hits) - 1

    def samples(self):
        if self._samples is None:
            tags = ['L', 'R'] if self.channels == 2 else ['']
            self._samples = [Sample(f'{self.name}{t}'[:20], np.concatenate(p), self.rate, 60, quality=self.quality)
                             for t, p in zip(tags, self.parts)]
        return self._samples

    def zones(self, hit, key, vel=(0, 127), gain_db=0.0, tune_cents=0.0, width=1.0, pan=0.0, **kw):
        """One zone (mono) or two (hard left/right scaled by `width`)."""
        a, b, g = self.hits[hit]
        kw = {'one_shot': True, 'scale_tuning': 0, **kw}
        key = key if isinstance(key, tuple) else (key, key)
        sm = self.samples()
        pans = [max(-1, min(1, pan - width)), max(-1, min(1, pan + width))] if self.channels == 2 else [pan]
        # A mono zone panned hard is as loud as one side of a stereo file, a centred one 3 dB less per side
        return [Zone(s, key=key, vel=vel, start=a, end=b, gain_db=gain_db + g, pan=p, tune_cents=tune_cents, **kw)
                for s, p in zip(sm, pans)]


def stripes(lo, hi, n, step=2):
    """Split a velocity range into narrow stripes dealt out to n takes: [(take, (v0, v1)), ...].

    FluidSynth has no round robin. The engine humanises every velocity, so neighbouring stripes with different
    takes mean that repeated hits practically never play the same recording twice. Each take gets at most two
    stripes per layer (SF2 files hold 65535 generators, and narrower stripes would not sound different).
    """
    step = max(step, math.ceil((hi - lo + 1) / (2 * n)) if n > 1 else hi - lo + 1)
    out, v, i = [], lo, 0
    while v <= hi:
        e = min(hi, v + step - 1)
        if hi - e < max(1, step // 2):
            e = hi
        out.append((i % n, (v, e)))
        v, i = e + 1, i + 1
    return out
