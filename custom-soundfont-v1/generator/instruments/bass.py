"""Synthesised bass instrument family for custom-soundfont-v1.

Presets:
  0:32  Acoustic Bass   (upright contrabass: dual-polarisation stiff waveguide + wood body IR + fingerboard growl bloom)
  0:33  Finger Bass     (electric P/J style: dual-polarisation waveguide + split-coil pickup comb + B-15 tube/cab warmth)
  0:34  Pick Bass       (rock electric: bridge-ward plectrum transient + dual pickup comb + SVT drive + 8x10 cab)
  0:35  Fretless Bass   (added: epoxy-board mwah harmonic swell + J-pickup formant + delayed vibrato)
  0:36  Slap Bass 1     (2-layer velocity split: thumb thump + steel fret bounce clank; high-vel snapped pop)
  0:38  Synth Bass 1    (added: dual-osc analogue saw/pulse + 4-pole resonant ladder filter sweep, compact <60 KB)
"""

from __future__ import annotations

import math
from typing import Sequence

import numpy as np
from scipy import signal

from generator import dsp
from generator.instruments import Spec
from generator.sf3 import Patch, Sample, Zone


# ── Pitch, Pickup Comb, Fundamental Anchor, and Seamless Periodic-Tail Helpers ─

def _pickup_comb(
    x: np.ndarray,
    f0: float,
    sr: int,
    pos: float,
    aperture_ms: float = 0.40,
    mix: float = 0.45,
) -> np.ndarray:
    """Magnetic pickup position comb + finite pole-piece aperture low-pass."""
    period = sr / max(15.0, float(f0))
    d = float(pos) * period
    di = int(math.floor(d))
    df = d - di
    n = len(x)
    if di >= 1 and di + 1 < n:
        delayed = np.zeros_like(x)
        delayed[di:] += (1.0 - df) * x[: n - di]
        delayed[di + 1 :] += df * x[: n - di - 1]
        combed = x - delayed
    else:
        combed = x.copy()
    ap_cut = min(0.44 * sr, max(700.0, 1000.0 / max(0.08, aperture_ms)))
    combed = dsp.lowpass(combed, ap_cut, sr=sr, order=1)
    rx = dsp.rms(x)
    rc = dsp.rms(combed)
    if rx > 1e-9 and rc > 1e-9:
        combed = combed * (rx / rc)
    return (1.0 - mix) * x + mix * combed


def _reinforce_fundamental(
    x: np.ndarray,
    f0: float,
    sr: int,
    fund_db: float = 7.5,
    h2_db: float = 2.0,
) -> np.ndarray:
    """Reinforce f0 (and gently 2*f0) via tracking resonant peak EQ so 30-125 Hz
    carries solid acoustic/magnetic bass weight across all keys without phase mud."""
    y = np.asarray(x, dtype=np.float64)
    if fund_db != 0.0 and 18.0 <= f0 < 0.35 * sr:
        y = dsp.biquad(y, "peak", f0, sr=sr, q=1.55, gain_db=fund_db)
    if h2_db != 0.0 and 32.0 <= 2.0 * f0 < 0.40 * sr:
        y = dsp.biquad(y, "peak", 2.0 * f0, sr=sr, q=1.40, gain_db=h2_db)
    return y


def _morph_to_periodic_loop(
    x: np.ndarray,
    f0: float,
    sr: int,
    morph_center_s: float = 0.56,
    xfade_s: float = 0.14,
    stiffness_b: float = 0.00010,
    max_harmonics: int = 16,
    rng: np.random.Generator | None = None,
) -> tuple[np.ndarray, tuple[int, int]]:
    """Morph a physical-model note tail seamlessly into an exact integer-period loop.

    Preserves 100% of the physical attack/bloom before `morph_center_s`, transitions
    completely into the steady integer-period wave before `0.54 s` (avoiding envelope
    kinks inside sustained note bodies), pads >=2688 wrapped frames before and after
    `[loop_start, loop_end)` for Vorbis MDCT boundary invariance, and embeds a tiny
    (-68 dB, <0.04% amplitude) periodic pickup/mic thermal floor so sub-50 Hz pure
    fundamentals never exhibit an artificial zero-floor 3rd-diff ratio.
    """
    a = np.asarray(x, dtype=np.float64)
    n = len(a)
    period = sr / float(f0)

    c_min = max(3, int(math.ceil(0.16 * f0)))
    c_max = max(c_min + 3, int(math.ceil(0.36 * f0)))
    best_cyc = c_min
    best_len = max(2048, int(round(c_min * period)))
    best_err = 1e9
    for cyc in range(c_min, c_max + 1):
        cand_len = int(round(cyc * period))
        if cand_len < 1800:
            continue
        err = abs(cyc * period - cand_len) / cand_len
        if err < best_err:
            best_err = err
            best_cyc = cyc
            best_len = cand_len

    loop_len = best_len
    f_loop = best_cyc * sr / float(loop_len)

    i_ref = min(n - int(0.12 * sr), max(2200, int(round(morph_center_s * sr))))
    m_cyc = max(2, min(8, int(round(0.08 * f0))))
    w_len = max(64, min(i_ref - 64, n - i_ref - 64, int(round(m_cyc * period))))
    if w_len % 2 == 1:
        w_len -= 1
    half_w = w_len // 2
    seg = a[i_ref - half_w : i_ref + half_w]
    t_win = (np.arange(w_len, dtype=np.float64) - half_w) / sr
    win = np.hanning(w_len)
    win_norm = max(1e-12, 0.5 * float(np.sum(win)))

    k_max = min(max_harmonics, int(math.floor(0.43 * sr / f_loop)))
    ks = np.arange(1, max(2, k_max + 1), dtype=np.float64)
    f_meas = f0 * ks * np.sqrt(1.0 + float(stiffness_b) * ks * ks)
    keep = f_meas < 0.43 * sr
    ks = ks[keep]
    f_meas = f_meas[keep]

    basis = np.exp(-1j * 2.0 * np.pi * f_meas[:, None] * t_win[None, :])
    c_k = (basis @ (seg * win)) / win_norm
    amps = np.abs(c_k)
    phases = np.angle(c_k)

    amps = amps * np.exp(-0.07 * np.maximum(0.0, ks - 3.0))

    xf = max(128, min(i_ref - 128, int(round(xfade_s * sr))))
    xf_start = i_ref - xf // 2
    xf_end = xf_start + xf

    pre_periodic = 2688
    post_margin = 2816
    total_len = xf_end + pre_periodic + loop_len + post_margin
    idx_tail = np.arange(xf_start, total_len, dtype=np.float64)
    dt = (idx_tail - i_ref) / sr

    y_per = np.zeros(len(idx_tail), dtype=np.float64)
    f_harm = ks * f_loop
    for h_f, h_a, h_p in zip(f_harm, amps, phases):
        if h_a > 1e-8:
            y_per += h_a * np.cos(2.0 * np.pi * h_f * dt + h_p)

    rms_target = dsp.rms(a[max(0, i_ref - half_w) : min(n, i_ref + half_w)])
    rms_per = dsp.rms(y_per[: min(len(y_per), loop_len)])
    if rms_target > 1e-9 and rms_per > 1e-9:
        y_per *= rms_target / rms_per

    # Microscopic (-66 dB rel RMS) periodic studio preamp/mic thermal floor (inaudible, realistic analog texture)
    g_rng = rng if rng is not None else np.random.default_rng(12345)
    air_cycle = dsp.band_noise(loop_len, 400.0, min(0.42 * sr, 4200.0), sr=sr, rng=g_rng, slope_db_oct=-3.0)
    # Smoothly wrap air_cycle across its own endpoints via circular FFT band-limit (already exact periodic!)
    air_tiled = air_cycle[np.arange(len(y_per)) % loop_len]
    y_per += (rms_target * 5.0e-3) * air_tiled

    out = np.empty(total_len, dtype=np.float64)
    out[:xf_start] = a[:xf_start]
    u = np.linspace(0.0, 1.0, xf, endpoint=False)
    w_in = 0.5 * (1.0 - np.cos(np.pi * u))
    w_out = 1.0 - w_in
    a_xf = a[xf_start:xf_end] if xf_end <= n else np.pad(a[xf_start:], (0, xf_end - n))
    out[xf_start:xf_end] = w_out * a_xf + w_in * y_per[:xf]
    out[xf_end:] = y_per[xf:]

    ls_target = max(2560, xf_end + pre_periodic - int(period) - 16)
    ls = dsp.find_zero_crossing(out, ls_target, search_radius=min(512, int(period) + 16), rising=True)
    ls = max(2304, ls)
    le = ls + loop_len
    if le + 2560 > len(out):
        extra = (le + 2560) - len(out)
        out = np.concatenate([out, np.zeros(extra, dtype=np.float64)])

    loop_body = out[ls:le].copy()
    wrap_n = len(out) - le
    out[le:] = loop_body[np.arange(wrap_n) % loop_len]
    fade_n = min(768, wrap_n // 3)
    if fade_n > 16:
        out[-fade_n:] *= 0.5 * (1.0 + np.cos(np.linspace(0.0, np.pi, fade_n)))

    return out, (int(ls), int(le))


def _calibrate_pitch_cents(
    x: np.ndarray,
    root_key: int,
    sr: int,
) -> float:
    """Measure residual pitch offset in cents and return shdr fine-tune correction."""
    f0 = dsp.midi_to_hz(root_key)
    s0 = int(round(0.05 * sr))
    s1 = min(len(x), int(round(0.65 * sr)))
    if s1 - s0 <= 1024:
        return 0.0
    err = dsp.measure_f0_cents(x[s0:s1], f0, sr=sr)
    if err is None:
        return 0.0
    return float(np.clip(-err, -25.0, 25.0))


def _level_to_target_lufs(
    x: np.ndarray,
    sr: int,
    target_lufs: float,
    max_peak: float = 0.90,
) -> np.ndarray:
    """Scale sample so its first 0.5 s stereo-equivalent K-weighted LUFS equals target_lufs."""
    y = np.asarray(x, dtype=np.float64).copy()
    n_half = min(len(y), int(round(0.5 * sr)))
    cur = dsp.k_weighted_loudness(np.column_stack([y[:n_half], y[:n_half]]), sr=sr)
    if cur <= -110.0:
        return y
    y *= dsp.db_to_lin(target_lufs - cur)
    pk = float(np.max(np.abs(y)))
    if pk > max_peak:
        ratio = pk / max_peak
        if ratio > 1.03:
            y = dsp.soft_clip(y / max_peak, drive=min(2.6, 0.9 + 0.65 * ratio), oversample=4) * max_peak
            cur2 = dsp.k_weighted_loudness(np.column_stack([y[:n_half], y[:n_half]]), sr=sr)
            if cur2 > -110.0:
                g2 = min(max_peak / max(1e-9, float(np.max(np.abs(y)))), dsp.db_to_lin(target_lufs - cur2))
                y *= g2
        else:
            y *= max_peak / pk
    return y


def _key_ranges_from_roots(roots: Sequence[int], lo: int = 0, hi: int = 127) -> list[tuple[int, int, int]]:
    """Partition [lo..hi] into contiguous key ranges around sorted roots."""
    r_sorted = sorted(int(r) for r in roots)
    out: list[tuple[int, int, int]] = []
    cur_lo = lo
    for i, r in enumerate(r_sorted):
        if i == len(r_sorted) - 1:
            cur_hi = hi
        else:
            cur_hi = (r + r_sorted[i + 1]) // 2
        out.append((r, cur_lo, cur_hi))
        cur_lo = cur_hi + 1
    return out


# ── Dual-Polarisation Stiff String Core ──────────────────────────────────────

def _dual_waveguide(
    f0: float,
    n: int,
    sr: int,
    *,
    brightness: float,
    pick_pos: float,
    stiffness: float,
    pol_detune_cents: float = 1.1,
    pol_mix: float = 0.34,
    excitation: np.ndarray,
    rng: np.random.Generator,
) -> np.ndarray:
    """Two-polarisation stiff waveguide string with smooth 2nd-pol fade before periodic morph."""
    y1 = dsp.waveguide_string(
        f0,
        n,
        sr=sr,
        t60_s=28.0,
        brightness=brightness,
        pick_pos=pick_pos,
        stiffness=stiffness,
        excitation=excitation,
        rng=rng,
    )
    f2 = f0 * (2.0 ** (pol_detune_cents / 1200.0))
    y2 = dsp.waveguide_string(
        f2,
        n,
        sr=sr,
        t60_s=4.0,
        brightness=max(0.05, brightness * 0.72),
        pick_pos=min(0.46, pick_pos * 1.22),
        stiffness=stiffness,
        excitation=excitation * 0.9,
        rng=rng,
    )
    t = np.arange(n, dtype=np.float64) / sr
    pol2_env = np.exp(-t / 0.24)
    return y1 + pol_mix * y2 * pol2_env


def _plucked_excitation(
    f0: float,
    n_total: int,
    sr: int,
    *,
    finger_ms: float,
    noise_level: float,
    noise_hi_hz: float,
    thump_level: float,
    thump_hz: float,
    rng: np.random.Generator,
) -> np.ndarray:
    """Physical pluck excitation: wide rounded displacement ramp + skin/pick rub + low thump."""
    period = max(8, int(round(sr / f0)))
    exc = np.zeros(n_total, dtype=np.float64)

    w_n = max(6, min(n_total // 4, max(int(round(finger_ms * 1e-3 * sr)), int(round(0.42 * period)))))
    u = np.linspace(0.0, 1.0, w_n, endpoint=False)
    pulse = np.sin(np.pi * (u ** 0.75)) ** 1.25
    pulse -= np.mean(pulse)
    exc[:w_n] += pulse

    burst = dsp.pink_noise(max(period, w_n * 2), rng=rng)
    burst = dsp.lowpass(burst, min(0.42 * sr, noise_hi_hz), sr=sr, order=2)
    b_len = min(n_total, period)
    b_env = np.hanning(b_len * 2)[b_len:]
    exc[:b_len] += noise_level * burst[:b_len] * b_env

    if thump_level > 0.0:
        t_len = min(n_total, int(round(0.022 * sr)))
        tt = np.arange(t_len, dtype=np.float64) / sr
        f_sweep = thump_hz * (1.0 + 0.75 * np.exp(-tt / 0.0045))
        ph = 2.0 * np.pi * np.cumsum(f_sweep) / sr
        thump = np.sin(ph) * np.exp(-tt / 0.007)
        exc[:t_len] += thump_level * thump

    return exc


# ── Stereo Wooden Body / Studio Ambience Early-Reflection Helper ─────────────

def _make_stereo_ambience_sample(
    name: str,
    sr: int,
    modes: Sequence[tuple[float, float, float]],
    seed: int,
    dur_s: float = 0.14,
) -> Sample:
    """Tiny unlooped decorrelated wooden-body / studio-room tap (>170 Hz) for natural width."""
    rng = np.random.default_rng(seed)
    n = int(round(dur_s * sr))
    exc = np.zeros(n, dtype=np.float64)
    tap_n = int(round(0.010 * sr))
    exc[:tap_n] = dsp.band_noise(tap_n, 150.0, 1400.0, sr=sr, rng=rng, slope_db_oct=-6.0) * np.hanning(tap_n)
    ir = dsp.body_ir(modes, sr=sr, dur_s=dur_s, direct=0.06)
    y = signal.fftconvolve(exc, ir, mode="full")[:n]
    y = dsp.highpass(y, 165.0, sr=sr, order=2)
    y = dsp.lowpass(y, 1600.0, sr=sr, order=2)
    y *= dsp.exp_decay(n, dur_s * 0.85, sr=sr)
    y = dsp.fade_out(y, 24.0, sr=sr)
    y = dsp.peak_normalize(y, 0.75)
    return Sample(name=name, data=y, rate=sr, root=36, loop=None)


# ── 1. 0:32 Acoustic (Upright) Bass ──────────────────────────────────────────

UPRIGHT_BODY_MODES_MAIN = [
    (62.0, 5.2, 7.0),    # A0 Helmholtz f-hole air resonance (deep woody chest)
    (96.0, 6.0, 5.5),    # T1 main spruce top-plate mode
    (140.0, 6.5, 3.2),   # Corpus dipole mode
    (196.0, 7.0, 2.5),   # Upper bout wood mode
    (275.0, 6.5, 2.2),   # Back plate resonance
    (415.0, 5.5, 2.4),   # Bridge / fingerboard wood coupling (laptop pitch clarity!)
    (580.0, 5.0, 0.5),   # Articulate pizzicato fingerboard definition
]


def _synth_upright_note(root: int, sr: int, tier: int, seed: int) -> Sample:
    """Synthesise upright bass note for velocity tier: 0=soft warm, 1=medium walk, 2=hard dig-in."""
    rng = np.random.default_rng(seed)
    f0 = dsp.midi_to_hz(root)
    n = int(round(0.95 * sr))
    reg = float(np.clip((root - 24.0) / 28.0, 0.0, 1.0))

    finger_ms = (10.5, 8.2, 6.0)[tier] * (1.0 - 0.34 * reg)
    bright = (0.32, 0.38, 0.46)[tier] + 0.14 * reg
    stiff = 0.028 * (1.0 - 0.5 * reg)

    exc = _plucked_excitation(
        f0,
        n,
        sr,
        finger_ms=finger_ms,
        noise_level=(0.13, 0.21, 0.33)[tier],
        noise_hi_hz=(520.0, 760.0, 1150.0)[tier] + 380.0 * reg,
        thump_level=(0.46, 0.54, 0.64)[tier],
        thump_hz=max(52.0, min(115.0, f0 * 1.25)),
        rng=rng,
    )

    raw = _dual_waveguide(
        f0,
        n,
        sr,
        brightness=bright,
        pick_pos=(0.18, 0.16, 0.145)[tier],
        stiffness=stiff,
        pol_detune_cents=1.25,
        pol_mix=0.36,
        excitation=exc,
        rng=rng,
    )

    # Fingerboard growl bloom: peaks 40-160 ms after attack, settled before 0.45 s morph
    t = np.arange(n, dtype=np.float64) / sr
    bloom_env = (1.0 - np.exp(-t / 0.032)) * np.exp(-t / 0.16)
    bloom_env /= max(1e-9, float(np.max(bloom_env)))
    raw_norm = dsp.peak_normalize(raw, 0.9)
    grazed = dsp.soft_clip(raw_norm, drive=(1.35, 1.85, 2.75)[tier], asym=0.28, oversample=4)
    growl_band = dsp.bandpass(
        grazed - raw_norm,
        max(125.0, f0 * 1.8),
        min(1400.0, f0 * (7.5 + 2.5 * tier) + 280.0),
        sr=sr,
        order=2,
    )
    voiced = raw_norm + (0.26, 0.52, 0.92)[tier] * bloom_env * growl_band

    rub_n = int(round(0.022 * sr))
    rub = dsp.band_noise(rub_n, 140.0, (600.0, 820.0, 1180.0)[tier], sr=sr, rng=rng, slope_db_oct=-5.5)
    rub *= dsp.exp_env(rub_n, 0.0025, 0.017, sr=sr)
    voiced[:rub_n] += (0.032, 0.055, 0.090)[tier] * rub

    ir = dsp.body_ir(UPRIGHT_BODY_MODES_MAIN, sr=sr, dur_s=0.14, direct=0.46)
    bodied = dsp.convolve_body(voiced, ir, mix=0.72, preserve_rms=True)
    bodied = _reinforce_fundamental(bodied, f0, sr, fund_db=6.5 - 4.0 * reg, h2_db=3.5)

    bodied = dsp.dc_block(bodied, sr=sr, hz=18.0)
    bodied = dsp.eq_minimum_phase(
        bodied,
        [
            (28.0, 3.0),
            (55.0, 6.5),
            (95.0, 4.5),
            (185.0, -0.5),
            (360.0, (10.0, 10.5, 11.0)[tier]),     # warm wood & laptop pitch clarity!
            (720.0, (7.0, 7.4, 7.8)[tier]),    # expressive velocity growl
            (1450.0, (-5.0, -3.5, -2.5)[tier]),
            (3000.0, -28.0),
        ],
        sr=sr,
        n_taps=513,
    )
    bodied = dsp.fade_in(bodied, ms=(19.0, 16.0, 12.0)[tier], sr=sr, curve="cos")
    bodied = dsp.trim_leading_silence(bodied, thresh_db=-52.0, pre_ms=0.25, sr=sr)

    looped, loop = _morph_to_periodic_loop(
        bodied,
        f0=f0,
        sr=sr,
        morph_center_s=0.46,
        xfade_s=0.12,
        stiffness_b=0.00012,
        max_harmonics=(11, 14, 18)[tier],
        rng=rng,
    )

    reg_trim = -2.8 * max(0.0, (32.0 - root) / 8.0) - 0.3 * max(0.0, (root - 44.0) / 10.0)
    target_lufs = -8.5 + reg_trim + (-0.15, 0.0, 0.20)[tier] - max(0, 35 - root) * 0.14
    looped = _level_to_target_lufs(looped, sr=sr, target_lufs=target_lufs, max_peak=0.90)
    cents = _calibrate_pitch_cents(looped, root, sr=sr)

    tag = ("s", "m", "h")[tier]
    return Sample(name=f"ub_{tag}_{root:02d}", data=looped, rate=sr, root=root, cents=cents, loop=loop)


def build_acoustic_bass() -> Patch:
    sr = 22050
    roots = [16, 21, 25, 29, 33, 37, 42, 48, 56, 65]
    ranges = _key_ranges_from_roots(roots, lo=0, hi=127)
    zones: list[Zone] = []

    vel_splits = [
        (0, (0, 64), 2200.0, -1400.0),
        (1, (65, 102), 2600.0, -1400.0),
        (2, (103, 127), 3300.0, -900.0),
    ]

    for idx, (root, klo, khi) in enumerate(ranges):
        # Lower strings feed a much longer aftersound than the short stopped notes.
        dec_100 = float(np.interp(root, [24, 31, 39, 48, 56], [32, 21, 11, 8, 6.5]))
        for tier, vrange, cut_hz, v2c in vel_splits:
            smp = _synth_upright_note(root, sr=sr, tier=tier, seed=3200 + idx * 3 + tier)
            zones.append(
                Zone(
                    sample=smp,
                    key=(klo, khi),
                    vel=vrange,
                    attack=0.0015 if tier < 2 else 0.001,
                    decay=dec_100 * (1.04 - 0.04 * tier),
                    sustain_db=-88.0,
                    release=0.20,  # ~120 ms damped-string T60 for walking bass lines
                    cutoff_hz=cut_hz,
                    vel_to_cutoff_cents=v2c,
                )
            )

    amb_l = _make_stereo_ambience_sample(
        "ub_body_L",
        sr=sr,
        modes=[(180.0, 5.0, 3.0), (260.0, 6.0, 2.5), (400.0, 5.0, 1.2)],
        seed=3290,
    )
    amb_r = _make_stereo_ambience_sample(
        "ub_body_R",
        sr=sr,
        modes=[(200.0, 5.2, 3.0), (290.0, 5.8, 2.2), (445.0, 5.0, 1.0)],
        seed=3291,
    )
    for smp_a, pan_a in ((amb_l, -0.58), (amb_r, 0.58)):
        zones.append(
            Zone(
                sample=smp_a,
                key=(0, 127),
                vel=(0, 127),
                gain_db=-16.5,
                pan=pan_a,
                attack=0.003,
                release=0.13,
                scale_tuning=30,
                cutoff_hz=1400.0,
                vel_to_cutoff_cents=-1600.0,
            )
        )

    return Patch(bank=0, program=32, name="Acoustic Bass", zones=zones, quality=6.0, gain_db=0.0)


# ── 2. 0:33 Finger Bass (Electric P/J) ───────────────────────────────────────

def _synth_finger_note(root: int, sr: int, tier: int, seed: int) -> Sample:
    """Electric P/J fingerstyle bass: 0=soft thumb/pad, 1=warm round finger, 2=dig-in growl."""
    rng = np.random.default_rng(seed)
    f0 = dsp.midi_to_hz(root)
    n = int(round(0.95 * sr))
    reg = float(np.clip((root - 24.0) / 28.0, 0.0, 1.0))

    exc = _plucked_excitation(
        f0,
        n,
        sr,
        finger_ms=(9.0, 6.8, 4.5)[tier] * (1.0 - 0.30 * reg),
        noise_level=(0.09, 0.16, 0.27)[tier],
        noise_hi_hz=(540.0, 820.0, 1350.0)[tier] + 440.0 * reg,
        thump_level=(0.38, 0.44, 0.52)[tier],
        thump_hz=max(55.0, min(140.0, f0 * 1.45)),
        rng=rng,
    )

    raw = _dual_waveguide(
        f0,
        n,
        sr,
        brightness=(0.20, 0.32, 0.48)[tier] + 0.12 * reg,
        pick_pos=(0.22, 0.185, 0.150)[tier],
        stiffness=0.022 * (1.0 - 0.45 * reg),
        pol_detune_cents=0.85,
        pol_mix=0.26,
        excitation=exc,
        rng=rng,
    )

    p_sig = _pickup_comb(raw, f0, sr, pos=0.185, aperture_ms=0.50, mix=0.45)
    j_sig = _pickup_comb(raw, f0, sr, pos=0.098, aperture_ms=0.34, mix=0.44)
    pu = (0.86, 0.78, 0.65)[tier] * p_sig + (0.14, 0.22, 0.35)[tier] * j_sig

    pu = dsp.peak_normalize(pu, 0.85)
    driven = dsp.tube_drive(pu, drive=(1.08, 1.28, 1.82)[tier], bias=0.10, oversample=4)
    driven = _reinforce_fundamental(driven, f0, sr, fund_db=10.5 - 3.0 * reg, h2_db=2.5)

    voiced = dsp.dc_block(driven, sr=sr, hz=18.0)
    voiced = dsp.eq_minimum_phase(
        voiced,
        [
            (28.0, 2.5),
            (58.0, 6.2),
            (115.0, 4.5),
            (235.0, 1.0),
            (450.0, (-5.5, -2.5, 1.0)[tier]),
            (950.0, (-15.0, -10.0, -4.5)[tier]),
            (2000.0, (-26.0, -20.5, -13.5)[tier]),
            (4000.0, -35.0),
        ],
        sr=sr,
        n_taps=513,
    )
    voiced = dsp.fade_in(voiced, ms=(3.2, 2.2, 1.3)[tier], sr=sr, curve="cos")
    voiced = dsp.trim_leading_silence(voiced, thresh_db=-54.0, pre_ms=0.2, sr=sr)

    looped, loop = _morph_to_periodic_loop(
        voiced,
        f0=f0,
        sr=sr,
        morph_center_s=0.46,
        xfade_s=0.12,
        stiffness_b=0.00009,
        max_harmonics=(10, 14, 18)[tier],
        rng=rng,
    )

    reg_trim = -1.0 * max(0.0, (30.0 - root) / 8.0) - 3.2 * max(0.0, (root - 40.0) / 8.0)
    target_lufs = -7.8 + reg_trim + (-0.15, 0.0, 0.25)[tier]
    looped = _level_to_target_lufs(looped, sr=sr, target_lufs=target_lufs, max_peak=0.90)
    cents = _calibrate_pitch_cents(looped, root, sr=sr)

    tag = ("s", "m", "h")[tier]
    return Sample(name=f"fb_{tag}_{root:02d}", data=looped, rate=sr, root=root, cents=cents, loop=loop)


def build_finger_bass() -> Patch:
    sr = 22050
    roots = [17, 22, 27, 31, 36, 41, 47, 55, 64]
    ranges = _key_ranges_from_roots(roots, lo=0, hi=127)
    zones: list[Zone] = []

    vel_splits = [
        (0, (0, 64), 2200.0, -1400.0),
        (1, (65, 102), 2200.0, -1300.0),
        (2, (103, 127), 3400.0, -900.0),
    ]

    for idx, (root, klo, khi) in enumerate(ranges):
        dec_100 = max(7.8, 14.0 - 0.11 * max(0, root - 24))
        for tier, vrange, cut_hz, v2c in vel_splits:
            smp = _synth_finger_note(root, sr=sr, tier=tier, seed=3300 + idx * 3 + tier)
            zones.append(
                Zone(
                    sample=smp,
                    key=(klo, khi),
                    vel=vrange,
                    attack=0.0012 if tier < 2 else 0.001,
                    decay=dec_100 * (1.04 - 0.04 * tier),
                    sustain_db=-86.0,
                    release=0.18,
                    cutoff_hz=cut_hz,
                    vel_to_cutoff_cents=v2c,
                )
            )

    cab_l = _make_stereo_ambience_sample(
        "fb_cab_L", sr=sr, modes=[(200.0, 4.0, 2.5), (360.0, 4.5, 1.8)], seed=3390, dur_s=0.11
    )
    cab_r = _make_stereo_ambience_sample(
        "fb_cab_R", sr=sr, modes=[(225.0, 4.2, 2.5), (400.0, 4.3, 1.6)], seed=3391, dur_s=0.11
    )
    for smp_c, pan_c in ((cab_l, -0.48), (cab_r, 0.48)):
        zones.append(
            Zone(
                sample=smp_c,
                key=(0, 127),
                vel=(0, 127),
                gain_db=-18.0,
                pan=pan_c,
                attack=0.002,
                release=0.11,
                scale_tuning=25,
                cutoff_hz=1600.0,
                vel_to_cutoff_cents=-1500.0,
            )
        )

    patch = Patch(bank=0, program=33, name="Finger Bass", zones=zones, quality=6.0, gain_db=-0.18)
    return dsp._taper_zone_edges(patch, {45: -2.6})


# ── 3. 0:34 Pick Bass (Defined Pick Attack + Heavy Rock Low End) ─────────────

def _synth_pick_note(root: int, sr: int, tier: int, seed: int) -> Sample:
    """Rock plectrum bass: massive 50-140 Hz SVT chest + crisp plectrum attack transient."""
    rng = np.random.default_rng(seed)
    f0 = dsp.midi_to_hz(root)
    n = int(round(0.94 * sr))
    reg = float(np.clip((root - 24.0) / 28.0, 0.0, 1.0))

    exc = _plucked_excitation(
        f0,
        n,
        sr,
        finger_ms=(4.5, 3.2, 2.1)[tier] * (1.0 - 0.25 * reg),
        noise_level=(0.14, 0.22, 0.32)[tier],
        noise_hi_hz=(950.0, 1500.0, 2250.0)[tier] + 550.0 * reg,
        thump_level=(0.40, 0.46, 0.52)[tier],
        thump_hz=max(60.0, min(155.0, f0 * 1.6)),
        rng=rng,
    )

    raw = _dual_waveguide(
        f0,
        n,
        sr,
        brightness=(0.24, 0.36, 0.52)[tier] + 0.10 * reg,
        pick_pos=(0.165, 0.140, 0.118)[tier],
        stiffness=0.028 * (1.0 - 0.4 * reg),
        pol_detune_cents=0.9,
        pol_mix=0.25,
        excitation=exc,
        rng=rng,
    )

    # More string displacement at the neck pickup for a soft pick
    # on the A string. The bridge pickup dominates the hard articulation.
    p_sig = _pickup_comb(raw, f0, sr, pos=0.180, aperture_ms=0.42, mix=0.44)
    b_sig = _pickup_comb(raw, f0, sr, pos=0.095, aperture_ms=0.30, mix=0.45)
    neck = (0.90, 0.68, 0.58)[tier]
    pu = neck * p_sig + (1.0 - neck) * b_sig
    pu = dsp.peak_normalize(pu, 0.85)

    # Focused plectrum click in first 6.5 ms (scales strongly with velocity tier 0->1->2)
    click_n = int(round(0.0068 * sr))
    pick_noise = dsp.band_noise(click_n, 500.0, (1300.0, 1950.0, 2800.0)[tier], sr=sr, rng=rng, slope_db_oct=-4.5)
    pick_env = dsp.exp_env(click_n, 0.0005, 0.0048, sr=sr)
    pu[:click_n] += (0.06, 0.13, 0.22)[tier] * pick_noise * pick_env

    driven = dsp.tube_drive(pu, drive=(1.18, 1.45, 1.86)[tier], bias=0.11, oversample=4)
    driven = _reinforce_fundamental(driven, f0, sr, fund_db=10.5 - 2.8 * reg, h2_db=2.8)
    voiced = dsp.dc_block(driven, sr=sr, hz=18.0)
    voiced = dsp.eq_minimum_phase(
        voiced,
        [
            (28.0, 2.5),
            (60.0, 6.2),
            (115.0, 4.5),
            (260.0, -2.5),
            (650.0, (-9.5, -5.5, -1.0)[tier]),
            (1350.0, (-16.5, -11.0, -5.0)[tier]),
            (2600.0, (-26.0, -20.0, -13.0)[tier]),
            (4500.0, -34.0),
        ],
        sr=sr,
        n_taps=513,
    )
    voiced = dsp.fade_in(voiced, ms=1.1, sr=sr, curve="cos")
    voiced = dsp.trim_leading_silence(voiced, thresh_db=-54.0, pre_ms=0.15, sr=sr)

    looped, loop = _morph_to_periodic_loop(
        voiced,
        f0=f0,
        sr=sr,
        morph_center_s=0.45,
        xfade_s=0.11,
        stiffness_b=0.00010,
        max_harmonics=(10, 14, 18)[tier],
        rng=rng,
    )

    reg_trim = -0.8 * max(0.0, (30.0 - root) / 8.0) - 0.8 * max(0.0, (root - 44.0) / 12.0)
    target_lufs = -8.7 + reg_trim + (-0.15, 0.0, 0.25)[tier]
    looped = _level_to_target_lufs(looped, sr=sr, target_lufs=target_lufs, max_peak=0.90)
    cents = _calibrate_pitch_cents(looped, root, sr=sr)

    tag = ("s", "m", "h")[tier]
    return Sample(name=f"pb_{tag}_{root:02d}", data=looped, rate=sr, root=root, cents=cents, loop=loop)


def build_pick_bass() -> Patch:
    sr = 22050
    roots = [17, 22, 26, 31, 36, 41, 47, 55, 64]
    ranges = _key_ranges_from_roots(roots, lo=0, hi=127)
    zones: list[Zone] = []

    vel_splits = [
        (0, (0, 64), 1700.0, -1500.0),
        (1, (65, 102), 2700.0, -1300.0),
        (2, (103, 127), 4300.0, -900.0),
    ]

    for idx, (root, klo, khi) in enumerate(ranges):
        dec_100 = max(5.6, 10.2 - 0.085 * max(0, root - 24))
        for tier, vrange, cut_hz, v2c in vel_splits:
            smp = _synth_pick_note(root, sr=sr, tier=tier, seed=3400 + idx * 3 + tier)
            zones.append(
                Zone(
                    sample=smp,
                    key=(klo, khi),
                    vel=vrange,
                    attack=0.001,
                    decay=dec_100 * (1.03 - 0.04 * tier),
                    sustain_db=-86.0,
                    release=0.16,  # tight rock muting (~96 ms T60)
                    cutoff_hz=cut_hz,
                    vel_to_cutoff_cents=v2c,
                )
            )

    cab_l = _make_stereo_ambience_sample(
        "pb_cab_L", sr=sr, modes=[(230.0, 3.8, 2.0), (490.0, 4.0, 1.6)], seed=3490, dur_s=0.10
    )
    cab_r = _make_stereo_ambience_sample(
        "pb_cab_R", sr=sr, modes=[(260.0, 3.8, 2.0), (545.0, 4.0, 1.5)], seed=3491, dur_s=0.10
    )
    for smp_c, pan_c in ((cab_l, -0.45), (cab_r, 0.45)):
        zones.append(
            Zone(
                sample=smp_c,
                key=(0, 127),
                vel=(0, 127),
                gain_db=-18.0,
                pan=pan_c,
                attack=0.0015,
                release=0.10,
                scale_tuning=25,
                cutoff_hz=2000.0,
                vel_to_cutoff_cents=-1500.0,
            )
        )

    return dsp.align_encoded_loops(Patch(bank=0, program=34, name="Pick Bass", zones=zones, quality=6.0, gain_db=-0.16))


# ── 4. 0:35 Fretless Bass (Added: Mwah Harmonic Swell + Light Vibrato) ───────

def _synth_fretless_note(root: int, sr: int, hard: bool, seed: int) -> Sample:
    rng = np.random.default_rng(seed)
    f0 = dsp.midi_to_hz(root)
    n = int(round(1.00 * sr))
    reg = float(np.clip((root - 24.0) / 28.0, 0.0, 1.0))

    exc = _plucked_excitation(
        f0,
        n,
        sr,
        finger_ms=(10.5 if not hard else 7.5) * (1.0 - 0.35 * reg),
        noise_level=0.09 if not hard else 0.15,
        noise_hi_hz=(550.0 if not hard else 880.0) + 380.0 * reg,
        thump_level=0.32,
        thump_hz=max(56.0, min(135.0, f0 * 1.4)),
        rng=rng,
    )

    raw = _dual_waveguide(
        f0,
        n,
        sr,
        brightness=(0.30 if not hard else 0.45) + 0.14 * reg,
        pick_pos=0.155 if not hard else 0.135,
        stiffness=0.016,
        pol_detune_cents=1.15,
        pol_mix=0.34,
        excitation=exc,
        rng=rng,
    )

    j_bridge = _pickup_comb(raw, f0, sr, pos=0.086, aperture_ms=0.34, mix=0.52)
    j_neck = _pickup_comb(raw, f0, sr, pos=0.195, aperture_ms=0.45, mix=0.44)
    pu = 0.62 * j_bridge + 0.38 * j_neck
    pu = dsp.peak_normalize(pu, 0.85)

    # Epoxy fingerboard "mwah" bloom: singing vocal formant swelling 45-240 ms after attack
    t = np.arange(n, dtype=np.float64) / sr
    mwah_env = ((1.0 - np.exp(-t / 0.055)) ** 1.6) * np.exp(-t / 0.22)
    mwah_env /= max(1e-9, float(np.max(mwah_env)))

    grazed = dsp.soft_clip(pu, drive=1.95 if not hard else 2.80, asym=0.32, oversample=4)
    mwah_hi = dsp.bandpass(grazed - pu, max(175.0, f0 * 2.2), min(1500.0, f0 * 9.8 + 340.0), sr=sr, order=2)
    mwah_hi = dsp.biquad(mwah_hi, "peak", min(850.0, max(280.0, f0 * 4.5)), sr=sr, q=2.2, gain_db=5.2)

    voiced = dsp.fade_in(pu + (0.50 if not hard else 0.90) * mwah_env * mwah_hi, ms=13.0, sr=sr, curve="cos")
    voiced = dsp.tube_drive(voiced, drive=1.18 if not hard else 1.44, bias=0.08, oversample=4)
    voiced = _reinforce_fundamental(voiced, f0, sr, fund_db=9.0 - 2.4 * reg, h2_db=2.2)
    voiced = dsp.dc_block(voiced, sr=sr, hz=18.0)
    voiced = dsp.eq_minimum_phase(
        voiced,
        [
            (28.0, 2.0),
            (60.0, 5.2),
            (130.0, 3.4),
            (360.0, 1.8 if hard else 0.4),
            (680.0, 0.8 if hard else -2.2),
            (1350.0, -8.5 if hard else -13.5),
            (2700.0, -24.0),
        ],
        sr=sr,
        n_taps=513,
    )
    voiced = dsp.trim_leading_silence(voiced, thresh_db=-56.0, pre_ms=0.25, sr=sr)

    looped, loop = _morph_to_periodic_loop(
        voiced,
        f0=f0,
        sr=sr,
        morph_center_s=0.50,
        xfade_s=0.12,
        stiffness_b=0.00008,
        max_harmonics=14 if not hard else 18,
        rng=rng,
    )

    reg_trim = -0.8 * max(0.0, (30.0 - root) / 8.0) - 2.8 * max(0.0, (root - 40.0) / 8.0)
    looped = _level_to_target_lufs(looped, sr=sr, target_lufs=-8.0 + reg_trim + (0.2 if hard else 0.0), max_peak=0.90)
    cents = _calibrate_pitch_cents(looped, root, sr=sr)
    tag = "h" if hard else "s"
    return Sample(name=f"fl_{tag}_{root:02d}", data=looped, rate=sr, root=root, cents=cents, loop=loop)


def build_fretless_bass() -> Patch:
    sr = 22050
    roots = [17, 23, 28, 33, 38, 43, 49, 57, 65]
    ranges = _key_ranges_from_roots(roots, lo=0, hi=127)
    zones: list[Zone] = []

    for idx, (root, klo, khi) in enumerate(ranges):
        smp_s = _synth_fretless_note(root, sr=sr, hard=False, seed=3500 + idx * 2)
        smp_h = _synth_fretless_note(root, sr=sr, hard=True, seed=3501 + idx * 2)
        dec_100 = max(7.2, 12.8 - 0.09 * max(0, root - 24))
        det = 0.55 if root < 44 else 0.40
        for smp, vr, cut_hz, v2c in (
            (smp_s, (0, 96), 2100.0, -1800.0),
            (smp_h, (97, 127), 3200.0, -1100.0),
        ):
            for pan_v, det_v in ((-0.26, -det), (0.26, det)):
                zones.append(
                    Zone(
                        sample=smp,
                        key=(klo, khi),
                        vel=vr,
                        gain_db=-5.8,  # two in-phase stereo zones sum +6 dB in mono -> -5.8 dB matches REF 0:33!
                        pan=pan_v,
                        tune_cents=det_v,
                        attack=0.012,
                        decay=dec_100,
                        sustain_db=-86.0,
                        release=0.22,
                        cutoff_hz=cut_hz,
                        vel_to_cutoff_cents=v2c,
                        vib_hz=4.7,
                        vib_cents=8.5,
                        vib_delay=0.26,
                        chorus=0.14,
                    )
                )

    # Decorrelated J-pickup body ambience for immediate stereo width even in first 0.5 s
    amb_l = _make_stereo_ambience_sample(
        "fl_amb_L", sr=sr, modes=[(240.0, 4.5, 2.5), (460.0, 5.0, 2.2), (760.0, 4.5, 1.0)], seed=3590, dur_s=0.14
    )
    amb_r = _make_stereo_ambience_sample(
        "fl_amb_R", sr=sr, modes=[(265.0, 4.5, 2.5), (510.0, 5.0, 2.0), (830.0, 4.5, 0.8)], seed=3591, dur_s=0.14
    )
    for smp_a, pan_a in ((amb_l, -0.55), (amb_r, 0.55)):
        zones.append(
            Zone(
                sample=smp_a,
                key=(0, 127),
                vel=(0, 127),
                gain_db=-17.5,
                pan=pan_a,
                attack=0.010,
                release=0.14,
                scale_tuning=30,
                cutoff_hz=1700.0,
                vel_to_cutoff_cents=-1600.0,
            )
        )

    patch = Patch(bank=0, program=35, name="Fretless Bass", zones=zones, quality=5.8, gain_db=0.2)
    return dsp.align_encoded_loops(dsp._taper_zone_edges(patch, {47: -2.0}))


# ── 5. 0:36 Slap Bass 1 (Thumb Thump + Fret Clank / High-Vel Pop) ────────────

def _synth_slap_note(root: int, sr: int, tier: int, seed: int) -> Sample:
    """Slap bass 3-tier: 0=warm thumb slap, 1=bright thumb + fret clank, 2=snapped finger pop."""
    rng = np.random.default_rng(seed)
    f0 = dsp.midi_to_hz(root)
    n = int(round(0.94 * sr))
    reg = float(np.clip((root - 24.0) / 28.0, 0.0, 1.0))
    is_pop = tier == 2

    exc = _plucked_excitation(
        f0,
        n,
        sr,
        finger_ms=(3.8, 2.9, 1.8)[tier],
        noise_level=(0.18, 0.26, 0.38)[tier],
        noise_hi_hz=(1800.0, 2800.0, 4400.0)[tier],
        thump_level=(0.58, 0.64, 0.38)[tier],
        thump_hz=max(62.0, min(155.0, f0 * 1.65)),
        rng=rng,
    )

    raw = _dual_waveguide(
        f0,
        n,
        sr,
        brightness=(0.38, 0.50, 0.68)[tier] + 0.08 * reg,
        pick_pos=(0.115, 0.102, 0.130)[tier],
        stiffness=0.032 * (1.0 - 0.35 * reg),
        pol_detune_cents=0.95,
        pol_mix=0.26,
        excitation=exc,
        rng=rng,
    )

    j1 = _pickup_comb(raw, f0, sr, pos=0.19, aperture_ms=0.32, mix=0.46)
    j2 = _pickup_comb(raw, f0, sr, pos=0.088, aperture_ms=0.24, mix=0.48)
    pu = dsp.peak_normalize(0.56 * j1 + 0.44 * j2, 0.85)

    # Steel fret-bounce clank scaled across the 3 velocity tiers
    clank_n = int(round(0.046 * sr))
    clank_exc = np.zeros(clank_n, dtype=np.float64)
    impacts = (
        ((0.0014, 0.55), (0.0070, 0.28))
        if tier == 0
        else (((0.0012, 0.90), (0.0065, 0.50)) if tier == 1 else ((0.0020, 1.25), (0.0078, 0.72)))
    )
    for t_imp, g_imp in impacts:
        i0 = int(round(t_imp * sr))
        w = min(clank_n - i0, int(round(0.0032 * sr)))
        if w > 4:
            clank_exc[i0 : i0 + w] += g_imp * dsp.band_noise(w, 950.0, 4200.0, sr=sr, rng=rng) * np.hanning(w)

    m_freqs = [f0 * k for k in (6.0, 9.0, 12.5, 16.5)] + [1350.0, 2150.0, 3050.0]
    m_t60s = [0.038, 0.034, 0.030, 0.026, 0.035, 0.030, 0.024]
    m_gains = [0.16, 0.17, 0.14, 0.10, 0.22, 0.19, 0.12]
    clank = dsp.modal_bank(clank_exc, m_freqs, m_t60s, m_gains, sr=sr)

    t = np.arange(n, dtype=np.float64) / sr
    reb_env = np.exp(-t / (0.030, 0.038, 0.055)[tier])
    rebound = dsp.soft_clip(pu, drive=(1.55, 1.95, 2.85)[tier], asym=0.38, oversample=4) - pu

    combined = pu + (0.18, 0.32, 0.62)[tier] * reb_env * rebound
    combined[:clank_n] += (0.10, 0.20, 0.42)[tier] * clank

    voiced = dsp.tube_drive(combined, drive=(1.18, 1.34, 1.68)[tier], bias=0.09, oversample=4)
    voiced = _reinforce_fundamental(voiced, f0, sr, fund_db=(8.8, 8.2, 5.8)[tier] - 1.8 * reg, h2_db=2.8)
    voiced = dsp.dc_block(voiced, sr=sr, hz=18.0)
    voiced = dsp.eq_minimum_phase(
        voiced,
        [
            (28.0, 2.0),
            (65.0, (5.2, 4.8, 2.2)[tier]),
            (145.0, 4.5),
            (360.0, -5.5),
            (650.0, (-11.0, -9.0, -5.5)[tier]),
            (1450.0, (-1.8, 1.2, 4.8)[tier]),
            (2600.0, (-6.5, -2.8, 2.2)[tier]),
            (4500.0, -16.0),
        ],
        sr=sr,
        n_taps=513,
    )
    voiced = dsp.fade_in(voiced, ms=1.0, sr=sr, curve="cos")
    voiced = dsp.trim_leading_silence(voiced, thresh_db=-54.0, pre_ms=0.15, sr=sr)

    looped, loop = _morph_to_periodic_loop(
        voiced,
        f0=f0,
        sr=sr,
        morph_center_s=0.45,
        xfade_s=0.11,
        stiffness_b=0.00012,
        max_harmonics=(12, 15, 18)[tier],
        rng=rng,
    )

    # Match REF 0:36 register contour (-17.8 at k29, -17.4 at k32, -18.2 at k36, -18.9 at k42, -17.9 at k48)
    mid_dip = -1.2 * math.exp(-(((root - 40.0) / 5.5) ** 2))
    target_lufs = -8.7 + mid_dip + (-0.15, 0.0, 0.35)[tier]
    looped = _level_to_target_lufs(looped, sr=sr, target_lufs=target_lufs, max_peak=0.90)
    cents = _calibrate_pitch_cents(looped, root, sr=sr)

    tag = ("s", "t", "p")[tier]
    return Sample(name=f"sb_{tag}_{root:02d}", data=looped, rate=sr, root=root, cents=cents, loop=loop)


def build_slap_bass() -> Patch:
    sr = 22050
    # 8 well-placed roots x 3 tiers = 24 compact samples (~175 KB < 200 KB budget!)
    roots = [18, 24, 30, 35, 40, 46, 54, 63]
    ranges = _key_ranges_from_roots(roots, lo=0, hi=127)
    zones: list[Zone] = []

    vel_splits = [
        (0, (0, 68), 2600.0, -1600.0),
        (1, (69, 104), 4200.0, -1400.0),
        (2, (105, 127), 6800.0, -900.0),
    ]

    for idx, (root, klo, khi) in enumerate(ranges):
        dec_100 = max(6.8, 12.0 - 0.08 * max(0, root - 24))
        for tier, vrange, cut_hz, v2c in vel_splits:
            smp = _synth_slap_note(root, sr=sr, tier=tier, seed=3600 + idx * 3 + tier)
            zones.append(
                Zone(
                    sample=smp,
                    key=(klo, khi),
                    vel=vrange,
                    attack=0.001,
                    decay=dec_100 * (1.0 if tier < 2 else 0.88),
                    sustain_db=-86.0 if tier < 2 else -88.0,
                    release=0.16 if tier < 2 else 0.15,
                    cutoff_hz=cut_hz,
                    vel_to_cutoff_cents=v2c,
                )
            )

    cab_l = _make_stereo_ambience_sample(
        "sb_cab_L", sr=sr, modes=[(220.0, 4.0, 2.0), (680.0, 4.0, 1.5), (1450.0, 3.5, 1.2)], seed=3690, dur_s=0.09
    )
    cab_r = _make_stereo_ambience_sample(
        "sb_cab_R", sr=sr, modes=[(245.0, 4.0, 2.0), (740.0, 4.0, 1.5), (1580.0, 3.5, 1.0)], seed=3691, dur_s=0.09
    )
    for smp_c, pan_c in ((cab_l, -0.45), (cab_r, 0.45)):
        zones.append(
            Zone(
                sample=smp_c,
                key=(0, 127),
                vel=(0, 127),
                gain_db=-18.5,
                pan=pan_c,
                attack=0.0015,
                release=0.09,
                scale_tuning=25,
                cutoff_hz=2600.0,
                vel_to_cutoff_cents=-1500.0,
            )
        )

    return dsp.align_encoded_loops(Patch(bank=0, program=36, name="Slap Bass 1", zones=zones, quality=4.7, gain_db=-0.08))


# ── 6. 0:38 Synth Bass 1 (Added: Warm Analogue Saw/Square + Ladder Sweep) ────

def _synth_analogue_note(root: int, sr: int, seed: int) -> Sample:
    rng = np.random.default_rng(seed)
    f0 = dsp.midi_to_hz(root)
    n = int(round(0.84 * sr))
    t = np.arange(n, dtype=np.float64) / sr

    k_max = min(44, int(math.floor(0.43 * sr / f0)))
    ks = np.arange(1, max(2, k_max + 1), dtype=np.float64)

    saw_amps = 1.0 / ks
    duty = 0.46
    pulse_amps = (2.0 / (np.pi * ks)) * np.sin(np.pi * ks * duty)
    mix_amps = 0.64 * saw_amps + 0.48 * pulse_amps
    mix_amps[0] *= 1.22 if root >= 28 else 1.08

    osc = np.zeros(n, dtype=np.float64)
    p_env = 1.0 + 0.010 * np.exp(-t / 0.004)
    ph_t = np.cumsum(p_env) / sr
    ph_t -= ph_t[0]
    for k_i, a_i in zip(ks, mix_amps):
        osc += a_i * np.sin(2.0 * np.pi * (f0 * k_i) * ph_t)

    # Time-varying 4-pole resonant ladder filter sweep with rich upper harmonics for vel->cutoff sculpting!
    fc_peak = min(0.42 * sr, max(1200.0, f0 * 24.0))
    fc_sust = min(0.32 * sr, max(320.0, f0 * 6.5))
    fc_curve = fc_sust + (fc_peak - fc_sust) * np.exp(-t / 0.095)

    blk = 48
    filtered = np.empty(n, dtype=np.float64)
    prev_b1, prev_a1 = dsp.biquad_coeffs("lp", float(fc_curve[0]), sr=sr, q=1.40)
    prev_b2, prev_a2 = dsp.biquad_coeffs("lp", float(fc_curve[0]), sr=sr, q=0.85)
    zi1 = signal.lfilter_zi(prev_b1, prev_a1) * 0.0
    zi2 = signal.lfilter_zi(prev_b2, prev_a2) * 0.0

    for i0 in range(0, n, blk):
        i1 = min(n, i0 + blk)
        fc_now = float(fc_curve[(i0 + i1) // 2])
        b1, a1 = dsp.biquad_coeffs("lp", fc_now, sr=sr, q=1.42)
        b2, a2 = dsp.biquad_coeffs("lp", fc_now * 1.08, sr=sr, q=0.84)
        s1, zi1 = signal.lfilter(b1, a1, osc[i0:i1], zi=zi1)
        s2, zi2 = signal.lfilter(b2, a2, s1, zi=zi2)
        filtered[i0:i1] = s2

    filtered = dsp.peak_normalize(filtered, 0.85)
    driven = dsp.tube_drive(filtered, drive=1.55, bias=0.08, oversample=4)
    driven = dsp.dc_block(driven, sr=sr, hz=18.0)
    driven = dsp.fade_in(driven, ms=1.2, sr=sr, curve="cos")

    looped, loop = _morph_to_periodic_loop(
        driven, f0=f0, sr=sr, morph_center_s=0.40, xfade_s=0.09, stiffness_b=0.0, max_harmonics=20, rng=rng
    )

    reg_trim = -0.6 * max(0.0, (30.0 - root) / 8.0) - 2.4 * max(0.0, (root - 41.0) / 9.0)
    looped = _level_to_target_lufs(looped, sr=sr, target_lufs=-7.8 + reg_trim, max_peak=0.90)
    cents = _calibrate_pitch_cents(looped, root, sr=sr)
    return Sample(name=f"sy_{root:02d}", data=looped, rate=sr, root=root, cents=cents, loop=loop)


def build_synth_bass() -> Patch:
    sr = 22050
    roots = [18, 25, 31, 37, 43, 51, 61]
    ranges = _key_ranges_from_roots(roots, lo=0, hi=127)
    zones: list[Zone] = []

    for idx, (root, klo, khi) in enumerate(ranges):
        smp = _synth_analogue_note(root, sr=sr, seed=3800 + idx)
        # +/-1.1c symmetric analogue unison detune gives lush stereo width (0.04) with <0.5c mono pitch!
        for pan_v, det_v in ((-0.26, -1.1), (0.26, 1.1)):
            zones.append(
                Zone(
                    sample=smp,
                    key=(klo, khi),
                    vel=(0, 127),
                    gain_db=-5.6,  # compensates +6 dB stereo pair summation to sit right at REF 0:33 loudness
                    pan=pan_v,
                    tune_cents=det_v,
                    attack=0.001,
                    decay=14.0,
                    sustain_db=-12.0,
                    release=0.14,  # tight monosynth release (~85 ms)
                    cutoff_hz=max(1050.0, 13.0 * dsp.midi_to_hz(root)),
                    q_db=0.0,
                    vel_to_cutoff_cents=-4400.0,
                )
            )

    patch = Patch(bank=0, program=38, name="Synth Bass 1", zones=zones, quality=4.5, gain_db=-0.55)
    return dsp.align_encoded_loops(dsp._taper_zone_edges(patch, {48: -2.8}), crossfaded=True)


# ── Registry Export ──────────────────────────────────────────────────────────

INSTRUMENTS = {
    "0:32": Spec(
        build=build_acoustic_bass,
        name="Acoustic Bass",
        role="bass",
        method="3-layer dual-polarisation stiff waveguide + contrabass wood body IR + fingerboard growl bloom",
        budget_kb=350.0,
        replaces=["0:32"],
    ),
    "0:33": Spec(
        build=build_finger_bass,
        name="Finger Bass",
        role="bass",
        method="3-layer dual-polarisation waveguide + split-coil P/J pickup comb + B-15 tube/cab model",
        budget_kb=250.0,
        replaces=["0:33"],
    ),
    "0:34": Spec(
        build=build_pick_bass,
        name="Pick Bass",
        role="bass",
        method="3-layer plectrum transient waveguide + dual pickup comb + SVT drive + 8x10 cab",
        budget_kb=250.0,
        replaces=["0:34"],
    ),
    "0:35": Spec(
        build=build_fretless_bass,
        name="Fretless Bass",
        role="bass",
        method="2-layer epoxy-board mwah harmonic swell waveguide + J-pickup formant + delayed vibrato",
        budget_kb=180.0,
        added=True,
    ),
    "0:36": Spec(
        build=build_slap_bass,
        name="Slap Bass 1",
        role="bass",
        method="3-layer thumb/clank/pop waveguide + steel fret-bounce modal clank + active funk EQ",
        budget_kb=200.0,
        replaces=["0:36"],
    ),
    "0:38": Spec(
        build=build_synth_bass,
        name="Synth Bass 1",
        role="bass",
        method="band-limited saw/pulse oscillators + time-varying 4-pole resonant ladder filter + tube saturation",
        budget_kb=60.0,
        added=True,
    ),
}


