"""Acoustic Grand Piano (0:0) and Electric Grand CP80 (0:2).

Synthesised from scratch using physical-acoustic additive/modal string models:
- Key-dependent stiff-string inharmonicity with an equal-tempered fundamental
- Multi-string unison (trichord/bichord/monochord) + vertical/horizontal polarisation
  producing natural two-stage piano decay (prompt drop + singing aftersound)
- Velocity-dependent felt hammer contact spectrum (three layers in the comping range)
  + softened strike-position comb + fast-decaying upper strike partials
- Synthetic diffuse stereo spruce soundboard IR + subtle key/hammer knock (Grand)
- Short-scale stiff strings + piezo bridge pickup EQ + gentle preamp drive +
  dual-zone stereo chorus (CP80)
- K-weighted loudness normalisation across every key/layer for seamless balance
- Envelope-compensated seamless crossfade sustain loops with Vorbis padding
"""

from __future__ import annotations

import math
from typing import Sequence

import numpy as np

from generator import dsp
from generator.instruments import Spec
from generator.sf3 import Patch, Sample, Zone


LOOP_FADE_SECONDS = 0.20
LOOP_CODEC_MARGIN = 4096
KEY_DECAY_TIMECENTS = -14.0
GRAND_LATE_BODY_SECONDS = 1.24
GRAND_RADIATION_KEYS = (24, 43, 52, 60, 69, 79, 96)
GRAND_PRESENCE_DB = (3.0, 6.5, 6.0, 4.5, -1.5, -1.5, -2.5)
GRAND_OVERTONE_DB = (5.0, 11.0, 9.5, 7.0, 0.0, 0.5, 0.0)
GRAND_FELT_GAMMA = 1.75
EXTREME_VELOCITY_LAYERS = (("pp", (0, 61), 0.28), ("ff", (62, 127), 0.86))
GRAND_TREBLE_AFTERSHARE = 0.76
GRAND_STRIKE_GAIN = 0.68
CP80_STRIKE_GAIN = 0.72
GRAND_STIFFNESS_SCALE = 0.14
CP80_STIFFNESS_SCALE = 0.035
GRAND_OUTER_TAIL_WEIGHT = 0.54
CP80_UNISON_CENTS = (0.40, 0.20)
CP80_CHORUS_CENTS = 1.6
CP80_BODY_SECONDS = (0.82, 0.75)
CP80_RADIATION_KEYS = (24, 43, 52, 60, 69, 79, 96)
CP80_PRESENCE_DB = (2.0, 4.5, 4.0, 2.5, 3.0, -0.5, -1.5)
CP80_OVERTONE_DB = (2.0, 4.0, 4.0, 2.5, 3.0, 0.5, 0.0)
CP80_PATCH_GAIN_DB = -1.6
CP80_VORBIS_QUALITY = 3.8


def _piano_loop(left, right, start, duration, f0, sr):
    """Correlate one splice across both channels, then blend with C2 endpoints."""
    first = round(start * sr)
    fade = round(LOOP_FADE_SECONDS * sr)
    cycles = round(duration * f0)
    nominal_end = first + round(cycles * sr / f0)
    radius = max(1, round(0.25 * sr / f0))
    channels = (left,) if right is None else (left, right)
    stride = max(1, sr // 8000)
    reference = np.concatenate([x[first - fade:first:stride] for x in channels])

    def splice_score(end):
        tail = np.concatenate([x[end - fade:end:stride] for x in channels])
        return float(np.dot(reference, tail)) / max(np.linalg.norm(tail), 1e-16)

    last = max(range(nominal_end - radius, nominal_end + radius + 1), key=splice_score)
    u = np.arange(fade, dtype=np.float64) / fade
    blend = u ** 3 * (10.0 + u * (-15.0 + 6.0 * u))

    def splice(x):
        ring = x[:last].copy()
        ring[-fade:] += blend * (x[first - fade:first] - ring[-fade:])
        padding = ring[first + np.arange(LOOP_CODEC_MARGIN) % (last - first)]
        padding = dsp.fade_out(padding, 24.0, sr=sr)
        return np.concatenate((ring, padding))

    return splice(left), None if right is None else splice(right), (first, last)


def _bridge_radiation(midi, ks, freqs, keys, presence_db, overtone_db):
    presence = np.clip(np.log2(freqs / 540.0) / 2.0, 0.0, 1.0)
    # The low overtones have more bridge mobility than the fundamental.
    low_modes = np.minimum(1.0, np.log2(ks)) * np.exp(-0.14 * np.maximum(0.0, ks - 2.0))
    return np.interp(midi, keys, presence_db) * presence + np.interp(midi, keys, overtone_db) * low_modes


# ── Shared Acoustics & Calibration Helpers ───────────────────────────────────

def _grand_inharmonicity(midi: int) -> float:
    """Concert-grand stiff-string inharmonicity coefficient B(key)."""
    if midi < 40:
        t = (40 - midi) / 19.0
        return 0.85e-4 * (1.0 + 1.45 * (t ** 1.5))
    return min(0.011, 5.2e-5 * (2.0 ** ((midi - 40) / 9.2)))


def _cp80_inharmonicity(midi: int) -> float:
    """Short-scale Yamaha CP80 inharmonicity (slightly stiffer than concert grand,
    kept musically in-tune so f0 pitch error stays <= 1.5 cents)."""
    if midi < 42:
        t = (42 - midi) / 21.0
        return 1.25e-4 * (1.0 + 1.35 * (t ** 1.4))
    return min(0.014, 9.5e-5 * (2.0 ** ((midi - 42) / 9.0)))


def _grand_aftersound_t100_s(midi: int) -> float:
    """SF2 envelope decay time (seconds to -100 dB) for Grand Piano singing aftersound.

    In a real concert grand, prompt vertical decay handles the initial ~12-16 dB
    drop (matching REF T20: 1.4s at k52, 0.92s at k60, 0.60s at k69, 0.68s at k79),
    while the horizontal aftersound decays ~2.5-3x slower (T40 > 2.2s up to k84).
    """
    keys = np.array([21, 30, 36, 43, 52, 60, 69, 79, 89, 96, 108], dtype=np.float64)
    vals = np.array([34.0, 28.0, 24.0, 20.0, 15.5, 12.0, 10.2, 9.5, 5.8, 3.2, 1.8], dtype=np.float64)
    return float(np.interp(midi, keys, vals))


def _cp80_aftersound_t100_s(midi: int) -> float:
    """SF2 envelope decay time (seconds to -100 dB) for CP80 singing tail."""
    keys = np.array([21, 30, 36, 43, 52, 60, 69, 79, 89, 100, 108], dtype=np.float64)
    vals = np.array([30.0, 25.0, 22.0, 23.0, 20.0, 17.0, 12.0, 7.6, 6.0, 2.4, 1.5], dtype=np.float64)
    return float(np.interp(midi, keys, vals))


def _make_soundboard_ir_pair(sr: int, seed: int = 101) -> tuple[np.ndarray, np.ndarray]:
    """Build a stereo pair of causal spruce soundboard + cabinet impulse responses.

    56 overlapping wooden plate/rib/bridge modes (62 Hz .. 4200 Hz) with decorrelated
    L/R radiation phases plus early lid/rim reflections and warm diffuse wood tail.
    """
    rng = np.random.default_rng(seed)
    dur_s = 0.130
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / sr

    n_modes = 56
    freqs = np.geomspace(62.0, 4200.0, n_modes) * rng.uniform(0.95, 1.05, n_modes)
    env_gain = np.exp(-0.5 * ((np.log2(freqs / 340.0)) / 2.05) ** 2)
    env_gain += 0.38 * np.exp(-0.5 * ((np.log2(freqs / 115.0)) / 0.85) ** 2)
    env_gain *= np.where(freqs > 2200.0, (2200.0 / freqs) ** 0.55, 1.0)
    t60s = np.clip(0.115 * (280.0 / np.maximum(freqs, 95.0)) ** 0.42, 0.016, 0.125)
    alphas = 6.907755 / t60s

    ir_l = np.zeros(n, dtype=np.float64)
    ir_r = np.zeros(n, dtype=np.float64)

    # Direct bridge coupling (causal, crisp onset)
    ir_l[0] = 0.58
    ir_r[0] = 0.58

    # Early lid/rim reflections (decorrelated stereo depth)
    for delay_ms, g_l, g_r in [
        (1.2, 0.14, -0.06),
        (2.6, -0.08, 0.15),
        (4.8, 0.10, 0.06),
        (7.9, -0.07, 0.09),
        (11.8, 0.06, -0.07),
        (16.5, -0.05, 0.05),
        (23.0, 0.04, -0.03),
    ]:
        idx = int(round(delay_ms * 1e-3 * sr))
        if idx < n:
            ir_l[idx] += g_l
            ir_r[idx] += g_r

    # Vectorised modal bank synthesis
    onset = 1.0 - np.exp(-t / 0.00045)
    for i in range(n_modes):
        w = 2.0 * math.pi * freqs[i]
        decay = np.exp(-alphas[i] * t) * onset
        ph_l = rng.uniform(0.0, 0.35)
        ph_r = ph_l + (rng.uniform(-0.22, 0.22) if freqs[i] < 260.0 else rng.uniform(-1.25, 1.25))
        amp = 0.048 * env_gain[i] * rng.uniform(0.78, 1.22)
        sign_r = 1.0 if freqs[i] < 260.0 else float(rng.choice([-1.0, 1.0]))
        ir_l += amp * np.sin(w * t + ph_l) * decay
        ir_r += amp * sign_r * rng.uniform(0.84, 1.16) * np.sin(w * t + ph_r) * decay

    # Warm diffuse spruce wood body resonance tail (90-3400 Hz)
    n_tail = int(round(0.095 * sr))
    wn_l = dsp.band_noise(n_tail, 90.0, 3400.0, sr=sr, rng=rng, slope_db_oct=-3.2)
    wn_r = dsp.band_noise(n_tail, 90.0, 3400.0, sr=sr, rng=rng, slope_db_oct=-3.2)
    tail_env = np.exp(-np.arange(n_tail) / (0.028 * sr)) * (1.0 - np.exp(-np.arange(n_tail) / (0.0016 * sr)))
    ir_l[:n_tail] += 0.036 * wn_l * tail_env
    ir_r[:n_tail] += 0.036 * wn_r * tail_env

    ir_l = dsp.fade_out(ir_l, 16.0, sr=sr)
    ir_r = dsp.fade_out(ir_r, 16.0, sr=sr)

    norm = math.sqrt(0.5 * (float(np.sum(ir_l ** 2)) + float(np.sum(ir_r ** 2))))
    if norm > 1e-12:
        ir_l /= norm
        ir_r /= norm
    return ir_l, ir_r


def _soundboard_admittance_db(freqs_hz: np.ndarray) -> np.ndarray:
    """Smooth frequency-dependent spruce soundboard admittance curve (dB)."""
    logf = np.log2(np.maximum(freqs_hz, 20.0))
    ad = (
        2.4 * np.exp(-0.5 * ((logf - math.log2(115.0)) / 0.80) ** 2)
        + 2.2 * np.exp(-0.5 * ((logf - math.log2(260.0)) / 0.85) ** 2)
        + 1.6 * np.exp(-0.5 * ((logf - math.log2(780.0)) / 0.75) ** 2)
        + 1.4 * np.exp(-0.5 * ((logf - math.log2(1850.0)) / 0.65) ** 2)
        - 2.6 * np.maximum(0.0, logf - math.log2(3400.0)) ** 1.25
    )
    ad += 0.65 * np.sin(2.0 * math.pi * logf * 2.1 + 0.4) * np.exp(-0.5 * ((logf - math.log2(650.0)) / 2.2) ** 2)
    return ad


def _piezo_body_eq_db(freqs_hz: np.ndarray) -> np.ndarray:
    """Yamaha CP80 piezo bridge pickup + preamp frequency contour (dB)."""
    logf = np.log2(np.maximum(freqs_hz, 20.0))
    lo_cut = -2.0 * np.maximum(0.0, math.log2(120.0) - logf) ** 1.2
    mid_punch = (
        1.2 * np.exp(-0.5 * ((logf - math.log2(460.0)) / 0.90) ** 2)
        + 2.0 * np.exp(-0.5 * ((logf - math.log2(1750.0)) / 0.85) ** 2)
        + 2.2 * np.exp(-0.5 * ((logf - math.log2(3600.0)) / 0.80) ** 2)
        + 3.4 * np.exp(-0.5 * ((logf - math.log2(6400.0)) / 0.75) ** 2)
    )
    hi_cut = -2.4 * np.maximum(0.0, logf - math.log2(9500.0)) ** 1.25
    ripple = 0.55 * np.sin(2.0 * math.pi * logf * 1.9 + 1.0) * np.exp(-0.5 * ((logf - math.log2(1000.0)) / 2.1) ** 2)
    return lo_cut + mid_punch + hi_cut + ripple


def _pan_gains(pan: float) -> tuple[float, float]:
    """SF2 constant-power pan law (-1..+1 -> gL, gR)."""
    ang = (max(-1.0, min(1.0, pan)) + 1.0) * (math.pi * 0.25)
    return math.cos(ang), math.sin(ang)


def _normalize_to_target_lufs(
    sig_l: np.ndarray,
    sig_r: np.ndarray | None,
    sr: int,
    alpha_env: float,
    target_lufs: float,
    pan_l: float,
    pan_r: float = 0.0,
    zone_gain_offset_db: float = 0.0,
) -> tuple[np.ndarray, np.ndarray | None]:
    """Scale sample(s) so FluidSynth playback over the first 0.50 s hits exact target_lufs.

    Eliminates random phase-crest level jumps between keys and velocity layers.
    """
    n_half = min(len(sig_l), int(round(0.50 * sr)))
    env = np.exp(-alpha_env * (np.arange(n_half, dtype=np.float64) / sr))
    g_off = dsp.db_to_lin(zone_gain_offset_db)

    if sig_r is not None:
        g_ll, g_lr = _pan_gains(pan_l)
        g_rl, g_rr = _pan_gains(pan_r)
        xl = sig_l[:n_half] * env * g_off
        xr = sig_r[:n_half] * env * g_off
        out_l = g_ll * xl + g_rl * xr
        out_r = g_lr * xl + g_rr * xr
    else:
        gl, gr = _pan_gains(pan_l)
        xm = sig_l[:n_half] * env * g_off
        out_l = gl * xm
        out_r = gr * xm

    stereo = np.column_stack([out_l, out_r])
    cur_lufs = dsp.k_weighted_loudness(stereo, sr=sr)
    if not math.isfinite(cur_lufs) or cur_lufs < -90.0:
        return sig_l, sig_r

    scale = dsp.db_to_lin(target_lufs - cur_lufs)
    sig_l = sig_l * scale
    if sig_r is not None:
        sig_r = sig_r * scale

    # Safety soft-ceiling only if an extreme crest exceeds 0.90 (preserves dynamics untouched otherwise)
    pk = float(np.max(np.abs(sig_l)))
    if sig_r is not None:
        pk = max(pk, float(np.max(np.abs(sig_r))))
    if pk > 0.90:
        # Gentle headroom clamp via soft knee above 0.78
        def _soft_cap(x: np.ndarray) -> np.ndarray:
            ax = np.abs(x)
            knee = 0.78
            over = np.maximum(0.0, ax - knee)
            capped = knee + 0.14 * np.tanh(over / 0.14)
            return np.where(ax > knee, np.sign(x) * capped, x)

        sig_l = _soft_cap(sig_l)
        if sig_r is not None:
            sig_r = _soft_cap(sig_r)

    return sig_l, sig_r


def _synth_partial_bank(
    t: np.ndarray,
    freqs: np.ndarray,
    amps_v: np.ndarray,
    amps_h: np.ndarray,
    alpha_v: np.ndarray,
    alpha_h: np.ndarray,
    df_h: np.ndarray,
    ph_v: np.ndarray,
    ph_h: np.ndarray,
) -> np.ndarray:
    """Fast vectorised chunked additive synthesis for a bank of dual-polarised partials."""
    n_total = len(t)
    n_p = len(freqs)
    out = np.zeros(n_total, dtype=np.float64)
    if n_p == 0:
        return out

    two_pi_t = (2.0 * math.pi) * t
    chunk = 8
    for i0 in range(0, n_p, chunk):
        i1 = min(n_p, i0 + chunk)
        fv = freqs[i0:i1, None]
        fh = (freqs[i0:i1] + df_h[i0:i1])[:, None]
        av = amps_v[i0:i1, None]
        ah = amps_h[i0:i1, None]
        ev = np.exp(-alpha_v[i0:i1, None] * t[None, :])
        eh = np.exp(-alpha_h[i0:i1, None] * t[None, :])
        wv = np.sin(fv * two_pi_t[None, :] + ph_v[i0:i1, None])
        wh = np.sin(fh * two_pi_t[None, :] + ph_h[i0:i1, None])
        out += np.sum(av * ev * wv + ah * eh * wh, axis=0)
    return out


# ── Grand Piano Note Synthesis ───────────────────────────────────────────────

def _synthesize_grand_note(
    midi: int,
    sr: int,
    vel_norm: float,
    ir_l: np.ndarray,
    ir_r: np.ndarray,
    stereo: bool,
    looped: bool,
    t100_s: float,
    pan_l: float,
    pan_r: float,
    zone_gain_offset_db: float,
    seed: int,
) -> tuple[np.ndarray, tuple[np.ndarray, tuple[int, int] | None] | None, tuple[int, int] | None]:
    """Synthesise one Grand Piano note with rich acoustic hammer strike and two-stage decay."""
    rng = np.random.default_rng(seed)
    f0 = dsp.midi_to_hz(midi)
    B = GRAND_STIFFNESS_SCALE * _grand_inharmonicity(midi)

    alpha_env = (11.512925 / t100_s) if looped else 0.0

    # Sample length & loop timing (longer natural body before loop for richer evolution)
    if looped:
        if midi < 42:
            t_loop_start = GRAND_LATE_BODY_SECONDS + 0.18
            loop_dur = 0.50
        elif midi < 66:
            t_loop_start = GRAND_LATE_BODY_SECONDS
            loop_dur = 0.42
        else:
            t_loop_start = GRAND_LATE_BODY_SECONDS - 0.20
            loop_dur = 0.36
        n_total = int(round((t_loop_start + loop_dur + 0.32) * sr))
    else:
        dur_s = float(np.interp(midi, [88, 96, 108], [1.30, 0.95, 0.65]))
        n_total = int(round(dur_s * sr))

    t = np.arange(n_total, dtype=np.float64) / sr

    max_hz = min(0.43 * sr, 12500.0)
    n_max = 42 if midi < 44 else (30 if midi < 62 else (20 if midi < 78 else 14))
    ks = np.arange(1, n_max + 1, dtype=np.float64)
    # Normalise by sqrt(1 + B) so fundamental f_1 == f0 exact
    freqs = ks * f0 * np.sqrt((1.0 + B * ks * ks) / (1.0 + B))
    valid = freqs < max_hz
    ks = ks[valid]
    freqs = freqs[valid]
    n_p = len(ks)

    # ── Hammer-felt excitation spectrum (rich, open concert grand — NOT muffled!) ──
    beta = float(np.interp(midi, [21, 60, 96], [1.0 / 7.6, 1.0 / 8.0, 1.0 / 9.2]))
    smear = np.clip(0.30 + 0.015 * ks, 0.30, 0.58)
    comb = smear + (1.0 - smear) * np.abs(np.sin(math.pi * ks * beta))

    # Calibrated spectral tilt to match real acoustic grand centroid across register & velocity:
    # Open felt-hammer rolloff with clear velocity brightness scaling and singing bass overtones.
    key_bright = float(np.interp(midi, [24, 36, 44, 52, 60, 69, 79, 96], [9.5, 8.6, 7.8, 5.8, 4.0, 1.12, 1.24, 1.08]))
    fc_hammer = f0 * key_bright * (0.40 + 4.4 * vel_norm ** GRAND_FELT_GAMMA)
    fc_hammer = min(fc_hammer, 1800.0 + 6200.0 * vel_norm)
    slope_exp = 1.20 - 0.42 * vel_norm
    hammer_lp = 1.0 / (1.0 + (freqs / max(fc_hammer, f0 * 1.15)) ** (2.0 * slope_exp))

    base_slope = float(np.interp(midi, [24, 36, 44, 52, 60, 69, 79, 96], [0.12, 0.18, 0.22, 0.36, 0.56, 1.48, 1.48, 1.75]))

    # Concert grand bass: warm fundamental with strong, clear 2nd-5th partials
    fund_weight = np.ones(n_p, dtype=np.float64)
    if midi < 54:
        fund_weight[0] = float(np.interp(midi, [24, 36, 43, 54], [0.72, 0.80, 0.86, 1.0]))
        if n_p > 1:
            fund_weight[1] = float(np.interp(midi, [24, 36, 43, 54], [1.20, 1.26, 1.28, 1.04]))
        if n_p > 2:
            fund_weight[2] = float(np.interp(midi, [24, 36, 43, 54], [1.16, 1.24, 1.30, 1.05]))
        if n_p > 3:
            fund_weight[3] = float(np.interp(midi, [24, 36, 43, 54], [1.06, 1.16, 1.24, 1.02]))
        if n_p > 4:
            fund_weight[4] = float(np.interp(midi, [24, 36, 43, 54], [0.98, 1.08, 1.16, 1.0]))

    sb_db = _soundboard_admittance_db(freqs)
    sb_db += _bridge_radiation(midi, ks, freqs, GRAND_RADIATION_KEYS, GRAND_PRESENCE_DB, GRAND_OVERTONE_DB)
    # Deterministic per-key modal irregularity (seeded by key ONLY, NOT velocity, so pp/mf/ff share the same string!)
    key_rng = np.random.default_rng(7000 + midi * 13)
    jitter_db = key_rng.normal(0.0, 1.25, n_p)
    jitter_db[: min(3, n_p)] *= 0.35  # keep partials 1-3 predictable across keys

    amps = (ks ** (-base_slope)) * fund_weight * comb * np.sqrt(hammer_lp) * dsp.db_to_lin(sb_db + jitter_db)

    # ── Two-stage decay: crisp vertical prompt + warm singing horizontal aftersound ──
    alpha1_h = alpha_env if looped else (11.512925 / t100_s)
    # Bass/low-mid strings let partials 2-8 sing longer; upper partials damp faster with f
    bass_sustain = float(np.interp(midi, [36, 52, 64], [0.55, 0.72, 1.0]))
    freq_damp = bass_sustain * (0.16 * (ks - 1.0) + 0.022 * ((ks - 1.0) ** 1.50) * ((f0 / 261.6) ** 0.38))
    hf_damp = 0.24 * np.maximum(0.0, (freqs - 1900.0) / 1400.0)
    alpha_h = alpha1_h * (1.0 + freq_damp + hf_damp)

    # Vertical prompt decay: produces the authentic ~10-15 dB piano initial drop in 0.35-0.95 s!
    prompt_rate = float(np.interp(midi, [24, 36, 44, 52, 60, 69, 79, 91], [0.55, 0.85, 1.25, 1.95, 2.70, 2.85, 3.00, 6.50]))
    alpha_v = alpha_h * 1.5 + prompt_rate + (0.45 * bass_sustain + 0.20) * (ks - 1.0)

    res_alpha_h = np.maximum(0.0, alpha_h - alpha_env)
    res_alpha_v = np.maximum(0.0, alpha_v - alpha_env)

    # Vertical/horizontal amplitude ratio: stronger vertical prompt on higher velocity & mid-upper register
    v_ratio = float(np.interp(midi, [24, 48, 60, 79, 96], [0.58, 0.72, 0.78, 0.82, 0.85]))
    treble = float(np.clip((midi - 58) / 19.0, 0.0, 1.0))
    v_share = v_ratio * (0.82 + 0.28 * vel_norm) * (1.0 - 0.45 * treble)
    h_share = (1.0 - 0.58 * v_ratio) * (1.08 - 0.14 * vel_norm)
    h_share += treble * (GRAND_TREBLE_AFTERSHARE - h_share)

    # Extra fast-decaying "strike shimmer" on partials 3..10 (decays in 40-140 ms -> crisp piano attack without bright sustain!)
    strike_boost = np.where(
        ks >= 2,
        GRAND_STRIKE_GAIN * (0.35 + 0.75 * vel_norm) * (1.0 - 0.65 * treble)
        * np.exp(-0.18 * np.maximum(0.0, ks - 3.0)),
        0.0,
    )
    strike_alpha = np.maximum(0.0, (12.0 + 4.5 * ks + 0.0025 * freqs) - alpha_env)

    # Crisp felt-hammer rise time (2.2-6.5 ms)
    atk_s = float(np.interp(midi, [24, 48, 60, 79, 96], [0.0065, 0.0045, 0.0032, 0.0024, 0.0018]))
    atk_s *= (1.35 - 0.45 * vel_norm)
    atk_n = max(6, int(round(atk_s * sr)))
    atk_env = np.ones(n_total, dtype=np.float64)
    atk_env[:atk_n] = 0.5 * (1.0 - np.cos(math.pi * np.arange(atk_n) / atk_n))

    # ── Unison strings (strictly zero-mean detuning => 0.0c tuning bias!) ──
    if midi < 32:
        detunes_c = [0.0]
    elif midi < 43:
        d = float(key_rng.uniform(0.32, 0.58))
        detunes_c = [-d, +d]
    else:
        d = float(key_rng.uniform(0.43, 0.87))
        detunes_c = [-d, 0.0, d]

    n_strings = len(detunes_c)
    w_str = 1.0 / math.sqrt(n_strings)

    # Dispersed Schroeder-like base phases (avoids random constructive crest spikes while sounding natural)
    base_ph_v = (math.pi * ks * (ks - 1.0) / max(n_p, 6)) + key_rng.uniform(-0.35, 0.35, n_p)
    base_ph_h = base_ph_v + key_rng.uniform(0.6, 2.2, n_p)

    sig_l = np.zeros(n_total, dtype=np.float64)
    sig_r = np.zeros(n_total, dtype=np.float64) if stereo else None

    for si, dc in enumerate(detunes_c):
        str_ratio = 2.0 ** (dc / 1200.0)
        micro_c = key_rng.normal(0.0, 0.10, n_p)
        micro_c[0] = 0.0  # fundamental strictly follows zero-mean unison detuning
        f_str = freqs * str_ratio * (2.0 ** (micro_c / 1200.0))

        # Horizontal polarisation micro-offset: 0.0 on fundamental (zero pitch pull!), subtle on upper partials
        df_h = key_rng.uniform(0.14, 0.42, n_p) * np.where((np.arange(n_p) + si) % 2 == 0, 1.0, -1.0)
        df_h[0] = 0.0

        ph_v = base_ph_v + si * 1.15 + rng.uniform(-0.15, 0.15, n_p)
        ph_h = base_ph_h + si * 1.65 + rng.uniform(-0.15, 0.15, n_p)
        # Avoid random cancellation of the late fundamental between polarizations.
        ph_v[0] = 0.28 * (si - (n_strings - 1) * 0.5)
        ph_h[0] = ph_v[0] + 0.40

        av = amps * v_share * w_str
        ah = amps * h_share * w_str
        if n_strings == 3 and si != 1:
            ah[0] *= GRAND_OUTER_TAIL_WEIGHT
        a_strike = amps * strike_boost * w_str

        w_l = (1.0 + 0.24 * (si - (n_strings - 1) * 0.5)) if stereo else 1.0
        w_r = (1.0 - 0.24 * (si - (n_strings - 1) * 0.5)) if stereo else 1.0

        # Main vertical + horizontal bank
        part_l = _synth_partial_bank(t, f_str, av, ah, res_alpha_v, res_alpha_h, df_h, ph_v, ph_h)
        # Fast strike shimmer bank (only first 0.25s needed!)
        n_st = min(n_total, int(round(0.28 * sr)))
        if np.any(a_strike > 1e-6):
            st_l = _synth_partial_bank(
                t[:n_st], f_str, a_strike, np.zeros_like(a_strike),
                strike_alpha, strike_alpha, np.zeros_like(df_h), ph_v + 0.4, ph_h
            )
            part_l[:n_st] += st_l

        sig_l += w_l * part_l

        if stereo:
            # Keep low partials (k=1..3) phase-coherent so chords sound solid & woody,
            # and decorrelate upper partials + soundboard IR for natural stereo air.
            ph_off = key_rng.uniform(-1.10, 1.10, n_p)
            ph_off[0] = key_rng.uniform(-0.10, 0.10)
            if n_p > 1:
                ph_off[1] = key_rng.uniform(-0.22, 0.22)
            if n_p > 2:
                ph_off[2] = key_rng.uniform(-0.35, 0.35)
            g_diff = key_rng.uniform(0.80, 1.22, n_p)
            g_diff[0] = 1.0
            if n_p > 1:
                g_diff[1] = key_rng.uniform(0.92, 1.08)

            part_r = _synth_partial_bank(
                t, f_str, av * g_diff, ah * g_diff, res_alpha_v, res_alpha_h,
                df_h, ph_v + ph_off, ph_h + ph_off * 0.9
            )
            if np.any(a_strike > 1e-6):
                st_r = _synth_partial_bank(
                    t[:n_st], f_str, a_strike * g_diff, np.zeros_like(a_strike),
                    strike_alpha, strike_alpha, np.zeros_like(df_h), ph_v + 0.4 + ph_off, ph_h
                )
                part_r[:n_st] += st_r
            sig_r += w_r * part_r

    sig_l *= atk_env
    if stereo:
        sig_r *= atk_env

    # ── Subtle bass longitudinal wire modes (k21..k46) ──
    if midi <= 46:
        long_amp = float(np.interp(midi, [21, 36, 46], [0.036, 0.024, 0.010])) * (0.55 + 0.65 * vel_norm)
        n_lg = min(n_total, int(round(0.30 * sr)))
        t_lg = t[:n_lg]
        for lm in range(2):
            f_long = f0 * key_rng.uniform(8.6, 11.2) * (1.0 + 0.52 * lm)
            if f_long < 0.42 * sr:
                l_env = long_amp * (0.6 ** lm) * np.exp(-t_lg / key_rng.uniform(0.055, 0.10)) * atk_env[:n_lg]
                ph0 = rng.uniform(0, 6.28)
                sig_l[:n_lg] += l_env * np.sin(2.0 * math.pi * f_long * t_lg + ph0)
                if stereo:
                    sig_r[:n_lg] += l_env * np.sin(2.0 * math.pi * f_long * t_lg + ph0 + 0.9)

    # ── Felt hammer impact + woody keybed/bridge knock (tactile, acoustic, NOT clicky) ──
    n_thump = min(n_total, int(round(0.075 * sr)))
    tt = t[:n_thump]
    # Low woody cabinet + soundboard thump (55-240 Hz)
    thump_lo_l = dsp.band_noise(n_thump, 55.0, 240.0, sr=sr, rng=rng, slope_db_oct=-2.5)
    thump_env = np.exp(-tt / 0.018) * (1.0 - np.exp(-tt / 0.0012))
    # Mid woody hammer-on-wire knock (380-3400 Hz, velocity-responsive)
    felt_hi = min(0.41 * sr, 1800.0 + 2600.0 * vel_norm)
    thump_mid_l = dsp.band_noise(n_thump, 380.0, felt_hi, sr=sr, rng=rng, slope_db_oct=-2.6)
    felt_env = np.exp(-tt / (0.0055 + 0.0030 * (1.0 - vel_norm))) * (1.0 - np.exp(-tt / 0.0006))

    ref_rms = max(dsp.rms(sig_l[: min(n_total, int(0.22 * sr))]), 1e-6)
    # Keep treble hammer knock controlled so k69-k79 sing without transient peak dominance
    thump_gain = ref_rms * (0.13 + 0.16 * vel_norm) * float(np.interp(midi, [24, 56, 72, 96], [0.85, 1.05, 0.72, 0.68]))
    felt_gain = ref_rms * (0.08 + 0.14 * vel_norm) * float(np.interp(midi, [24, 56, 72, 96], [0.75, 1.00, 0.78, 0.85]))

    sig_l[:n_thump] += thump_gain * thump_lo_l * thump_env + felt_gain * thump_mid_l * felt_env
    if stereo:
        thump_lo_r = 0.78 * thump_lo_l + 0.22 * dsp.band_noise(n_thump, 55.0, 240.0, sr=sr, rng=rng, slope_db_oct=-2.5)
        thump_mid_r = 0.58 * thump_mid_l + 0.42 * dsp.band_noise(n_thump, 380.0, felt_hi, sr=sr, rng=rng, slope_db_oct=-2.6)
        sig_r[:n_thump] += thump_gain * thump_lo_r * thump_env + felt_gain * thump_mid_r * felt_env

    # ── Causal stereo spruce soundboard IR convolution ──
    sb_mix = 0.66
    sig_l = dsp.convolve_body(sig_l, ir_l, mix=sb_mix, preserve_rms=True)
    if stereo:
        sig_r = dsp.convolve_body(sig_r, ir_r, mix=sb_mix, preserve_rms=True)

    sig_l = dsp.dc_block(sig_l, sr=sr, hz=22.0)
    if stereo:
        sig_r = dsp.dc_block(sig_r, sr=sr, hz=22.0)

    # Tight phase-aligned onset trim (< 0.3 ms)
    pk = float(np.max(np.abs(sig_l)))
    if pk > 1e-8:
        thresh = pk * dsp.db_to_lin(-54.0)
        hits = np.flatnonzero(np.abs(sig_l) >= thresh)
        if hits.size > 0:
            trim = max(0, int(hits[0]) - int(round(0.0002 * sr)))
            if trim > 0:
                sig_l = sig_l[trim:]
                if stereo:
                    sig_r = sig_r[trim:]

    # ── Exact K-weighted LUFS normalisation (consistent across keys & velocity layers!) ──
    sig_l, sig_r = _normalize_to_target_lufs(
        sig_l, sig_r, sr=sr, alpha_env=alpha_env, target_lufs=-16.0,
        pan_l=pan_l, pan_r=pan_r, zone_gain_offset_db=zone_gain_offset_db,
    )

    # ── Seamless crossfade loop with Vorbis-safe outer padding (>= 2200 frames) ──
    if looped:
        sig_l, sig_r, loop_l = _piano_loop(sig_l, sig_r, t_loop_start, loop_dur, f0, sr)
        if stereo:
            return sig_l, (sig_r, loop_l), loop_l
        return sig_l, None, loop_l
    else:
        sig_l = dsp.fade_out(sig_l, 35.0, sr=sr)
        if stereo:
            sig_r = dsp.fade_out(sig_r, 35.0, sr=sr)
            return sig_l, (sig_r, None), None
        return sig_l, None, None


# ── CP80 Electric Grand Note Synthesis ───────────────────────────────────────

def _synthesize_cp80_note(
    midi: int,
    sr: int,
    vel_norm: float,
    looped: bool,
    t100_s: float,
    pan_l: float,
    pan_r: float,
    zone_gain_offset_db: float,
    seed: int,
) -> tuple[np.ndarray, tuple[int, int] | None]:
    """Synthesise one Yamaha CP80 Electric Grand note (piezo pickup, tight bass, rock punch)."""
    rng = np.random.default_rng(seed)
    key_rng = np.random.default_rng(9000 + midi * 17)
    f0 = dsp.midi_to_hz(midi)
    B = CP80_STIFFNESS_SCALE * _cp80_inharmonicity(midi)
    alpha_env = (11.512925 / t100_s) if looped else 0.0

    if looped:
        t_loop_start = CP80_BODY_SECONDS[0 if midi < 60 else 1]
        loop_dur = 0.36 if midi < 60 else 0.30
        n_total = int(round((t_loop_start + loop_dur + 0.28) * sr))
    else:
        dur_s = float(np.interp(midi, [88, 96, 108], [1.15, 0.85, 0.60]))
        n_total = int(round(dur_s * sr))

    t = np.arange(n_total, dtype=np.float64) / sr

    max_hz = min(0.43 * sr, 13500.0)
    n_max = 36 if midi < 48 else (26 if midi < 68 else 16)
    ks = np.arange(1, n_max + 1, dtype=np.float64)
    freqs = ks * f0 * np.sqrt((1.0 + B * ks * ks) / (1.0 + B))
    valid = freqs < max_hz
    ks = ks[valid]
    freqs = freqs[valid]
    n_p = len(ks)

    # CP80 strike ratio (~1/8.3) + punchy piezo comb
    beta = float(np.interp(midi, [21, 60, 96], [1.0 / 8.0, 1.0 / 8.4, 1.0 / 9.4]))
    smear = np.clip(0.24 + 0.014 * ks, 0.24, 0.50)
    comb = smear + (1.0 - smear) * np.abs(np.sin(math.pi * ks * beta))

    # Crisp piezo upper-mid & sparkle presence (balanced across register, sparkling >4k)
    key_bright = float(np.interp(midi, [24, 36, 44, 52, 60, 69, 79, 96], [6.2, 5.4, 4.6, 3.4, 2.2, 2.2, 1.28, 1.10]))
    fc_hammer = f0 * key_bright * (0.72 + 4.0 * vel_norm ** 1.35)
    fc_hammer = min(fc_hammer, 5200.0 + 6200.0 * vel_norm)
    slope_exp = 1.02 - 0.30 * vel_norm
    hammer_lp = 1.0 / (1.0 + (freqs / max(fc_hammer, f0 * 1.25)) ** (2.0 * slope_exp))
    base_slope = float(np.interp(midi, [24, 36, 44, 52, 60, 69, 79, 96], [0.24, 0.32, 0.40, 0.54, 0.72, 0.76, 1.32, 1.58]))

    # Solid fundamental for accurate pitch tracking (<= 1.5c), with crisp piezo overtones
    fund_weight = np.ones(n_p, dtype=np.float64)
    if midi < 50:
        fund_weight[0] = float(np.interp(midi, [24, 36, 43, 50], [0.76, 0.84, 0.90, 1.0]))
        if n_p > 1:
            fund_weight[1] = float(np.interp(midi, [24, 36, 43, 50], [1.14, 1.20, 1.20, 1.05]))
        if n_p > 2:
            fund_weight[2] = float(np.interp(midi, [24, 36, 43, 50], [1.18, 1.24, 1.24, 1.06]))

    eq_db = _piezo_body_eq_db(freqs)
    eq_db += _bridge_radiation(midi, ks, freqs, CP80_RADIATION_KEYS, CP80_PRESENCE_DB, CP80_OVERTONE_DB)
    jitter_db = key_rng.normal(0.0, 1.1, n_p)
    jitter_db[: min(3, n_p)] *= 0.30
    amps = (ks ** (-base_slope)) * fund_weight * comb * np.sqrt(hammer_lp) * dsp.db_to_lin(eq_db + jitter_db)

    # Decay: longer mid sustain than acoustic grand (no soundboard draining energy rapidly)
    alpha1_h = alpha_env if looped else (11.512925 / t100_s)
    freq_damp = 0.11 * (ks - 1.0) + 0.015 * ((ks - 1.0) ** 1.45) * ((f0 / 261.6) ** 0.28)
    hf_damp = 0.14 * np.maximum(0.0, (freqs - 3800.0) / 2200.0)
    alpha_h = alpha1_h * (1.0 + freq_damp + hf_damp)

    prompt_rate = float(np.interp(midi, [24, 43, 52, 60, 69, 79, 91], [0.45, 0.65, 0.72, 0.85, 1.55, 3.00, 6.00]))
    alpha_v = alpha_h * 1.45 + prompt_rate + 0.45 * (ks - 1.0)

    res_alpha_h = np.maximum(0.0, alpha_h - alpha_env)
    res_alpha_v = np.maximum(0.0, alpha_v - alpha_env)

    # Fast piezo attack (1.8-4.5 ms)
    atk_s = float(np.interp(midi, [24, 52, 79, 96], [0.0042, 0.0025, 0.0018, 0.0015]))
    atk_n = max(5, int(round(atk_s * sr)))
    atk_env = np.ones(n_total, dtype=np.float64)
    atk_env[:atk_n] = 0.5 * (1.0 - np.cos(math.pi * np.arange(atk_n) / atk_n))

    # Extra piezo attack twang on partials 3..12 (decays in 60-180 ms -> unmistakable CP80 rock bark!)
    strike_boost = np.where(
        ks >= 2,
        CP80_STRIKE_GAIN * (0.45 + 0.85 * vel_norm) * np.exp(-0.14 * np.maximum(0.0, ks - 4.0)),
        0.0,
    )
    strike_alpha = np.maximum(0.0, (9.5 + 3.2 * ks + 0.0018 * freqs) - alpha_env)

    # CP80 bichord mid/treble, monochord deep bass (strictly zero-mean detuning!)
    if midi < 36:
        detunes_c = [0.0]
    else:
        d = float(np.interp(midi, [36, 84], CP80_UNISON_CENTS))
        detunes_c = [-d, +d]

    w_str = 1.0 / math.sqrt(len(detunes_c))
    v_share = 0.55 + 0.16 * vel_norm
    h_share = 1.0 - 0.42 * v_share

    base_ph_v = (math.pi * ks * (ks - 1.0) / max(n_p, 6)) + key_rng.uniform(-0.30, 0.30, n_p)
    base_ph_h = base_ph_v + key_rng.uniform(0.7, 2.0, n_p)

    sig = np.zeros(n_total, dtype=np.float64)
    n_st = min(n_total, int(round(0.30 * sr)))

    for si, dc in enumerate(detunes_c):
        str_ratio = 2.0 ** (dc / 1200.0)
        micro_c = key_rng.normal(0.0, 0.09, n_p)
        micro_c[0] = 0.0
        f_str = freqs * str_ratio * (2.0 ** (micro_c / 1200.0))

        df_h = key_rng.uniform(0.12, 0.36, n_p) * np.where((np.arange(n_p) + si) % 2 == 0, 1.0, -1.0)
        df_h[0] = 0.0  # ZERO pitch pull on fundamental!

        ph_v = base_ph_v + si * 1.25 + rng.uniform(-0.12, 0.12, n_p)
        ph_h = base_ph_h + si * 1.75 + rng.uniform(-0.12, 0.12, n_p)
        ph_v[0] = 0.22 * (si - (len(detunes_c) - 1) * 0.5)
        ph_h[0] = ph_v[0] + 0.48

        sig += _synth_partial_bank(
            t, f_str, amps * v_share * w_str, amps * h_share * w_str,
            res_alpha_v, res_alpha_h, df_h, ph_v, ph_h
        )
        if np.any(strike_boost > 1e-6):
            sig[:n_st] += _synth_partial_bank(
                t[:n_st], f_str, amps * strike_boost * w_str, np.zeros(n_p),
                strike_alpha, strike_alpha, np.zeros(n_p), ph_v + 0.35, ph_h
            )

    sig *= atk_env

    # Crisp piezo saddle/hammer click (800-6800 Hz, tight 16 ms) + subtle low mechanical thump
    n_imp = min(n_total, int(round(0.030 * sr)))
    ti = t[:n_imp]
    imp = dsp.band_noise(n_imp, 800.0, min(6800.0, 0.42 * sr), sr=sr, rng=rng, slope_db_oct=-1.0)
    imp_env = np.exp(-ti / 0.0042) * (1.0 - np.exp(-ti / 0.0004))
    thump_cp = dsp.band_noise(n_imp, 70.0, 220.0, sr=sr, rng=rng, slope_db_oct=-2.0)
    thump_cp_env = np.exp(-ti / 0.012) * (1.0 - np.exp(-ti / 0.0010))
    ref_rms = max(dsp.rms(sig[: min(n_total, int(0.18 * sr))]), 1e-6)
    sig[:n_imp] += ref_rms * ((0.12 + 0.18 * vel_norm) * imp * imp_env + (0.08 + 0.10 * vel_norm) * thump_cp * thump_cp_env)

    # Subtle solid-state piezo preamp grit (anti-aliased 4x)
    pk_pre = float(np.max(np.abs(sig)))
    if pk_pre > 1e-8:
        drive = 1.12 + 0.50 * vel_norm
        sig = dsp.soft_clip(sig / pk_pre, drive=drive, asym=0.07, oversample=4) * pk_pre

    # Tight piezo bass rolloff (keeps low warmth while staying clean in rock mix)
    sig = dsp.highpass(sig, 46.0, sr=sr, order=2)
    sig = dsp.dc_block(sig, sr=sr, hz=24.0)
    sig = dsp.trim_leading_silence(sig, thresh_db=-54.0, pre_ms=0.2, sr=sr)

    # Exact K-weighted LUFS normalisation (accounting for the dual-zone stereo chorus pair!)
    sig, _ = _normalize_to_target_lufs(
        sig, sig, sr=sr, alpha_env=alpha_env, target_lufs=-16.0,
        pan_l=pan_l, pan_r=pan_r, zone_gain_offset_db=zone_gain_offset_db,
    )

    if looped:
        sig, _, loop_pts = _piano_loop(sig, None, t_loop_start, loop_dur, f0, sr)
        return sig, loop_pts
    else:
        sig = dsp.fade_out(sig, 30.0, sr=sr)
        return sig, None


def _key_ranges(roots: Sequence[int]) -> list[tuple[int, int]]:
    """Split MIDI 0..127 across sorted root keys at midpoints."""
    out: list[tuple[int, int]] = []
    for i, r in enumerate(roots):
        lo = 0 if i == 0 else (roots[i - 1] + r) // 2 + 1
        hi = 127 if i == len(roots) - 1 else (r + roots[i + 1]) // 2
        out.append((lo, hi))
    return out


# ── Instrument Builders ──────────────────────────────────────────────────────

def build_grand_piano() -> Patch:
    """Build 0:0 Acoustic Grand Piano (budget <= 1150 KB, 3 velocity layers)."""
    roots = [24, 30, 36, 41, 44, 47, 50, 53, 56, 59, 62, 65, 68, 71, 74, 77, 80, 84, 90, 96, 103]
    ranges = _key_ranges(roots)

    ir32_l, ir32_r = _make_soundboard_ir_pair(32000, seed=101)
    ir44_l, ir44_r = _make_soundboard_ir_pair(44100, seed=102)

    # 3 velocity layers: soft intimate (pp), open musical comping (mf), strong forte (ff)
    # All normalised to identical target_lufs so SF2's natural velocity curve gives smooth dynamics!
    vel_layers = [
        ("pp", (0, 56), 0.24),
        ("mf", (57, 96), 0.62),
        ("ff", (97, 127), 0.96),
    ]

    zones: list[Zone] = []

    for root, krange in zip(roots, ranges):
        sr = 44100 if root >= 84 else 32000
        ir_l, ir_r = (ir44_l, ir44_r) if sr == 44100 else (ir32_l, ir32_r)

        # Spend paired soundboard samples in the comping register.
        is_stereo = 44 <= root <= 80
        looped = root < 90
        t100 = _grand_aftersound_t100_s(root)

        # Damper release: longer bass, ~160-210 ms mid, undamped above key 89
        if root >= 90:
            release_s = 1.65
        elif root < 44:
            release_s = float(np.interp(root, [24, 44], [0.34, 0.24]))
        elif root < 76:
            release_s = float(np.interp(root, [44, 76], [0.22, 0.16]))
        else:
            release_s = float(np.interp(root, [76, 89], [0.18, 0.34]))

        # Pianist stereo perspective: bass gently left, treble gently right
        pan_center = float(np.interp(root, [24, 60, 103], [-0.26, 0.0, +0.28]))
        pan_l = max(-0.82, pan_center - 0.50) if is_stereo else pan_center
        pan_r = min(+0.82, pan_center + 0.50) if is_stereo else pan_center
        z_off_db = -3.0 if is_stereo else 0.0
        key_dec = KEY_DECAY_TIMECENTS if looped else 0.0
        decay = t100 * 2.0 ** (-key_dec * (60 - root) / 1200.0)

        layers = vel_layers if 36 <= root <= 90 else EXTREME_VELOCITY_LAYERS
        for vtag, vrange, vnorm in layers:
            seed = 10000 + root * 37
            sig_l, r_bundle, loop_l = _synthesize_grand_note(
                midi=root,
                sr=sr,
                vel_norm=vnorm,
                ir_l=ir_l,
                ir_r=ir_r,
                stereo=is_stereo,
                looped=looped,
                t100_s=t100,
                pan_l=pan_l,
                pan_r=pan_r,
                zone_gain_offset_db=z_off_db,
                seed=seed,
            )

            # High, non-muffling cutoff + musical velocity-to-filter sweep for continuous dynamics
            if vtag == "pp":
                cutoff_hz = float(np.interp(root, [24, 60, 96], [3800.0, 5600.0, 10000.0]))
                vel_to_fc = -2000.0
            elif vtag == "mf":
                cutoff_hz = float(np.interp(root, [24, 60, 96], [7200.0, 9600.0, 12800.0]))
                vel_to_fc = -1700.0
            else:
                cutoff_hz = 13500.0
                vel_to_fc = -1200.0

            if is_stereo and r_bundle is not None:
                sig_r, loop_r = r_bundle
                samp_l = Sample(name=f"GP_{root}_{vtag}_L", data=sig_l, rate=sr, root=root, loop=loop_l)
                samp_r = Sample(name=f"GP_{root}_{vtag}_R", data=sig_r, rate=sr, root=root, loop=loop_r)
                for samp, pan in ((samp_l, pan_l), (samp_r, pan_r)):
                    zones.append(
                        Zone(
                            sample=samp,
                            key=krange,
                            vel=vrange,
                            gain_db=z_off_db,
                            pan=pan,
                            attack=0.001,
                            hold=0.0,
                            decay=decay if looped else 0.0,
                            sustain_db=-96.0 if looped else 0.0,
                            release=release_s,
                            key_decay=key_dec,
                            cutoff_hz=cutoff_hz,
                            vel_to_cutoff_cents=vel_to_fc,
                            reverb=0.14,
                        )
                    )
            else:
                samp = Sample(name=f"GP_{root}_{vtag}", data=sig_l, rate=sr, root=root, loop=loop_l)
                zones.append(
                    Zone(
                        sample=samp,
                        key=krange,
                        vel=vrange,
                        gain_db=0.0,
                        pan=pan_center,
                        attack=0.001,
                        hold=0.0,
                        decay=decay if looped else 0.0,
                        sustain_db=-96.0 if looped else 0.0,
                        release=release_s,
                        key_decay=key_dec,
                        cutoff_hz=cutoff_hz,
                        vel_to_cutoff_cents=vel_to_fc,
                        reverb=0.14,
                    )
                )

    return Patch(
        bank=0,
        program=0,
        name="Acoustic Grand",
        zones=zones,
        quality=4.65,
        gain_db=-1.0,  # Calibrated to match REF 0:0 LUFS (~ -18.5 at vel 100)
    )


def build_cp80_electric_grand() -> Patch:
    """Build 0:2 Electric Grand CP80 (budget <= 420 KB, 3 velocity layers + stereo chorus)."""
    # 13 sampled keys x 3 velocity layers = 39 mono samples -> ~340 KB
    roots = [24, 31, 38, 44, 49, 54, 59, 64, 69, 75, 81, 88, 97]
    ranges = _key_ranges(roots)

    vel_layers = [
        ("pp", (0, 55), 0.28),
        ("mf", (56, 95), 0.65),
        ("ff", (96, 127), 0.96),
    ]

    zones: list[Zone] = []

    for root, krange in zip(roots, ranges):
        sr = 44100 if root >= 81 else 32000
        looped = root < 88
        t100 = _cp80_aftersound_t100_s(root)
        release_s = 1.45 if root >= 88 else float(np.interp(root, [24, 60, 87], [0.28, 0.18, 0.24]))
        key_dec = KEY_DECAY_TIMECENTS if looped else 0.0
        decay = t100 * 2.0 ** (-key_dec * (60 - root) / 1200.0)

        pan_center = float(np.interp(root, [24, 60, 97], [-0.15, 0.0, +0.15]))
        pan_l = max(-0.72, pan_center - 0.44)
        pan_r = min(+0.72, pan_center + 0.44)
        z_off_db = -3.0

        layers = vel_layers if 38 <= root <= 81 else EXTREME_VELOCITY_LAYERS
        for vtag, vrange, vnorm in layers:
            seed = 20000 + root * 41
            sig, loop_pts = _synthesize_cp80_note(
                midi=root,
                sr=sr,
                vel_norm=vnorm,
                looped=looped,
                t100_s=t100,
                pan_l=pan_l,
                pan_r=pan_r,
                zone_gain_offset_db=z_off_db,
                seed=seed,
            )
            samp = Sample(name=f"CP_{root}_{vtag}", data=sig, rate=sr, root=root, loop=loop_pts)

            if vtag == "pp":
                cutoff_hz = float(np.interp(root, [24, 60, 97], [5500.0, 8200.0, 12500.0]))
                vel_to_fc = -1400.0
            elif vtag == "mf":
                cutoff_hz = float(np.interp(root, [24, 60, 97], [8500.0, 11500.0, 13500.0]))
                vel_to_fc = -1000.0
            else:
                cutoff_hz = 13500.0
                vel_to_fc = -700.0

            # Mild stereo chorus, with delayed modulation to preserve the hammer attack.
            for pan, det_c, v_hz, fc_mul in (
                (pan_l, -0.8, 0.52, 0.95),
                (pan_r, +0.8, 0.69, 1.05),
            ):
                zones.append(
                    Zone(
                        sample=samp,
                        key=krange,
                        vel=vrange,
                        gain_db=z_off_db,
                        pan=pan,
                        tune_cents=det_c,
                        attack=0.001,
                        hold=0.0,
                        decay=decay if looped else 0.0,
                        sustain_db=-96.0 if looped else 0.0,
                        release=release_s,
                        key_decay=key_dec,
                        cutoff_hz=min(13500.0, cutoff_hz * fc_mul),
                        vel_to_cutoff_cents=vel_to_fc,
                        vib_hz=v_hz,
                        vib_cents=CP80_CHORUS_CENTS,
                        vib_delay=0.18,
                        reverb=0.14,
                        chorus=0.28,
                    )
                )

    return Patch(
        bank=0,
        program=2,
        name="Electric Grand CP80",
        zones=zones,
        quality=CP80_VORBIS_QUALITY,
        gain_db=CP80_PATCH_GAIN_DB,
    )


INSTRUMENTS = {
    "0:0": Spec(
        build=build_grand_piano,
        name="Acoustic Grand Piano",
        role="piano",
        method="3-layer stiff-string trichord additive + two-stage decay + stereo spruce soundboard IR",
        budget_kb=1150,
        replaces=["0:0"],
    ),
    "0:2": Spec(
        build=build_cp80_electric_grand,
        name="Electric Grand CP80",
        role="piano",
        method="3-layer short-scale stiff-string additive + piezo pickup EQ + soft preamp drive + stereo chorus",
        budget_kb=420,
        replaces=["0:2"],
    ),
}
