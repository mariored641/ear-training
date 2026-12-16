"""Acoustic plucked strings: Nylon Guitar (0:24), Steel-String Acoustic (0:25), Banjo (0:105).

Physical model:
- Dual-polarisation waveguide/Karplus-Strong strings (vertical + horizontal modes
  with fractional-delay allpass tuning, stiffness dispersion, and differential
  damping for natural two-stage decay).
- Per-string gauge physics (wound bass vs. plain treble: stiffness dispersion,
  brightness, decay rate, pluck noise character).
- Physical bridge-force / velocity pluck excitation (two-level step derivative of
  triangular displacement -> exact sin(k*pi*beta)/k harmonic spectrum with rich
  fundamental and natural 1/k upper harmonics, rounded by finger/nail/pick width
  plus shaped transient noise).
- Commuted synthetic modal body IR (classical cedar top, dreadnought spruce top,
  or stretched banjo membrane + resonator).
- Envelope-flattened crossfade loops with matched SF2 volume-envelope decay
  continuation (seamless tail, no loop step or buzz).
- 2 velocity layers (soft finger/light pick vs. hard nail/pick) + vel_to_cutoff,
  symmetric stereo width via dual-zone micro-detune/panning.
"""

from __future__ import annotations

import math
import numpy as np

from generator import dsp
from generator.instruments import Spec
from generator.sf3 import Patch, Sample, Zone


# ---------------------------------------------------------------------------
# Body Impulse Responses (commuted synthesis)
# ---------------------------------------------------------------------------

def _make_guitar_body_ir(
    sr: int,
    *,
    air_hz: float,
    air_db: float,
    top_hz: float,
    top_db: float,
    back_hz: float,
    back_db: float,
    mid_modes: list[tuple[float, float, float]],
    dense_lo: float,
    dense_hi: float,
    n_dense: int,
    dense_gain_db: float,
    dur_s: float,
    direct: float,
    seed: int,
) -> np.ndarray:
    """Synthetic acoustic guitar body IR: Helmholtz air + top/back + gentle wood diffusion."""
    rng = np.random.default_rng(seed)
    modes: list[tuple[float, float, float]] = [
        (air_hz, 7.5, air_db),
        (top_hz, 9.5, top_db),
        (back_hz, 10.5, back_db),
    ]
    modes.extend(mid_modes)

    # Scale dense modes by 1/sqrt(n_dense) so they add realistic wood diffusion without a mid hump
    density_comp_db = -10.0 * math.log10(max(1, n_dense))
    log_freqs = np.geomspace(dense_lo, dense_hi, n_dense)
    for f in log_freqs:
        fj = float(f * rng.uniform(0.95, 1.05))
        if fj >= 0.43 * sr:
            continue
        q = float(rng.uniform(10.0, 22.0))
        frac = math.log(fj / dense_lo) / max(1e-6, math.log(dense_hi / dense_lo))
        g_db = dense_gain_db + density_comp_db - 3.0 * frac + float(rng.uniform(-2.0, 2.0))
        modes.append((fj, q, g_db))

    ir = dsp.body_ir(modes, sr=sr, dur_s=dur_s, direct=direct)
    ir = dsp.highpass(ir, 55.0, sr=sr, order=2)
    ir = dsp.fade_out(ir, 14.0, sr=sr)
    e = float(np.sqrt(np.sum(ir * ir))) + 1e-12
    return ir / e


def _make_banjo_body_ir(sr: int, seed: int = 10501) -> np.ndarray:
    """Stretched Mylar/skin membrane + wooden resonator body IR for banjo."""
    rng = np.random.default_rng(seed)
    # Circular drumhead membrane modes (Bessel J_mn zero ratios)
    f_head = 290.0
    ratios = [1.0, 1.593, 2.136, 2.296, 2.653, 2.918, 3.156, 3.501, 3.600, 4.060]
    modes: list[tuple[float, float, float]] = [
        (190.0, 5.5, -3.0),  # shallow rim cavity
    ]
    for r in ratios:
        f = f_head * r * float(rng.uniform(0.98, 1.02))
        q = float(rng.uniform(7.0, 13.0))
        # Characteristic nasal banjo twang formants (900-2800 Hz)
        g_db = 3.0 if 850.0 <= f <= 2800.0 else (0.5 if f < 850.0 else -1.5)
        g_db += float(rng.uniform(-1.2, 1.2))
        modes.append((f, q, g_db))

    # Crisp upper membrane sparkle (1.8 kHz - 6.0 kHz)
    n_hi = 14
    comp = -10.0 * math.log10(n_hi)
    for f in np.geomspace(1800.0, 6000.0, n_hi):
        fj = float(f * rng.uniform(0.96, 1.04))
        if fj >= 0.43 * sr:
            continue
        modes.append((fj, float(rng.uniform(8.0, 16.0)), comp + 1.5 + float(rng.uniform(-2.0, 2.0))))

    ir = dsp.body_ir(modes, sr=sr, dur_s=0.060, direct=0.62)
    ir = dsp.highpass(ir, 140.0, sr=sr, order=2)
    ir = dsp.fade_out(ir, 8.0, sr=sr)
    e = float(np.sqrt(np.sum(ir * ir))) + 1e-12
    return ir / e


# ---------------------------------------------------------------------------
# Physical Pluck Excitation & Dual-Polarisation String Synthesis
# ---------------------------------------------------------------------------

def _make_pluck_excitation(
    f0: float,
    sr: int,
    *,
    pick_pos: float,
    hard: bool,
    style: str,  # "nylon" | "steel" | "banjo"
    wound: bool,
    rng: np.random.Generator,
) -> np.ndarray:
    """Physical plucked-string bridge-force excitation: rounded two-level step wave + noise.

    The derivative of a triangular string displacement plucked at beta = pick_pos
    is a two-level rectangular wave (+(1-beta) for t < beta, -beta for t >= beta),
    whose Fourier spectrum is sin(k*pi*beta)/k: strong fundamental + natural 1/k
    upper harmonics with authentic pluck-position comb notches.
    """
    period = max(12, int(round(sr / f0)))
    t = np.linspace(0.0, 1.0, period, endpoint=False)

    # Zero-mean two-level velocity/force wave (1/k spectrum)
    beta = float(np.clip(pick_pos, 0.08, 0.45))
    vel_wave = np.where(t < beta, 1.0 - beta, -beta)

    # Blend a touch of triangular displacement (1/k^2) on nylon for warmth while keeping treble clarity
    if style == "nylon":
        tri = np.where(t < beta, t / beta, (1.0 - t) / (1.0 - beta))
        tri = (tri - np.mean(tri)) / (dsp.rms(tri) + 1e-12)
        vel_wave = vel_wave / (dsp.rms(vel_wave) + 1e-12)
        if wound:
            w_vel = 0.64 if hard else 0.46
        else:
            w_vel = 0.78 if hard else 0.66
        base = w_vel * vel_wave + (1.0 - w_vel) * tri
    else:
        base = vel_wave / (dsp.rms(vel_wave) + 1e-12)

    # Round edges according to finger flesh vs nail vs celluloid/metal pick
    if style == "nylon":
        if wound:
            corner_hz = (f0 * 14.0 if hard else f0 * 8.5)
            corner_hz = float(np.clip(corner_hz, 1600.0 if not hard else 2800.0, 8500.0 if hard else 5200.0))
        else:
            corner_hz = (f0 * 18.0 if hard else f0 * 12.5)
            corner_hz = float(np.clip(corner_hz, 2600.0 if not hard else 4200.0, 10500.0 if hard else 7200.0))
        base = dsp.lowpass(base, min(corner_hz, 0.42 * sr), sr=sr, order=2)
        noise_amt = 0.26 if hard else 0.16
    elif style == "steel":
        corner_hz = (f0 * 34.0 if hard else f0 * 22.0)
        corner_hz = float(np.clip(corner_hz, 5600.0 if not hard else 10500.0, 17500.0 if hard else 13000.0))
        base = dsp.lowpass(base, min(corner_hz, 0.44 * sr), sr=sr, order=1)
        noise_amt = 0.34 if hard else 0.22
    else:  # banjo
        corner_hz = float(np.clip(f0 * (36.0 if hard else 22.0), 6500.0, 14500.0))
        base = dsp.lowpass(base, min(corner_hz, 0.44 * sr), sr=sr, order=1)
        noise_amt = 0.40 if hard else 0.26

    base = base / (dsp.rms(base) + 1e-12)

    # Organic pink-weighted pluck texture
    pn = dsp.pink_noise(period, rng=rng)
    pn = pn - np.mean(pn)
    if style == "nylon":
        pn = dsp.lowpass(pn, min(5400.0 if hard else 2900.0, 0.41 * sr), sr=sr, order=2)
    elif style == "steel":
        pn = dsp.lowpass(pn, min(13500.0 if hard else 7500.0, 0.43 * sr), sr=sr, order=2)
    else:
        pn = dsp.lowpass(pn, min(12000.0 if hard else 7500.0, 0.43 * sr), sr=sr, order=2)
    pn = pn / (dsp.rms(pn) + 1e-12)

    exc = base + noise_amt * pn

    # Tactile nail / pick transient in first 3 ms
    n_clk = min(period, int(0.0032 * sr))
    if n_clk >= 8:
        if style == "nylon":
            if hard:
                clk = dsp.band_noise(n_clk, 2000.0, 6800.0, sr=sr, rng=rng)
                clk *= dsp.exp_decay(n_clk, 0.003, sr=sr) * 0.30
            else:
                clk = dsp.band_noise(n_clk, 500.0, 2200.0, sr=sr, rng=rng)
                clk *= dsp.exp_decay(n_clk, 0.0042, sr=sr) * 0.18
        elif style == "steel":
            if hard:
                clk = dsp.band_noise(n_clk, 2600.0, 10500.0, sr=sr, rng=rng)
                clk *= dsp.exp_decay(n_clk, 0.0028, sr=sr) * (0.42 if wound else 0.32)
            else:
                clk = dsp.band_noise(n_clk, 1600.0, 6200.0, sr=sr, rng=rng)
                clk *= dsp.exp_decay(n_clk, 0.0036, sr=sr) * 0.22
        else:  # banjo metal fingerpick snap
            clk = dsp.band_noise(n_clk, 2400.0, 10500.0, sr=sr, rng=rng)
            clk *= dsp.exp_decay(n_clk, 0.0025, sr=sr) * (0.58 if hard else 0.30)
        exc[:n_clk] += clk

    ramp_ms = 0.65 if (style == "nylon" and not hard) else 0.22
    exc = dsp.fade_in(exc, ramp_ms, sr=sr)
    return exc / (dsp.rms(exc) + 1e-12)


def _apply_attack_pitch_bend(y: np.ndarray, sr: int, cents: float, tau_s: float) -> np.ndarray:
    """Apply subtle downward pluck-tension pitch bend (+cents decaying over tau_s)."""
    if abs(cents) < 0.5:
        return y
    n = len(y)
    t = np.arange(n, dtype=np.float64) / sr
    df = (2.0 ** (cents / 1200.0)) - 1.0
    t_warp = t + df * tau_s * (1.0 - np.exp(-t / tau_s))
    idx = np.clip(t_warp * sr, 0.0, n - 1.0001)
    return np.interp(idx, np.arange(n, dtype=np.float64), y)


def _synth_dual_string(
    midi: int,
    sr: int,
    dur_s: float,
    *,
    style: str,
    hard: bool,
    body_ir: np.ndarray,
    body_mix: float,
    seed: int,
) -> np.ndarray:
    """Synthesise one dual-polarisation plucked string note through a commuted body IR."""
    rng = np.random.default_rng(seed)
    f0 = dsp.midi_to_hz(midi)
    n = int(round(dur_s * sr))

    # Gauge boundary: wound bass vs plain treble
    if style == "nylon":
        wound = midi <= 55  # E2..G3 wound bass; G3..E4+ plain nylon
        if wound:
            t60_v = 3.8 * ((58.0 / max(36.0, float(midi))) ** 0.40)
            bright_v = 0.74 + (0.12 if hard else -0.04)
            bright_h = bright_v * 0.88
            pick_pos = 0.16 if hard else 0.23
        else:
            # Compensate Karplus-Strong per-second damping (scales with f0) so treble sings & sustains
            hi_frac = min(1.0, (midi - 55) / 18.0)
            t60_v = 4.6 * ((58.0 / float(midi)) ** 0.16)
            bright_v = (0.80 + 0.16 * hi_frac) + (0.05 if hard else -0.01)
            bright_h = bright_v * 0.94
            pick_pos = 0.125 if hard else 0.155
        t60_h = t60_v * 1.42
        stiffness = 0.012 if wound else 0.006
        detune_cents = 1.0 if wound else 1.4
        pol_mix_h = 0.35
    elif style == "steel":
        wound = midi <= 58  # E2..A3 phosphor-bronze wound; B3..E4+ plain steel
        t60_v = (4.4 if wound else 3.6) * ((58.0 / max(36.0, float(midi))) ** 0.50)
        t60_h = t60_v * 1.50
        bright_v = (0.91 if wound else 0.88) + (0.05 if hard else -0.04)
        bright_h = bright_v * 0.91
        stiffness = 0.030 if wound else 0.045
        pick_pos = 0.13 if hard else 0.18
        detune_cents = 1.4 if wound else 1.9
        pol_mix_h = 0.40
    else:  # banjo
        wound = midi <= 50
        t60_v = 1.08 * ((60.0 / max(40.0, float(midi))) ** 0.60)
        t60_h = t60_v * 1.28
        bright_v = 0.97 if hard else 0.92
        bright_h = bright_v * 0.94
        stiffness = 0.055
        pick_pos = 0.085 if hard else 0.125
        detune_cents = 2.0
        pol_mix_h = 0.30

    bright_v = float(np.clip(bright_v, 0.16, 0.985))
    bright_h = float(np.clip(bright_h, 0.14, 0.96))

    exc_v = _make_pluck_excitation(
        f0, sr, pick_pos=pick_pos, hard=hard, style=style, wound=wound, rng=rng,
    )
    exc_h = _make_pluck_excitation(
        f0, sr, pick_pos=min(0.42, pick_pos * 1.15), hard=hard, style=style, wound=wound, rng=rng,
    )

    f_v = f0 * (2.0 ** (-detune_cents * 0.3 / 1200.0))
    f_h = f0 * (2.0 ** (+detune_cents * 0.7 / 1200.0))

    y_v = dsp.waveguide_string(
        f_v, n, sr=sr,
        t60_s=t60_v, brightness=bright_v,
        pick_pos=0.0, stiffness=stiffness,
        excitation=exc_v, rng=rng,
    )
    y_h = dsp.waveguide_string(
        f_h, n, sr=sr,
        t60_s=t60_h, brightness=bright_h,
        pick_pos=0.0, stiffness=stiffness * 0.9,
        excitation=exc_h, rng=rng,
    )

    y = y_v + pol_mix_h * y_h

    # Subtle pluck-tension pitch bend on onset (smaller on high treble to keep pitch rock-solid)
    if style == "banjo":
        bend_c = (12.0 if hard else 5.5) * (0.65 if midi >= 72 else 1.0)
        y = _apply_attack_pitch_bend(y, sr, cents=bend_c, tau_s=0.020)
    elif style == "steel" and hard:
        y = _apply_attack_pitch_bend(y, sr, cents=4.0, tau_s=0.018)
    elif style == "nylon" and hard:
        y = _apply_attack_pitch_bend(y, sr, cents=3.0, tau_s=0.018)

    # Commuted body resonance
    y = dsp.convolve_body(y, body_ir, mix=body_mix, preserve_rms=True)

    # Subtle tactile wood/head knock on attack
    n_kn = min(n, int(0.015 * sr))
    early_ref = dsp.rms(y[:min(n, int(0.10 * sr))]) + 1e-6
    if style == "nylon":
        kn = dsp.band_noise(n_kn, 100.0, 380.0, sr=sr, rng=rng) * dsp.exp_decay(n_kn, 0.013, sr=sr)
        y[:n_kn] += kn * (0.042 if hard else 0.025) * early_ref
    elif style == "steel":
        kn = dsp.band_noise(n_kn, 130.0, 560.0, sr=sr, rng=rng) * dsp.exp_decay(n_kn, 0.011, sr=sr)
        y[:n_kn] += kn * (0.038 if hard else 0.020) * early_ref
    else:  # banjo membrane pop
        kn = dsp.band_noise(n_kn, 250.0, 1600.0, sr=sr, rng=rng) * dsp.exp_decay(n_kn, 0.010, sr=sr)
        y[:n_kn] += kn * (0.11 if hard else 0.06) * early_ref

    # Gentle acoustic tonal balance (matched to real cedar/dreadnought/banjo spectral tilt)
    if style == "nylon":
        # Warm fundamental + clear cedar/nail presence, singing treble, avoid boxy 680 Hz
        y = dsp.biquad(y, "lowshelf", 220.0, sr=sr, q=0.7, gain_db=1.5)
        y = dsp.biquad(y, "peak", 680.0, sr=sr, q=0.9, gain_db=-2.0)
        y = dsp.biquad(y, "highshelf", 1600.0, sr=sr, q=0.7, gain_db=5.5 if hard else 3.5)
        if midi >= 64:
            y = dsp.biquad(y, "peak", 1600.0, sr=sr, q=0.75, gain_db=4.2)
            y = dsp.biquad(y, "highshelf", 1200.0, sr=sr, q=0.7, gain_db=3.8)
    elif style == "steel":
        # Dreadnought woody warmth + shimmering phosphor-bronze/steel top (>1.9 kHz)
        y = dsp.biquad(y, "lowshelf", 180.0, sr=sr, q=0.7, gain_db=1.0)
        y = dsp.biquad(y, "peak", 550.0, sr=sr, q=0.9, gain_db=-2.0)
        y = dsp.biquad(y, "highshelf", 1900.0, sr=sr, q=0.7, gain_db=6.4 if hard else 4.5)
    else:  # banjo
        # Tight low-cut, unmistakable nasal membrane bite, bright metallic sparkle
        y = dsp.highpass(y, 195.0, sr=sr, order=2)
        y = dsp.biquad(y, "peak", 1650.0, sr=sr, q=0.85, gain_db=6.5)
        y = dsp.biquad(y, "highshelf", 2800.0, sr=sr, q=0.7, gain_db=7.5 if hard else 5.0)

    y = dsp.dc_block(y, sr=sr, hz=25.0)
    y = dsp.trim_leading_silence(y, thresh_db=-55.0, pre_ms=0.2, sr=sr)
    return y


# ---------------------------------------------------------------------------
# Seamless Envelope-Flattened Looping & Sample Builders
# ---------------------------------------------------------------------------

def _build_looped_sample(
    name: str,
    y: np.ndarray,
    midi: int,
    sr: int,
    *,
    loop_start_s: float,
    loop_len_s: float,
    target_rms: float,
) -> tuple[Sample, float, float]:
    """Build a seamless crossfade-looped sample with constant-RMS loop region."""
    f0 = dsp.midi_to_hz(midi)
    ls = int(round(loop_start_s * sr))
    le = int(round((loop_start_s + loop_len_s) * sr))
    ls = max(2048, min(ls, len(y) - 4096))
    le = max(ls + int(0.20 * sr), min(le, len(y) - 2048))
    xf = min(int(0.14 * sr), (le - ls) // 3)

    # Measure natural decay rate (dB/s) across the loop region
    win = max(int(0.06 * sr), int(4.0 * sr / f0))
    r1 = dsp.rms(y[max(0, ls - win // 2):min(len(y), ls + win // 2)]) + 1e-12
    r2 = dsp.rms(y[max(0, le - win // 2):min(len(y), le + win // 2)]) + 1e-12
    dt_s = max(0.05, (le - ls) / sr)
    rate_db_s = max(4.0, min(50.0, (20.0 * math.log10(r1 / r2)) / dt_s))

    # Compensate decay smoothly starting at t_ref = ls - xf so [ls-xf, le+post] is stationary
    y_flat = y.copy()
    t_ref = max(0, ls - xf)
    idx = np.arange(t_ref, len(y_flat), dtype=np.float64)
    comp_db = np.minimum(24.0, rate_db_s * (idx - t_ref) / sr)
    y_flat[t_ref:] *= np.power(10.0, comp_db / 20.0)

    looped, (l0, l1) = dsp.make_crossfade_loop(
        y_flat, ls, le, xfade=xf, align_period_hz=f0, sr=sr, equal_power=True, post_margin=2048,
    )

    seg = looped[int(0.08 * sr):min(len(looped), int(0.55 * sr))]
    err_c = dsp.measure_f0_cents(seg, f0, sr=sr)
    cents = 0.0
    if err_c is not None and abs(err_c) < 45.0:
        cents = float(-err_c)

    early = looped[:min(len(looped), int(0.40 * sr))]
    cur_rms = dsp.rms(early) + 1e-12
    looped = looped * (target_rms / cur_rms)
    pk = float(np.max(np.abs(looped))) + 1e-12
    if pk > 0.95:
        looped = looped * (0.95 / pk)

    env_hold_s = t_ref / sr
    env_decay_s = 100.0 / rate_db_s
    return Sample(name=name, data=looped, rate=sr, root=midi, cents=cents, loop=(l0, l1)), env_hold_s, env_decay_s


def _build_oneshot_sample(
    name: str,
    y: np.ndarray,
    midi: int,
    sr: int,
    *,
    target_rms: float,
) -> Sample:
    """Create an unlooped Sample with smooth natural decay to silence and fine-tuning."""
    f0 = dsp.midi_to_hz(midi)
    y = dsp.fade_out(y, 160.0, sr=sr, curve="cos")

    seg = y[int(0.09 * sr):min(len(y), int(0.42 * sr))]
    err_c = dsp.measure_f0_cents(seg, f0, sr=sr)
    cents = 0.0
    if err_c is not None and abs(err_c) < 45.0:
        cents = float(-err_c)

    early = y[:min(len(y), int(0.30 * sr))]
    cur_rms = dsp.rms(early) + 1e-12
    y = y * (target_rms / cur_rms)
    pk = float(np.max(np.abs(y))) + 1e-12
    if pk > 0.95:
        y = y * (0.95 / pk)

    return Sample(name=name, data=y, rate=sr, root=midi, cents=cents, loop=None)


def _key_ranges(roots: list[int], lo: int = 0, hi: int = 127) -> list[tuple[int, int]]:
    ranges: list[tuple[int, int]] = []
    for i, r in enumerate(roots):
        k_lo = lo if i == 0 else (roots[i - 1] + r) // 2 + 1
        k_hi = hi if i == len(roots) - 1 else (r + roots[i + 1]) // 2
        ranges.append((k_lo, k_hi))
    return ranges


def _stereo_zones(
    sample: Sample,
    key_rng: tuple[int, int],
    vel_rng: tuple[int, int],
    *,
    gain_db: float,
    pan_spread: float,
    detune_cents: float,
    attack: float,
    hold: float,
    decay: float,
    sustain_db: float,
    release: float,
    key_decay: float,
    cutoff_hz: float,
    vel_to_cutoff_cents: float,
    reverb: float,
    chorus: float = 0.0,
) -> list[Zone]:
    z_gain = gain_db - 3.0
    return [
        Zone(
            sample=sample, key=key_rng, vel=vel_rng,
            gain_db=z_gain, pan=-pan_spread, tune_cents=-detune_cents,
            attack=attack, hold=hold, decay=decay, sustain_db=sustain_db,
            release=release, key_decay=key_decay,
            cutoff_hz=min(19000.0, cutoff_hz * 0.96), q_db=0.0,
            vel_to_cutoff_cents=vel_to_cutoff_cents,
            reverb=reverb, chorus=chorus,
        ),
        Zone(
            sample=sample, key=key_rng, vel=vel_rng,
            gain_db=z_gain, pan=+pan_spread, tune_cents=+detune_cents,
            attack=attack, hold=hold, decay=decay, sustain_db=sustain_db,
            release=release, key_decay=key_decay,
            cutoff_hz=min(19000.0, cutoff_hz * 1.04), q_db=0.0,
            vel_to_cutoff_cents=vel_to_cutoff_cents,
            reverb=reverb, chorus=chorus,
        ),
    ]


# ---------------------------------------------------------------------------
# 0:24 Nylon Guitar
# ---------------------------------------------------------------------------

def build_nylon_guitar() -> Patch:
    sr = 32000
    body_ir = _make_guitar_body_ir(
        sr,
        air_hz=96.0, air_db=5.5,
        top_hz=190.0, top_db=6.0,
        back_hz=255.0, back_db=2.2,
        mid_modes=[(370.0, 12.0, 1.2), (490.0, 14.0, 0.5)],
        dense_lo=680.0, dense_hi=3600.0, n_dense=18, dense_gain_db=-1.5,
        dur_s=0.14, direct=0.58, seed=24003,
    )

    roots = [40, 46, 52, 58, 64, 70, 76, 82, 88]
    ranges = _key_ranges(roots)
    zones: list[Zone] = []

    for idx, (r, kr) in enumerate(zip(roots, ranges)):
        dur_s = 2.35 if r <= 58 else (2.10 if r <= 72 else 1.90)
        loop_start = 1.40 if r <= 58 else (1.20 if r <= 72 else 1.02)
        loop_len = 0.48 if r <= 58 else 0.40

        reg_trim_db = -min(6.8, 0.32 * max(0, r - 60))

        # Layer 1: Soft finger-pad sample (shared across pp/mp and mf zones)
        y_soft = _synth_dual_string(
            r, sr, dur_s, style="nylon", hard=False,
            body_ir=body_ir, body_mix=0.70, seed=24100 + idx,
        )
        s_soft, hold_s, dec_s = _build_looped_sample(
            f"nyl_s_{r}", y_soft, r, sr,
            loop_start_s=loop_start, loop_len_s=loop_len, target_rms=0.11,
        )
        # Zone 1a: Soft finger (vel 0..68) — raised to match REF's gentle low-velocity dynamics
        zones.extend(_stereo_zones(
            s_soft, kr, (0, 68),
            gain_db=4.4 + reg_trim_db,
            pan_spread=0.22, detune_cents=1.0,
            attack=0.004, hold=hold_s, decay=dec_s, sustain_db=-100.0,
            release=0.13, key_decay=-8.0,
            cutoff_hz=min(13000.0, 5600.0 + (r - 40) * 160.0),
            vel_to_cutoff_cents=-1200.0,
            reverb=0.16,
        ))
        # Zone 1b: Medium finger (vel 69..102)
        zones.extend(_stereo_zones(
            s_soft, kr, (69, 102),
            gain_db=-2.8 + reg_trim_db,
            pan_spread=0.22, detune_cents=1.0,
            attack=0.003, hold=hold_s, decay=dec_s, sustain_db=-100.0,
            release=0.13, key_decay=-8.0,
            cutoff_hz=min(14000.0, 6800.0 + (r - 40) * 160.0),
            vel_to_cutoff_cents=-1200.0,
            reverb=0.16,
        ))

        # Layer 2: Hard nail+flesh (vel 103..127)
        y_hard = _synth_dual_string(
            r, sr, dur_s, style="nylon", hard=True,
            body_ir=body_ir, body_mix=0.66, seed=24200 + idx,
        )
        s_hard, hold_h, dec_h = _build_looped_sample(
            f"nyl_h_{r}", y_hard, r, sr,
            loop_start_s=loop_start, loop_len_s=loop_len, target_rms=0.11,
        )
        zones.extend(_stereo_zones(
            s_hard, kr, (103, 127),
            gain_db=1.6 + reg_trim_db,
            pan_spread=0.24, detune_cents=1.1,
            attack=0.002, hold=hold_h, decay=dec_h, sustain_db=-100.0,
            release=0.13, key_decay=-8.0,
            cutoff_hz=min(15000.0, 9000.0 + (r - 40) * 160.0),
            vel_to_cutoff_cents=-1100.0,
            reverb=0.16,
        ))

    return Patch(bank=0, program=24, name="Nylon Guitar", zones=zones, quality=5.0, gain_db=-1.2)


# ---------------------------------------------------------------------------
# 0:25 Steel-String Acoustic Guitar
# ---------------------------------------------------------------------------

def build_steel_guitar() -> Patch:
    sr = 44100
    body_ir = _make_guitar_body_ir(
        sr,
        air_hz=92.0, air_db=5.5,
        top_hz=182.0, top_db=6.0,
        back_hz=268.0, back_db=2.2,
        mid_modes=[(395.0, 12.0, 1.5), (520.0, 14.0, 1.0)],
        dense_lo=850.0, dense_hi=5400.0, n_dense=22, dense_gain_db=-1.0,
        dur_s=0.15, direct=0.68, seed=25003,
    )

    roots = [40, 45, 50, 55, 60, 65, 70, 75, 80, 86]
    ranges = _key_ranges(roots)
    zones: list[Zone] = []

    for idx, (r, kr) in enumerate(zip(roots, ranges)):
        dur_s = 2.40 if r <= 58 else (2.10 if r <= 72 else 1.85)
        loop_start = 1.45 if r <= 58 else (1.22 if r <= 72 else 1.00)
        loop_len = 0.46 if r <= 58 else 0.38

        # Gentle even register balance across wound bass and plain steel treble
        reg_trim_db = -0.14 * min(12, max(0, r - 60))

        # Layer 1: Finger / light strum (vel 0..84)
        y_soft = _synth_dual_string(
            r, sr, dur_s, style="steel", hard=False,
            body_ir=body_ir, body_mix=0.62, seed=25100 + idx,
        )
        s_soft, hold_s, dec_s = _build_looped_sample(
            f"stl_s_{r}", y_soft, r, sr,
            loop_start_s=loop_start, loop_len_s=loop_len, target_rms=0.11,
        )
        zones.extend(_stereo_zones(
            s_soft, kr, (0, 84),
            gain_db=0.6 + reg_trim_db,
            pan_spread=0.28, detune_cents=1.2,
            attack=0.002, hold=hold_s, decay=dec_s, sustain_db=-100.0,
            release=0.13, key_decay=-14.0,
            cutoff_hz=min(16500.0, 9200.0 + (r - 40) * 160.0),
            vel_to_cutoff_cents=-2200.0,
            reverb=0.18,
        ))

        # Layer 2: Firm pick / strum (vel 85..127)
        y_hard = _synth_dual_string(
            r, sr, dur_s, style="steel", hard=True,
            body_ir=body_ir, body_mix=0.58, seed=25200 + idx,
        )
        s_hard, hold_h, dec_h = _build_looped_sample(
            f"stl_h_{r}", y_hard, r, sr,
            loop_start_s=loop_start, loop_len_s=loop_len, target_rms=0.11,
        )
        zones.extend(_stereo_zones(
            s_hard, kr, (85, 127),
            gain_db=0.9 + reg_trim_db,
            pan_spread=0.30, detune_cents=1.3,
            attack=0.0012, hold=hold_h, decay=dec_h, sustain_db=-100.0,
            release=0.13, key_decay=-14.0,
            cutoff_hz=min(18500.0, 13000.0 + (r - 40) * 160.0),
            vel_to_cutoff_cents=-1800.0,
            reverb=0.18,
        ))

    return Patch(bank=0, program=25, name="Steel Guitar", zones=zones, quality=5.0, gain_db=-0.7)


# ---------------------------------------------------------------------------
# 0:105 Banjo (added)
# ---------------------------------------------------------------------------

def build_banjo() -> Patch:
    sr = 32000
    body_ir = _make_banjo_body_ir(sr, seed=10503)

    # 6 roots covering 34..100 cleanly within 130 KB budget
    roots = [48, 55, 62, 69, 76, 83]
    ranges = _key_ranges(roots)
    zones: list[Zone] = []

    for idx, (r, kr) in enumerate(zip(roots, ranges)):
        dur_s = 1.25 if r <= 62 else 0.95

        # Soft layer (vel 0..85)
        y_soft = _synth_dual_string(
            r, sr, dur_s, style="banjo", hard=False,
            body_ir=body_ir, body_mix=0.74, seed=10510 + idx,
        )
        s_soft = _build_oneshot_sample(
            f"bnj_s_{r}", y_soft, r, sr, target_rms=0.11,
        )
        zones.extend(_stereo_zones(
            s_soft, kr, (0, 85),
            gain_db=-0.6,
            pan_spread=0.20, detune_cents=1.0,
            attack=0.001, hold=0.0, decay=0.0, sustain_db=0.0,
            release=0.10, key_decay=0.0,
            cutoff_hz=min(13500.0, 8200.0 + (r - 48) * 110.0),
            vel_to_cutoff_cents=-2800.0,
            reverb=0.12,
        ))

        # Hard layer (vel 86..127)
        y_hard = _synth_dual_string(
            r, sr, dur_s, style="banjo", hard=True,
            body_ir=body_ir, body_mix=0.70, seed=10520 + idx,
        )
        s_hard = _build_oneshot_sample(
            f"bnj_h_{r}", y_hard, r, sr, target_rms=0.11,
        )
        zones.extend(_stereo_zones(
            s_hard, kr, (86, 127),
            gain_db=0.6,
            pan_spread=0.22, detune_cents=1.1,
            attack=0.001, hold=0.0, decay=0.0, sustain_db=0.0,
            release=0.10, key_decay=0.0,
            cutoff_hz=min(15000.0, 11500.0 + (r - 48) * 120.0),
            vel_to_cutoff_cents=-2400.0,
            reverb=0.12,
        ))

    return Patch(bank=0, program=105, name="Banjo", zones=zones, quality=2.8, gain_db=-0.5)


INSTRUMENTS = {
    "0:24": Spec(
        build=build_nylon_guitar,
        name="Nylon Guitar",
        role="guitar",
        method="dual-polarisation waveguide + cedar modal body IR + 2-vel finger/nail",
        budget_kb=330,
    ),
    "0:25": Spec(
        build=build_steel_guitar,
        name="Steel Acoustic Guitar",
        role="guitar",
        method="dual-polarisation waveguide + dreadnought modal body IR + 2-vel finger/pick",
        budget_kb=520,
    ),
    "0:105": Spec(
        build=build_banjo,
        name="Banjo",
        role="guitar",
        method="stiff dual-polarisation waveguide + stretched membrane body IR + 2-vel pick",
        budget_kb=130,
        added=True,
    ),
}
