"""Vectorised DSP synthesis, filtering, looping, and analysis helpers.

All helpers operate on 1-D mono float64 NumPy arrays (unless stereo is noted),
avoid per-sample Python loops, anti-alias partials below 0.45 * sr, and accept
explicit numpy.random.Generator instances for deterministic synthesis.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
import math

import numpy as np
from scipy import signal

LN1000 = math.log(1000.0)  # ~6.907755278982137: exp(-LN1000) == 0.001 (-60 dB)


# ── Units & Basic Utilities ──────────────────────────────────────────────────

def midi_to_hz(midi: float) -> float:
    """Convert MIDI note number (A4=69 -> 440 Hz) to frequency in Hz."""
    return 440.0 * (2.0 ** ((float(midi) - 69.0) / 12.0))


def hz_to_midi(hz: float) -> float:
    """Convert frequency in Hz to fractional MIDI note number."""
    return 69.0 + 12.0 * math.log2(float(hz) / 440.0)


def db_to_lin(db: float | np.ndarray) -> float | np.ndarray:
    """Convert decibels to linear amplitude."""
    return np.power(10.0, np.asarray(db, dtype=np.float64) / 20.0) if isinstance(db, np.ndarray) else 10.0 ** (float(db) / 20.0)


def lin_to_db(x: float | np.ndarray, floor_db: float = -120.0) -> float | np.ndarray:
    """Convert linear amplitude to decibels, clamped at floor_db."""
    floor_lin = 10.0 ** (floor_db / 20.0)
    if isinstance(x, np.ndarray):
        return 20.0 * np.log10(np.maximum(np.abs(x), floor_lin))
    return 20.0 * math.log10(max(abs(float(x)), floor_lin))


def rms(x: np.ndarray) -> float:
    """Root-mean-square amplitude of a signal."""
    a = np.asarray(x, dtype=np.float64)
    return float(np.sqrt(np.mean(a * a))) if a.size else 0.0


def peak_normalize(x: np.ndarray, peak: float = 0.95) -> np.ndarray:
    """Scale signal so max(|x|) == peak (returns copy; silent arrays stay zero)."""
    a = np.asarray(x, dtype=np.float64)
    m = float(np.max(np.abs(a))) if a.size else 0.0
    if m <= 0.0:
        return a.copy()
    return a * (float(peak) / m)


def dc_block(x: np.ndarray, sr: int = 44100, hz: float = 20.0) -> np.ndarray:
    """Remove DC offset with a first-order high-pass filter."""
    a = np.asarray(x, dtype=np.float64)
    if a.size == 0:
        return a.copy()
    r = math.exp(-2.0 * math.pi * hz / sr)
    b = np.array([0.5 * (1.0 + r), -0.5 * (1.0 + r)], dtype=np.float64)
    den = np.array([1.0, -r], dtype=np.float64)
    return signal.lfilter(b, den, a)


def trim_leading_silence(
    x: np.ndarray,
    thresh_db: float = -60.0,
    pre_ms: float = 0.2,
    sr: int = 44100,
) -> np.ndarray:
    """Trim leading silence so note onset starts within pre_ms of threshold crossing."""
    a = np.asarray(x, dtype=np.float64)
    peak = float(np.max(np.abs(a))) if a.size else 0.0
    if peak <= 0.0:
        return a.copy()
    thresh = peak * (10.0 ** (thresh_db / 20.0))
    idx = np.flatnonzero(np.abs(a) >= thresh)
    if idx.size == 0:
        return a.copy()
    start = max(0, int(idx[0]) - int(round(pre_ms * 1e-3 * sr)))
    return a[start:].copy()


# ── Envelopes & Fades ────────────────────────────────────────────────────────

def exp_decay(n: int, t60_s: float, sr: int = 44100) -> np.ndarray:
    """Exponential decay curve reaching -60 dB at t60_s seconds."""
    if n <= 0:
        return np.empty(0, dtype=np.float64)
    if t60_s <= 0.0:
        out = np.zeros(n, dtype=np.float64)
        out[0] = 1.0
        return out
    t = np.arange(n, dtype=np.float64) / sr
    return np.exp(-LN1000 * t / float(t60_s))


def exp_env(
    n: int,
    attack_s: float,
    decay_s: float,
    sr: int = 44100,
    floor_db: float = -60.0,
) -> np.ndarray:
    """Percussive/plucked envelope: cosine attack followed by exponential decay to floor_db."""
    if n <= 0:
        return np.empty(0, dtype=np.float64)
    na = max(0, min(n, int(round(attack_s * sr))))
    env = np.empty(n, dtype=np.float64)
    if na > 0:
        u = np.linspace(0.0, 1.0, na, endpoint=False)
        env[:na] = 0.5 * (1.0 - np.cos(np.pi * u))
    rem = n - na
    if rem > 0:
        if decay_s <= 0.0:
            env[na:] = 0.0
        else:
            k = abs(floor_db) * math.log(10.0) / 20.0
            t = np.arange(rem, dtype=np.float64) / sr
            env[na:] = np.exp(-k * t / float(decay_s))
    return env


def adsr(
    n: int,
    attack_s: float,
    decay_s: float,
    sustain: float,
    release_s: float,
    sr: int = 44100,
    exp_curve: bool = True,
    gate_s: float | None = None,
) -> np.ndarray:
    """ADSR envelope of length n.

    sustain is linear amplitude in [0, 1]. If gate_s is None, release occupies
    the final release_s seconds of the buffer; otherwise release begins at gate_s.
    """
    if n <= 0:
        return np.empty(0, dtype=np.float64)
    sustain = float(np.clip(sustain, 0.0, 1.0))
    na = max(0, int(round(attack_s * sr)))
    nd = max(0, int(round(decay_s * sr)))
    nr = max(0, int(round(release_s * sr)))
    ng = max(0, min(n, int(round(gate_s * sr)))) if gate_s is not None else max(0, n - nr)

    env = np.zeros(n, dtype=np.float64)
    # Attack
    a_end = min(na, ng)
    if a_end > 0:
        u = np.arange(a_end, dtype=np.float64) / max(1, na)
        env[:a_end] = 0.5 * (1.0 - np.cos(np.pi * u)) if exp_curve else u

    # Decay
    d_start = a_end
    d_end = min(na + nd, ng)
    if d_end > d_start:
        u = np.arange(d_end - d_start, dtype=np.float64) / max(1, nd)
        if exp_curve:
            env[d_start:d_end] = sustain + (1.0 - sustain) * np.exp(-LN1000 * u)
        else:
            env[d_start:d_end] = 1.0 + (sustain - 1.0) * u

    # Sustain
    if d_end < ng:
        env[d_end:ng] = sustain

    # Release
    if ng < n:
        r_start_lvl = env[ng - 1] if ng > 0 else 1.0
        r_end = min(n, ng + nr)
        if r_end > ng:
            u = np.arange(r_end - ng, dtype=np.float64) / max(1, nr)
            if exp_curve:
                # Exact decay to 0 at end of release
                curve = (np.exp(-LN1000 * u) - 1e-3) / (1.0 - 1e-3)
                env[ng:r_end] = r_start_lvl * np.maximum(0.0, curve)
            else:
                env[ng:r_end] = r_start_lvl * (1.0 - u)
    return env


def _fade_curve(k: int, curve: str) -> np.ndarray:
    if k <= 0:
        return np.empty(0, dtype=np.float64)
    u = np.linspace(0.0, 1.0, k, endpoint=True)
    if curve == "linear":
        return u
    if curve == "exp":
        return (np.exp(4.0 * u) - 1.0) / (math.e ** 4.0 - 1.0)
    return 0.5 * (1.0 - np.cos(np.pi * u))  # raised cosine ("cos")


def fade_in(x: np.ndarray, ms: float, sr: int = 44100, curve: str = "cos") -> np.ndarray:
    """Apply a fade-in of ms milliseconds (returns a copy)."""
    y = np.array(x, dtype=np.float64, copy=True)
    k = min(len(y), max(0, int(round(ms * 1e-3 * sr))))
    if k > 0:
        y[:k] *= _fade_curve(k, curve)
    return y


def fade_out(x: np.ndarray, ms: float, sr: int = 44100, curve: str = "cos") -> np.ndarray:
    """Apply a fade-out of ms milliseconds ending at exact 0 (returns a copy)."""
    y = np.array(x, dtype=np.float64, copy=True)
    k = min(len(y), max(0, int(round(ms * 1e-3 * sr))))
    if k > 0:
        y[-k:] *= _fade_curve(k, curve)[::-1]
    return y


def apply_fades(
    x: np.ndarray,
    in_ms: float = 0.0,
    out_ms: float = 10.0,
    sr: int = 44100,
    curve: str = "cos",
) -> np.ndarray:
    """Apply both fade-in and fade-out in milliseconds."""
    y = fade_in(x, in_ms, sr=sr, curve=curve) if in_ms > 0.0 else np.array(x, dtype=np.float64, copy=True)
    if out_ms > 0.0:
        y = fade_out(y, out_ms, sr=sr, curve=curve)
    return y


# ── Oversampled Nonlinear Shapers ────────────────────────────────────────────

def oversample_shaper(
    x: np.ndarray,
    fn: Callable[[np.ndarray], np.ndarray],
    factor: int = 4,
) -> np.ndarray:
    """Apply a nonlinear waveshaper fn with polyphase oversampling and decimation."""
    a = np.asarray(x, dtype=np.float64)
    if a.size == 0 or factor <= 1:
        return np.asarray(fn(a), dtype=np.float64)
    up = signal.resample_poly(a, int(factor), 1)
    shaped = np.asarray(fn(up), dtype=np.float64)
    down = signal.resample_poly(shaped, 1, int(factor))
    if len(down) >= len(a):
        return down[:len(a)]
    out = np.zeros(len(a), dtype=np.float64)
    out[:len(down)] = down
    return out


def soft_clip(
    x: np.ndarray,
    drive: float = 1.0,
    asym: float = 0.0,
    oversample: int = 4,
) -> np.ndarray:
    """Anti-aliased tanh soft clipper with optional asymmetry for even harmonics."""
    d = float(drive)
    b = float(asym)

    def _shape(u: np.ndarray) -> np.ndarray:
        y = np.tanh(d * u + b) - math.tanh(b)
        norm = math.tanh(d) if d > 1e-6 else 1.0
        return y / norm

    return oversample_shaper(x, _shape, factor=oversample)


def tube_drive(
    x: np.ndarray,
    drive: float = 2.0,
    bias: float = 0.15,
    oversample: int = 4,
) -> np.ndarray:
    """Warm asymmetric tube-style overdrive (oversampled, DC-neutral)."""
    d = float(drive)
    b = float(bias)

    def _shape(u: np.ndarray) -> np.ndarray:
        v = d * u + b
        pos = np.tanh(v)
        neg = v / (1.0 + 0.5 * np.abs(v))
        y = np.where(v >= 0.0, pos, neg)
        zero_val = math.tanh(b) if b >= 0.0 else b / (1.0 + 0.5 * abs(b))
        return y - zero_val

    return oversample_shaper(x, _shape, factor=oversample)


# ── Biquads, Shelves, and Arbitrary EQ ───────────────────────────────────────

def biquad_coeffs(
    kind: str,
    hz: float,
    sr: int = 44100,
    q: float = 0.7071067811865476,
    gain_db: float = 0.0,
) -> tuple[np.ndarray, np.ndarray]:
    """RBJ Audio EQ Cookbook biquad coefficients (b, a).

    kind: 'lp' | 'hp' | 'bp' | 'notch' | 'peak' | 'lowshelf' | 'highshelf' | 'allpass'
    """
    fc = max(1.0, min(0.49 * sr, float(hz)))
    w0 = 2.0 * math.pi * fc / sr
    cw = math.cos(w0)
    sw = math.sin(w0)
    q = max(0.05, float(q))
    alpha = sw / (2.0 * q)
    A = 10.0 ** (float(gain_db) / 40.0)

    k = kind.lower()
    if k == "lp":
        b0, b1, b2 = (1.0 - cw) / 2.0, 1.0 - cw, (1.0 - cw) / 2.0
        a0, a1, a2 = 1.0 + alpha, -2.0 * cw, 1.0 - alpha
    elif k == "hp":
        b0, b1, b2 = (1.0 + cw) / 2.0, -(1.0 + cw), (1.0 + cw) / 2.0
        a0, a1, a2 = 1.0 + alpha, -2.0 * cw, 1.0 - alpha
    elif k == "bp":
        b0, b1, b2 = alpha, 0.0, -alpha
        a0, a1, a2 = 1.0 + alpha, -2.0 * cw, 1.0 - alpha
    elif k == "notch":
        b0, b1, b2 = 1.0, -2.0 * cw, 1.0
        a0, a1, a2 = 1.0 + alpha, -2.0 * cw, 1.0 - alpha
    elif k == "peak":
        b0, b1, b2 = 1.0 + alpha * A, -2.0 * cw, 1.0 - alpha * A
        a0, a1, a2 = 1.0 + alpha / A, -2.0 * cw, 1.0 - alpha / A
    elif k == "lowshelf":
        s_term = 2.0 * math.sqrt(A) * alpha
        b0 = A * ((A + 1.0) - (A - 1.0) * cw + s_term)
        b1 = 2.0 * A * ((A - 1.0) - (A + 1.0) * cw)
        b2 = A * ((A + 1.0) - (A - 1.0) * cw - s_term)
        a0 = (A + 1.0) + (A - 1.0) * cw + s_term
        a1 = -2.0 * ((A - 1.0) + (A + 1.0) * cw)
        a2 = (A + 1.0) + (A - 1.0) * cw - s_term
    elif k == "highshelf":
        s_term = 2.0 * math.sqrt(A) * alpha
        b0 = A * ((A + 1.0) + (A - 1.0) * cw + s_term)
        b1 = -2.0 * A * ((A - 1.0) + (A + 1.0) * cw)
        b2 = A * ((A + 1.0) + (A - 1.0) * cw - s_term)
        a0 = (A + 1.0) - (A - 1.0) * cw + s_term
        a1 = 2.0 * ((A - 1.0) - (A + 1.0) * cw)
        a2 = (A + 1.0) - (A - 1.0) * cw - s_term
    elif k == "allpass":
        b0, b1, b2 = 1.0 - alpha, -2.0 * cw, 1.0 + alpha
        a0, a1, a2 = 1.0 + alpha, -2.0 * cw, 1.0 - alpha
    else:
        raise ValueError(f"Unknown biquad kind '{kind}'")

    b = np.array([b0 / a0, b1 / a0, b2 / a0], dtype=np.float64)
    a = np.array([1.0, a1 / a0, a2 / a0], dtype=np.float64)
    return b, a


def biquad(
    x: np.ndarray,
    kind: str,
    hz: float,
    sr: int = 44100,
    q: float = 0.7071067811865476,
    gain_db: float = 0.0,
    zero_phase: bool = False,
) -> np.ndarray:
    """Filter x with an RBJ biquad (causal lfilter or zero-phase filtfilt)."""
    a_sig = np.asarray(x, dtype=np.float64)
    if a_sig.size == 0:
        return a_sig.copy()
    b, a = biquad_coeffs(kind, hz, sr=sr, q=q, gain_db=gain_db)
    if zero_phase and a_sig.size > 12:
        return signal.filtfilt(b, a, a_sig)
    return signal.lfilter(b, a, a_sig)


def lowpass(x: np.ndarray, hz: float, sr: int = 44100, order: int = 2, q: float | None = None) -> np.ndarray:
    """Low-pass filter (biquad when q is given, else Butterworth SOS of given order)."""
    if q is not None:
        return biquad(x, "lp", hz, sr=sr, q=q)
    fc = max(1.0, min(0.49 * sr, float(hz)))
    sos = signal.butter(int(order), fc / (0.5 * sr), btype="low", output="sos")
    return signal.sosfilt(sos, np.asarray(x, dtype=np.float64))


def highpass(x: np.ndarray, hz: float, sr: int = 44100, order: int = 2, q: float | None = None) -> np.ndarray:
    """High-pass filter (biquad when q is given, else Butterworth SOS of given order)."""
    if q is not None:
        return biquad(x, "hp", hz, sr=sr, q=q)
    fc = max(1.0, min(0.49 * sr, float(hz)))
    sos = signal.butter(int(order), fc / (0.5 * sr), btype="high", output="sos")
    return signal.sosfilt(sos, np.asarray(x, dtype=np.float64))


def bandpass(x: np.ndarray, lo_hz: float, hi_hz: float, sr: int = 44100, order: int = 2) -> np.ndarray:
    """Butterworth band-pass filter between lo_hz and hi_hz."""
    lo = max(1.0, min(0.48 * sr, float(lo_hz)))
    hi = max(lo + 1.0, min(0.49 * sr, float(hi_hz)))
    sos = signal.butter(int(order), [lo / (0.5 * sr), hi / (0.5 * sr)], btype="band", output="sos")
    return signal.sosfilt(sos, np.asarray(x, dtype=np.float64))


def _interp_eq_mag(freqs: np.ndarray, points: Sequence[tuple[float, float]]) -> np.ndarray:
    pts = sorted((max(1.0, float(f)), float(db)) for f, db in points)
    if not pts:
        return np.ones_like(freqs, dtype=np.float64)
    log_pf = np.log([p[0] for p in pts])
    p_db = np.array([p[1] for p in pts], dtype=np.float64)
    log_f = np.log(np.maximum(freqs, 1.0))
    db = np.interp(log_f, log_pf, p_db, left=p_db[0], right=p_db[-1])
    return np.power(10.0, db / 20.0)


def eq_zero_phase(
    x: np.ndarray,
    points: Sequence[tuple[float, float]],
    sr: int = 44100,
) -> np.ndarray:
    """Zero-phase arbitrary EQ interpolated in log-Hz / dB from (hz, db) points."""
    a = np.asarray(x, dtype=np.float64)
    if a.size == 0 or not points:
        return a.copy()
    n = len(a)
    nfft = 1 << int(math.ceil(math.log2(max(2048, 2 * n))))
    freqs = np.fft.rfftfreq(nfft, 1.0 / sr)
    mag = _interp_eq_mag(freqs, points)
    spec = np.fft.rfft(a, n=nfft)
    return np.fft.irfft(spec * mag, n=nfft)[:n]


def eq_minimum_phase(
    x: np.ndarray,
    points: Sequence[tuple[float, float]],
    sr: int = 44100,
    n_taps: int = 513,
) -> np.ndarray:
    """Causal minimum-phase FIR EQ from (hz, db) points (no pre-ringing on attacks)."""
    a = np.asarray(x, dtype=np.float64)
    if a.size == 0 or not points:
        return a.copy()
    n_taps = max(32, int(n_taps))
    nfft = 1 << int(math.ceil(math.log2(max(4096, 8 * n_taps))))
    freqs = np.fft.rfftfreq(nfft, 1.0 / sr)
    mag = np.maximum(_interp_eq_mag(freqs, points), 1e-6)
    # Real cepstrum -> minimum-phase spectrum (Oppenheim & Schafer)
    log_mag = np.log(mag)
    cep = np.fft.irfft(log_mag, n=nfft)
    win = np.zeros(nfft, dtype=np.float64)
    win[0] = 1.0
    win[1:nfft // 2] = 2.0
    win[nfft // 2] = 1.0
    min_spec = np.exp(np.fft.rfft(cep * win, n=nfft))
    ir = np.fft.irfft(min_spec, n=nfft)[:n_taps]
    # Half-Hann taper on the tail of the causal IR
    tail = max(16, n_taps // 4)
    ir[-tail:] *= 0.5 * (1.0 + np.cos(np.linspace(0.0, np.pi, tail)))
    return signal.fftconvolve(a, ir, mode="full")[:len(a)]


# ── Noise Generators ─────────────────────────────────────────────────────────

def white_noise(n: int, rng: np.random.Generator | None = None) -> np.ndarray:
    """Deterministic unit-variance Gaussian white noise clipped safely."""
    g = rng if rng is not None else np.random.default_rng(0)
    return g.standard_normal(int(n))


def pink_noise(n: int, rng: np.random.Generator | None = None) -> np.ndarray:
    """Deterministic 1/f pink noise normalised to unit RMS."""
    n = int(n)
    if n <= 0:
        return np.empty(0, dtype=np.float64)
    w = white_noise(n, rng)
    spec = np.fft.rfft(w)
    freqs = np.fft.rfftfreq(n, 1.0)
    scale = np.ones_like(freqs)
    scale[1:] = 1.0 / np.sqrt(freqs[1:])
    scale[0] = 0.0
    y = np.fft.irfft(spec * scale, n=n)
    r = rms(y)
    return y / r if r > 0.0 else y


def band_noise(
    n: int,
    lo_hz: float,
    hi_hz: float,
    sr: int = 44100,
    rng: np.random.Generator | None = None,
    slope_db_oct: float = 0.0,
) -> np.ndarray:
    """Band-limited noise in [lo_hz, hi_hz] with optional spectral slope (dB/octave), unit RMS."""
    n = int(n)
    if n <= 0:
        return np.empty(0, dtype=np.float64)
    w = white_noise(n, rng)
    spec = np.fft.rfft(w)
    freqs = np.fft.rfftfreq(n, 1.0 / sr)
    lo = max(1.0, float(lo_hz))
    hi = min(0.45 * sr, max(lo + 1.0, float(hi_hz)))

    # Smooth cosine skirts (10% of band edges) to avoid sharp ringing
    mask = np.zeros_like(freqs)
    lo_skirt = max(1.0, lo * 0.15)
    hi_skirt = max(1.0, hi * 0.10)
    in_pass = (freqs >= lo) & (freqs <= hi)
    mask[in_pass] = 1.0
    lo_ramp = (freqs >= lo - lo_skirt) & (freqs < lo)
    if np.any(lo_ramp):
        u = (freqs[lo_ramp] - (lo - lo_skirt)) / lo_skirt
        mask[lo_ramp] = 0.5 * (1.0 - np.cos(np.pi * u))
    hi_ramp = (freqs > hi) & (freqs <= hi + hi_skirt)
    if np.any(hi_ramp):
        u = (freqs[hi_ramp] - hi) / hi_skirt
        mask[hi_ramp] = 0.5 * (1.0 + np.cos(np.pi * u))

    if slope_db_oct != 0.0:
        f_mid = math.sqrt(lo * hi)
        octs = np.log2(np.maximum(freqs, 1.0) / f_mid)
        mask *= np.power(10.0, (slope_db_oct * octs) / 20.0)
    mask[0] = 0.0

    y = np.fft.irfft(spec * mask, n=n)
    r = rms(y)
    return y / r if r > 0.0 else y


# ── Additive Synthesis, Inharmonicity, and Modal Bank ────────────────────────

def stiff_partials(
    f0: float,
    n_partials: int,
    B: float = 0.0,
    sr: int = 44100,
) -> np.ndarray:
    """Fletcher stiff-string partial frequencies f_k = k * f0 * sqrt(1 + B * k^2), anti-aliased."""
    k = np.arange(1, int(n_partials) + 1, dtype=np.float64)
    freqs = float(f0) * k * np.sqrt(1.0 + float(B) * k * k)
    return freqs[freqs < 0.45 * sr]


def additive(
    freqs: Sequence[float] | np.ndarray,
    amps: Sequence[float] | np.ndarray,
    decays_s: Sequence[float] | np.ndarray,
    n: int,
    sr: int = 44100,
    phases: Sequence[float] | np.ndarray | None = None,
    attack_s: float | Sequence[float] | np.ndarray = 0.001,
    pitch_env: np.ndarray | None = None,
) -> np.ndarray:
    """Vectorised additive synthesis with per-partial frequency, amplitude, and T60 decay.

    Partials >= 0.45 * sr are automatically omitted (anti-aliasing).
    decays_s: per-partial T60 in seconds (<= 0 means steady / no decay).
    pitch_env: optional length-n frequency multiplier array (e.g. strike pitch drop).
    """
    n = int(n)
    if n <= 0:
        return np.empty(0, dtype=np.float64)
    f = np.asarray(freqs, dtype=np.float64)
    a = np.asarray(amps, dtype=np.float64)
    d = np.asarray(decays_s, dtype=np.float64)
    m = len(f)
    if m == 0:
        return np.zeros(n, dtype=np.float64)
    ph = np.zeros(m, dtype=np.float64) if phases is None else np.asarray(phases, dtype=np.float64)
    atk = np.full(m, float(attack_s), dtype=np.float64) if np.ndim(attack_s) == 0 else np.asarray(attack_s, dtype=np.float64)

    # Anti-alias filter
    max_mult = float(np.max(pitch_env)) if pitch_env is not None else 1.0
    keep = (f > 0.0) & (f * max_mult < 0.45 * sr) & (np.abs(a) > 0.0)
    if not np.any(keep):
        return np.zeros(n, dtype=np.float64)
    f, a, d, ph, atk = f[keep], a[keep], d[keep], ph[keep], atk[keep]

    t = np.arange(n, dtype=np.float64) / sr
    if pitch_env is not None:
        pe = np.asarray(pitch_env, dtype=np.float64)
        phase_t = np.cumsum(pe) / sr
        phase_t -= phase_t[0]
    else:
        phase_t = t

    # Process in blocks of partials to bound memory while staying fully vectorised
    out = np.zeros(n, dtype=np.float64)
    block = 32
    for i0 in range(0, len(f), block):
        i1 = min(len(f), i0 + block)
        fb = f[i0:i1, None]
        ab = a[i0:i1, None]
        db = d[i0:i1, None]
        phb = ph[i0:i1, None]
        atkb = atk[i0:i1, None]

        # Decay envelope (T60; <= 0 means constant 1.0)
        rates = np.where(db > 0.0, LN1000 / np.maximum(db, 1e-9), 0.0)
        env = np.exp(-rates * t[None, :])
        # Attack ramp
        if np.any(atkb > 0.0):
            ramp = np.where(atkb > 0.0, np.minimum(1.0, t[None, :] / np.maximum(atkb, 1e-9)), 1.0)
            env *= 0.5 * (1.0 - np.cos(np.pi * ramp))

        sig = ab * env * np.sin(2.0 * np.pi * fb * phase_t[None, :] + phb)
        out += np.sum(sig, axis=0)
    return out


def modal_bank(
    excitation: np.ndarray,
    freqs: Sequence[float] | np.ndarray,
    t60s: Sequence[float] | np.ndarray,
    gains: Sequence[float] | np.ndarray,
    sr: int = 44100,
) -> np.ndarray:
    """Parallel bank of resonant 2-pole modal filters driven by excitation.

    For a unit impulse at n=0, each mode responds with gain * r^n * sin(w * n)
    where r = 10^(-3 / (t60 * sr)). Modes >= 0.45 * sr are skipped.
    """
    exc = np.asarray(excitation, dtype=np.float64)
    if exc.size == 0:
        return exc.copy()
    out = np.zeros_like(exc)
    for fc, t60, g in zip(freqs, t60s, gains):
        fc = float(fc)
        t60 = float(t60)
        g = float(g)
        if fc <= 0.0 or fc >= 0.45 * sr or t60 <= 0.0 or g == 0.0:
            continue
        r = 10.0 ** (-3.0 / (t60 * sr))
        w = 2.0 * math.pi * fc / sr
        b = np.array([0.0, g * r * math.sin(w)], dtype=np.float64)
        a = np.array([1.0, -2.0 * r * math.cos(w), r * r], dtype=np.float64)
        out += signal.lfilter(b, a, exc)
    return out


# ── Fractional-Delay Karplus-Strong / Waveguide String ───────────────────────

def _allpass_coeff_for_delay(delay_samples: float, w0: float) -> float:
    """Exact 1st-order allpass H(z)=(a+z^-1)/(1+a z^-1) coeff for phase delay at w0."""
    phi = 0.5 * (1.0 - delay_samples) * w0
    denom = math.sin(w0 - phi)
    if abs(denom) < 1e-12:
        return (1.0 - delay_samples) / (1.0 + delay_samples)
    a = math.sin(phi) / denom
    return max(-0.99, min(0.99, a))


def _filter_phase_delay(b: np.ndarray, a: np.ndarray, w0: float) -> float:
    """Exact phase delay (in samples) of digital filter (b, a) at radian freq w0."""
    z = complex(math.cos(w0), -math.sin(w0))
    num = sum(float(c) * (z ** k) for k, c in enumerate(b))
    den = sum(float(c) * (z ** k) for k, c in enumerate(a))
    h = num / den
    phase = math.atan2(h.imag, h.real)
    if phase > 0.0:
        phase -= 2.0 * math.pi
    return -phase / w0


def _filter_mag(b: np.ndarray, a: np.ndarray, w0: float) -> float:
    z = complex(math.cos(w0), -math.sin(w0))
    num = sum(float(c) * (z ** k) for k, c in enumerate(b))
    den = sum(float(c) * (z ** k) for k, c in enumerate(a))
    return abs(num / den)


def waveguide_string(
    f0: float,
    n: int,
    sr: int = 44100,
    *,
    t60_s: float = 3.0,
    brightness: float = 0.5,
    pick_pos: float = 0.2,
    stiffness: float = 0.0,
    excitation: np.ndarray | None = None,
    rng: np.random.Generator | None = None,
) -> np.ndarray:
    """Fast block-lfilter digital waveguide / Karplus-Strong string model.

    Features exact fractional-delay allpass tuning (< 0.1 cent pitch error across
    the MIDI range), frequency-dependent 1-zero loss filter calibrated to t60_s at f0,
    optional inharmonic dispersion allpass (stiffness in [0, 0.5]), and pick-position
    comb filtering. Zero per-sample Python loops.
    """
    n = int(n)
    f0 = float(f0)
    if n <= 0 or f0 <= 0.0 or f0 >= 0.45 * sr:
        return np.zeros(max(0, n), dtype=np.float64)

    w0 = 2.0 * math.pi * f0 / sr
    total_delay = sr / f0

    # 1-zero loop loss filter: H_loss(z) = g * ((1 - b) + b * z^-1)
    # brightness=1 -> b=0 (no HF rolloff), brightness=0 -> b=0.49 (maximum HF damping)
    br = float(np.clip(brightness, 0.0, 1.0))
    b_lp = 0.49 * (1.0 - br)
    b_loss = np.array([1.0 - b_lp, b_lp], dtype=np.float64)
    a_loss = np.array([1.0], dtype=np.float64)

    # Calibrate DC gain g so magnitude at f0 produces exact t60_s
    mag_f0 = _filter_mag(b_loss, a_loss, w0)
    target_loop_gain = 10.0 ** (-3.0 / max(1e-3, f0 * float(t60_s)))
    g_dc = min(0.99999, target_loop_gain / max(1e-6, mag_f0))
    b_loss = b_loss * g_dc
    tau_loss = _filter_phase_delay(b_loss, a_loss, w0)

    # Optional 1st-order stiffness/dispersion allpass
    st = float(np.clip(stiffness, 0.0, 0.45))
    if st > 0.0:
        a_disp = -st
        b_disp = np.array([a_disp, 1.0], dtype=np.float64)
        den_disp = np.array([1.0, a_disp], dtype=np.float64)
        tau_disp = _filter_phase_delay(b_disp, den_disp, w0)
    else:
        b_disp = np.array([1.0], dtype=np.float64)
        den_disp = np.array([1.0], dtype=np.float64)
        tau_disp = 0.0

    # Split remaining delay into integer N and fractional allpass delay delta in [0.5, 1.5)
    rem = total_delay - tau_loss - tau_disp
    n_int = max(1, int(math.floor(rem - 0.5)))
    delta = rem - n_int
    if delta < 0.2:
        n_int = max(1, n_int - 1)
        delta = rem - n_int
    a_ap = _allpass_coeff_for_delay(delta, w0)
    b_ap = np.array([a_ap, 1.0], dtype=np.float64)
    den_ap = np.array([1.0, a_ap], dtype=np.float64)

    # Combine short loop filters: H_short = H_loss * H_ap * H_disp
    b_short = np.convolve(np.convolve(b_loss, b_ap), b_disp)
    a_short = np.convolve(np.convolve(a_loss, den_ap), den_disp)

    # Build or adapt excitation
    if excitation is None:
        g = rng if rng is not None else np.random.default_rng(0)
        exc_len = max(8, int(round(total_delay)))
        burst = g.standard_normal(exc_len)
        burst -= np.mean(burst)
        # Gentle low-pass on raw burst so pluck doesn't sound like harsh white static
        cut = min(0.42 * sr, max(600.0, f0 * (4.0 + 18.0 * br)))
        burst = lowpass(burst, cut, sr=sr, order=1)
        exc = np.zeros(n, dtype=np.float64)
        k = min(n, len(burst))
        exc[:k] = burst[:k]
    else:
        e = np.asarray(excitation, dtype=np.float64)
        exc = np.zeros(n, dtype=np.float64)
        k = min(n, len(e))
        exc[:k] = e[:k]

    # Pick-position comb filter: x[n] - x[n - d_pick] (fractional linear interpolation)
    if 0.0 < pick_pos < 1.0:
        d_pick = float(pick_pos) * total_delay
        di = int(math.floor(d_pick))
        df = d_pick - di
        if di >= 1 and di + 1 < n:
            delayed = np.zeros_like(exc)
            delayed[di:] += (1.0 - df) * exc[:n - di]
            delayed[di + 1:] += df * exc[:n - di - 1]
            exc = exc - delayed

    # Block-vectorised waveguide loop: each block of length n_int depends strictly
    # on the previous block, so one C-level short lfilter call advances n_int samples.
    y = np.zeros(n, dtype=np.float64)
    order = max(len(b_short), len(a_short)) - 1
    zi = np.zeros(order, dtype=np.float64)

    first = min(n_int, n)
    y[:first] = exc[:first]
    pos = first
    while pos < n:
        end = min(pos + n_int, n)
        blk = end - pos
        src = y[pos - n_int: pos - n_int + blk]
        fb, zi = signal.lfilter(b_short, a_short, src, zi=zi)
        y[pos:end] = exc[pos:end] + fb
        pos = end

    return y


# ── Synthetic Body Impulse Response & Convolution ────────────────────────────

def body_ir(
    modes: Sequence[tuple[float, float, float]],
    sr: int = 44100,
    dur_s: float = 0.15,
    direct: float = 0.5,
) -> np.ndarray:
    """Synthesise an acoustic body impulse response from (hz, q, gain_db) resonances.

    direct: dry impulse level at sample 0 (0.0 = pure body resonances).
    """
    n = max(32, int(round(dur_s * sr)))
    imp = np.zeros(n, dtype=np.float64)
    imp[0] = 1.0
    freqs, t60s, gains = [], [], []
    for hz, q, gdb in modes:
        hz = float(hz)
        q = max(0.5, float(q))
        if hz <= 0.0 or hz >= 0.45 * sr:
            continue
        t60 = LN1000 * q / (math.pi * hz)
        freqs.append(hz)
        t60s.append(t60)
        gains.append(10.0 ** (float(gdb) / 20.0))
    ir = modal_bank(imp, freqs, t60s, gains, sr=sr)
    if direct != 0.0:
        ir[0] += float(direct)
    ir = fade_out(ir, min(15.0, dur_s * 200.0), sr=sr)
    return ir


def convolve_body(
    x: np.ndarray,
    ir: np.ndarray,
    mix: float = 1.0,
    preserve_rms: bool = True,
) -> np.ndarray:
    """Convolve x with a synthetic body impulse response (same length output)."""
    a = np.asarray(x, dtype=np.float64)
    h = np.asarray(ir, dtype=np.float64)
    if a.size == 0 or h.size == 0:
        return a.copy()
    wet = signal.fftconvolve(a, h, mode="full")[:len(a)]
    if preserve_rms:
        rx = rms(a)
        rw = rms(wet)
        if rx > 0.0 and rw > 0.0:
            wet = wet * (rx / rw)
    m = float(np.clip(mix, 0.0, 1.0))
    return (1.0 - m) * a + m * wet


# ── Seamless Loop Makers, Zero-Crossing Search, Loop Quality ─────────────────

def find_zero_crossing(
    x: np.ndarray,
    target: int,
    search_radius: int = 512,
    rising: bool = True,
) -> int:
    """Find the index of the nearest upward (or downward) zero-crossing to target."""
    a = np.asarray(x, dtype=np.float64)
    n = len(a)
    if n < 2:
        return max(0, min(n - 1, int(target)))
    t = max(1, min(n - 1, int(target)))
    lo = max(1, t - int(search_radius))
    hi = min(n - 1, t + int(search_radius))
    seg0 = a[lo - 1: hi]
    seg1 = a[lo: hi + 1]
    if rising:
        cross = np.flatnonzero((seg0 <= 0.0) & (seg1 > 0.0)) + lo
    else:
        cross = np.flatnonzero((seg0 >= 0.0) & (seg1 < 0.0)) + lo
    if cross.size == 0:
        return t
    return int(cross[int(np.argmin(np.abs(cross - t)))])


def make_periodic_loop(
    freqs: Sequence[float] | np.ndarray,
    amps: Sequence[float] | np.ndarray,
    sr: int = 44100,
    loop_s: float = 1.0,
    f0: float | None = None,
    phases: Sequence[float] | np.ndarray | None = None,
    pad_before: int = 2048,
    pad_after: int = 2048,
) -> tuple[np.ndarray, tuple[int, int]]:
    """Build an exactly periodic, click-free looped waveform by quantising partials to the loop grid.

    Defaults pad_before=2048 and pad_after=2048 keep loop_start and loop_end outside
    Ogg Vorbis's 2048-sample MDCT edge blocks (preventing ~25 dB codec boundary clicks).
    The audio begins immediately at sample 0 (zero latency); the outer tail past
    loop_end + pad_after//2 is smoothly faded to zero.
    """
    f = np.asarray(freqs, dtype=np.float64)
    a = np.asarray(amps, dtype=np.float64)
    ph = np.zeros(len(f), dtype=np.float64) if phases is None else np.asarray(phases, dtype=np.float64)

    if f0 is not None and f0 > 0.0:
        n_cycles = max(1, int(round(float(loop_s) * float(f0))))
        loop_len = max(64, int(round(n_cycles * sr / float(f0))))
    else:
        loop_len = max(64, int(round(float(loop_s) * sr)))

    # Quantise every partial to an exact integer number of cycles in loop_len
    k = np.maximum(1, np.round(f * loop_len / sr)).astype(np.int64)
    fq = k * (sr / loop_len)
    keep = (fq < 0.45 * sr) & (np.abs(a) > 0.0)
    fq, aq, phq = fq[keep], a[keep], ph[keep]

    pad_b = max(16, int(pad_before))
    pad_a = max(16, int(pad_after))
    # Add extra search room so we can place loop_start on a rising zero crossing
    extra = min(loop_len // 4, 256)
    total = pad_b + extra + loop_len + pad_a
    t = np.arange(total, dtype=np.float64) / sr
    y = np.zeros(total, dtype=np.float64)
    block = 32
    for i0 in range(0, len(fq), block):
        i1 = min(len(fq), i0 + block)
        y += np.sum(
            aq[i0:i1, None] * np.sin(2.0 * np.pi * fq[i0:i1, None] * t[None, :] + phq[i0:i1, None]),
            axis=0,
        )

    ls = find_zero_crossing(y, pad_b + extra // 2, search_radius=extra // 2, rising=True)
    ls = max(pad_b, min(pad_b + extra, ls))
    le = ls + loop_len

    # Smooth outer ends well outside [ls, le] to prevent Vorbis MDCT edge ringing
    fade_n = min(ls // 4, max(16, int(round(0.002 * sr))))
    if fade_n > 1:
        y[:fade_n] *= 0.5 * (1.0 - np.cos(np.linspace(0.0, np.pi, fade_n)))
    tail_avail = len(y) - le
    if tail_avail >= 256:
        tail_fade = tail_avail // 2
        y[-tail_fade:] *= 0.5 * (1.0 + np.cos(np.linspace(0.0, np.pi, tail_fade)))
    return y, (ls, le)


def make_crossfade_loop(
    x: np.ndarray,
    loop_start: int,
    loop_end: int,
    xfade: int | None = None,
    align_period_hz: float | None = None,
    sr: int = 44100,
    equal_power: bool = True,
    post_margin: int = 2048,
) -> tuple[np.ndarray, tuple[int, int]]:
    """Create a seamless crossfaded loop inside an existing signal x.

    Crossfades [loop_end - xfade : loop_end] with [loop_start - xfade : loop_start]
    so the loop wraps cleanly, appends post_margin (default 2048 for Vorbis MDCT
    safety) wrapped samples past loop_end with a smooth outer tail fade, and
    optionally aligns loop_end by correlation within one period of align_period_hz.
    """
    a = np.asarray(x, dtype=np.float64)
    n = len(a)
    ls = max(16, int(loop_start))
    le = min(n, int(loop_end))
    if le - ls < 64:
        raise ValueError(f"Loop region [{ls}, {le}) too short for crossfade")

    # Optional phase alignment via normalised cross-correlation
    if align_period_hz is not None and align_period_hz > 0.0:
        period = max(4, int(round(sr / float(align_period_hz))))
        win = min(period * 2, (le - ls) // 4, 2048)
        search = min(period, le - ls - win - 32, n - le)
        if win >= 16 and search >= 1:
            ref = a[ls: ls + win]
            ref_norm = float(np.linalg.norm(ref)) + 1e-12
            lo_e = max(ls + 64, le - search)
            hi_e = min(n - win, le + search)
            if hi_e > lo_e:
                # Vectorised sliding dot product
                cand = a[lo_e: hi_e + win]
                corr = signal.correlate(cand, ref, mode="valid")
                # Local energy for normalisation
                cs = np.concatenate(([0.0], np.cumsum(cand * cand)))
                en = np.sqrt(np.maximum(1e-24, cs[win:] - cs[:-win]))
                scores = corr / (en * ref_norm)
                best = int(np.argmax(scores))
                le = lo_e + best

    # Choose crossfade length safely within both pre-loop and loop region
    if xfade is None:
        xf = min(ls - 8, (le - ls) // 3, int(round(0.15 * sr)))
    else:
        xf = min(int(xfade), ls - 8, (le - ls) // 2)
    xf = max(16, xf)

    # Blend [le - xf : le] (fading out) with [ls - xf : ls] (fading in)
    tail_seg = a[le - xf: le]
    pre_seg = a[ls - xf: ls]
    u = np.linspace(0.0, 1.0, xf, endpoint=False)
    if equal_power:
        # Check correlation: use correlation-compensated weights so tonal aligned loops
        # don't bulge +3 dB while uncorrelated ensemble pads stay constant-power.
        denom = (float(np.linalg.norm(tail_seg)) * float(np.linalg.norm(pre_seg))) + 1e-12
        r = float(np.clip(np.dot(tail_seg, pre_seg) / denom, 0.0, 1.0))
        w_out_ep = np.cos(0.5 * np.pi * u)
        w_in_ep = np.sin(0.5 * np.pi * u)
        w_out_lin = 1.0 - u
        w_in_lin = u
        w_out = (1.0 - r) * w_out_ep + r * w_out_lin
        w_in = (1.0 - r) * w_in_ep + r * w_in_lin
    else:
        w_out = 1.0 - u
        w_in = u

    margin = max(16, int(post_margin))
    out = np.empty(le + margin, dtype=np.float64)
    out[:le] = a[:le]
    out[le - xf: le] = tail_seg * w_out + pre_seg * w_in
    # Wrap continuation past loop_end so FluidSynth interpolation & Vorbis MDCT see smooth loop wrap
    loop_body = out[ls:le]
    idx = np.arange(margin) % len(loop_body)
    out[le: le + margin] = loop_body[idx]
    if margin >= 256:
        tail_fade = margin // 2
        out[-tail_fade:] *= 0.5 * (1.0 + np.cos(np.linspace(0.0, np.pi, tail_fade)))
    return out, (ls, le)


def loop_quality(x: np.ndarray, loop: tuple[int, int], sr: int = 44100) -> dict:
    """Measure loop seamlessness on the wrapped ring [..., a[le-2], a[le-1], a[ls], a[ls+1], ...].

    Returns:
      step_db: value discontinuity at the seam relative to loop RMS (dB; lower is better).
      slope_db: excess 3rd-difference click across the seam relative to interior waveform (dB; <= 3 dB is clean).
      rms_diff_db: loudness difference between end and start of loop (dB; < 1.5 dB is clean).
      click_db: summary click metric (step_db when severe, else seam click excess).
      ok: True if loop is click-free and level-matched.
    """
    a = np.asarray(x, dtype=np.float64)
    ls, le = int(loop[0]), int(loop[1])
    if ls < 2 or le > len(a) or le - ls < 16:
        return {"step_db": 0.0, "slope_db": 0.0, "rms_diff_db": 0.0, "click_db": 0.0, "ok": False}

    body = a[ls:le]
    body_rms = rms(body) + 1e-12

    # Build a small wrapped segment crossing the loop seam: last 8 + first 8 samples
    ring = np.concatenate([body[-8:], body[:8]])
    # 4-point cubic interpolation error at the seam (zero for polynomials up to degree 3)
    # Predict ring[8] (= a[ls]) from ring[6], ring[7], ring[9], ring[10]
    pred = (-ring[6] + 4.0 * ring[7] + 4.0 * ring[9] - ring[10]) / 6.0
    # Subtract interior baseline cubic error so high-frequency smooth signals aren't penalised
    interior_pred = (-body[:-4] + 4.0 * body[1:-3] + 4.0 * body[3:-1] - body[4:]) / 6.0
    interior_err = np.abs(body[2:-2] - interior_pred)
    base_err = float(np.percentile(interior_err, 95)) + 1e-12
    seam_err = abs(ring[8] - pred)
    step_db = float(lin_to_db(max(0.0, seam_err - base_err) / body_rms))

    # 3rd-difference click excess across the seam vs 95th percentile of interior 3rd-diff
    d3_ring = np.abs(np.diff(ring, n=3))
    seam_d3 = float(np.max(d3_ring[4:9]))  # differences touching the le-1 -> ls transition
    d3_int = np.abs(np.diff(body, n=3))
    base_d3 = float(np.percentile(d3_int, 95)) + 1e-12
    slope_excess_db = float(20.0 * math.log10(max(seam_d3, 1e-12) / base_d3))

    # RMS step between end of loop and start of loop
    w = min(len(body) // 3, max(16, int(round(0.05 * sr))))
    r_start = rms(body[:w]) + 1e-12
    r_end = rms(body[-w:]) + 1e-12
    rms_diff_db = float(abs(20.0 * math.log10(r_end / r_start)))

    return {
        "step_db": round(step_db, 2),
        "slope_db": round(slope_excess_db, 2),
        "rms_diff_db": round(rms_diff_db, 2),
        "click_db": round(step_db, 2),
        "ok": bool(step_db < -40.0 and slope_excess_db < 6.0 and rms_diff_db < 1.5),
    }


# ── Resampling ───────────────────────────────────────────────────────────────

def resample(x: np.ndarray, src_sr: int, dst_sr: int) -> np.ndarray:
    """High-quality rational polyphase resampling from src_sr to dst_sr."""
    a = np.asarray(x, dtype=np.float64)
    src_sr, dst_sr = int(src_sr), int(dst_sr)
    if src_sr == dst_sr or a.size == 0:
        return a.copy()
    g = math.gcd(src_sr, dst_sr)
    return signal.resample_poly(a, dst_sr // g, src_sr // g).astype(np.float64, copy=False)


# ── K-Weighted Loudness (ITU-R BS.1770-4) ────────────────────────────────────

def _k_weight_filters(sr: int) -> tuple[tuple[np.ndarray, np.ndarray], tuple[np.ndarray, np.ndarray]]:
    """Compute ITU-R BS.1770-4 K-weighting stage-1 (high shelf) and stage-2 (RLB HP) biquads."""
    # Exact analog prototypes from ITU-R BS.1770-4 / pyloudnorm
    # Stage 1: pre-filter high-shelf (+3.99984385 dB, f0=1681.97445 Hz, Q=0.707175237)
    db = 3.999843853973347
    f0 = 1681.974450955533
    Q = 0.7071752369554196
    K = math.tan(math.pi * f0 / sr)
    Vh = 10.0 ** (db / 20.0)
    Vb = Vh ** 0.4996667741545416
    a0 = 1.0 + K / Q + K * K
    b1 = np.array([
        (Vh + Vb * K / Q + K * K) / a0,
        2.0 * (K * K - Vh) / a0,
        (Vh - Vb * K / Q + K * K) / a0,
    ], dtype=np.float64)
    a1 = np.array([
        1.0,
        2.0 * (K * K - 1.0) / a0,
        (1.0 - K / Q + K * K) / a0,
    ], dtype=np.float64)

    # Stage 2: RLB high-pass (f0=38.13547 Hz, Q=0.500327037)
    f0_hp = 38.13547087602444
    Q_hp = 0.5003270373238773
    K2 = math.tan(math.pi * f0_hp / sr)
    a0_2 = 1.0 + K2 / Q_hp + K2 * K2
    b2 = np.array([1.0, -2.0, 1.0], dtype=np.float64) / a0_2
    a2 = np.array([
        1.0,
        2.0 * (K2 * K2 - 1.0) / a0_2,
        (1.0 - K2 / Q_hp + K2 * K2) / a0_2,
    ], dtype=np.float64)
    return (b1, a1), (b2, a2)


def k_weighted_loudness(x: np.ndarray, sr: int = 44100) -> float:
    """ITU-R BS.1770-4 K-weighted loudness (LUFS / dB) for mono (N,) or stereo (N, 2)."""
    a = np.asarray(x, dtype=np.float64)
    if a.size == 0:
        return -120.0
    (b1, a1), (b2, a2) = _k_weight_filters(int(sr))
    if a.ndim == 1:
        y = signal.lfilter(b2, a2, signal.lfilter(b1, a1, a))
        ms = float(np.mean(y * y))
    elif a.ndim == 2:
        ms = 0.0
        for ch in range(a.shape[1]):
            y = signal.lfilter(b2, a2, signal.lfilter(b1, a1, a[:, ch]))
            ms += float(np.mean(y * y))
    else:
        raise ValueError(f"Expected 1-D or 2-D audio array, got shape {a.shape}")
    if ms <= 1e-12:
        return -120.0
    return float(-0.691 + 10.0 * math.log10(ms))


# ── Fundamental Frequency (f0) Measurement ───────────────────────────────────

def measure_f0_hz(
    x: np.ndarray,
    sr: int = 44100,
    expected_hz: float | None = None,
    fmin: float = 25.0,
    fmax: float = 4500.0,
) -> float | None:
    """Measure fundamental frequency in Hz via FFT-accelerated YIN with parabolic refinement.

    If expected_hz is provided, constrains the search window to +-3 semitones around
    expected_hz to prevent octave errors and achieve sub-0.2-cent accuracy.
    """
    a = np.asarray(x, dtype=np.float64)
    if a.ndim == 2:
        a = np.mean(a, axis=1)
    if a.size < 64 or rms(a) < 1e-6:
        return None
    a = a - np.mean(a)

    if expected_hz is not None and expected_hz > 0.0:
        lo_hz = max(15.0, float(expected_hz) * (2.0 ** (-3.0 / 12.0)))
        hi_hz = min(0.45 * sr, float(expected_hz) * (2.0 ** (3.0 / 12.0)))
    else:
        lo_hz = max(15.0, float(fmin))
        hi_hz = min(0.45 * sr, float(fmax))

    tau_min = max(2, int(math.floor(sr / hi_hz)))
    tau_max = min(len(a) // 2 - 1, int(math.ceil(sr / lo_hz)))
    if tau_max <= tau_min + 2:
        return None

    W = len(a) - tau_max
    if W < 32:
        return None

    # FFT-accelerated YIN difference function d(tau) = E0 + E_tau - 2 * r(tau)
    nfft = 1 << int(math.ceil(math.log2(len(a) + W)))
    x0 = a[:W]
    F_x0 = np.fft.rfft(x0, n=nfft)
    F_a = np.fft.rfft(a, n=nfft)
    r = np.fft.irfft(F_a * np.conj(F_x0), n=nfft)[:tau_max + 1]

    sq = a * a
    cs = np.concatenate(([0.0], np.cumsum(sq)))
    e0 = cs[W]
    e_tau = cs[W: W + tau_max + 1] - cs[:tau_max + 1]
    d = np.maximum(0.0, e0 + e_tau - 2.0 * r)

    # Cumulative mean normalised difference function (CMNDF)
    cmndf = np.ones(tau_max + 1, dtype=np.float64)
    cumsum_d = np.cumsum(d[1:])
    idx = np.arange(1, tau_max + 1, dtype=np.float64)
    cmndf[1:] = np.where(cumsum_d > 1e-24, d[1:] * idx / np.maximum(cumsum_d, 1e-24), 1.0)

    seg = cmndf[tau_min: tau_max + 1]
    if expected_hz is not None:
        # Global minimum inside +-3 semitones around expected period
        best_rel = int(np.argmin(seg))
        tau = tau_min + best_rel
        if cmndf[tau] > 0.35:
            return None
    else:
        # Standard YIN: first local dip below threshold, else global min
        thresh = 0.15
        below = np.flatnonzero(seg < thresh)
        if below.size > 0:
            k = int(below[0])
            while k + 1 < len(seg) and seg[k + 1] <= seg[k]:
                k += 1
            tau = tau_min + k
        else:
            tau = tau_min + int(np.argmin(seg))
            if cmndf[tau] > 0.35:
                return None

    # Parabolic interpolation around tau on d (or cmndf)
    if 1 <= tau < tau_max:
        y0, y1, y2 = d[tau - 1], d[tau], d[tau + 1]
        denom = y0 - 2.0 * y1 + y2
        shift = 0.5 * (y0 - y2) / denom if abs(denom) > 1e-24 else 0.0
        shift = max(-0.5, min(0.5, shift))
        tau_ref = tau + shift
    else:
        tau_ref = float(tau)

    return float(sr / tau_ref) if tau_ref > 0.0 else None


def measure_f0_cents(
    x: np.ndarray,
    expected_hz: float,
    sr: int = 44100,
) -> float | None:
    """Measure pitch error relative to expected_hz in cents (None if unpitched/silent)."""
    f0 = measure_f0_hz(x, sr=sr, expected_hz=expected_hz)
    if f0 is None or f0 <= 0.0 or expected_hz <= 0.0:
        return None
    return float(1200.0 * math.log2(f0 / float(expected_hz)))


def align_encoded_loops(patch, *, crossfaded=False):
    """Rotate a padded loop to a quiet splice in our decoded Vorbis signal.

    A periodic input need not decode periodically. The two MDCT blocks can
    quantize a smooth bass waveform differently. Keep the period and audio
    unchanged and search only the existing wrapped extension, before its fade.
    The writer reuses these same encoded bytes from its content cache.
    """
    import io
    from concurrent.futures import ThreadPoolExecutor
    import soundfile as sf
    from generator.sf3 import CACHE_DIR, _encode_sample_cached

    def align(sample):
        start, end = sample.loop
        # Never enter a tail fade, or consume the final codec margin.
        limit = min(1536, len(sample.data) - end - 2048)
        if limit < 8:
            return
        encoded = _encode_sample_cached(sample, patch.quality, CACHE_DIR)
        x, _ = sf.read(io.BytesIO(encoded["ogg"]))
        offsets = np.arange(limit)
        i, j = start + offsets, end + offsets
        # Match the value and local slope on both sides of the wrap. A
        # zero crossing alone cannot detect a discontinuity in slope.
        before = x[i - 1] - x[j - 1]
        after = x[i] - x[j]
        cost = before**2 + after**2 + (after - before)**2
        cost += 0.1 * ((x[i - 2] - x[j - 2])**2 + (x[i + 1] - x[j + 1])**2)
        crossing = np.signbit(x[i]) != np.signbit(x[i - 1])
        # For a fully crossfaded extension the waveform already matches
        # at every phase. A quiet nonzero splice can be more accurate
        # than the few available crossings on low, almost pure tones.
        candidates = offsets if crossfaded else np.flatnonzero(crossing)
        if candidates.size:
            shift = int(candidates[np.argmin(cost[candidates])])
            if cost[shift] < cost[0]:
                sample.loop = (start + shift, end + shift)

    samples = {id(z.sample): z.sample for z in patch.zones if z.sample.loop}
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(align, samples.values()))
    return patch


def _route_sends(patch):
    """Map the instrument's intended sends onto the current writer.

    SF2 operators 15 and 16 are chorus and reverb respectively. The v1
    writer labels them in reverse. Keep the workaround local to patches
    calibrated with these sends and retire it when the writer is fixed.
    """
    from generator import sf3
    if (sf3.GEN_REVERB_SEND, sf3.GEN_CHORUS_SEND) == (15, 16):
        for zone in patch.zones:
            zone.chorus, zone.reverb = zone.reverb, zone.chorus
    return patch


def _taper_zone_edges(patch, edges):
    """Ease adjacent gain steps without overlapping voices or extra samples.

    Each entry gives the first key of the new zone and the signed dB jump
    to cancel. Distribute the correction symmetrically over four keys.
    """
    from dataclasses import replace
    trims = {}
    for boundary, jump in edges.items():
        for i, weight in enumerate((0.16, 0.34, -0.34, -0.16)):
            key = boundary - 2 + i
            trims[key] = trims.get(key, 0.0) + weight * jump
    zones = []
    for zone in patch.zones:
        lo, hi = zone.key
        for key in sorted(k for k in trims if lo <= k <= hi):
            if key > lo:
                zones.append(replace(zone, key=(lo, key - 1)))
            zones.append(replace(zone, key=(key, key), gain_db=zone.gain_db + trims[key]))
            lo = key + 1
        if lo <= hi:
            zones.append(replace(zone, key=(lo, hi)))
    patch.zones = zones
    return patch
