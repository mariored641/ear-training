"""Synthesised GM/XG auxiliary & Latin percussion for custom-soundfont-v1.

Exposes:
    percussion_zones() -> list[Zone]
covering MIDI keys 13-30, 32, 39, 54, 56, 58, 60-84.

Design principles:
- Zero external recordings; every sample is computed from physical/PhISEM/modal/FM DSP.
- Sample sharing across related articulations (pitch/filter/envelope in Zone)
  to keep total Ogg Vorbis size well below 170 KB (~28 compact samples).
- One-shot drums (`one_shot=True`), `scale_tuning=0` with explicit `tune_cents`,
  velocity-to-cutoff darkening, and natural stereo placement.
"""

from __future__ import annotations

import math
import numpy as np
from scipy import signal

from generator import dsp
from generator.instruments import Spec
from generator.sf3 import Patch, Sample, Zone


# ── Low-level synthesis helpers ──────────────────────────────────────────────

def _rng(seed: int) -> np.random.Generator:
    return np.random.default_rng(seed)


def _perc_room(
    x: np.ndarray,
    sr: int,
    *,
    mix: float = 0.24,
    rt60: float = 0.34,
    tail_s: float = 0.14,
    hp_hz: float = 160.0,
    lp_hz: float = 8800.0,
    seed: int = 9000,
) -> np.ndarray:
    """Compact deterministic wooden studio room (12 early reflections + warm diffuse tail)."""
    if mix <= 0.0 or len(x) < 32:
        return x
    g = _rng(seed)
    n_ir = max(64, int(round(min(0.65, max(0.18, rt60 * 0.95)) * sr)))
    ir = np.zeros(n_ir, dtype=np.float64)
    er_ms = [3.6, 6.2, 9.4, 12.8, 16.5, 20.4, 24.8, 29.5, 35.0, 41.2, 48.0, 56.5]
    for k, ms in enumerate(er_ms):
        idx = int(round(ms * 1e-3 * sr))
        if idx < n_ir:
            ir[idx] += (0.86 ** k) * (1.0 if (k % 2 == 0) else -1.0) * g.uniform(0.82, 1.18)
    t = np.arange(n_ir, dtype=np.float64) / sr
    onset = 0.5 * (1.0 - np.cos(math.pi * np.clip((t - 0.008) / 0.020, 0.0, 1.0)))
    diff = dsp.band_noise(n_ir, hp_hz, min(0.42 * sr, lp_hz), sr=sr, rng=g, slope_db_oct=-1.8)
    diff *= onset * dsp.exp_decay(n_ir, rt60, sr=sr)
    ir = 0.58 * (ir / (math.sqrt(float(np.sum(ir * ir))) + 1e-12)) + 0.42 * (diff / (math.sqrt(float(np.sum(diff * diff))) + 1e-12))
    ir = dsp.highpass(ir, hp_hz, sr=sr, order=2)
    ir = dsp.lowpass(ir, min(0.42 * sr, lp_hz), sr=sr, order=2)
    ir /= (math.sqrt(float(np.sum(ir * ir))) + 1e-12)

    n_ext = len(x) + int(round(max(0.0, tail_s) * sr))
    dry = np.zeros(n_ext, dtype=np.float64)
    dry[:len(x)] = x
    wet = signal.fftconvolve(dry, ir, mode="full")[:n_ext]
    n_ref = min(len(x), int(round(0.22 * sr)))
    scale = (dsp.rms(x[:n_ref]) / (dsp.rms(wet[:n_ref]) + 1e-12)) * mix
    return dry + scale * wet


def _finalize(
    x: np.ndarray,
    sr: int,
    *,
    in_ms: float = 0.0,
    out_ms: float = 12.0,
    peak: float = 0.68,
) -> np.ndarray:
    """DC-block, trim leading silence, apply fades, and peak-normalise."""
    y = dsp.dc_block(np.asarray(x, dtype=np.float64), sr=sr, hz=18.0)
    y = dsp.trim_leading_silence(y, thresh_db=-58.0, pre_ms=0.25, sr=sr)
    if len(y) < 64:
        y = np.pad(y, (0, 64 - len(y)))
    y = dsp.apply_fades(y, in_ms=in_ms, out_ms=min(out_ms, 0.35 * len(y) * 1000.0 / sr), sr=sr)
    return dsp.peak_normalize(y, peak=peak)


def _phisem_grains(
    n: int,
    sr: int,
    rng: np.random.Generator,
    *,
    env_curve: np.ndarray,
    grain_rate_hz: float,
    grain_dur_ms: float,
    modes_hz: list[float],
    modes_t60: list[float],
    modes_gain: list[float],
) -> np.ndarray:
    """PhISEM-style stochastic particle collision synthesis."""
    dur_s = n / sr
    n_grains = max(8, int(round(grain_rate_hz * dur_s)))
    times = np.sort(rng.uniform(0.0, max(1e-4, dur_s - 0.005), size=n_grains))
    idx = np.clip((times * sr).astype(int), 0, n - 1)
    weights = env_curve[idx] * rng.uniform(0.35, 1.35, size=n_grains)

    exc = np.zeros(n, dtype=np.float64)
    g_len = max(4, int(round(grain_dur_ms * 0.001 * sr)))
    micro_win = np.hanning(g_len)
    for t_idx, w in zip(idx, weights):
        if w < 1e-4:
            continue
        end = min(n, t_idx + g_len)
        m = end - t_idx
        burst = rng.normal(0.0, 1.0, size=m) * micro_win[:m]
        exc[t_idx:end] += w * burst

    if modes_hz:
        return dsp.modal_bank(exc, modes_hz, modes_t60, modes_gain, sr=sr)
    return exc


def _membrane_hit(
    dur_s: float,
    sr: int,
    f0: float,
    *,
    pitch_bend_oct: float = 0.35,
    bend_tau_s: float = 0.025,
    mode_ratios: list[float] | None = None,
    mode_amps: list[float] | None = None,
    mode_decays: list[float] | None = None,
    body_hz: float = 0.0,
    body_t60: float = 0.14,
    body_gain: float = 0.35,
    slap_lo_hz: float = 400.0,
    slap_hi_hz: float = 2800.0,
    slap_dur_s: float = 0.018,
    slap_gain: float = 0.45,
    seed: int = 1,
) -> np.ndarray:
    """Circular-membrane modal drum + initial tension pitch drop + shell air resonance + hand transient."""
    rng = _rng(seed)
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / sr

    if mode_ratios is None:
        mode_ratios = [1.0, 1.594, 2.136, 2.296, 2.653, 2.918]
    if mode_amps is None:
        mode_amps = [1.0, 0.42, 0.20, 0.16, 0.09, 0.06]
    if mode_decays is None:
        mode_decays = [0.38, 0.20, 0.12, 0.10, 0.07, 0.05]

    pitch_env = 1.0 + (2.0 ** pitch_bend_oct - 1.0) * np.exp(-t / max(1e-4, bend_tau_s))
    freqs = [f0 * r for r in mode_ratios]
    phases = rng.uniform(0.0, 2.0 * math.pi, size=len(freqs))
    head = dsp.additive(freqs, mode_amps, mode_decays, n, sr=sr, phases=phases, attack_s=0.002, pitch_env=pitch_env)

    noise = dsp.band_noise(n, slap_lo_hz, min(slap_hi_hz, 0.44 * sr), sr=sr, rng=rng, slope_db_oct=-3.0)
    slap_env = dsp.exp_env(n, 0.0010, slap_dur_s, sr=sr, floor_db=-60.0)
    slap = noise * slap_env * slap_gain

    sig = head + slap
    if body_hz > 20.0 and body_gain > 0.0:
        imp = np.zeros(n, dtype=np.float64)
        imp_len = max(4, int(0.003 * sr))
        imp[:imp_len] = dsp.exp_env(imp_len, 0.0005, 0.0025, sr=sr)
        imp += 0.25 * slap
        cavity = dsp.modal_bank(imp, [body_hz, body_hz * 1.48], [body_t60, body_t60 * 0.55], [1.0, 0.3], sr=sr)
        sig += body_gain * cavity

    return dsp.soft_clip(sig, drive=1.15, asym=0.08, oversample=4)


# ── Individual Instrument Generators ─────────────────────────────────────────

def _make_tambourine() -> Sample:
    """54 Tambourine: wooden hoop/hand impact + mid/high brass-disc jingle cloud + studio room."""
    sr = 44100
    dur = 0.46
    n = int(round(dur * sr))
    rng = _rng(5401)
    t = np.arange(n, dtype=np.float64) / sr

    strike_times = np.concatenate([
        rng.uniform(0.000, 0.0014, 16),
        rng.uniform(0.004, 0.055, 14),
        rng.exponential(0.095, 24) + 0.024,
    ])
    strike_times = strike_times[strike_times < dur - 0.03]

    exc = np.zeros(n, dtype=np.float64)
    for st in strike_times:
        idx = int(st * sr)
        amp = (1.55 if st < 0.0016 else 0.72 * math.exp(-st / 0.22)) * rng.uniform(0.55, 1.2)
        m = min(int(0.0018 * sr), n - idx)
        if m > 2:
            exc[idx:idx + m] += amp * rng.normal(0.0, 1.0, m) * np.hanning(m)

    # Full brass-disc modal spread: warm 2.2-5.4 kHz disc rattle + shimmering 5.8-16.9 kHz jingles
    jingle_freqs = [
        2350, 3120, 3890, 4680,
        5840, 6140, 7420, 7880, 8640, 9180, 9910,
        10480, 11260, 12220, 13150, 14300, 15650, 16950,
    ]
    jingle_t60s = [0.22, 0.24, 0.28, 0.30, 0.34, 0.32, 0.36, 0.34, 0.36, 0.38, 0.35, 0.37, 0.32, 0.29, 0.27, 0.24, 0.20, 0.17]
    jingle_gains = [0.16, 0.22, 0.28, 0.32, 0.36, 0.40, 0.54, 0.62, 0.78, 0.85, 0.96, 1.00, 0.95, 0.86, 0.74, 0.60, 0.44, 0.32]

    jingles = dsp.modal_bank(exc, jingle_freqs, jingle_t60s, jingle_gains, sr=sr)
    mid_rattle = dsp.band_noise(n, 1600.0, 5800.0, sr=sr, rng=rng, slope_db_oct=-1.2) * dsp.exp_env(n, 0.0005, 0.18, sr=sr)
    air = dsp.band_noise(n, 6800.0, 17800.0, sr=sr, rng=rng, slope_db_oct=1.2) * dsp.exp_env(n, 0.0004, 0.34, sr=sr)
    jingles = dsp.highpass(jingles + 0.08 * mid_rattle + 0.30 * air, 1800.0, sr=sr, order=2)

    # Subtle wooden hoop + palm strike body (realistic frame touch without booming!)
    hoop = dsp.additive([195.0, 335.0, 580.0], [1.0, 0.65, 0.38], [0.042, 0.032, 0.020], n, sr=sr, attack_s=0.0006)
    palm = dsp.band_noise(n, 180.0, 1400.0, sr=sr, rng=rng, slope_db_oct=-2.0) * dsp.exp_env(n, 0.0005, 0.025, sr=sr)
    frame_body = dsp.peak_normalize(0.70 * dsp.peak_normalize(hoop, 1.0) + 0.50 * dsp.peak_normalize(palm, 1.0), 1.0)
    j_pk = float(np.max(np.abs(jingles))) + 1e-12
    sig = jingles + (0.055 * j_pk) * frame_body
    tail_env = np.where(t > 0.22, np.exp(-(t - 0.22) / 0.068), 1.0)
    sig *= tail_env
    sig = _perc_room(sig, sr, mix=0.22, rt60=0.32, tail_s=0.12, hp_hz=260.0, lp_hz=10400.0, seed=5409)
    return Sample("tambourine", _finalize(sig, sr, out_ms=16.0), sr, 60)


def _make_shaker() -> Sample:
    """82 Shaker: PhISEM spherical-bead cylinder shake with cylinder body + tight studio room."""
    sr = 44100
    dur = 0.20
    n = int(round(dur * sr))
    rng = _rng(8201)
    t = np.arange(n, dtype=np.float64) / sr

    rise = 0.5 * (1.0 - np.cos(math.pi * np.minimum(1.0, t / 0.021)))
    fall = np.exp(-np.maximum(0.0, t - 0.017) / 0.022)
    env = rise * fall

    grains = _phisem_grains(
        n, sr, rng,
        env_curve=env,
        grain_rate_hz=1700.0,
        grain_dur_ms=0.75,
        modes_hz=[2900, 4400, 6800, 8600, 10600, 12400, 14400, 16500],
        modes_t60=[0.015, 0.014, 0.013, 0.012, 0.011, 0.010, 0.009, 0.008],
        modes_gain=[0.18, 0.28, 0.42, 0.58, 0.88, 1.00, 0.94, 0.74],
    )
    body = dsp.band_noise(n, 1600.0, 5200.0, sr=sr, rng=rng, slope_db_oct=-0.8) * env
    wash = dsp.band_noise(n, 6400.0, 18200.0, sr=sr, rng=rng, slope_db_oct=2.0) * env
    g_rms = dsp.rms(grains)
    sig = grains + 0.16 * body * (g_rms / max(1e-9, dsp.rms(body))) + 0.50 * wash * (g_rms / max(1e-9, dsp.rms(wash)))
    sig = dsp.highpass(sig, 1400.0, sr=sr, order=2)
    sig = dsp.soft_clip(sig / max(1e-9, dsp.rms(sig)) * 0.25, drive=1.45, oversample=4)
    sig = _perc_room(sig, sr, mix=0.22, rt60=0.26, tail_s=0.10, hp_hz=280.0, lp_hz=10200.0, seed=8209)
    return Sample("shaker", _finalize(sig, sr, in_ms=2.0, out_ms=14.0), sr, 60)


def _make_maracas() -> Sample:
    """70 Maracas: drier, crisper gourd-bead bursts with wooden gourd resonance + tight studio room."""
    sr = 44100
    dur = 0.14
    n = int(round(dur * sr))
    rng = _rng(7001)
    t = np.arange(n, dtype=np.float64) / sr

    rise = 0.5 * (1.0 - np.cos(math.pi * np.minimum(1.0, t / 0.016)))
    fall = np.exp(-np.maximum(0.0, t - 0.012) / 0.014)
    env = rise * fall

    grains = _phisem_grains(
        n, sr, rng,
        env_curve=env,
        grain_rate_hz=1350.0,
        grain_dur_ms=0.6,
        modes_hz=[2600, 4200, 6400, 8600, 10800, 12800, 14900, 16800],
        modes_t60=[0.014, 0.012, 0.011, 0.010, 0.009, 0.009, 0.008, 0.007],
        modes_gain=[0.16, 0.24, 0.34, 0.56, 0.88, 1.00, 0.90, 0.68],
    )
    wash = dsp.band_noise(n, 5800.0, 17800.0, sr=sr, rng=rng, slope_db_oct=1.8) * env
    sig = dsp.highpass(grains + 0.40 * wash * dsp.rms(grains) / max(1e-9, dsp.rms(wash)), 1500.0, sr=sr, order=2)
    sig = dsp.soft_clip(sig / max(1e-9, dsp.rms(sig)) * 0.25, drive=1.40, oversample=4)
    sig = _perc_room(sig, sr, mix=0.20, rt60=0.24, tail_s=0.09, hp_hz=280.0, lp_hz=10000.0, seed=7009)
    return Sample("maracas", _finalize(sig, sr, in_ms=1.5, out_ms=12.0), sr, 60)


def _make_cabasa() -> Sample:
    """69 Cabasa: ~70ms swelling steel-bead-chain scrape over grooved cylinder + studio room."""
    sr = 44100
    dur = 0.19
    n = int(round(dur * sr))
    rng = _rng(6901)
    t = np.arange(n, dtype=np.float64) / sr

    peak_t = 0.070
    env = np.where(t < peak_t, (t / peak_t) ** 1.45, np.exp(-(t - peak_t) / 0.019))

    grains = _phisem_grains(
        n, sr, rng,
        env_curve=env,
        grain_rate_hz=1900.0,
        grain_dur_ms=0.5,
        modes_hz=[2800, 4400, 5800, 8400, 10900, 13300, 15400, 17300],
        modes_t60=[0.013, 0.012, 0.011, 0.010, 0.009, 0.008, 0.008, 0.007],
        modes_gain=[0.16, 0.24, 0.34, 0.52, 0.82, 1.00, 1.00, 0.84],
    )
    wash = dsp.band_noise(n, 6800.0, 18200.0, sr=sr, rng=rng, slope_db_oct=2.0) * env
    sig = dsp.highpass(grains + 0.46 * wash * dsp.rms(grains) / max(1e-9, dsp.rms(wash)), 1600.0, sr=sr, order=2)
    sig = dsp.soft_clip(sig / max(1e-9, dsp.rms(sig)) * 0.25, drive=1.40, oversample=4)
    sig = _perc_room(sig, sr, mix=0.20, rt60=0.25, tail_s=0.09, hp_hz=280.0, lp_hz=10400.0, seed=6909)
    return Sample("cabasa", _finalize(sig, sr, in_ms=4.0, out_ms=12.0), sr, 60)


def _make_brush_tap() -> Sample:
    """25/28 Brush Tap: crisp wire-bristle tap (~65ms T20) + warm studio room tail."""
    sr = 32000
    dur = 0.50
    n = int(round(dur * sr))
    rng = _rng(2501)
    t = np.arange(n, dtype=np.float64) / sr

    atk = 0.5 * (1.0 - np.cos(math.pi * np.minimum(1.0, t / 0.013)))
    env = atk * (0.92 * np.exp(-t / 0.016) + 0.08 * np.exp(-t / 0.28))

    grains = _phisem_grains(
        n, sr, rng,
        env_curve=env,
        grain_rate_hz=1100.0,
        grain_dur_ms=1.1,
        modes_hz=[1800, 3200, 4900, 7100, 9800],
        modes_t60=[0.016, 0.014, 0.012, 0.010, 0.009],
        modes_gain=[0.45, 0.72, 0.92, 0.88, 0.62],
    )
    brush_air = dsp.band_noise(n, 900.0, 13500.0, sr=sr, rng=rng, slope_db_oct=-1.2) * env
    head = _membrane_hit(
        dur, sr, 185.0,
        pitch_bend_oct=0.12, bend_tau_s=0.018,
        mode_ratios=[1.0, 1.59, 2.14],
        mode_amps=[0.24, 0.14, 0.08],
        mode_decays=[0.14, 0.08, 0.05],
        body_hz=0.0, slap_gain=0.0, seed=2502,
    )
    sig = 0.55 * grains + 0.65 * brush_air * (dsp.rms(grains) / max(1e-9, dsp.rms(brush_air))) + 0.18 * head * dsp.rms(grains)
    sig = _perc_room(sig, sr, mix=0.18, rt60=0.34, tail_s=0.10, hp_hz=200.0, lp_hz=8800.0, seed=2509)
    return Sample("brush_tap", _finalize(sig, sr, in_ms=1.5, out_ms=22.0), sr, 60)


def _make_brush_swirl() -> Sample:
    """26 Brush Swirl: circular wire-brush sweep on coated drumhead (~0.88s) + warm studio room."""
    sr = 22050
    dur = 0.84
    n = int(round(dur * sr))
    rng = _rng(2601)
    t = np.arange(n, dtype=np.float64) / sr

    rise = 0.5 * (1.0 - np.cos(math.pi * np.minimum(1.0, t / 0.13)))
    swirl_mod = 1.0 + 0.24 * np.sin(2.0 * math.pi * 4.0 * t - 0.5)
    decay = np.exp(-np.maximum(0.0, t - 0.12) / 0.26)
    env = rise * swirl_mod * decay

    air = dsp.band_noise(n, 850.0, 9800.0, sr=sr, rng=rng, slope_db_oct=1.2) * env
    grains = _phisem_grains(
        n, sr, rng,
        env_curve=env,
        grain_rate_hz=480.0,
        grain_dur_ms=1.4,
        modes_hz=[2400, 4400, 6800, 9000],
        modes_t60=[0.014, 0.012, 0.010, 0.009],
        modes_gain=[0.4, 0.7, 1.0, 0.9],
    )
    sig = air + 0.32 * grains * (dsp.rms(air) / max(1e-9, dsp.rms(grains)))
    sig = _perc_room(sig, sr, mix=0.28, rt60=0.40, tail_s=0.14, hp_hz=180.0, lp_hz=8500.0, seed=2609)
    return Sample("brush_swirl", _finalize(sig, sr, in_ms=10.0, out_ms=30.0), sr, 60)


def _make_brush_slap() -> Sample:
    """27 Brush Slap: warm coated snare-head thump + crisp brush-wire burst + acoustic studio tail."""
    sr = 22050
    dur = 0.58
    n = int(round(dur * sr))
    rng = _rng(2701)

    head = _membrane_hit(
        dur, sr, 200.0,
        pitch_bend_oct=0.20, bend_tau_s=0.014,
        mode_ratios=[1.0, 1.56, 2.10, 2.65],
        mode_amps=[0.70, 0.50, 0.34, 0.20],
        mode_decays=[0.40, 0.25, 0.16, 0.10],
        body_hz=150.0, body_t60=0.16, body_gain=0.24,
        slap_lo_hz=700.0, slap_hi_hz=8200.0, slap_dur_s=0.09, slap_gain=0.68,
        seed=2702,
    )
    wires = dsp.band_noise(n, 900.0, 7800.0, sr=sr, rng=rng, slope_db_oct=-1.8)
    wires *= dsp.exp_env(n, 0.002, 0.52, sr=sr, floor_db=-60.0)
    sig = head + 0.54 * wires * dsp.rms(head[:int(0.15 * sr)])
    sig = _perc_room(sig, sr, mix=0.32, rt60=0.46, tail_s=0.18, hp_hz=150.0, lp_hz=7600.0, seed=2709)
    return Sample("brush_slap", _finalize(sig, sr, in_ms=0.5, out_ms=28.0), sr, 60)


def _make_conga_slap() -> Sample:
    """62 Conga Mute/Slap (+ 13 Surdo Mute): damped palm slap + crisp finger pop + room."""
    sr = 22050
    dur = 0.42
    sig = _membrane_hit(
        dur, sr, 420.0,
        pitch_bend_oct=0.38, bend_tau_s=0.013,
        mode_ratios=[1.0, 1.46, 1.94, 2.46, 3.12],
        mode_amps=[0.35, 0.90, 0.85, 0.55, 0.32],
        mode_decays=[0.28, 0.22, 0.17, 0.12, 0.08],
        body_hz=280.0, body_t60=0.14, body_gain=0.25,
        slap_lo_hz=550.0, slap_hi_hz=4800.0, slap_dur_s=0.032, slap_gain=1.05,
        seed=6201,
    )
    sig = dsp.highpass(sig, 180.0, sr=sr, order=2)
    sig = _perc_room(sig, sr, mix=0.26, rt60=0.36, tail_s=0.12, hp_hz=180.0, lp_hz=7800.0, seed=6209)
    return Sample("conga_slap", _finalize(sig, sr, in_ms=0.5, out_ms=20.0), sr, 60)


def _make_conga_open() -> Sample:
    """63/64 Conga Open (root=63 High ~285Hz; pitched down for 64 Low ~175Hz) + studio room."""
    sr = 22050
    dur = 0.56
    sig = _membrane_hit(
        dur, sr, 286.0,
        pitch_bend_oct=0.38, bend_tau_s=0.022,
        mode_ratios=[1.0, 1.56, 2.08, 2.45, 2.88],
        mode_amps=[1.0, 0.24, 0.09, 0.05, 0.02],
        mode_decays=[0.56, 0.26, 0.14, 0.09, 0.05],
        body_hz=155.0, body_t60=0.20, body_gain=0.28,
        slap_lo_hz=360.0, slap_hi_hz=2600.0, slap_dur_s=0.014, slap_gain=0.28,
        seed=6301,
    )
    sig = _perc_room(sig, sr, mix=0.26, rt60=0.38, tail_s=0.14, hp_hz=140.0, lp_hz=7200.0, seed=6309)
    return Sample("conga_open", _finalize(sig, sr, in_ms=0.8, out_ms=25.0), sr, 60)


def _make_bongo() -> Sample:
    """60/61 Bongo (root=60 Hi ~510Hz + crisp rim pop; pitched down for 61 Lo) + studio room."""
    sr = 22050
    dur = 0.38
    sig = _membrane_hit(
        dur, sr, 510.0,
        pitch_bend_oct=0.52, bend_tau_s=0.015,
        mode_ratios=[1.0, 1.58, 2.12, 2.55, 3.10, 3.80],
        mode_amps=[0.65, 0.65, 0.48, 0.35, 0.22, 0.14],
        mode_decays=[0.26, 0.15, 0.10, 0.07, 0.05, 0.035],
        body_hz=280.0, body_t60=0.09, body_gain=0.20,
        slap_lo_hz=950.0, slap_hi_hz=6800.0, slap_dur_s=0.014, slap_gain=0.92,
        seed=6001,
    )
    sig = dsp.biquad(sig, "peak", 1800.0, sr=sr, q=0.8, gain_db=7.5)
    sig = _perc_room(sig, sr, mix=0.24, rt60=0.32, tail_s=0.11, hp_hz=200.0, lp_hz=8200.0, seed=6009)
    return Sample("bongo", _finalize(sig, sr, in_ms=0.5, out_ms=18.0), sr, 60)


def _make_surdo() -> Sample:
    """14 Surdo Open: deep samba bass drum with felt mallet thump (~90Hz, long ring)."""
    sr = 22050
    dur = 0.92
    sig = _membrane_hit(
        dur, sr, 88.0,
        pitch_bend_oct=0.28, bend_tau_s=0.036,
        mode_ratios=[1.0, 1.59, 2.14, 2.65],
        mode_amps=[1.0, 0.24, 0.08, 0.03],
        mode_decays=[1.15, 0.45, 0.20, 0.10],
        body_hz=64.0, body_t60=0.30, body_gain=0.36,
        slap_lo_hz=120.0, slap_hi_hz=700.0, slap_dur_s=0.020, slap_gain=0.25,
        seed=1401,
    )
    return Sample("surdo", _finalize(sig, sr, in_ms=1.0, out_ms=35.0), sr, 60)


def _make_timbale() -> Sample:
    """65/66 Timbale (root=66 Lo ~285Hz; pitched up +650c for 65 Hi ~415Hz)."""
    sr = 22050
    dur = 1.32
    sig = _membrane_hit(
        dur, sr, 285.0,
        pitch_bend_oct=0.34, bend_tau_s=0.015,
        mode_ratios=[1.0, 1.58, 2.12, 2.62, 3.15, 3.85],
        mode_amps=[0.55, 0.68, 0.58, 0.45, 0.34, 0.24],
        mode_decays=[1.30, 0.72, 0.44, 0.30, 0.20, 0.14],
        body_hz=450.0, body_t60=0.22, body_gain=0.24,
        slap_lo_hz=1100.0, slap_hi_hz=8500.0, slap_dur_s=0.014, slap_gain=0.90,
        seed=6601,
    )
    sig = dsp.biquad(sig, "highshelf", 1000.0, sr=sr, q=0.707, gain_db=6.5)
    return Sample("timbale", _finalize(sig, sr, in_ms=0.5, out_ms=35.0), sr, 60)


def _make_cowbell() -> Sample:
    """56 Cowbell: classic Latin cencerro — sharp 1.4kHz clank dropping into 565/845Hz bell ring."""
    sr = 22050
    dur = 0.34
    n = int(round(dur * sr))
    rng = _rng(5601)

    freqs = [565.0, 845.0, 1380.0, 2140.0, 3050.0, 4120.0, 5400.0]
    amps = [0.08, 0.10, 1.00, 0.95, 0.85, 0.65, 0.45]
    decays = [0.24, 0.20, 0.048, 0.038, 0.028, 0.022, 0.016]
    phases = rng.uniform(0.0, 2.0 * math.pi, len(freqs))
    bell = dsp.additive(freqs, amps, decays, n, sr=sr, phases=phases, attack_s=0.0006)

    stick = dsp.band_noise(n, 1500.0, 8200.0, sr=sr, rng=rng) * dsp.exp_env(n, 0.0003, 0.010, sr=sr)
    sig = dsp.soft_clip(bell + 0.70 * stick, drive=1.20, asym=0.05, oversample=4)
    sig = _perc_room(sig, sr, mix=0.22, rt60=0.28, tail_s=0.10, hp_hz=260.0, lp_hz=8200.0, seed=5609)
    return Sample("cowbell", _finalize(sig, sr, in_ms=0.2, out_ms=15.0), sr, 60)


def _make_agogo() -> Sample:
    """67/68 Agogo (root=68 Lo ~4.2k cent; pitched up +500c for 67 Hi ~5.9k cent)."""
    sr = 32000
    dur = 0.36
    n = int(round(dur * sr))
    rng = _rng(6801)

    f0 = 1780.0
    freqs = [f0, f0 * 1.96, f0 * 2.74, f0 * 3.78, f0 * 4.95, f0 * 6.20]
    amps = [0.35, 0.38, 0.65, 1.00, 0.90, 0.65]
    decays = [0.30, 0.26, 0.22, 0.17, 0.13, 0.09]
    bell = dsp.additive(freqs, amps, decays, n, sr=sr, attack_s=0.0005)
    ping = dsp.band_noise(n, 4000.0, 14000.0, sr=sr, rng=rng) * dsp.exp_env(n, 0.0002, 0.007, sr=sr)
    sig = dsp.soft_clip(bell + 0.45 * ping, drive=1.25, oversample=4)
    return Sample("agogo", _finalize(sig, sr, in_ms=0.2, out_ms=14.0), sr, 60)


def _make_claves() -> Sample:
    """75 Claves (+ 32 Sticks): resonant hardwood cylinder."""
    sr = 32000
    dur = 0.19
    n = int(round(dur * sr))
    rng = _rng(7501)

    freqs = [2480.0, 2565.0, 6650.0]
    amps = [1.0, 0.82, 0.32]
    decays = [0.13, 0.11, 0.05]
    wood = dsp.additive(freqs, amps, decays, n, sr=sr, attack_s=0.0005)
    click = dsp.band_noise(n, 1800.0, 8800.0, sr=sr, rng=rng) * dsp.exp_env(n, 0.0002, 0.005, sr=sr)
    sig = _perc_room(wood + 0.30 * click, sr, mix=0.22, rt60=0.26, tail_s=0.09, hp_hz=320.0, lp_hz=8800.0, seed=7509)
    return Sample("claves", _finalize(sig, sr, in_ms=0.2, out_ms=12.0, peak=0.80), sr, 60)


def _make_seq_click() -> Sample:
    """20/21/23/24 Clicks: dense damped 2.17 kHz percussive click matching REF loudness."""
    sr = 22050
    dur = 0.044
    n = int(round(dur * sr))
    rng = _rng(2301)

    sig = dsp.additive([2165.0, 4330.0], [1.0, 0.25], [0.045, 0.018], n, sr=sr, attack_s=0.0003)
    tick = dsp.band_noise(n, 1600.0, 7500.0, sr=sr, rng=rng) * dsp.exp_env(n, 0.0002, 0.005, sr=sr)
    sig = dsp.soft_clip((sig + 0.20 * tick) * 1.8, drive=2.2, oversample=4)
    return Sample("seq_click", _finalize(sig, sr, in_ms=0.1, out_ms=6.0), sr, 60)


def _make_woodblock() -> Sample:
    """76/77 Woodblock (+ 30 Castanet): hollow slotted hardwood cavity resonance."""
    sr = 22050
    dur = 0.36
    n = int(round(dur * sr))
    rng = _rng(7701)

    freqs = [935.0, 1520.0, 2380.0, 3420.0]
    amps = [1.0, 0.42, 0.22, 0.12]
    decays = [0.28, 0.15, 0.08, 0.04]
    block = dsp.additive(freqs, amps, decays, n, sr=sr, attack_s=0.0008)
    tap = dsp.band_noise(n, 1200.0, 6200.0, sr=sr, rng=rng) * dsp.exp_env(n, 0.0003, 0.008, sr=sr)
    sig = block + 0.35 * tap
    return Sample("woodblock", _finalize(sig, sr, in_ms=0.2, out_ms=12.0), sr, 60)


def _make_triangle() -> Sample:
    """80/81 Triangle (+ 22 Metronome Bell): steel rod bending modes (~6.7kHz centroid)."""
    sr = 32000
    dur = 1.08
    n = int(round(dur * sr))
    rng = _rng(8101)

    f1 = 1320.0
    f2 = 1345.0
    freqs = [
        f1, f2,
        f1 * 2.756, f2 * 2.756,
        f1 * 5.404, f2 * 5.404,
        f1 * 7.20, f1 * 8.933,
        10800.0, 12600.0,
    ]
    amps = [0.22, 0.20, 0.56, 0.52, 1.00, 0.90, 0.65, 0.72, 0.46, 0.34]
    decays = [1.25, 1.20, 1.15, 1.10, 1.00, 0.95, 0.85, 0.78, 0.65, 0.52]
    phases = rng.uniform(0.0, 2.0 * math.pi, len(freqs))
    metal = dsp.additive(freqs, amps, decays, n, sr=sr, phases=phases, attack_s=0.0005)
    ping = dsp.band_noise(n, 4500.0, 13800.0, sr=sr, rng=rng) * dsp.exp_env(n, 0.0002, 0.007, sr=sr)
    sig = dsp.highpass(metal + 0.28 * ping, 1100.0, sr=sr, order=2)
    return Sample("triangle", _finalize(sig, sr, in_ms=0.2, out_ms=35.0), sr, 60)


def _make_guiro() -> Sample:
    """73/74 Guiro: serrated gourd scrape with crisp onset and even body."""
    sr = 22050
    dur = 0.52
    n = int(round(dur * sr))
    rng = _rng(7401)

    exc = np.zeros(n, dtype=np.float64)
    pos_s = 0.000
    step = 0
    while pos_s < 0.48:
        idx = int(pos_s * sr)
        rate_now = 105.0 + 70.0 * (pos_s / 0.48)
        accent = 1.25 if step <= 1 else 0.95
        amp = accent * (1.0 - 0.18 * (pos_s / 0.48)) * rng.uniform(0.80, 1.15)
        m = min(int(0.0018 * sr), n - idx)
        if m > 2:
            exc[idx:idx + m] += amp * rng.normal(0.0, 1.0, m) * np.hanning(m)
        pos_s += (1.0 / rate_now) * rng.uniform(0.88, 1.12)
        step += 1

    gourd_hz = [780.0, 1480.0, 2550.0, 4100.0, 5800.0, 7900.0]
    gourd_t60 = [0.045, 0.038, 0.034, 0.030, 0.026, 0.022]
    gourd_g = [0.20, 0.42, 0.78, 1.00, 0.85, 0.55]
    sig = dsp.modal_bank(exc, gourd_hz, gourd_t60, gourd_g, sr=sr)
    return Sample("guiro", _finalize(sig, sr, in_ms=0.2, out_ms=18.0), sr, 60)


def _make_clap() -> Sample:
    """39 Hand Clap: sharp lead transient (Atk ~2ms) + staggered flam taps + 0.5s tail."""
    sr = 32000
    dur = 0.54
    n = int(round(dur * sr))
    rng = _rng(3901)

    taps = [0.000, 0.008, 0.017, 0.027]
    gains = [1.55, 0.65, 0.75, 0.68]
    sig = np.zeros(n, dtype=np.float64)
    for t0, g in zip(taps, gains):
        idx = int(t0 * sr)
        m = n - idx
        burst = dsp.band_noise(m, 750.0, 4800.0, sr=sr, rng=rng, slope_db_oct=-2.5)
        burst = dsp.biquad(burst, "peak", 1250.0, sr=sr, q=1.8, gain_db=6.0)
        decay_t = 0.009 if t0 < 0.022 else 0.16
        env = dsp.exp_env(m, 0.0004, decay_t, sr=sr, floor_db=-60.0)
        sig[idx:] += g * burst * env

    tail_idx = int(0.004 * sr)
    m = n - tail_idx
    tail = dsp.band_noise(m, 650.0, 4200.0, sr=sr, rng=rng, slope_db_oct=-3.0)
    tail = dsp.biquad(tail, "peak", 1350.0, sr=sr, q=1.2, gain_db=4.0)
    tail *= dsp.exp_env(m, 0.004, 0.60, sr=sr, floor_db=-60.0)
    sig[tail_idx:] += 0.68 * tail
    sig = _perc_room(sig, sr, mix=0.28, rt60=0.40, tail_s=0.14, hp_hz=200.0, lp_hz=8600.0, seed=3909)
    return Sample("clap", _finalize(sig, sr, in_ms=0.1, out_ms=25.0), sr, 60)


def _make_snare_hit() -> Sample:
    """29 Snare Roll (short orchestral snare hit in REF): crisp double-bounce snare hit."""
    sr = 22050
    dur = 0.34
    n = int(round(dur * sr))
    rng = _rng(2901)

    h1 = _membrane_hit(
        dur, sr, 215.0,
        pitch_bend_oct=0.20, bend_tau_s=0.012,
        mode_ratios=[1.0, 1.56, 2.12],
        mode_amps=[0.65, 0.45, 0.25],
        mode_decays=[0.24, 0.14, 0.08],
        body_hz=155.0, body_t60=0.12, body_gain=0.22,
        slap_lo_hz=700.0, slap_hi_hz=7600.0, slap_dur_s=0.06, slap_gain=0.72,
        seed=2902,
    )
    wires = dsp.band_noise(n, 950.0, 8200.0, sr=sr, rng=rng, slope_db_oct=-1.6)
    wires *= dsp.exp_env(n, 0.002, 0.28, sr=sr, floor_db=-60.0)
    b_idx = int(0.020 * sr)
    sig = h1 + 0.74 * wires * dsp.rms(h1[:int(0.1 * sr)])
    if b_idx < n:
        sig[b_idx:] += 0.30 * sig[:n - b_idx]
    sig = dsp.soft_clip(sig * 1.25, drive=1.35, oversample=4)
    return Sample("snare_hit", _finalize(sig, sr, in_ms=0.5, out_ms=20.0), sr, 60)


def _make_cuica() -> Sample:
    """78/79 Cuica (root=79 Open ~255Hz; pitched up +1420c for 78 Mute)."""
    sr = 22050
    dur = 0.48
    n = int(round(dur * sr))
    rng = _rng(7901)
    t = np.arange(n, dtype=np.float64) / sr

    f_inst = 242.0 + 48.0 * np.sin(math.pi * np.minimum(1.0, t / 0.18)) - 22.0 * np.minimum(1.0, t / 0.40)
    phase = 2.0 * math.pi * np.cumsum(f_inst) / sr
    raw = 0.80 * np.sin(phase) + 0.36 * np.sin(2.0 * phase + 0.3) + 0.16 * np.sin(3.0 * phase)
    grit = dsp.band_noise(n, 200.0, 900.0, sr=sr, rng=rng) * 0.08
    sig = dsp.biquad(raw + grit, "peak", 275.0, sr=sr, q=2.5, gain_db=5.0)
    env = dsp.adsr(n, 0.085, 0.22, 0.25, 0.16, sr=sr, exp_curve=True, gate_s=0.30)
    sig = dsp.soft_clip(sig * env * 1.25, drive=1.30, oversample=4)
    return Sample("cuica", _finalize(sig, sr, in_ms=4.0, out_ms=25.0), sr, 60)


def _make_whistle() -> Sample:
    """71/72 Samba Whistle (Apito): twin detuned pipe modes + pea-trill AM + breath."""
    sr = 22050
    dur = 0.78
    n = int(round(dur * sr))
    rng = _rng(7201)
    t = np.arange(n, dtype=np.float64) / sr

    trill = 1.0 + 0.015 * np.sin(2.0 * math.pi * 34.0 * t)
    ph1 = 2.0 * math.pi * np.cumsum(2480.0 * trill) / sr
    ph2 = 2.0 * math.pi * np.cumsum(2595.0 * trill) / sr
    tone = 0.72 * np.sin(ph1) + 0.55 * np.sin(ph2) + 0.08 * np.sin(2.0 * ph1)
    am = 0.82 + 0.18 * np.sin(2.0 * math.pi * 34.0 * t)
    breath = dsp.band_noise(n, 1800.0, 6500.0, sr=sr, rng=rng) * 0.08
    sig = (tone * am + breath) * dsp.adsr(n, 0.005, 0.36, 0.32, 0.16, sr=sr, exp_curve=True, gate_s=0.58)
    sig = dsp.soft_clip(sig * 1.25, drive=1.25, oversample=4)
    return Sample("whistle", _finalize(sig, sr, in_ms=2.0, out_ms=25.0), sr, 60)


def _make_jingle() -> Sample:
    """83 Jingle Bells: sleigh-bell cluster shake (~45ms attack, ~0.8s shimmer)."""
    sr = 32000
    dur = 0.78
    n = int(round(dur * sr))
    rng = _rng(8301)

    strike_times = np.concatenate([
        rng.uniform(0.002, 0.055, 16),
        rng.uniform(0.050, 0.145, 10),
    ])
    exc = np.zeros(n, dtype=np.float64)
    for st in strike_times:
        idx = int(st * sr)
        amp = (0.5 + 0.5 * math.sin(math.pi * min(1.0, st / 0.055))) * rng.uniform(0.5, 1.2)
        m = min(int(0.0018 * sr), n - idx)
        if m > 2:
            exc[idx:idx + m] += amp * rng.normal(0.0, 1.0, m) * np.hanning(m)

    freqs = [3550, 4350, 5200, 6100, 7100, 8200, 9450, 10800, 12400, 13800]
    t60s = [0.85, 0.82, 0.78, 0.74, 0.70, 0.66, 0.60, 0.54, 0.48, 0.40]
    gains = [0.20, 0.32, 0.52, 0.78, 0.95, 1.00, 0.95, 0.85, 0.68, 0.48]
    sig = dsp.modal_bank(exc, freqs, t60s, gains, sr=sr)
    sig = dsp.highpass(sig, 2400.0, sr=sr, order=2)
    return Sample("jingle", _finalize(sig, sr, in_ms=4.0, out_ms=35.0), sr, 60)


def _make_bell_tree() -> Sample:
    """84 Bell Tree: shimmering ascending glissando of tiny high bells (~300ms swell)."""
    sr = 32000
    dur = 1.12
    n = int(round(dur * sr))

    sig = np.zeros(n, dtype=np.float64)
    n_bells = 22
    for i in range(n_bells):
        t0 = 0.012 + i * 0.0155
        idx = int(t0 * sr)
        m = n - idx
        if m < 64:
            continue
        f0 = 5400.0 * (2.0 ** (i / 15.0))
        freqs = [f0, f0 * 1.98, f0 * 2.72]
        amps = [1.0, 0.45, 0.25]
        decays = [1.45, 1.05, 0.70]
        bell = dsp.additive(freqs, amps, decays, m, sr=sr, attack_s=0.001)
        env_w = 0.20 + 0.80 * ((i / (n_bells - 1)) ** 1.45)
        sig[idx:] += env_w * bell
    sig = dsp.highpass(sig, 3600.0, sr=sr, order=2)
    return Sample("bell_tree", _finalize(sig, sr, in_ms=3.0, out_ms=50.0), sr, 60)


def _make_vibraslap() -> Sample:
    """58 Vibraslap: wooden ball-strike clack + rattling metal teeth buzz (~28ms onset)."""
    sr = 22050
    dur = 0.64
    n = int(round(dur * sr))
    rng = _rng(5801)

    exc = np.zeros(n, dtype=np.float64)
    pos_s = 0.002
    while pos_s < 0.60:
        idx = int(pos_s * sr)
        rise = min(1.0, (pos_s / 0.032) ** 0.8)
        amp = (0.35 + 0.65 * rise) * math.exp(-pos_s / 0.26) * rng.uniform(0.6, 1.3)
        m = min(int(0.0022 * sr), n - idx)
        if m > 2:
            exc[idx:idx + m] += amp * rng.normal(0.0, 1.0, m) * np.hanning(m)
        pos_s += rng.uniform(0.012, 0.022)

    freqs = [2200, 3400, 4800, 6200, 7600, 9100]
    t60s = [0.026, 0.024, 0.022, 0.020, 0.018, 0.015]
    gains = [0.25, 0.45, 0.78, 1.00, 0.92, 0.75]
    rattle = dsp.modal_bank(exc, freqs, t60s, gains, sr=sr)
    clack = dsp.additive([1150, 2400], [0.35, 0.25], [0.035, 0.020], n, sr=sr, attack_s=0.0005)
    sig = rattle + 0.20 * clack
    return Sample("vibraslap", _finalize(sig, sr, in_ms=1.0, out_ms=25.0), sr, 60)


def _make_whip_snap() -> Sample:
    """16 Whip Slap (+ 19 Finger Snap): sharp crack transient + high-velocity air snap."""
    sr = 22050
    dur = 0.44
    n = int(round(dur * sr))
    rng = _rng(1601)

    crack = dsp.band_noise(n, 950.0, 9500.0, sr=sr, rng=rng, slope_db_oct=-1.2)
    crack = dsp.biquad(crack, "peak", 2800.0, sr=sr, q=1.5, gain_db=6.0)
    env = dsp.exp_env(n, 0.0005, 0.44, sr=sr, floor_db=-60.0)
    pop = dsp.additive([1850, 3200], [0.55, 0.40], [0.025, 0.018], n, sr=sr, attack_s=0.0005)
    sig = dsp.soft_clip(crack * env + 0.45 * pop, drive=1.35, oversample=4)
    return Sample("whip_snap", _finalize(sig, sr, in_ms=0.2, out_ms=20.0), sr, 60)


def _make_zap_scratch() -> Sample:
    """15 High Q (+ 17/18 Scratch Push/Pull): downward/upward resonant pitch sweep."""
    sr = 22050
    dur = 0.24
    n = int(round(dur * sr))
    rng = _rng(1501)
    t = np.arange(n, dtype=np.float64) / sr

    f_inst = 90.0 + 920.0 * np.exp(-t / 0.024)
    phase = 2.0 * math.pi * np.cumsum(f_inst) / sr
    tone = np.sin(phase) + 0.35 * np.sin(2.0 * phase)
    grit = dsp.band_noise(n, 400.0, 3600.0, sr=sr, rng=rng) * 0.25
    sig = (tone + grit) * dsp.exp_env(n, 0.002, 0.18, sr=sr, floor_db=-60.0)
    sig = dsp.soft_clip(sig * 1.25, drive=1.35, oversample=4)
    return Sample("zap_scratch", _finalize(sig, sr, in_ms=0.5, out_ms=15.0), sr, 60)


# ── Public Zone Assembly ─────────────────────────────────────────────────────

def percussion_zones() -> list[Zone]:
    """Return SF3 Zones for all GM/XG percussion keys (13-30, 32, 39, 54, 56, 58, 60-84)."""
    s_tamb = _make_tambourine()
    s_shaker = _make_shaker()
    s_maracas = _make_maracas()
    s_cabasa = _make_cabasa()
    s_btap = _make_brush_tap()
    s_bswirl = _make_brush_swirl()
    s_bslap = _make_brush_slap()
    s_cslap = _make_conga_slap()
    s_copen = _make_conga_open()
    s_bongo = _make_bongo()
    s_surdo = _make_surdo()
    s_timbale = _make_timbale()
    s_cowbell = _make_cowbell()
    s_agogo = _make_agogo()
    s_claves = _make_claves()
    s_click = _make_seq_click()
    s_wblock = _make_woodblock()
    s_tri = _make_triangle()
    s_guiro = _make_guiro()
    s_clap = _make_clap()
    s_snare = _make_snare_hit()
    s_cuica = _make_cuica()
    s_whistle = _make_whistle()
    s_jingle = _make_jingle()
    s_btree = _make_bell_tree()
    s_vslap = _make_vibraslap()
    s_whip = _make_whip_snap()
    s_zap = _make_zap_scratch()

    def Z(
        key: int,
        sample: Sample,
        *,
        gain_db: float = 0.0,
        pan: float = 0.0,
        tune_cents: float = 0.0,
        attack: float = 0.001,
        hold: float = 0.0,
        decay: float = 0.0,
        sustain_db: float = 0.0,
        cutoff_hz: float | None = None,
        vel_to_cutoff_cents: float = -1200.0,
        excl: int = 0,
    ) -> Zone:
        return Zone(
            sample=sample,
            key=(key, key),
            gain_db=gain_db,
            pan=pan,
            tune_cents=tune_cents,
            attack=attack,
            hold=hold,
            decay=decay,
            sustain_db=sustain_db,
            release=100.0,
            cutoff_hz=cutoff_hz,
            vel_to_cutoff_cents=vel_to_cutoff_cents,
            excl=excl,
            scale_tuning=0,
            one_shot=True,
        )

    zones: list[Zone] = [
        # ── Surdo & Effects (13-24) ──
        Z(13, s_cslap, gain_db=-1.0, tune_cents=-350.0, hold=0.02, decay=0.38, sustain_db=-100.0, cutoff_hz=1500.0, vel_to_cutoff_cents=-1500.0),
        Z(14, s_surdo, gain_db=-0.8, tune_cents=0.0, vel_to_cutoff_cents=-1500.0),
        Z(15, s_zap, gain_db=-2.5, tune_cents=-550.0, cutoff_hz=1800.0, vel_to_cutoff_cents=-1000.0),
        Z(16, s_whip, gain_db=-2.2, tune_cents=0.0, cutoff_hz=7200.0, vel_to_cutoff_cents=-1400.0),
        Z(17, s_zap, gain_db=-6.2, tune_cents=150.0, cutoff_hz=2800.0, vel_to_cutoff_cents=-1200.0),
        Z(18, s_zap, gain_db=0.0, tune_cents=1400.0, attack=0.020, cutoff_hz=8500.0),
        Z(19, s_whip, gain_db=-14.8, tune_cents=400.0, attack=0.010, hold=0.01, decay=0.09, sustain_db=-100.0, cutoff_hz=6400.0),
        Z(20, s_click, gain_db=0.0, tune_cents=0.0, vel_to_cutoff_cents=-600.0),
        Z(21, s_click, gain_db=-7.5, tune_cents=1550.0, vel_to_cutoff_cents=-600.0),
        Z(22, s_tri, gain_db=-14.2, tune_cents=-200.0, hold=0.05, decay=1.4, sustain_db=-100.0, cutoff_hz=12000.0),
        Z(23, s_click, gain_db=-3.5, tune_cents=-120.0, vel_to_cutoff_cents=-600.0),
        Z(24, s_click, gain_db=-3.5, tune_cents=200.0, vel_to_cutoff_cents=-600.0),

        # ── Brushes, Snare Roll, Castanet, Sticks, Clap (25-30, 32, 39) ──
        Z(25, s_btap, gain_db=-3.2, pan=-0.16, tune_cents=0.0, cutoff_hz=11000.0, vel_to_cutoff_cents=-1400.0),
        Z(26, s_bswirl, gain_db=-8.0, pan=0.0, tune_cents=0.0, cutoff_hz=11500.0, vel_to_cutoff_cents=-1500.0),
        Z(27, s_bslap, gain_db=-8.0, pan=0.0, tune_cents=0.0, cutoff_hz=7200.0, vel_to_cutoff_cents=-1600.0),
        Z(28, s_btap, gain_db=-3.8, pan=0.18, tune_cents=-120.0, cutoff_hz=10200.0, vel_to_cutoff_cents=-1400.0),
        Z(28, s_bswirl, gain_db=-15.5, pan=-0.12, tune_cents=0.0, attack=0.03, hold=0.05, decay=0.75, sustain_db=-100.0, cutoff_hz=8800.0),
        Z(29, s_snare, gain_db=0.0, pan=0.0, tune_cents=0.0, vel_to_cutoff_cents=-1500.0),
        Z(30, s_wblock, gain_db=-5.5, pan=0.0, tune_cents=1650.0, hold=0.01, decay=0.22, sustain_db=-100.0, cutoff_hz=10500.0),
        Z(32, s_claves, gain_db=-4.5, pan=0.12, tune_cents=720.0, vel_to_cutoff_cents=-1000.0),
        Z(39, s_clap, gain_db=-5.8, pan=-0.32, tune_cents=-12.0, vel_to_cutoff_cents=-1400.0),
        Z(39, s_clap, gain_db=-5.8, pan=0.32, tune_cents=12.0, attack=0.0015, vel_to_cutoff_cents=-1400.0),

        # ── Tambourine, Cowbell, Vibraslap (54, 56, 58) ──
        Z(54, s_tamb, gain_db=-4.2, pan=-0.12, tune_cents=-8.0, vel_to_cutoff_cents=-600.0),
        Z(54, s_tamb, gain_db=-4.2, pan=0.22, tune_cents=8.0, attack=0.0010, vel_to_cutoff_cents=-600.0),
        Z(56, s_cowbell, gain_db=-5.5, pan=0.20, tune_cents=0.0, vel_to_cutoff_cents=-1200.0),
        Z(58, s_vslap, gain_db=-1.0, pan=-0.34, tune_cents=0.0, attack=0.020, vel_to_cutoff_cents=-900.0),

        # ── Bongos & Congas (60-64) ──
        Z(60, s_bongo, gain_db=-6.4, pan=0.28, tune_cents=0.0, vel_to_cutoff_cents=-1500.0),
        Z(61, s_bongo, gain_db=-8.3, pan=-0.26, tune_cents=-1050.0, cutoff_hz=4500.0, vel_to_cutoff_cents=-1500.0),
        Z(62, s_cslap, gain_db=-6.0, pan=-0.42, tune_cents=0.0, vel_to_cutoff_cents=-1500.0),
        Z(63, s_copen, gain_db=-10.0, pan=0.28, tune_cents=0.0, vel_to_cutoff_cents=-1500.0),
        Z(64, s_copen, gain_db=-6.5, pan=-0.24, tune_cents=-850.0, cutoff_hz=3200.0, vel_to_cutoff_cents=-1500.0),

        # ── Timbales & Agogo (65-68) ──
        Z(65, s_timbale, gain_db=-7.9, pan=0.22, tune_cents=650.0, hold=0.05, decay=0.95, sustain_db=-100.0, vel_to_cutoff_cents=-1500.0),
        Z(66, s_timbale, gain_db=-8.3, pan=-0.20, tune_cents=-100.0, vel_to_cutoff_cents=-1500.0),
        Z(67, s_agogo, gain_db=-5.5, pan=0.32, tune_cents=500.0, vel_to_cutoff_cents=-1000.0),
        Z(68, s_agogo, gain_db=-6.7, pan=-0.30, tune_cents=0.0, vel_to_cutoff_cents=-1000.0),

        # ── Cabasa, Maracas, Whistle, Guiro (69-74) ──
        Z(69, s_cabasa, gain_db=-4.5, pan=0.32, tune_cents=0.0, vel_to_cutoff_cents=-600.0),
        Z(70, s_maracas, gain_db=-5.0, pan=-0.34, tune_cents=0.0, cutoff_hz=15500.0, vel_to_cutoff_cents=-1000.0),
        Z(71, s_whistle, gain_db=-2.0, pan=0.28, tune_cents=0.0, hold=0.08, decay=1.25, sustain_db=-100.0, excl=71, vel_to_cutoff_cents=-600.0),
        Z(72, s_whistle, gain_db=-0.2, pan=0.28, tune_cents=0.0, excl=71, vel_to_cutoff_cents=-600.0),
        Z(73, s_guiro, gain_db=-3.6, pan=-0.28, tune_cents=180.0, hold=0.08, decay=0.22, sustain_db=-100.0, excl=73, vel_to_cutoff_cents=-1000.0),
        Z(74, s_guiro, gain_db=-8.4, pan=-0.28, tune_cents=0.0, excl=73, vel_to_cutoff_cents=-1000.0),

        # ── Claves, Woodblock, Cuica, Triangle, Shaker, Bells (75-84) ──
        Z(75, s_claves, gain_db=0.0, pan=0.26, tune_cents=0.0, vel_to_cutoff_cents=-900.0),
        Z(76, s_wblock, gain_db=-2.0, pan=0.32, tune_cents=420.0, vel_to_cutoff_cents=-1000.0),
        Z(77, s_wblock, gain_db=-0.3, pan=-0.30, tune_cents=0.0, vel_to_cutoff_cents=-1000.0),
        Z(78, s_cuica, gain_db=0.0, pan=0.20, tune_cents=1420.0, excl=78, vel_to_cutoff_cents=-1000.0),
        Z(79, s_cuica, gain_db=-1.3, pan=0.20, tune_cents=0.0, excl=78, vel_to_cutoff_cents=-1000.0),
        Z(80, s_tri, gain_db=-4.5, pan=-0.34, tune_cents=120.0, hold=0.02, decay=0.22, sustain_db=-100.0, excl=80, vel_to_cutoff_cents=-800.0),
        Z(81, s_tri, gain_db=-4.9, pan=-0.34, tune_cents=0.0, excl=80, vel_to_cutoff_cents=-800.0),
        Z(82, s_shaker, gain_db=-2.9, pan=-0.30, tune_cents=0.0, vel_to_cutoff_cents=-600.0),
        Z(83, s_jingle, gain_db=-0.8, pan=0.24, tune_cents=0.0, vel_to_cutoff_cents=-800.0),
        Z(84, s_btree, gain_db=-3.3, pan=0.24, tune_cents=0.0, vel_to_cutoff_cents=-800.0),
    ]
    return zones


def build_percussion_test() -> Patch:
    """Temporary standalone preset 128:99 for testing percussion_zones()."""
    return Patch(
        bank=128,
        program=99,
        name="Percussion Test",
        zones=percussion_zones(),
        quality=3.0,
        gain_db=0.0,
    )


INSTRUMENTS: dict = {}  # temporary 128:99 test entry removed; used via percussion_zones()
