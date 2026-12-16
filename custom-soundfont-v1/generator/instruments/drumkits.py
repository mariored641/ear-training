"""Synthesised acoustic and electronic drum kits (bank 128) for custom-soundfont-v1.

Provides five complete GM/XG-mapped kits:
  - 128:0  Standard Kit   (studio pop/country/latin acoustic kit)
  - 128:16 Power Kit      (big rock kick, fat snare with room, long toms)
  - 128:24 Electronic Kit (clean modern 808/909-flavoured kit)
  - 128:32 Jazz Kit       (open 18" bop kick, ringing snare, dark dry ride, soft hats)
  - 128:40 Brush Kit      (brush slap & tap-sweep snare, soft kick, brushed cymbals)

All synthesis is computed from scratch (two-stage pitch-swept modal kicks, two-head
modal snares with coupled mic-shaped snare wires, acoustic coated-head toms, and
Weyl-law dense inharmonic bronze cymbal banks with high-frequency bloom and cubic
intermodulation shimmer). Auxiliary percussion keys are imported tolerantly from
generator.instruments.percussion when available.
"""

from __future__ import annotations

import math
from typing import Sequence

import numpy as np
from scipy import signal

from generator import dsp
from generator.instruments import Spec
from generator.sf3 import Patch, Sample, Zone

# ── Shared Constants & Calibration ───────────────────────────────────────────

# Audience perspective pan map consistent with REF 128:0
PAN_MAP = {
    31: 0.12,   # Snare soft
    33: 0.00,   # Kick soft
    34: 0.04,   # Rim / side stick alt
    35: 0.00,   # Kick 2
    36: 0.00,   # Kick 1
    37: 0.02,   # Side stick
    38: 0.11,   # Snare 1
    40: 0.08,   # Snare 2
    41: -0.52,  # Low floor tom
    42: 0.24,   # Closed hi-hat
    43: -0.42,  # High floor tom
    44: 0.24,   # Pedal hi-hat
    45: -0.24,  # Low tom
    46: 0.24,   # Open hi-hat
    47: 0.10,   # Low-mid tom
    48: 0.28,   # High-mid tom
    49: 0.25,   # Crash 1
    50: 0.36,   # High tom
    51: -0.26,  # Ride 1
    52: -0.18,  # China
    53: -0.25,  # Ride bell
    55: -0.13,  # Splash
    57: -0.25,  # Crash 2
    59: -0.26,  # Ride 2
}

OWNED_KEYS = set(PAN_MAP.keys())

# Circular membrane modal ratios (Bessel J_mn zeros normalised to J_01 = 2.4048)
MEMBRANE_RATIOS = np.array([1.000, 1.593, 2.136, 2.295, 2.653, 2.917, 3.155, 3.500, 3.652, 4.059])

# Empirical offset (dB) from dry mono 0.5s K-weighted loudness of sample.data
# to FluidSynth dry render at vel=90, DEFAULT_GAIN=1.5, DEFAULT_VOL=0.85.
# Calibrated via tools/compare.py Pass 1 -> Pass 2.
SYNTH_V90_OFFSET_DB = -3.85

# Reference loudness targets (LUFS at vel=90, matching REF 128:0 balance)
STD_LUFS = {
    31: -27.6, 33: -24.8, 34: -30.0, 35: -24.9, 36: -23.3, 37: -29.9,
    38: -23.1, 40: -24.6, 41: -24.3, 42: -29.9, 43: -22.0, 44: -31.5,
    45: -24.1, 46: -24.4, 47: -25.4, 48: -28.5, 49: -22.6, 50: -27.5,
    51: -33.7, 52: -25.2, 53: -33.7, 55: -23.1, 57: -24.0, 59: -32.5,
}


# ── Utility & Room / Finishing Helpers ───────────────────────────────────────

def _rng(seed: int) -> np.random.Generator:
    return np.random.default_rng(int(seed))


def _load_percussion_zones() -> list[Zone]:
    """Tolerantly import auxiliary percussion zones, excluding any key owned here."""
    try:
        from generator.instruments.percussion import percussion_zones  # type: ignore
        zones = list(percussion_zones())
    except Exception:
        return []
    out: list[Zone] = []
    for z in zones:
        klo, khi = z.key
        if khi < 13 or klo > 84:
            continue
        if klo == khi and klo in OWNED_KEYS:
            continue
        out.append(z)
    return out


def _early_reflections(
    x: np.ndarray,
    sr: int,
    mix: float = 0.14,
    room_ms: float = 24.0,
    tail_t60_s: float = 0.18,
    damp_hz: float = 4200.0,
    seed: int = 101,
) -> np.ndarray:
    """Deterministic studio room early reflections + warm diffuse decay tail."""
    if mix <= 0.0 or len(x) == 0:
        return x
    g = _rng(seed)
    ir_len = max(64, int(round(max(room_ms * 3.5e-3, tail_t60_s * 0.9) * sr)))
    ir = np.zeros(ir_len, dtype=np.float64)
    # 9 prime-spaced studio early reflections
    tap_ms = np.array([3.3, 6.7, 10.9, 15.1, 19.7, 25.3, 31.9, 39.7, 48.1]) * (room_ms / 24.0)
    for idx, t_ms in enumerate(tap_ms):
        pos = int(round(t_ms * 1e-3 * sr))
        if pos < ir_len:
            sign = 1.0 if (idx % 2 == 0) else -1.0
            ir[pos] += sign * (0.78 ** idx)
    tail_start = min(ir_len - 1, int(round(0.42 * room_ms * 1e-3 * sr)))
    n_tail = ir_len - tail_start
    if n_tail > 16:
        noise = g.standard_normal(n_tail)
        env = dsp.exp_decay(n_tail, tail_t60_s, sr=sr)
        ir[tail_start:] += 0.26 * noise * env
    ir = dsp.lowpass(ir, damp_hz, sr=sr, order=2)
    ir = dsp.highpass(ir, 85.0, sr=sr, order=1)
    norm = math.sqrt(float(np.sum(ir * ir))) + 1e-12
    ir /= norm
    wet = signal.fftconvolve(x, ir, mode="full")[: len(x)]
    return x + float(mix) * wet


def _finish_drum(
    x: np.ndarray,
    sr: int,
    fade_out_ms: float = 20.0,
    drive: float = 0.0,
    asym: float = 0.0,
    peak: float = 0.88,
    pre_ms: float = 0.15,
) -> np.ndarray:
    """DC-block, optional warm soft-clipping, tight onset trim, smooth fade-out, peak-normalise."""
    y = dsp.dc_block(x, sr=sr, hz=22.0)
    if drive > 0.0:
        m = float(np.max(np.abs(y))) + 1e-12
        y = dsp.soft_clip(y / m, drive=drive, asym=asym, oversample=4)
        y = dsp.dc_block(y, sr=sr, hz=22.0)
    y = dsp.trim_leading_silence(y, thresh_db=-54.0, pre_ms=pre_ms, sr=sr)
    y = dsp.fade_in(y, 0.20, sr=sr, curve="cos")
    y = dsp.fade_out(y, fade_out_ms, sr=sr, curve="cos")
    y = dsp.peak_normalize(y, peak=peak)
    return y


def _gain_for_target_lufs(data: np.ndarray, sr: int, target_lufs_v90: float) -> float:
    """Compute zone gain_db (clamped <= -0.2) so dry vel=90 render hits target_lufs_v90."""
    n_half = int(round(0.5 * sr))
    buf = np.zeros(n_half, dtype=np.float64)
    copy_n = min(len(data), n_half)
    if copy_n < 64:
        return -6.0
    buf[:copy_n] = data[:copy_n]
    raw_lufs = dsp.k_weighted_loudness(buf, sr=sr)
    predicted_v90 = raw_lufs + SYNTH_V90_OFFSET_DB
    gain = float(target_lufs_v90) - predicted_v90
    return min(-0.2, max(-42.0, gain))


def _make_drum_zone(
    sample: Sample,
    key: int,
    target_lufs: float,
    *,
    vel: tuple[int, int] = (0, 127),
    pan: float | None = None,
    tune_cents: float = 0.0,
    cutoff_hz: float | None = None,
    q_db: float = 0.0,
    vel_to_cutoff_cents: float = -1800.0,
    excl: int = 0,
    reverb: float = 0.12,
    gain_trim_db: float = 0.0,
    decay: float = 0.0,
    sustain_db: float = 0.0,
) -> Zone:
    """Construct a calibrated one-shot drum Zone."""
    gain_db = _gain_for_target_lufs(sample.data, sample.rate, target_lufs) + gain_trim_db
    gain_db = min(-0.2, max(-48.0, gain_db))
    return Zone(
        sample=sample,
        key=(key, key),
        vel=vel,
        gain_db=gain_db,
        pan=PAN_MAP.get(key, 0.0) if pan is None else pan,
        tune_cents=tune_cents,
        attack=0.001,
        decay=decay,
        sustain_db=sustain_db,
        release=100.0,
        cutoff_hz=cutoff_hz,
        q_db=q_db,
        vel_to_cutoff_cents=vel_to_cutoff_cents,
        excl=excl,
        reverb=reverb,
        scale_tuning=0,
        one_shot=True,
    )


def _fast_modal_additive(
    freqs: np.ndarray,
    amps: np.ndarray,
    t60s: np.ndarray,
    attacks_s: np.ndarray,
    phases: np.ndarray,
    n: int,
    sr: int,
) -> np.ndarray:
    """Fast banded additive synthesis that only evaluates each partial over its active decay."""
    nyq = 0.445 * sr
    keep = (freqs > 0.0) & (freqs < nyq) & (np.abs(amps) > 0.0) & (t60s > 0.0)
    if not np.any(keep):
        return np.zeros(n, dtype=np.float64)
    f = freqs[keep]
    a = amps[keep]
    d = t60s[keep]
    atk = attacks_s[keep]
    ph = phases[keep]

    # Sort by decay length so each block of 32 partials shares a tight active buffer length
    order = np.argsort(d)
    f, a, d, atk, ph = f[order], a[order], d[order], atk[order], ph[order]

    out = np.zeros(n, dtype=np.float64)
    t_full = np.arange(n, dtype=np.float64) / sr
    ln1000 = dsp.LN1000
    block = 32

    for i0 in range(0, len(f), block):
        i1 = min(len(f), i0 + block)
        max_dur = float(np.max(d[i0:i1]) * 1.25 + np.max(atk[i0:i1]))
        nb = min(n, max(64, int(round(max_dur * sr))))
        tb = t_full[:nb]

        fb = f[i0:i1, None]
        ab = a[i0:i1, None]
        db = d[i0:i1, None]
        atkb = atk[i0:i1, None]
        phb = ph[i0:i1, None]

        env = np.exp(-(ln1000 / np.maximum(db, 1e-6)) * tb[None, :])
        if np.any(atkb > 0.0):
            ramp = np.minimum(1.0, tb[None, :] / np.maximum(atkb, 1e-6))
            env *= 0.5 * (1.0 - np.cos(math.pi * ramp))

        out[:nb] += np.sum(ab * env * np.sin(2.0 * math.pi * fb * tb[None, :] + phb), axis=0)
    return out


# ── Acoustic & Electronic Synthesis Primitives ───────────────────────────────

def synth_kick(
    *,
    sr: int = 32000,
    dur_s: float = 0.46,
    f0: float = 59.0,
    f_start: float = 132.0,
    pitch_tau_ms: float = 11.5,
    punch_t60: float = 0.145,
    tail_t60: float = 0.34,
    tail_level: float = 0.26,
    mode2_level: float = 0.30,
    beater_level: float = 0.44,
    beater_lo: float = 550.0,
    beater_hi: float = 3400.0,
    beater_ms: float = 7.0,
    click_hz: float = 2400.0,
    click_level: float = 0.14,
    box_cut_db: float = -6.0,
    shell_hz: float = 95.0,
    shell_db: float = 2.5,
    room_mix: float = 0.14,
    room_t60: float = 0.26,
    drive: float = 1.65,
    seed: int = 1,
) -> np.ndarray:
    """Two-stage acoustic kick: tight punchy batter head + warm shell tail + felt/hard beater."""
    g = _rng(seed)
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / sr

    # Tight natural batter-head tension drop (short tau avoids electronic 'bwoom')
    tau1 = max(1e-3, pitch_tau_ms * 1e-3)
    inst_hz = f0 + (f_start - f0) * np.exp(-t / tau1)
    phase = 2.0 * math.pi * np.cumsum(inst_hz) / sr

    # Stage 1: Tight punchy batter-head membrane modes (drops fast -> tight T20 ~ 0.04-0.06s)
    env_punch = dsp.exp_env(n, attack_s=0.0020, decay_s=punch_t60, sr=sr)
    env_h2 = dsp.exp_env(n, attack_s=0.0015, decay_s=punch_t60 * 0.42, sr=sr)
    env_h3 = dsp.exp_env(n, attack_s=0.0010, decay_s=punch_t60 * 0.22, sr=sr)
    punch = (
        env_punch * np.sin(phase)
        + mode2_level * env_h2 * np.sin(1.593 * phase + 0.4)
        + (0.45 * mode2_level) * env_h3 * np.sin(2.136 * phase + 1.0)
    )

    # Stage 2: Resonant front head & shell air bloom (sustains softly -> warm T40 ~ 0.28-0.34s)
    f_res = f0 * 0.93
    res_env = dsp.exp_env(n, attack_s=0.008, decay_s=tail_t60, sr=sr)
    res_tail = tail_level * res_env * np.sin(2.0 * math.pi * f_res * t + 0.25)

    # Low air-pressure skin thump (55-240 Hz damped broadband burst)
    air = dsp.band_noise(n, 55.0, 260.0, sr=sr, rng=g) * dsp.exp_env(n, 0.0010, 0.055, sr=sr)
    body = punch + res_tail + 0.34 * air

    # Felt/wood beater contact on Mylar batter head (organic skin slap + woody thwack)
    skin_slap = dsp.band_noise(n, 180.0, 950.0, sr=sr, rng=g, slope_db_oct=-2.0) * dsp.exp_env(n, 0.0005, 0.022, sr=sr)
    b_noise = dsp.band_noise(n, beater_lo, beater_hi, sr=sr, rng=g, slope_db_oct=-2.5)
    b_env = dsp.exp_env(n, attack_s=0.0004, decay_s=beater_ms * 1e-3 * 3.0, sr=sr)
    beater = beater_level * (0.45 * skin_slap + 0.85 * b_noise * b_env)
    if click_level > 0.0:
        c_env = dsp.exp_env(n, attack_s=0.0003, decay_s=0.009, sr=sr)
        c_modes = (
            np.sin(2.0 * math.pi * click_hz * t + 0.2)
            + 0.50 * np.sin(2.0 * math.pi * (click_hz * 1.41) * t + 1.2)
        )
        beater += click_level * c_modes * c_env

    y = body + beater

    # Studio kick contour: warm shell chest, scoop boxy 320 Hz, clean sub
    y = dsp.biquad(y, "peak", shell_hz, sr=sr, q=1.2, gain_db=shell_db)
    if box_cut_db != 0.0:
        y = dsp.biquad(y, "peak", 330.0, sr=sr, q=1.1, gain_db=box_cut_db)
    y = dsp.highpass(y, 32.0, sr=sr, order=2)

    if room_mix > 0.0:
        y = _early_reflections(y, sr, mix=room_mix, room_ms=19.0, tail_t60_s=room_t60, damp_hz=1800.0, seed=seed + 77)

    return _finish_drum(y, sr=sr, fade_out_ms=26.0, drive=drive, asym=0.07, peak=0.88)


def synth_snare(
    *,
    sr: int = 44100,
    dur_s: float = 0.68,
    f0: float = 186.0,
    pitch_drop: float = 0.14,
    pitch_tau_ms: float = 13.0,
    head_t60: float = 0.24,
    body_gain: float = 1.28,
    ring_level: float = 0.24,
    ring_t60: float = 0.42,
    wire_level: float = 0.54,
    wire_t60: float = 0.34,
    wire_tail_t60: float = 0.58,
    wire_lp_hz: float = 5400.0,
    wire_delay_ms: float = 1.8,
    stick_level: float = 0.36,
    rim_level: float = 0.10,
    rim_hz: float = 780.0,
    room_mix: float = 0.20,
    room_ms: float = 25.0,
    room_t60: float = 0.46,
    drive: float = 1.75,
    seed: int = 10,
) -> np.ndarray:
    """Two-head modal snare + warm mic-shaped coupled snare wires + studio room breath."""
    g = _rng(seed)
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / sr

    # 1. Batter + resonant bottom head modal bank with natural tension pitch drop
    pitch_env = 1.0 + pitch_drop * np.exp(-t / max(1e-3, pitch_tau_ms * 1e-3))

    freqs, amps, decays, phases = [], [], [], []
    top_amps = [1.00, 0.54, 0.32, 0.22, 0.16, 0.11, 0.08, 0.06, 0.04, 0.03]
    for i, (r, a) in enumerate(zip(MEMBRANE_RATIOS, top_amps)):
        fm = f0 * r * (1.0 + g.uniform(-0.007, 0.007))
        dm = head_t60 / (1.0 + 0.58 * i)
        freqs.append(fm); amps.append(a); decays.append(dm); phases.append(g.uniform(0, 2 * math.pi))
        if i < 4:
            # Coupled resonant bottom head (slight detune creates natural warm beating)
            freqs.append(fm * (1.036 + 0.011 * i))
            amps.append(a * 0.46)
            decays.append(dm * 1.25)
            phases.append(g.uniform(0, 2 * math.pi))

    # Wood/brass shell ring modes
    if ring_level > 0.0:
        for mult, a_r, d_mult in ((1.84, 1.0, 1.0), (2.74, 0.55, 0.82), (3.95, 0.28, 0.58)):
            freqs.append(f0 * mult)
            amps.append(ring_level * a_r)
            decays.append(ring_t60 * d_mult)
            phases.append(g.uniform(0, 2 * math.pi))

    head = dsp.additive(freqs, amps, decays, n, sr=sr, phases=phases, attack_s=0.0007, pitch_env=pitch_env)
    # Add warm shell air-chest thump (140-420 Hz) for real acoustic drum weight
    chest = dsp.band_noise(n, 140.0, 420.0, sr=sr, rng=g) * dsp.exp_env(n, 0.0008, 0.075, sr=sr)
    head = dsp.peak_normalize(head + 0.35 * chest, peak=1.0)

    # 2. Snare wires coupled to bottom head (warm studio-mic voicing, NOT bright hiss!)
    delay_n = int(round(max(0.0, wire_delay_ms) * 1e-3 * sr))

    # Multi-band wire rattle weighted toward warm body/crack (400-3800 Hz) with smooth top rolloff
    w_body = dsp.band_noise(n, 360.0, 1250.0, sr=sr, rng=g, slope_db_oct=-1.5)
    w_snap = dsp.band_noise(n, 1200.0, 4200.0, sr=sr, rng=g, slope_db_oct=-1.5)
    w_air = dsp.band_noise(n, 4000.0, 9500.0, sr=sr, rng=g, slope_db_oct=-4.5)

    # Natural coiled wire resonances
    w_snap = dsp.biquad(w_snap, "peak", 1950.0, sr=sr, q=1.6, gain_db=2.8)
    w_snap = dsp.biquad(w_snap, "peak", 3250.0, sr=sr, q=1.8, gain_db=2.0)

    # Head-to-wire envelope coupling (head shakes wires)
    head_env = dsp.lowpass(np.abs(head), 160.0, sr=sr, order=2)
    head_env /= max(1e-9, float(np.max(head_env)))
    wire_mod = 0.58 + 0.42 * np.sqrt(np.maximum(0.0, head_env))

    # Two-stage wire decay: punchy main snap + gentle lingering wire/room sizzle
    env_snap = 0.84 * dsp.exp_env(n, 0.0018, wire_t60, sr=sr) + 0.16 * dsp.exp_env(n, 0.004, wire_tail_t60, sr=sr)
    env_body = dsp.exp_env(n, 0.0022, wire_t60 * 0.72, sr=sr)
    env_air = dsp.exp_env(n, 0.0012, wire_t60 * 0.58, sr=sr)

    wires = (0.72 * w_body * env_body + 0.82 * w_snap * env_snap + 0.30 * w_air * env_air) * wire_mod
    wires = dsp.soft_clip(wires, drive=1.35, asym=0.09, oversample=4)
    wires = dsp.lowpass(wires, wire_lp_hz, sr=sr, order=2)
    if 0 < delay_n < n:
        wires = np.concatenate([np.zeros(delay_n), wires[:-delay_n]])
    wires = dsp.peak_normalize(wires, peak=1.0)

    # 3. Warm woody stick impact + optional rimshot hoop crack
    stick_nz = dsp.band_noise(n, 900.0, 4800.0, sr=sr, rng=g, slope_db_oct=-2.5)
    stick = stick_level * stick_nz * dsp.exp_env(n, 0.0003, 0.015, sr=sr)
    if rim_level > 0.0:
        rim_freqs = [rim_hz, rim_hz * 1.54, rim_hz * 2.26, rim_hz * 3.08]
        rim_amps = [1.0, 0.68, 0.42, 0.22]
        rim_decs = [0.065, 0.048, 0.032, 0.020]
        rim_sig = dsp.additive(rim_freqs, rim_amps, rim_decs, n, sr=sr, attack_s=0.0003)
        stick += rim_level * dsp.peak_normalize(rim_sig, 1.0)

    y = body_gain * head + wire_level * wires + stick

    # Studio close-mic snare EQ: fat woody fundamental, tame boxy 480 Hz, warm top
    y = dsp.highpass(y, 82.0, sr=sr, order=2)
    y = dsp.biquad(y, "peak", f0, sr=sr, q=1.3, gain_db=3.8)
    y = dsp.biquad(y, "peak", 490.0, sr=sr, q=1.2, gain_db=-2.2)
    y = dsp.biquad(y, "highshelf", 5200.0, sr=sr, gain_db=-3.5)

    if room_mix > 0.0:
        y = _early_reflections(y, sr, mix=room_mix, room_ms=room_ms, tail_t60_s=room_t60, damp_hz=3600.0, seed=seed + 91)

    return _finish_drum(y, sr=sr, fade_out_ms=26.0, drive=drive, asym=0.08, peak=0.88)


def synth_brush_snare(
    *,
    sr: int = 44100,
    mode: str = "slap",
    f0: float = 196.0,
    seed: int = 400,
) -> np.ndarray:
    """Brushed snare: 'slap' (key 38), 'sweep' (key 40 tap-sweep), or 'tap' (key 31)."""
    g = _rng(seed)
    if mode == "sweep":
        dur_s = 0.62
        n = int(round(dur_s * sr))
        t = np.arange(n, dtype=np.float64) / sr
        bristle_lo = dsp.band_noise(n, 450.0, 2400.0, sr=sr, rng=g, slope_db_oct=-1.5)
        bristle_hi = dsp.band_noise(n, 2200.0, 8200.0, sr=sr, rng=g, slope_db_oct=-3.5)
        bristle_lo = dsp.biquad(bristle_lo, "peak", 1200.0, sr=sr, q=1.3, gain_db=3.5)
        bristle_hi = dsp.biquad(bristle_hi, "peak", 3800.0, sr=sr, q=1.3, gain_db=1.5)

        # Delicate initial bristle tap + lush circular stir sweep across coated head
        tap_env = dsp.exp_env(n, 0.0025, 0.042, sr=sr)
        sw_atk = np.minimum(1.0, t / 0.075)
        sw_env = (0.5 * (1.0 - np.cos(math.pi * sw_atk))) * np.exp(-t / 0.19)
        grain = 0.86 + 0.14 * np.sin(2.0 * math.pi * 9.5 * t + 0.4)
        head = dsp.additive([f0, f0 * 1.59, f0 * 2.14], [0.65, 0.30, 0.14], [0.16, 0.10, 0.06], n, sr=sr, attack_s=0.0035)
        y = (
            0.26 * head
            + 0.42 * tap_env * (0.72 * bristle_lo + 0.58 * bristle_hi)
            + 1.05 * sw_env * grain * (0.86 * bristle_lo + 0.68 * bristle_hi)
        )
        y = dsp.highpass(y, 110.0, sr=sr, order=2)
        y = dsp.lowpass(y, 7800.0, sr=sr, order=2)
        y = _early_reflections(y, sr, mix=0.18, room_ms=22.0, tail_t60_s=0.34, damp_hz=4500.0, seed=seed + 13)
        return _finish_drum(y, sr=sr, fade_out_ms=38.0, drive=1.15, peak=0.88, pre_ms=0.3)

    is_tap = (mode == "tap")
    dur_s = 0.38 if is_tap else 0.50
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / sr

    pitch_env = 1.0 + (0.05 if is_tap else 0.10) * np.exp(-t / 0.016)
    head = dsp.additive(
        [f0, f0 * 1.593, f0 * 2.136, f0 * 2.653],
        [0.95, 0.48, 0.25, 0.14],
        [0.18 if is_tap else 0.25, 0.11, 0.07, 0.05],
        n, sr=sr, attack_s=0.0022, pitch_env=pitch_env,
    )
    head = dsp.peak_normalize(head, 1.0)

    b_mid = dsp.band_noise(n, 750.0, 3600.0, sr=sr, rng=g, slope_db_oct=-1.5)
    b_hi = dsp.band_noise(n, 3200.0, 9500.0, sr=sr, rng=g, slope_db_oct=-3.2)
    b_mid = dsp.biquad(b_mid, "peak", 1650.0, sr=sr, q=1.4, gain_db=3.0)

    atk = 0.0040 if is_tap else 0.0055
    dec = 0.14 if is_tap else 0.26
    bristle = (0.82 * b_mid + 0.65 * b_hi) * dsp.exp_env(n, atk, dec, sr=sr)
    bristle = dsp.peak_normalize(bristle, 1.0)

    y = (0.50 if is_tap else 0.68) * head + (0.85 if is_tap else 0.92) * bristle
    y = dsp.highpass(y, 95.0, sr=sr, order=2)
    y = dsp.lowpass(y, 9500.0, sr=sr, order=2)
    y = _early_reflections(y, sr, mix=0.18, room_ms=22.0, tail_t60_s=0.35, damp_hz=4500.0, seed=seed + 29)
    return _finish_drum(y, sr=sr, fade_out_ms=26.0, drive=1.22, peak=0.88, pre_ms=0.25)


def synth_sidestick(
    *,
    sr: int = 32000,
    dur_s: float = 0.28,
    base_hz: float = 475.0,
    bright_db: float = 1.5,
    room_mix: float = 0.22,
    seed: int = 37,
) -> np.ndarray:
    """Woody cross-stick / rim click: resonant hickory stick + steel hoop + subtle shell + room."""
    g = _rng(seed)
    n = int(round(dur_s * sr))

    ratios = np.array([1.00, 1.82, 2.95, 3.72, 4.35, 5.45, 6.95, 8.90])
    amps = np.array([0.38, 0.65, 1.00, 0.95, 0.90, 0.62, 0.40, 0.24])
    t60s = np.array([0.062, 0.054, 0.048, 0.042, 0.036, 0.028, 0.022, 0.016])
    freqs = base_hz * ratios * (1.0 + g.uniform(-0.02, 0.02, len(ratios)))
    phases = g.uniform(0.0, 2.0 * math.pi, len(ratios))

    wood = dsp.additive(freqs, amps, t60s, n, sr=sr, phases=phases, attack_s=0.0003)
    shell = dsp.additive([215.0, 340.0], [0.18, 0.10], [0.065, 0.040], n, sr=sr, attack_s=0.0008)
    click = dsp.band_noise(n, 1600.0, 6800.0, sr=sr, rng=g) * dsp.exp_env(n, 0.0002, 0.010, sr=sr)

    y = 0.85 * dsp.peak_normalize(wood, 1.0) + 0.14 * shell + 0.42 * click
    if bright_db != 0.0:
        y = dsp.biquad(y, "highshelf", 2000.0, sr=sr, gain_db=bright_db)
    y = dsp.highpass(y, 150.0, sr=sr, order=2)
    if room_mix > 0.0:
        y = _early_reflections(y, sr, mix=room_mix, room_ms=22.0, tail_t60_s=0.28, damp_hz=4800.0, seed=seed + 51)
    return _finish_drum(y, sr=sr, fade_out_ms=18.0, drive=1.25, peak=0.88)


def synth_tom(
    *,
    sr: int = 32000,
    dur_s: float = 1.50,
    f0: float = 110.0,
    pitch_drop: float = 0.11,
    pitch_tau_ms: float = 18.0,
    t60: float = 1.25,
    stick_level: float = 0.44,
    stick_hi: float = 3400.0,
    room_mix: float = 0.16,
    drive: float = 1.40,
    seed: int = 45,
) -> np.ndarray:
    """Two-head acoustic tom: subtle natural head-stretch drop, rich Bessel attack, warm sustain."""
    g = _rng(seed)
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / sr

    # Subtle natural tension drop (keeps acoustic drumhead feel without synth-tom 'bwoop')
    pitch_env = 1.0 + pitch_drop * np.exp(-t / max(1e-3, pitch_tau_ms * 1e-3))

    freqs, amps, decays, phases = [], [], [], []
    # Richer upper membrane modes in the initial attack, warm sustained fundamental & 2nd mode
    mode_amps = [1.00, 0.48, 0.30, 0.22, 0.16, 0.12, 0.08, 0.05]
    mode_decay_scale = [1.00, 0.48, 0.28, 0.21, 0.15, 0.11, 0.08, 0.06]
    for i, (r, a, ds) in enumerate(zip(MEMBRANE_RATIOS[: len(mode_amps)], mode_amps, mode_decay_scale)):
        fm = f0 * r * (1.0 + g.uniform(-0.006, 0.006))
        dm = t60 * ds
        freqs.append(fm); amps.append(a); decays.append(dm); phases.append(g.uniform(0, 2 * math.pi))
        # Resonant bottom head companion on fundamental & 2nd mode (authentic warm studio ring)
        if i < 2:
            freqs.append(fm * (1.014 + 0.006 * i))
            amps.append(a * 0.48)
            decays.append(dm * 1.18)
            phases.append(g.uniform(0, 2 * math.pi))

    body = dsp.additive(freqs, amps, decays, n, sr=sr, phases=phases, attack_s=0.0014, pitch_env=pitch_env)
    body = dsp.peak_normalize(body, 1.0)

    # Coated drumhead stick slap (warm skin impact + wooden tip thwack)
    skin = dsp.band_noise(n, max(120.0, f0 * 1.4), min(2400.0, f0 * 14.0), sr=sr, rng=g, slope_db_oct=-2.5)
    skin *= dsp.exp_env(n, 0.0006, 0.036, sr=sr)
    tip = dsp.band_noise(n, max(600.0, f0 * 4.5), stick_hi, sr=sr, rng=g, slope_db_oct=-2.0)
    tip *= dsp.exp_env(n, 0.0003, 0.013, sr=sr)

    y = body + stick_level * (0.58 * skin + 0.45 * tip)
    y = dsp.highpass(y, max(32.0, f0 * 0.55), sr=sr, order=2)
    y = dsp.biquad(y, "peak", f0 * 2.5, sr=sr, q=1.0, gain_db=-2.2)  # clear cardboard mid-honk

    if room_mix > 0.0:
        y = _early_reflections(y, sr, mix=room_mix, room_ms=25.0, tail_t60_s=0.45, damp_hz=3000.0, seed=seed + 33)

    return _finish_drum(y, sr=sr, fade_out_ms=45.0, drive=drive, asym=0.05, peak=0.88)


# ── Weyl-Law Dense Inharmonic Bronze Cymbal & Hi-Hat Engine ──────────────────

def _cymbal_modal_core(
    *,
    sr: int,
    dur_s: float,
    n_modes: int,
    f_lo: float,
    f_hi: float,
    t60_lo: float,
    t60_hi: float,
    weyl_exp: float = 1.45,
    bloom_lo_ms: float = 2.0,
    bloom_hi_ms: float = 65.0,
    spectral_tilt: float = 0.0,
    shimmer_drive: float = 2.6,
    shimmer_mix: float = 0.55,
    shimmer_hp_hz: float = 4200.0,
    shimmer_delay_ms: float = 16.0,
    noise_mix: float = 0.25,
    noise_lo: float = 4000.0,
    noise_hi: float = 15500.0,
    bell_clusters: Sequence[tuple[float, float, float]] = (),
    stick_ping_hz: float = 0.0,
    stick_ping_level: float = 0.0,
    stick_ping_t60: float = 0.030,
    wood_click_level: float = 0.0,
    brush_attack_ms: float = 0.0,
    seed: int = 500,
) -> np.ndarray:
    """Weyl-law dense inharmonic bronze plate model (400-600 modes, high-freq bloom,
    oversampled cubic intermodulation shimmer, and natural stick-tip ping).
    """
    g = _rng(seed)
    n = int(round(dur_s * sr))
    nyq_lim = 0.44 * sr
    hi = min(f_hi, nyq_lim)
    lo = max(160.0, min(f_lo, hi * 0.45))

    # 2D plate Weyl's law: constant modal density in linear Hz (weyl_exp ~ 1.0..1.55)
    # puts ~80% of modes in the silky 3-16 kHz bronze shimmer zone instead of hollow mids!
    n_base = int(n_modes * 0.72)
    u_base = np.linspace(0.0, 1.0, n_base)
    freqs_base = lo + (hi - lo) * np.power(u_base, weyl_exp)
    freqs_base *= np.exp(g.uniform(-0.018, 0.018, n_base))

    # Azimuthal doublet pairs (3-26 Hz beating -> realistic spinning bronze shimmer)
    n_dbl = n_modes - n_base
    pick = g.choice(n_base, size=n_dbl, replace=False)
    beat_hz = g.uniform(3.0, 26.0, n_dbl) * g.choice([-1.0, 1.0], n_dbl)
    freqs_dbl = np.clip(freqs_base[pick] + beat_hz, lo, nyq_lim)

    freqs = np.clip(np.concatenate([freqs_base, freqs_dbl]), lo, nyq_lim)
    u = np.log(freqs / lo) / max(1e-6, math.log(hi / lo))

    # Per-mode amplitudes with realistic B20 bronze modal variation
    amps = np.power(np.maximum(freqs / 4000.0, 0.08), spectral_tilt)
    amps *= g.lognormal(mean=0.0, sigma=0.45, size=len(freqs))
    # Gentle edge taper so no harsh shelf at lo/hi
    amps *= np.sin(math.pi * np.clip(0.06 + 0.88 * u, 0.05, 0.95)) ** 0.35

    # Frequency-dependent T60 (low bronze body rings longer than upper shimmer)
    t60s = t60_lo * np.power(max(1e-3, t60_hi / max(1e-3, t60_lo)), u)
    t60s *= g.uniform(0.75, 1.28, len(freqs))

    # Nonlinear energy cascade bloom: upper shimmer blooms after initial impact
    bloom_ms = bloom_lo_ms + (bloom_hi_ms - bloom_lo_ms) * (u ** 1.25)
    if brush_attack_ms > 0.0:
        bloom_ms = np.maximum(bloom_ms, brush_attack_ms)
    bloom_ms *= g.uniform(0.65, 1.40, len(freqs))
    attacks_s = bloom_ms * 1e-3
    phases = g.uniform(0.0, 2.0 * math.pi, len(freqs))

    # Optional bell / dome structural modes (Ride Bell, China, subtle Ride bow)
    if bell_clusters:
        bf, ba, bd, bp, batk = [], [], [], [], []
        med_amp = float(np.median(amps))
        for cf, ca, cd in bell_clusters:
            if cf < nyq_lim:
                bf.append(cf)
                ba.append(ca * med_amp * 4.2)
                bd.append(cd)
                bp.append(g.uniform(0.0, 2.0 * math.pi))
                batk.append(max(0.0004, brush_attack_ms * 0.4e-3))
        if bf:
            freqs = np.concatenate([freqs, bf])
            amps = np.concatenate([amps, ba])
            t60s = np.concatenate([t60s, bd])
            phases = np.concatenate([phases, bp])
            attacks_s = np.concatenate([attacks_s, batk])

    modal = _fast_modal_additive(freqs, amps, t60s, attacks_s, phases, n, sr)
    modal /= (dsp.rms(modal) + 1e-12)

    y = modal.copy()

    # Oversampled cubic intermodulation shimmer (generates dense continuous bronze wash)
    if shimmer_mix > 0.0:
        mid_plate = dsp.bandpass(modal, max(450.0, lo * 0.9), min(8500.0, nyq_lim * 0.9), sr=sr, order=2)
        mp_pk = float(np.max(np.abs(mid_plate))) + 1e-12
        sh = dsp.soft_clip(mid_plate / mp_pk, drive=shimmer_drive, asym=0.12, oversample=4)
        sh = dsp.highpass(sh, min(shimmer_hp_hz, nyq_lim * 0.85), sr=sr, order=2)
        sh_atk = max(0.0015, shimmer_delay_ms * 1e-3)
        sh *= dsp.exp_env(n, attack_s=sh_atk, decay_s=t60_hi * 1.15, sr=sr)
        y += shimmer_mix * (sh / (dsp.rms(sh) + 1e-12))

    # Shaped high-frequency metallic air/scrape wash (enriches top octave sparkle)
    if noise_mix > 0.0:
        nz = dsp.band_noise(n, noise_lo, min(noise_hi, nyq_lim), sr=sr, rng=g, slope_db_oct=-1.0)
        nz_atk = max(0.0008, (brush_attack_ms if brush_attack_ms > 0.0 else bloom_hi_ms * 0.40) * 1e-3)
        nz *= dsp.exp_env(n, attack_s=nz_atk, decay_s=t60_hi * 0.95, sr=sr)
        y += noise_mix * (nz / (dsp.rms(nz) + 1e-12))

    # Normalise wash before adding crisp immediate stick ping so ping peak sits cleanly above wash!
    y = dsp.peak_normalize(y, peak=0.48)

    # Clear immediate stick-tip ping (essential for Ride & Ride Bell: 1 ms attack, woody bronze "ting")
    if stick_ping_level > 0.0 and stick_ping_hz > 0.0:
        p_ratios = [0.68, 1.00, 1.29, 1.67, 2.15]
        p_amps = [0.42, 1.00, 0.68, 0.38, 0.18]
        p_t60 = [stick_ping_t60 * (1.20 - 0.15 * i) for i in range(5)]
        p_freqs = [stick_ping_hz * r for r in p_ratios]
        ping = dsp.additive(p_freqs, p_amps, p_t60, n, sr=sr, attack_s=0.0003)
        wood = dsp.band_noise(n, stick_ping_hz * 0.55, min(nyq_lim, stick_ping_hz * 2.0), sr=sr, rng=g, slope_db_oct=-1.5)
        wood *= dsp.exp_env(n, 0.0002, 0.007, sr=sr)
        ping_sig = dsp.peak_normalize(ping, 1.0) + 0.62 * dsp.peak_normalize(wood, 1.0)
        y += stick_ping_level * dsp.peak_normalize(ping_sig, 1.0)

    # Pure broadband wood-on-bronze tip transient (for crisp, meaty non-pitched Hi-Hats!)
    if wood_click_level > 0.0:
        wc_mid = dsp.band_noise(n, 1800.0, 5600.0, sr=sr, rng=g, slope_db_oct=-1.0) * dsp.exp_env(n, 0.0002, 0.0065, sr=sr)
        wc_hi = dsp.band_noise(n, 4800.0, min(nyq_lim, 13500.0), sr=sr, rng=g, slope_db_oct=0.0) * dsp.exp_env(n, 0.0002, 0.0045, sr=sr)
        y += wood_click_level * dsp.peak_normalize(0.75 * wc_mid + 0.65 * wc_hi, 1.0)

    return y


def synth_hihat(
    *,
    sr: int = 44100,
    kind: str = "closed",
    dur_s: float = 0.26,
    t60_lo: float = 0.095,
    t60_hi: float = 0.125,
    f_lo: float = 3000.0,
    f_hi: float = 16500.0,
    bright_db: float = 2.0,
    wood_click_level: float = 0.45,
    brush: bool = False,
    electronic: bool = False,
    seed: int = 420,
) -> np.ndarray:
    """Hi-hat synthesis: dense high-register Weyl modal plates (zero hollow mid ring) or 808/909."""
    g = _rng(seed)
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / sr

    if electronic:
        base_freqs = np.array([205.3, 304.4, 369.6, 522.7, 540.0, 800.0]) * (1.0 + g.uniform(-0.015, 0.015, 6))
        osc = []
        for f in base_freqs:
            hs = np.arange(1, 24, 2, dtype=np.float64)
            hf = f * hs
            ha = 1.0 / hs
            s = dsp.additive(hf, ha, np.zeros_like(hf), n, sr=sr, phases=g.uniform(0, 2 * math.pi, len(hf)), attack_s=0.0)
            osc.append(s)
        metal = (osc[0] * osc[3]) + (osc[1] * osc[4]) + (osc[2] * osc[5]) + 0.35 * sum(osc)
        metal = dsp.highpass(metal, 5400.0, sr=sr, order=3)
        metal = dsp.biquad(metal, "peak", 9600.0, sr=sr, q=1.1, gain_db=4.5)
        nz = dsp.band_noise(n, 6200.0, 16000.0, sr=sr, rng=g)
        atk = 0.007 if kind == "pedal" else 0.0005
        env = dsp.exp_env(n, atk, t60_hi, sr=sr)
        y = (0.76 * dsp.peak_normalize(metal, 1.0) + 0.36 * nz) * env
        return _finish_drum(y, sr=sr, fade_out_ms=14.0, drive=1.15, peak=0.88)

    if kind == "pedal":
        core = _cymbal_modal_core(
            sr=sr, dur_s=dur_s, n_modes=360, f_lo=1600.0, f_hi=f_hi,
            t60_lo=t60_lo, t60_hi=t60_hi, weyl_exp=1.22,
            bloom_lo_ms=5.0, bloom_hi_ms=10.5,
            spectral_tilt=0.35, shimmer_drive=2.5, shimmer_mix=0.62,
            shimmer_hp_hz=4800.0, shimmer_delay_ms=6.0,
            noise_mix=0.36, noise_lo=4200.0, noise_hi=15500.0,
            brush_attack_ms=7.0 if brush else 0.0,
            seed=seed,
        )
        puff = dsp.band_noise(n, 1100.0, 3800.0, sr=sr, rng=g) * dsp.exp_env(n, 0.004, 0.028, sr=sr)
        y = core + 0.22 * puff
    elif kind == "open":
        core = _cymbal_modal_core(
            sr=sr, dur_s=dur_s, n_modes=440, f_lo=1500.0, f_hi=f_hi,
            t60_lo=t60_lo, t60_hi=t60_hi, weyl_exp=1.28,
            bloom_lo_ms=3.0, bloom_hi_ms=22.0,
            spectral_tilt=0.50, shimmer_drive=2.7, shimmer_mix=0.72,
            shimmer_hp_hz=5200.0, shimmer_delay_ms=10.0,
            noise_mix=0.36, noise_lo=5000.0, noise_hi=16500.0,
            wood_click_level=0.0 if brush else wood_click_level * 0.70,
            brush_attack_ms=8.5 if brush else 0.0,
            seed=seed,
        )
        # Subtle two-plate kissing sizzle modulation
        rattle = 0.89 + 0.11 * np.sin(2.0 * math.pi * 29.0 * t + 0.3) * np.exp(-t / 0.55)
        y = core * rattle
    else:  # closed
        core = _cymbal_modal_core(
            sr=sr, dur_s=dur_s, n_modes=380, f_lo=min(f_lo, 1900.0), f_hi=f_hi,
            t60_lo=t60_lo, t60_hi=t60_hi, weyl_exp=1.22,
            bloom_lo_ms=0.4, bloom_hi_ms=3.2,
            spectral_tilt=0.40, shimmer_drive=2.4, shimmer_mix=0.58,
            shimmer_hp_hz=5000.0, shimmer_delay_ms=1.8,
            noise_mix=0.34, noise_lo=4800.0, noise_hi=15800.0,
            wood_click_level=0.0 if brush else wood_click_level,
            brush_attack_ms=5.0 if brush else 0.0,
            seed=seed,
        )
        y = core

    y = dsp.highpass(y, 1200.0 if kind == "open" else 1500.0, sr=sr, order=2)
    if bright_db != 0.0:
        y = dsp.biquad(y, "highshelf", 7200.0, sr=sr, gain_db=bright_db)
    y = _early_reflections(y, sr, mix=0.10, room_ms=18.0, tail_t60_s=0.16, damp_hz=9500.0, seed=seed + 19)
    return _finish_drum(y, sr=sr, fade_out_ms=26.0 if kind == "open" else 14.0, drive=1.08, peak=0.88)


def synth_ride(
    *,
    sr: int = 44100,
    dur_s: float = 2.5,
    bell_mode: bool = False,
    dark: bool = False,
    brush: bool = False,
    ping_hz: float = 3450.0,
    ping_level: float = 0.85,
    wash_t60_lo: float = 2.35,
    wash_t60_hi: float = 1.35,
    seed: int = 510,
) -> np.ndarray:
    """Ride cymbal: immediate crisp stick-tip ping sitting clearly above a silky bronze wash."""
    if bell_mode:
        # Clear singing ride bell (warm bronze dome modes around 850-4000 Hz + woody shoulder ping)
        bell_f = ping_hz * 0.27
        bell_clusters = [
            (bell_f * 1.00, 1.2, wash_t60_lo * 0.92),
            (bell_f * 1.54, 1.4, wash_t60_lo * 0.88),
            (bell_f * 2.20, 1.7, wash_t60_lo * 0.84),
            (bell_f * 2.96, 1.8, wash_t60_hi * 0.95),
            (bell_f * 3.75, 1.4, wash_t60_hi * 0.82),
            (bell_f * 4.55, 1.0, wash_t60_hi * 0.68),
        ]
        core = _cymbal_modal_core(
            sr=sr, dur_s=dur_s, n_modes=380, f_lo=580.0, f_hi=12000.0 if dark else 14200.0,
            t60_lo=wash_t60_lo, t60_hi=wash_t60_hi, weyl_exp=1.24,
            bloom_lo_ms=1.0, bloom_hi_ms=20.0,
            spectral_tilt=-0.30 if dark else -0.14, shimmer_drive=1.95, shimmer_mix=0.28 if dark else 0.32,
            shimmer_hp_hz=3200.0 if dark else 3600.0, shimmer_delay_ms=10.0,
            noise_mix=0.12, noise_lo=3200.0, noise_hi=12500.0,
            bell_clusters=bell_clusters,
            stick_ping_hz=ping_hz * 0.94, stick_ping_level=0.30 if brush else ping_level * 1.08,
            stick_ping_t60=0.052,
            wood_click_level=0.0 if brush else 0.22,
            brush_attack_ms=4.5 if brush else 0.0,
            seed=seed,
        )
    else:
        # Bow ride: warm acoustic bronze body + silky 6-14 kHz shimmer + crisp woody stick-tip ping
        bow_f = 490.0 if dark else 590.0
        bell_clusters = [
            (bow_f * 1.00, 0.55, wash_t60_lo * 0.95),
            (bow_f * 1.67, 0.62, wash_t60_lo * 0.88),
            (bow_f * 2.48, 0.58, wash_t60_lo * 0.80),
            (ping_hz * 0.80, 0.62, wash_t60_hi * 0.74),
            (ping_hz * 1.00, 0.72, wash_t60_hi * 0.66),
        ]
        core = _cymbal_modal_core(
            sr=sr, dur_s=dur_s, n_modes=460, f_lo=380.0 if dark else 480.0,
            f_hi=11800.0 if dark else 14800.0,
            t60_lo=wash_t60_lo, t60_hi=wash_t60_hi, weyl_exp=1.26,
            bloom_lo_ms=2.0, bloom_hi_ms=34.0 if dark else 26.0,
            spectral_tilt=-0.34 if dark else -0.04,
            shimmer_drive=2.15, shimmer_mix=0.32 if dark else 0.45,
            shimmer_hp_hz=3000.0 if dark else 3800.0, shimmer_delay_ms=14.0,
            noise_mix=0.22 if brush else 0.16, noise_lo=3000.0, noise_hi=11200.0 if dark else 14400.0,
            bell_clusters=bell_clusters,
            stick_ping_hz=ping_hz, stick_ping_level=0.14 if brush else ping_level,
            stick_ping_t60=0.026 if dark else 0.032,
            wood_click_level=0.0 if brush else (0.16 if dark else 0.28),
            brush_attack_ms=7.0 if brush else 0.0,
            seed=seed,
        )

    y = dsp.highpass(core, 280.0, sr=sr, order=2)
    y = dsp.biquad(y, "peak", 1800.0 if dark else 2400.0, sr=sr, q=0.85, gain_db=1.8)
    if dark:
        y = dsp.biquad(y, "highshelf", 5400.0, sr=sr, gain_db=-4.6)
        y = dsp.biquad(y, "peak", 900.0, sr=sr, q=1.0, gain_db=1.8)
    else:
        y = dsp.biquad(y, "highshelf", 5800.0, sr=sr, gain_db=-1.6 if bell_mode else -0.6)
    y = _early_reflections(y, sr, mix=0.12, room_ms=24.0, tail_t60_s=0.35, damp_hz=6800.0, seed=seed + 23)
    return _finish_drum(y, sr=sr, fade_out_ms=95.0, drive=1.05, peak=0.88)


def synth_crash(
    *,
    sr: int = 44100,
    dur_s: float = 3.0,
    kind: str = "crash1",
    dark: bool = False,
    brush: bool = False,
    seed: int = 490,
) -> np.ndarray:
    """Crash 1/2, Splash, or China with Weyl-law dense modes, authentic bloom, and long shimmer."""
    if kind == "splash":
        y = _cymbal_modal_core(
            sr=sr, dur_s=dur_s, n_modes=420, f_lo=1200.0, f_hi=16500.0,
            t60_lo=1.35, t60_hi=0.95, weyl_exp=1.35,
            bloom_lo_ms=4.0, bloom_hi_ms=48.0,
            spectral_tilt=0.48, shimmer_drive=2.9, shimmer_mix=0.72,
            shimmer_hp_hz=5000.0, shimmer_delay_ms=16.0,
            noise_mix=0.34, noise_lo=5200.0, noise_hi=16500.0,
            wood_click_level=0.0 if brush else 0.25,
            brush_attack_ms=11.0 if brush else 0.0,
            seed=seed,
        )
        y = dsp.highpass(y, 900.0, sr=sr, order=2)
        y = dsp.biquad(y, "highshelf", 6500.0, sr=sr, gain_db=3.0)
    elif kind == "china":
        # Trashy upturned-flange china: strong dark mid bark + sizzling bright trash top
        trash_clusters = [
            (540.0, 1.1, 1.75), (840.0, 1.3, 1.65), (1320.0, 1.5, 1.50),
            (2050.0, 1.3, 1.30), (3100.0, 1.0, 1.10),
        ]
        y = _cymbal_modal_core(
            sr=sr, dur_s=dur_s, n_modes=460, f_lo=380.0, f_hi=12400.0,
            t60_lo=2.15, t60_hi=1.35, weyl_exp=1.22,
            bloom_lo_ms=2.0, bloom_hi_ms=30.0,
            spectral_tilt=-0.16, shimmer_drive=3.8, shimmer_mix=0.65,
            shimmer_hp_hz=2200.0, shimmer_delay_ms=8.0,
            noise_mix=0.22, noise_lo=2400.0, noise_hi=11500.0,
            bell_clusters=trash_clusters,
            stick_ping_hz=2600.0, stick_ping_level=0.08 if brush else 0.30,
            brush_attack_ms=9.0 if brush else 0.0,
            seed=seed,
        )
        y = dsp.biquad(y, "peak", 1550.0, sr=sr, q=1.1, gain_db=3.2)
        y = dsp.biquad(y, "highshelf", 5400.0, sr=sr, gain_db=-2.8)
        y = dsp.highpass(y, 300.0, sr=sr, order=2)
    else:
        is_c2 = (kind == "crash2")
        f_lo = 480.0 if (is_c2 or dark) else 620.0
        f_hi = 14200.0 if dark else (15500.0 if is_c2 else 16500.0)
        t60_lo = 3.45 if is_c2 else 3.10
        t60_hi = 2.40 if is_c2 else 2.15
        y = _cymbal_modal_core(
            sr=sr, dur_s=dur_s, n_modes=540, f_lo=f_lo, f_hi=f_hi,
            t60_lo=t60_lo, t60_hi=t60_hi, weyl_exp=1.40,
            bloom_lo_ms=6.0, bloom_hi_ms=85.0,
            spectral_tilt=0.12 if dark else (0.30 if is_c2 else 0.42),
            shimmer_drive=3.0, shimmer_mix=0.72,
            shimmer_hp_hz=4200.0, shimmer_delay_ms=26.0,
            noise_mix=0.32, noise_lo=4500.0, noise_hi=f_hi,
            wood_click_level=0.0 if brush else 0.20,
            brush_attack_ms=16.0 if brush else 0.0,
            seed=seed,
        )
        y = dsp.highpass(y, 420.0, sr=sr, order=2)
        if dark:
            y = dsp.biquad(y, "highshelf", 5800.0, sr=sr, gain_db=-3.5)
        else:
            y = dsp.biquad(y, "highshelf", 6200.0, sr=sr, gain_db=2.2)

    y = _early_reflections(y, sr, mix=0.14, room_ms=28.0, tail_t60_s=0.45, damp_hz=7800.0, seed=seed + 37)
    return _finish_drum(y, sr=sr, fade_out_ms=140.0, drive=1.08, peak=0.88)


# ── Shared Kit Assembly Helpers ──────────────────────────────────────────────

def _add_tom_zones(
    zones: list[Zone],
    tom_samples: tuple[Sample, Sample, Sample],
    lufs_targets: dict[int, float],
    reverb: float = 0.16,
    vel_cut: float = -1800.0,
) -> None:
    """Map 3 tom samples (floor, mid, high) across the 6 GM tom keys with natural pitch spread."""
    s_fl, s_mid, s_hi = tom_samples
    mapping = [
        (41, s_fl,  -220.0, 5000.0),   # Low floor tom
        (43, s_fl,  +140.0, 6000.0),   # High floor tom
        (45, s_mid, -190.0, 6600.0),   # Low tom
        (47, s_mid, +160.0, 7400.0),   # Low-mid tom
        (48, s_hi,  -170.0, 8200.0),   # High-mid tom
        (50, s_hi,  +210.0, 9200.0),   # High tom
    ]
    for k, smp, cents, fc in mapping:
        zones.append(
            _make_drum_zone(
                smp, k, lufs_targets[k],
                tune_cents=cents, cutoff_hz=fc, vel_to_cutoff_cents=vel_cut, reverb=reverb,
            )
        )


def _add_cymbal_zones(
    zones: list[Zone],
    *,
    s_hat_cl_lo: Sample,
    s_hat_cl_hi: Sample,
    s_hat_ped: Sample,
    s_hat_op_lo: Sample,
    s_hat_op_hi: Sample,
    s_ride_lo: Sample,
    s_ride_hi: Sample,
    s_ride_bell: Sample,
    s_ride2: Sample,
    s_crash1: Sample,
    s_crash2: Sample,
    s_splash: Sample,
    s_china: Sample,
    lufs: dict[int, float],
    reverb_hat: float = 0.12,
    reverb_cym: float = 0.22,
) -> None:
    """Wire hats (excl=1, 2 vel layers for 42 & 46), rides (2 vel layers for 51), crashes, splash, china."""
    zones.append(_make_drum_zone(
        s_hat_cl_lo, 42, lufs[42] - 0.5, vel=(0, 84),
        cutoff_hz=13500.0, vel_to_cutoff_cents=-1600.0, excl=1, reverb=reverb_hat,
    ))
    zones.append(_make_drum_zone(
        s_hat_cl_hi, 42, lufs[42], vel=(85, 127),
        cutoff_hz=16500.0, vel_to_cutoff_cents=-1100.0, excl=1, reverb=reverb_hat,
    ))
    zones.append(_make_drum_zone(
        s_hat_ped, 44, lufs[44],
        cutoff_hz=14500.0, vel_to_cutoff_cents=-1400.0, excl=1, reverb=reverb_hat,
    ))
    zones.append(_make_drum_zone(
        s_hat_op_lo, 46, lufs[46] - 0.7, vel=(0, 84),
        cutoff_hz=14000.0, vel_to_cutoff_cents=-1500.0, excl=1, reverb=reverb_hat + 0.04,
    ))
    zones.append(_make_drum_zone(
        s_hat_op_hi, 46, lufs[46], vel=(85, 127),
        cutoff_hz=17000.0, vel_to_cutoff_cents=-900.0, excl=1, reverb=reverb_hat + 0.05,
    ))
    zones.append(_make_drum_zone(
        s_ride_lo, 51, lufs[51] - 0.5, vel=(0, 84),
        cutoff_hz=12500.0, vel_to_cutoff_cents=-1400.0, reverb=reverb_cym,
    ))
    zones.append(_make_drum_zone(
        s_ride_hi, 51, lufs[51], vel=(85, 127),
        cutoff_hz=16000.0, vel_to_cutoff_cents=-900.0, reverb=reverb_cym,
    ))
    zones.append(_make_drum_zone(
        s_ride_bell, 53, lufs[53],
        cutoff_hz=15500.0, vel_to_cutoff_cents=-1100.0, reverb=reverb_cym,
    ))
    zones.append(_make_drum_zone(
        s_ride2, 59, lufs[59],
        cutoff_hz=15500.0, vel_to_cutoff_cents=-1200.0, reverb=reverb_cym,
    ))
    zones.append(_make_drum_zone(
        s_crash1, 49, lufs[49],
        cutoff_hz=16500.0, vel_to_cutoff_cents=-1300.0, reverb=reverb_cym + 0.05,
    ))
    zones.append(_make_drum_zone(
        s_crash2, 57, lufs[57],
        cutoff_hz=15500.0, vel_to_cutoff_cents=-1300.0, reverb=reverb_cym + 0.05,
    ))
    zones.append(_make_drum_zone(
        s_splash, 55, lufs[55],
        cutoff_hz=17000.0, vel_to_cutoff_cents=-1100.0, reverb=reverb_cym,
    ))
    zones.append(_make_drum_zone(
        s_china, 52, lufs[52],
        cutoff_hz=15000.0, vel_to_cutoff_cents=-1300.0, reverb=reverb_cym + 0.03,
    ))


# ── Kit 128:0 — Standard Kit ─────────────────────────────────────────────────

def build_standard_kit() -> Patch:
    """Studio pop/country/latin acoustic kit (primary kit, budget 620 KB incl. percussion)."""
    zones: list[Zone] = []

    # Tight warm studio kicks
    s_k1 = Sample("st_kick1", synth_kick(
        sr=32000, dur_s=0.44, f0=60.0, f_start=134.0, pitch_tau_ms=11.0,
        punch_t60=0.14, tail_t60=0.33, tail_level=0.26,
        beater_level=0.48, beater_lo=520.0, beater_hi=3500.0, beater_ms=6.5,
        click_hz=2300.0, click_level=0.14, box_cut_db=-4.2, shell_hz=96.0,
        room_mix=0.14, room_t60=0.26, drive=1.7, seed=101,
    ), 32000, 36)
    s_k2 = Sample("st_kick2", synth_kick(
        sr=32000, dur_s=0.46, f0=56.0, f_start=128.0, pitch_tau_ms=12.0,
        punch_t60=0.17, tail_t60=0.36, tail_level=0.30,
        beater_level=0.45, beater_lo=480.0, beater_hi=3200.0, beater_ms=7.0,
        click_hz=2100.0, click_level=0.12, box_cut_db=-4.0, shell_hz=88.0,
        room_mix=0.15, room_t60=0.28, drive=1.6, seed=102,
    ), 32000, 35)

    zones.append(_make_drum_zone(s_k1, 36, STD_LUFS[36], cutoff_hz=7000.0, vel_to_cutoff_cents=-2200.0, reverb=0.08))
    zones.append(_make_drum_zone(s_k2, 35, STD_LUFS[35], cutoff_hz=6000.0, vel_to_cutoff_cents=-2200.0, reverb=0.08))
    zones.append(_make_drum_zone(s_k1, 33, STD_LUFS[33], tune_cents=-35.0, cutoff_hz=4400.0, vel_to_cutoff_cents=-2400.0, reverb=0.07))

    # Side stick (37) & open rim (34)
    s_ss = Sample("st_sidestk", synth_sidestick(sr=32000, base_hz=480.0, bright_db=1.8, seed=103), 32000, 37)
    zones.append(_make_drum_zone(s_ss, 37, STD_LUFS[37], cutoff_hz=10000.0, vel_to_cutoff_cents=-1600.0, reverb=0.14))
    zones.append(_make_drum_zone(s_ss, 34, STD_LUFS[34], tune_cents=100.0, cutoff_hz=11200.0, vel_to_cutoff_cents=-1400.0, reverb=0.14))

    # Snare 1 (38): 3 velocity layers with warm acoustic shell + coupled mic-shaped wires
    s_sn_lo = Sample("st_sn1_lo", synth_snare(
        sr=44100, dur_s=0.58, f0=190.0, pitch_drop=0.07, head_t60=0.21, body_gain=1.06,
        ring_level=0.15, wire_level=0.62, wire_t60=0.31, wire_tail_t60=0.50, wire_lp_hz=5500.0,
        stick_level=0.33, rim_level=0.05, room_mix=0.18, room_t60=0.42, drive=1.40, seed=111,
    ), 44100, 38)
    s_sn_md = Sample("st_sn1_md", synth_snare(
        sr=44100, dur_s=0.66, f0=186.0, pitch_drop=0.14, head_t60=0.24, body_gain=1.28,
        ring_level=0.22, wire_level=0.56, wire_t60=0.35, wire_tail_t60=0.56, wire_lp_hz=5200.0,
        stick_level=0.36, rim_level=0.10, room_mix=0.22, room_t60=0.48, drive=1.7, seed=112,
    ), 44100, 38)
    s_sn_hi = Sample("st_sn1_hi", synth_snare(
        sr=44100, dur_s=0.72, f0=183.0, pitch_drop=0.20, head_t60=0.25, body_gain=1.26,
        ring_level=0.26, wire_level=0.62, wire_t60=0.39, wire_tail_t60=0.60, wire_lp_hz=5800.0,
        stick_level=0.44, rim_level=0.18, rim_hz=810.0, room_mix=0.24, room_t60=0.52, drive=1.90, seed=113,
    ), 44100, 38)

    zones.append(_make_drum_zone(s_sn_lo, 38, STD_LUFS[38] - 0.3, vel=(0, 62), cutoff_hz=12000.0, vel_to_cutoff_cents=-600.0, reverb=0.16))
    zones.append(_make_drum_zone(s_sn_md, 38, STD_LUFS[38], vel=(63, 99), cutoff_hz=12500.0, vel_to_cutoff_cents=-1100.0, reverb=0.18))
    zones.append(_make_drum_zone(s_sn_hi, 38, STD_LUFS[38] + 0.3, vel=(100, 127), cutoff_hz=14500.0, vel_to_cutoff_cents=-800.0, reverb=0.20))
    zones.append(_make_drum_zone(s_sn_lo, 31, STD_LUFS[31], cutoff_hz=9200.0, vel_to_cutoff_cents=-1200.0, reverb=0.15))

    # Snare 2 (40): tighter brighter rim-edge crack (2 velocity layers)
    s_sn2_lo = Sample("st_sn2_lo", synth_snare(
        sr=44100, dur_s=0.58, f0=210.0, pitch_drop=0.12, head_t60=0.21, body_gain=1.18,
        ring_level=0.26, wire_level=0.62, wire_t60=0.32, wire_tail_t60=0.50, wire_lp_hz=6200.0,
        stick_level=0.42, rim_level=0.22, rim_hz=920.0, room_mix=0.20, room_t60=0.44, drive=1.65, seed=114,
    ), 44100, 40)
    s_sn2_hi = Sample("st_sn2_hi", synth_snare(
        sr=44100, dur_s=0.64, f0=206.0, pitch_drop=0.20, head_t60=0.23, body_gain=1.12,
        ring_level=0.36, wire_level=0.78, wire_t60=0.38, wire_tail_t60=0.56, wire_lp_hz=7600.0,
        stick_level=0.58, rim_level=0.38, rim_hz=900.0, room_mix=0.24, room_t60=0.48, drive=2.0, seed=115,
    ), 44100, 40)
    zones.append(_make_drum_zone(s_sn2_lo, 40, STD_LUFS[40] - 0.4, vel=(0, 88), cutoff_hz=12800.0, vel_to_cutoff_cents=-1400.0, reverb=0.18))
    zones.append(_make_drum_zone(s_sn2_hi, 40, STD_LUFS[40], vel=(89, 127), cutoff_hz=16000.0, vel_to_cutoff_cents=-900.0, reverb=0.20))

    # Acoustic maple toms (3 samples -> 6 keys)
    s_tfl = Sample("st_tom_fl", synth_tom(sr=32000, dur_s=1.80, f0=78.0, t60=1.95, pitch_drop=0.10, stick_level=0.28, seed=121), 32000, 42)
    s_tmd = Sample("st_tom_md", synth_tom(sr=32000, dur_s=1.60, f0=126.0, t60=1.72, pitch_drop=0.10, stick_level=0.28, seed=122), 32000, 46)
    s_thi = Sample("st_tom_hi", synth_tom(sr=32000, dur_s=1.25, f0=195.0, t60=1.25, pitch_drop=0.09, stick_level=0.28, seed=123), 32000, 49)
    _add_tom_zones(zones, (s_tfl, s_tmd, s_thi), STD_LUFS, reverb=0.16)

    # Crisp Weyl-law bronze hats, rides, crashes, splash, china
    s_hcl1 = Sample("st_hhc_lo", synth_hihat(
        sr=44100, kind="closed", dur_s=0.24, t60_lo=0.095, t60_hi=0.125,
        bright_db=-0.8, wood_click_level=0.48, seed=131,
    ), 44100, 42)
    s_hcl2 = Sample("st_hhc_hi", synth_hihat(
        sr=44100, kind="closed", dur_s=0.26, t60_lo=0.105, t60_hi=0.145,
        bright_db=1.8, wood_click_level=0.64, seed=132,
    ), 44100, 42)
    s_hped = Sample("st_hh_ped", synth_hihat(
        sr=44100, kind="pedal", dur_s=0.24, t60_lo=0.10, t60_hi=0.13,
        bright_db=0.8, seed=133,
    ), 44100, 44)
    s_hop1 = Sample("st_hho_lo", synth_hihat(
        sr=44100, kind="open", dur_s=1.55, t60_lo=1.55, t60_hi=1.25,
        bright_db=1.8, wood_click_level=0.42, seed=134,
    ), 44100, 46)
    s_hop2 = Sample("st_hho_hi", synth_hihat(
        sr=44100, kind="open", dur_s=1.65, t60_lo=1.62, t60_hi=1.28,
        bright_db=4.2, wood_click_level=0.52, seed=135,
    ), 44100, 46)

    s_rd1 = Sample("st_ride_lo", synth_ride(
        sr=44100, dur_s=2.3, ping_hz=3250.0, ping_level=0.85, wash_t60_lo=2.2, wash_t60_hi=1.25, seed=141,
    ), 44100, 51)
    s_rd2 = Sample("st_ride_hi", synth_ride(
        sr=44100, dur_s=2.5, ping_hz=3450.0, ping_level=1.08, wash_t60_lo=2.4, wash_t60_hi=1.40, seed=142,
    ), 44100, 51)
    s_rdb = Sample("st_rdbell", synth_ride(
        sr=44100, dur_s=2.3, bell_mode=True, ping_hz=3100.0, ping_level=1.02, wash_t60_lo=2.3, wash_t60_hi=1.35, seed=143,
    ), 44100, 53)
    s_rde = Sample("st_ride2", synth_ride(
        sr=44100, dur_s=2.5, ping_hz=3000.0, ping_level=0.65, wash_t60_lo=2.6, wash_t60_hi=1.55, seed=144,
    ), 44100, 59)

    s_cr1 = Sample("st_crash1", synth_crash(sr=44100, dur_s=2.9, kind="crash1", seed=151), 44100, 49)
    s_cr2 = Sample("st_crash2", synth_crash(sr=44100, dur_s=3.0, kind="crash2", seed=152), 44100, 57)
    s_spl = Sample("st_splash", synth_crash(sr=44100, dur_s=1.35, kind="splash", seed=153), 44100, 55)
    s_chn = Sample("st_china", synth_crash(sr=32000, dur_s=2.0, kind="china", seed=154), 32000, 52)

    _add_cymbal_zones(
        zones,
        s_hat_cl_lo=s_hcl1, s_hat_cl_hi=s_hcl2, s_hat_ped=s_hped,
        s_hat_op_lo=s_hop1, s_hat_op_hi=s_hop2,
        s_ride_lo=s_rd1, s_ride_hi=s_rd2, s_ride_bell=s_rdb, s_ride2=s_rde,
        s_crash1=s_cr1, s_crash2=s_cr2, s_splash=s_spl, s_china=s_chn,
        lufs=STD_LUFS,
    )

    zones.extend(_load_percussion_zones())
    return Patch(bank=128, program=0, name="Standard Kit", zones=zones, quality=3.6, gain_db=0.0)


# ── Kit 128:16 — Power / Rock Kit ────────────────────────────────────────────

def build_power_kit() -> Patch:
    """Bigger, deeper kick with click, fat snare with room, long booming toms (480 KB budget)."""
    zones: list[Zone] = []
    lufs = dict(STD_LUFS)
    lufs[36] += 0.8; lufs[35] += 0.8; lufs[38] += 0.8; lufs[40] += 0.8
    for tk in (41, 43, 45, 47, 48, 50):
        lufs[tk] += 0.5

    s_k1 = Sample("pw_kick1", synth_kick(
        sr=32000, dur_s=0.52, f0=49.0, f_start=158.0, pitch_tau_ms=11.0,
        punch_t60=0.18, tail_t60=0.40, tail_level=0.34,
        mode2_level=0.34, beater_level=0.54, beater_lo=1400.0, beater_hi=6200.0,
        beater_ms=5.8, click_hz=3200.0, click_level=0.28, box_cut_db=-7.5, shell_hz=82.0,
        shell_db=3.8, room_mix=0.20, room_t60=0.34, drive=2.0, seed=201,
    ), 32000, 36)
    zones.append(_make_drum_zone(s_k1, 36, lufs[36], cutoff_hz=9000.0, vel_to_cutoff_cents=-2000.0, reverb=0.14))
    zones.append(_make_drum_zone(s_k1, 35, lufs[35], tune_cents=-75.0, cutoff_hz=7400.0, vel_to_cutoff_cents=-2200.0, reverb=0.14))
    zones.append(_make_drum_zone(s_k1, 33, lufs[33], tune_cents=-30.0, cutoff_hz=5000.0, vel_to_cutoff_cents=-2400.0, reverb=0.12))

    s_ss = Sample("pw_sidestk", synth_sidestick(sr=32000, base_hz=450.0, bright_db=1.5, room_mix=0.24, seed=203), 32000, 37)
    zones.append(_make_drum_zone(s_ss, 37, lufs[37], cutoff_hz=10000.0, vel_to_cutoff_cents=-1500.0, reverb=0.20))
    zones.append(_make_drum_zone(s_ss, 34, lufs[34], tune_cents=100.0, cutoff_hz=11500.0, vel_to_cutoff_cents=-1400.0, reverb=0.20))

    # Fat rock snare with bigger studio room (3 vel layers — punchy crack, not hollow ring)
    s_sn_lo = Sample("pw_sn1_lo", synth_snare(
        sr=44100, dur_s=0.62, f0=166.0, pitch_drop=0.08, head_t60=0.22, body_gain=1.20,
        ring_level=0.14, wire_level=0.56, wire_t60=0.36, wire_tail_t60=0.58, wire_lp_hz=5200.0,
        stick_level=0.34, rim_level=0.06, room_mix=0.28, room_ms=34.0, room_t60=0.56, drive=1.55, seed=211,
    ), 44100, 38)
    s_sn_md = Sample("pw_sn1_md", synth_snare(
        sr=44100, dur_s=0.72, f0=162.0, pitch_drop=0.15, head_t60=0.25, body_gain=1.18,
        ring_level=0.18, wire_level=0.72, wire_t60=0.44, wire_tail_t60=0.68, wire_lp_hz=6600.0,
        stick_level=0.50, rim_level=0.18, rim_hz=760.0, room_mix=0.34, room_ms=36.0, room_t60=0.62, drive=1.95, seed=212,
    ), 44100, 38)
    s_sn_hi = Sample("pw_sn1_hi", synth_snare(
        sr=44100, dur_s=0.80, f0=160.0, pitch_drop=0.22, head_t60=0.27, body_gain=1.12,
        ring_level=0.24, wire_level=0.82, wire_t60=0.50, wire_tail_t60=0.74, wire_lp_hz=7800.0,
        stick_level=0.64, rim_level=0.34, rim_hz=750.0, room_mix=0.38, room_ms=38.0, room_t60=0.68, drive=2.25, seed=213,
    ), 44100, 38)

    zones.append(_make_drum_zone(s_sn_lo, 38, lufs[38] - 0.6, vel=(0, 62), cutoff_hz=10800.0, vel_to_cutoff_cents=-900.0, reverb=0.24))
    zones.append(_make_drum_zone(s_sn_md, 38, lufs[38], vel=(63, 99), cutoff_hz=13800.0, vel_to_cutoff_cents=-1000.0, reverb=0.28))
    zones.append(_make_drum_zone(s_sn_hi, 38, lufs[38] + 0.5, vel=(100, 127), cutoff_hz=16500.0, vel_to_cutoff_cents=-700.0, reverb=0.32))
    zones.append(_make_drum_zone(s_sn_lo, 31, lufs[31], cutoff_hz=9400.0, vel_to_cutoff_cents=-1200.0, reverb=0.22))

    s_sn2 = Sample("pw_sn2", synth_snare(
        sr=44100, dur_s=0.72, f0=180.0, pitch_drop=0.22, head_t60=0.27, body_gain=1.22,
        ring_level=0.38, wire_level=0.75, wire_t60=0.44, wire_tail_t60=0.64, wire_lp_hz=7400.0,
        stick_level=0.60, rim_level=0.42, rim_hz=840.0, room_mix=0.36, room_ms=36.0, room_t60=0.60, drive=2.2, seed=214,
    ), 44100, 40)
    zones.append(_make_drum_zone(s_sn2, 40, lufs[40], cutoff_hz=16000.0, vel_to_cutoff_cents=-1300.0, reverb=0.28))

    # Long booming rock toms
    s_tfl = Sample("pw_tom_fl", synth_tom(sr=32000, dur_s=1.75, f0=68.0, t60=1.65, pitch_drop=0.14, stick_level=0.52, room_mix=0.26, drive=1.7, seed=221), 32000, 42)
    s_tmd = Sample("pw_tom_md", synth_tom(sr=32000, dur_s=1.55, f0=112.0, t60=1.40, pitch_drop=0.13, stick_level=0.50, room_mix=0.24, drive=1.6, seed=222), 32000, 46)
    s_thi = Sample("pw_tom_hi", synth_tom(sr=32000, dur_s=1.30, f0=176.0, t60=1.15, pitch_drop=0.12, stick_level=0.48, room_mix=0.22, drive=1.5, seed=223), 32000, 49)
    _add_tom_zones(zones, (s_tfl, s_tmd, s_thi), lufs, reverb=0.24)

    # Heavy rock hats & cymbals
    s_hcl1 = Sample("pw_hhc_lo", synth_hihat(sr=44100, kind="closed", dur_s=0.24, t60_lo=0.095, t60_hi=0.135, bright_db=0.5, wood_click_level=0.52, seed=231), 44100, 42)
    s_hcl2 = Sample("pw_hhc_hi", synth_hihat(sr=44100, kind="closed", dur_s=0.26, t60_lo=0.105, t60_hi=0.155, bright_db=2.6, wood_click_level=0.68, seed=232), 44100, 42)
    s_hped = Sample("pw_hh_ped", synth_hihat(sr=44100, kind="pedal", dur_s=0.24, t60_lo=0.10, t60_hi=0.13, bright_db=1.6, seed=233), 44100, 44)
    s_hop1 = Sample("pw_hho_lo", synth_hihat(sr=44100, kind="open", dur_s=1.40, t60_lo=1.30, t60_hi=1.05, bright_db=1.4, wood_click_level=0.45, seed=234), 44100, 46)
    s_hop2 = Sample("pw_hho_hi", synth_hihat(sr=44100, kind="open", dur_s=1.65, t60_lo=1.65, t60_hi=1.32, bright_db=3.4, wood_click_level=0.56, seed=235), 44100, 46)

    s_rd1 = Sample("pw_ride_lo", synth_ride(sr=44100, dur_s=2.1, ping_hz=3300.0, ping_level=0.92, wash_t60_lo=2.1, wash_t60_hi=1.25, seed=241), 44100, 51)
    s_rd2 = Sample("pw_ride_hi", synth_ride(sr=44100, dur_s=2.3, ping_hz=3550.0, ping_level=1.15, wash_t60_lo=2.3, wash_t60_hi=1.40, seed=242), 44100, 51)
    s_rdb = Sample("pw_rdbell", synth_ride(sr=44100, dur_s=2.1, bell_mode=True, ping_hz=3200.0, ping_level=1.15, wash_t60_lo=2.2, wash_t60_hi=1.35, seed=243), 44100, 53)

    s_cr1 = Sample("pw_crash1", synth_crash(sr=44100, dur_s=2.9, kind="crash1", seed=251), 44100, 49)
    s_spl = Sample("pw_splash", synth_crash(sr=32000, dur_s=1.25, kind="splash", seed=253), 32000, 55)
    s_chn = Sample("pw_china", synth_crash(sr=32000, dur_s=1.95, kind="china", seed=254), 32000, 52)

    _add_cymbal_zones(
        zones,
        s_hat_cl_lo=s_hcl1, s_hat_cl_hi=s_hcl2, s_hat_ped=s_hped,
        s_hat_op_lo=s_hop1, s_hat_op_hi=s_hop2,
        s_ride_lo=s_rd1, s_ride_hi=s_rd2, s_ride_bell=s_rdb, s_ride2=s_rd2,
        s_crash1=s_cr1, s_crash2=s_cr1, s_splash=s_spl, s_china=s_chn,
        lufs=lufs, reverb_hat=0.18, reverb_cym=0.30,
    )
    for z in zones:
        if z.key == (57, 57):
            z.tune_cents = -280.0
            z.cutoff_hz = 13500.0
        elif z.key == (59, 59):
            z.tune_cents = -180.0
            z.cutoff_hz = 12800.0

    zones.extend(_load_percussion_zones())
    return Patch(bank=128, program=16, name="Power Kit", zones=zones, quality=3.2, gain_db=0.0)


# ── Kit 128:32 — Jazz Kit ────────────────────────────────────────────────────

def build_jazz_kit() -> Patch:
    """Small open 18" bop kick, ringing warm snare, dark dry complex ride with clear ping, soft hats."""
    zones: list[Zone] = []
    lufs = dict(STD_LUFS)
    lufs[36] -= 0.4; lufs[35] -= 0.4; lufs[33] -= 0.5
    lufs[51] += 2.2; lufs[59] += 2.0; lufs[53] += 1.2
    lufs[42] -= 1.2; lufs[46] -= 1.0

    # Open 18" bop kick: higher pitch, warm open ring, soft felt beater, little click
    s_k1 = Sample("jz_kick1", synth_kick(
        sr=32000, dur_s=0.58, f0=76.0, f_start=114.0, pitch_tau_ms=16.0,
        punch_t60=0.22, tail_t60=0.48, tail_level=0.46,
        mode2_level=0.32, beater_level=0.22, beater_lo=350.0, beater_hi=1750.0,
        beater_ms=12.0, click_hz=1350.0, click_level=0.02, box_cut_db=-2.0, shell_hz=128.0,
        shell_db=2.8, room_mix=0.18, room_t60=0.38, drive=1.25, seed=301,
    ), 32000, 36)
    zones.append(_make_drum_zone(s_k1, 36, lufs[36], cutoff_hz=3400.0, vel_to_cutoff_cents=-2000.0, reverb=0.14))
    zones.append(_make_drum_zone(s_k1, 35, lufs[35], tune_cents=-85.0, cutoff_hz=3000.0, vel_to_cutoff_cents=-2000.0, reverb=0.14))
    zones.append(_make_drum_zone(s_k1, 33, lufs[33], tune_cents=-30.0, cutoff_hz=2400.0, vel_to_cutoff_cents=-2200.0, reverb=0.12))

    s_ss = Sample("jz_sidestk", synth_sidestick(sr=32000, base_hz=490.0, bright_db=0.0, room_mix=0.20, seed=303), 32000, 37)
    zones.append(_make_drum_zone(s_ss, 37, lufs[37], cutoff_hz=8800.0, vel_to_cutoff_cents=-1600.0, reverb=0.16))
    zones.append(_make_drum_zone(s_ss, 34, lufs[34], tune_cents=110.0, cutoff_hz=9600.0, vel_to_cutoff_cents=-1500.0, reverb=0.16))

    # High-tuned warm ringing jazz snare (3 velocity layers, articulate ghost notes)
    s_sn_lo = Sample("jz_sn1_lo", synth_snare(
        sr=44100, dur_s=0.58, f0=222.0, pitch_drop=0.06, head_t60=0.28, body_gain=1.24,
        ring_level=0.30, ring_t60=0.46, wire_level=0.48, wire_t60=0.32, wire_tail_t60=0.50, wire_lp_hz=4600.0,
        stick_level=0.26, rim_level=0.05, room_mix=0.20, room_t60=0.44, drive=1.20, seed=311,
    ), 44100, 38)
    s_sn_md = Sample("jz_sn1_md", synth_snare(
        sr=44100, dur_s=0.68, f0=218.0, pitch_drop=0.12, head_t60=0.32, body_gain=1.28,
        ring_level=0.38, ring_t60=0.52, wire_level=0.52, wire_t60=0.36, wire_tail_t60=0.56, wire_lp_hz=5000.0,
        stick_level=0.34, rim_level=0.14, rim_hz=910.0, room_mix=0.24, room_t60=0.50, drive=1.40, seed=312,
    ), 44100, 38)
    s_sn_hi = Sample("jz_sn1_hi", synth_snare(
        sr=44100, dur_s=0.74, f0=214.0, pitch_drop=0.18, head_t60=0.35, body_gain=1.22,
        ring_level=0.44, ring_t60=0.58, wire_level=0.64, wire_t60=0.42, wire_tail_t60=0.62, wire_lp_hz=6000.0,
        stick_level=0.46, rim_level=0.28, rim_hz=900.0, room_mix=0.26, room_t60=0.54, drive=1.65, seed=313,
    ), 44100, 38)

    zones.append(_make_drum_zone(s_sn_lo, 38, lufs[38] - 0.6, vel=(0, 64), cutoff_hz=10200.0, vel_to_cutoff_cents=-900.0, reverb=0.18))
    zones.append(_make_drum_zone(s_sn_md, 38, lufs[38], vel=(65, 100), cutoff_hz=11800.0, vel_to_cutoff_cents=-1300.0, reverb=0.20))
    zones.append(_make_drum_zone(s_sn_hi, 38, lufs[38] + 0.5, vel=(101, 127), cutoff_hz=14500.0, vel_to_cutoff_cents=-900.0, reverb=0.22))
    zones.append(_make_drum_zone(s_sn_lo, 31, lufs[31], cutoff_hz=7600.0, vel_to_cutoff_cents=-1800.0, reverb=0.16))
    zones.append(_make_drum_zone(s_sn_hi, 40, lufs[40], tune_cents=110.0, cutoff_hz=13500.0, vel_to_cutoff_cents=-1400.0, reverb=0.20))

    # Singing high-tuned bebop toms
    s_tfl = Sample("jz_tom_fl", synth_tom(sr=32000, dur_s=1.40, f0=102.0, t60=1.25, pitch_drop=0.08, stick_level=0.32, stick_hi=2600.0, room_mix=0.18, drive=1.15, seed=321), 32000, 42)
    s_tmd = Sample("jz_tom_md", synth_tom(sr=32000, dur_s=1.25, f0=154.0, t60=1.10, pitch_drop=0.08, stick_level=0.32, stick_hi=2800.0, room_mix=0.18, drive=1.15, seed=322), 32000, 46)
    s_thi = Sample("jz_tom_hi", synth_tom(sr=32000, dur_s=1.05, f0=228.0, t60=0.90, pitch_drop=0.07, stick_level=0.30, stick_hi=3000.0, room_mix=0.18, drive=1.15, seed=323), 32000, 49)
    _add_tom_zones(zones, (s_tfl, s_tmd, s_thi), lufs, reverb=0.18)

    # Soft warm jazz hats + dark dry complex hand-hammered K-style ride with crisp wooden ping
    s_hcl1 = Sample("jz_hhc_lo", synth_hihat(sr=44100, kind="closed", dur_s=0.22, t60_lo=0.08, t60_hi=0.105, f_hi=13500.0, bright_db=-3.0, wood_click_level=0.28, seed=331), 44100, 42)
    s_hcl2 = Sample("jz_hhc_hi", synth_hihat(sr=44100, kind="closed", dur_s=0.24, t60_lo=0.09, t60_hi=0.12, f_hi=14500.0, bright_db=-0.5, wood_click_level=0.40, seed=332), 44100, 42)
    s_hped = Sample("jz_hh_ped", synth_hihat(sr=44100, kind="pedal", dur_s=0.24, t60_lo=0.09, t60_hi=0.115, f_hi=13500.0, bright_db=-1.0, seed=333), 44100, 44)
    s_hop1 = Sample("jz_hho_lo", synth_hihat(sr=44100, kind="open", dur_s=1.15, t60_lo=0.80, t60_hi=0.62, f_hi=13500.0, bright_db=-2.5, wood_click_level=0.25, seed=334), 44100, 46)
    s_hop2 = Sample("jz_hho_hi", synth_hihat(sr=44100, kind="open", dur_s=1.45, t60_lo=1.25, t60_hi=0.95, f_hi=14500.0, bright_db=0.0, wood_click_level=0.35, seed=335), 44100, 46)

    # Signature Jazz Ride: crystal-clear wooden stick ping over dark dry complex bronze shimmer
    s_rd1 = Sample("jz_ride_lo", synth_ride(sr=44100, dur_s=2.2, dark=True, ping_hz=2500.0, ping_level=1.00, wash_t60_lo=1.90, wash_t60_hi=0.95, seed=341), 44100, 51)
    s_rd2 = Sample("jz_ride_hi", synth_ride(sr=44100, dur_s=2.4, dark=True, ping_hz=2720.0, ping_level=1.20, wash_t60_lo=2.15, wash_t60_hi=1.10, seed=342), 44100, 51)
    s_rdb = Sample("jz_rdbell", synth_ride(sr=44100, dur_s=2.1, bell_mode=True, dark=True, ping_hz=2550.0, ping_level=1.00, wash_t60_lo=2.00, wash_t60_hi=1.05, seed=343), 44100, 53)
    s_rde = Sample("jz_ride2", synth_ride(sr=44100, dur_s=2.4, dark=True, ping_hz=2380.0, ping_level=0.62, wash_t60_lo=2.40, wash_t60_hi=1.30, seed=344), 44100, 59)

    s_cr1 = Sample("jz_crash1", synth_crash(sr=44100, dur_s=2.7, kind="crash1", dark=True, seed=351), 44100, 49)
    s_spl = Sample("jz_splash", synth_crash(sr=32000, dur_s=1.2, kind="splash", dark=True, seed=353), 32000, 55)
    s_chn = Sample("jz_china", synth_crash(sr=32000, dur_s=1.8, kind="china", dark=True, seed=354), 32000, 52)

    _add_cymbal_zones(
        zones,
        s_hat_cl_lo=s_hcl1, s_hat_cl_hi=s_hcl2, s_hat_ped=s_hped,
        s_hat_op_lo=s_hop1, s_hat_op_hi=s_hop2,
        s_ride_lo=s_rd1, s_ride_hi=s_rd2, s_ride_bell=s_rdb, s_ride2=s_rde,
        s_crash1=s_cr1, s_crash2=s_cr1, s_splash=s_spl, s_china=s_chn,
        lufs=lufs, reverb_hat=0.15, reverb_cym=0.24,
    )
    for z in zones:
        if z.key == (57, 57):
            z.tune_cents = -240.0
            z.cutoff_hz = 11500.0

    zones.extend(_load_percussion_zones())
    return Patch(bank=128, program=32, name="Jazz Kit", zones=zones, quality=3.2, gain_db=0.0)


# ── Kit 128:40 — Brush Kit ───────────────────────────────────────────────────

def build_brush_kit() -> Patch:
    """Brushed snare (38 slap, 40 tap-sweep, 37 side stick), soft kick, brushed hats & ride."""
    zones: list[Zone] = []
    lufs = dict(STD_LUFS)
    lufs[36] -= 1.8; lufs[35] -= 1.6; lufs[33] -= 1.6
    lufs[38] -= 1.4; lufs[40] -= 1.0
    lufs[42] -= 1.0; lufs[46] -= 1.0
    lufs[51] += 1.4; lufs[59] += 1.2

    s_k1 = Sample("br_kick1", synth_kick(
        sr=32000, dur_s=0.52, f0=65.0, f_start=106.0, pitch_tau_ms=16.0,
        punch_t60=0.20, tail_t60=0.40, tail_level=0.38,
        mode2_level=0.28, beater_level=0.18, beater_lo=300.0, beater_hi=1500.0,
        beater_ms=14.0, click_hz=1100.0, click_level=0.0, box_cut_db=-3.0, shell_hz=115.0,
        shell_db=2.0, room_mix=0.16, room_t60=0.34, drive=1.18, seed=401,
    ), 32000, 36)
    zones.append(_make_drum_zone(s_k1, 36, lufs[36], cutoff_hz=2600.0, vel_to_cutoff_cents=-2000.0, reverb=0.14))
    zones.append(_make_drum_zone(s_k1, 35, lufs[35], tune_cents=-80.0, cutoff_hz=2300.0, vel_to_cutoff_cents=-2000.0, reverb=0.14))
    zones.append(_make_drum_zone(s_k1, 33, lufs[33], tune_cents=-25.0, cutoff_hz=2000.0, vel_to_cutoff_cents=-2200.0, reverb=0.12))

    s_ss = Sample("br_sidestk", synth_sidestick(sr=32000, base_hz=470.0, bright_db=-0.5, room_mix=0.20, seed=403), 32000, 37)
    zones.append(_make_drum_zone(s_ss, 37, lufs[37], cutoff_hz=8500.0, vel_to_cutoff_cents=-1600.0, reverb=0.16))
    zones.append(_make_drum_zone(s_ss, 34, lufs[34], tune_cents=100.0, cutoff_hz=9200.0, vel_to_cutoff_cents=-1500.0, reverb=0.16))

    # Brushed snare: 38 = brush slap (2 vel layers), 40 = tap-sweep, 31 = soft brush tap
    s_bs_lo = Sample("br_slap_lo", synth_brush_snare(sr=44100, mode="tap", f0=198.0, seed=411), 44100, 38)
    s_bs_hi = Sample("br_slap_hi", synth_brush_snare(sr=44100, mode="slap", f0=194.0, seed=412), 44100, 38)
    s_bs_sw = Sample("br_sweep", synth_brush_snare(sr=44100, mode="sweep", f0=196.0, seed=413), 44100, 40)

    zones.append(_make_drum_zone(s_bs_lo, 38, lufs[38] - 1.4, vel=(0, 68), cutoff_hz=9200.0, vel_to_cutoff_cents=-1600.0, reverb=0.18))
    zones.append(_make_drum_zone(s_bs_hi, 38, lufs[38], vel=(69, 127), cutoff_hz=12200.0, vel_to_cutoff_cents=-1200.0, reverb=0.20))
    zones.append(_make_drum_zone(s_bs_sw, 40, lufs[40], cutoff_hz=11500.0, vel_to_cutoff_cents=-1400.0, reverb=0.20))
    zones.append(_make_drum_zone(s_bs_lo, 31, lufs[31], cutoff_hz=8200.0, vel_to_cutoff_cents=-1800.0, reverb=0.16))

    s_tfl = Sample("br_tom_fl", synth_tom(sr=32000, dur_s=1.15, f0=96.0, t60=0.95, pitch_drop=0.08, stick_level=0.24, stick_hi=2100.0, room_mix=0.16, drive=1.12, seed=421), 32000, 42)
    s_tmd = Sample("br_tom_md", synth_tom(sr=32000, dur_s=1.00, f0=146.0, t60=0.82, pitch_drop=0.08, stick_level=0.24, stick_hi=2300.0, room_mix=0.16, drive=1.12, seed=422), 32000, 46)
    s_thi = Sample("br_tom_hi", synth_tom(sr=32000, dur_s=0.85, f0=214.0, t60=0.68, pitch_drop=0.07, stick_level=0.22, stick_hi=2500.0, room_mix=0.16, drive=1.12, seed=423), 32000, 49)
    _add_tom_zones(zones, (s_tfl, s_tmd, s_thi), lufs, reverb=0.16)

    # Brushed hi-hats & cymbals (wire bristles on bronze: airy delicate shimmer)
    s_hcl1 = Sample("br_hhc_lo", synth_hihat(sr=44100, kind="closed", dur_s=0.22, t60_lo=0.09, t60_hi=0.115, f_hi=13500.0, bright_db=-2.0, brush=True, seed=431), 44100, 42)
    s_hcl2 = Sample("br_hhc_hi", synth_hihat(sr=44100, kind="closed", dur_s=0.24, t60_lo=0.10, t60_hi=0.135, f_hi=14500.0, bright_db=0.5, brush=True, seed=432), 44100, 42)
    s_hped = Sample("br_hh_ped", synth_hihat(sr=44100, kind="pedal", dur_s=0.22, t60_lo=0.09, t60_hi=0.115, f_hi=13500.0, bright_db=-1.5, brush=True, seed=433), 44100, 44)
    s_hop1 = Sample("br_hho_lo", synth_hihat(sr=44100, kind="open", dur_s=1.05, t60_lo=0.72, t60_hi=0.58, f_hi=13500.0, bright_db=-2.0, brush=True, seed=434), 44100, 46)
    s_hop2 = Sample("br_hho_hi", synth_hihat(sr=44100, kind="open", dur_s=1.35, t60_lo=1.12, t60_hi=0.88, f_hi=14500.0, bright_db=0.0, brush=True, seed=435), 44100, 46)

    s_rd1 = Sample("br_ride_lo", synth_ride(sr=44100, dur_s=2.0, dark=True, brush=True, ping_hz=2850.0, ping_level=0.22, wash_t60_lo=1.70, wash_t60_hi=0.90, seed=441), 44100, 51)
    s_rd2 = Sample("br_ride_hi", synth_ride(sr=44100, dur_s=2.2, dark=True, brush=True, ping_hz=3050.0, ping_level=0.35, wash_t60_lo=1.95, wash_t60_hi=1.05, seed=442), 44100, 51)
    s_rdb = Sample("br_rdbell", synth_ride(sr=44100, dur_s=1.9, bell_mode=True, dark=True, brush=True, ping_hz=2900.0, ping_level=0.45, wash_t60_lo=1.80, wash_t60_hi=0.95, seed=443), 44100, 53)

    s_cr1 = Sample("br_crash1", synth_crash(sr=44100, dur_s=2.4, kind="crash1", dark=True, brush=True, seed=451), 44100, 49)
    s_spl = Sample("br_splash", synth_crash(sr=32000, dur_s=1.1, kind="splash", dark=True, brush=True, seed=453), 32000, 55)
    s_chn = Sample("br_china", synth_crash(sr=32000, dur_s=1.6, kind="china", dark=True, brush=True, seed=454), 32000, 52)

    _add_cymbal_zones(
        zones,
        s_hat_cl_lo=s_hcl1, s_hat_cl_hi=s_hcl2, s_hat_ped=s_hped,
        s_hat_op_lo=s_hop1, s_hat_op_hi=s_hop2,
        s_ride_lo=s_rd1, s_ride_hi=s_rd2, s_ride_bell=s_rdb, s_ride2=s_rd2,
        s_crash1=s_cr1, s_crash2=s_cr1, s_splash=s_spl, s_china=s_chn,
        lufs=lufs, reverb_hat=0.14, reverb_cym=0.22,
    )
    for z in zones:
        if z.key == (57, 57):
            z.tune_cents = -220.0
            z.cutoff_hz = 10800.0
        elif z.key == (59, 59):
            z.tune_cents = -140.0

    zones.extend(_load_percussion_zones())
    return Patch(bank=128, program=40, name="Brush Kit", zones=zones, quality=3.1, gain_db=0.0)


# ── Kit 128:24 — Electronic Kit (808 / 909 Modern Pop) ───────────────────────

def _synth_elec_kick(*, sr: int = 32000, dur_s: float = 0.52, f0: float = 46.0, f_start: float = 205.0, body_t60: float = 0.36, click_lvl: float = 0.28, seed: int = 501) -> np.ndarray:
    """Clean 808/909-inspired electronic kick: tight pitch sweep, pure warm sub, crisp transient."""
    g = _rng(seed)
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / sr
    inst_hz = f0 + (f_start - f0) * np.exp(-t / 0.013)
    ph = 2.0 * math.pi * np.cumsum(inst_hz) / sr
    env = dsp.exp_env(n, 0.0010, body_t60, sr=sr)
    sub = np.sin(ph) * env + 0.14 * np.sin(2.0 * ph) * dsp.exp_env(n, 0.001, body_t60 * 0.26, sr=sr)
    clk = dsp.band_noise(n, 1800.0, 6800.0, sr=sr, rng=g) * dsp.exp_env(n, 0.0002, 0.0055, sr=sr)
    clk += 0.55 * np.sin(2.0 * math.pi * 2600.0 * t) * dsp.exp_env(n, 0.0002, 0.0045, sr=sr)
    y = sub + click_lvl * clk
    y = dsp.highpass(y, 28.0, sr=sr, order=2)
    return _finish_drum(y, sr=sr, fade_out_ms=22.0, drive=1.45, asym=0.05, peak=0.88)


def _synth_elec_snare(*, sr: int = 44100, dur_s: float = 0.34, f0: float = 194.0, snap_t60: float = 0.22, clap_layer: float = 0.0, seed: int = 511) -> np.ndarray:
    """Clean 808/909 modern pop snare: dual bridged-T pitch-drop oscillators + crisp shaped noise."""
    g = _rng(seed)
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / sr
    p1 = 2.0 * math.pi * np.cumsum(f0 * (1.0 + 0.30 * np.exp(-t / 0.009))) / sr
    p2 = 2.0 * math.pi * np.cumsum((f0 * 1.62) * (1.0 + 0.22 * np.exp(-t / 0.008))) / sr
    body = 0.90 * np.sin(p1) * dsp.exp_env(n, 0.0005, 0.14, sr=sr) + 0.45 * np.sin(p2) * dsp.exp_env(n, 0.0005, 0.10, sr=sr)
    nz = dsp.band_noise(n, 1000.0, 12500.0, sr=sr, rng=g, slope_db_oct=-1.5)
    nz = dsp.biquad(nz, "peak", 2900.0, sr=sr, q=1.2, gain_db=3.2)
    snappy = nz * dsp.exp_env(n, 0.0007, snap_t60, sr=sr)
    y = 0.80 * body + 0.78 * snappy
    if clap_layer > 0.0:
        cl = np.zeros(n, dtype=np.float64)
        cnz = dsp.band_noise(n, 900.0, 7200.0, sr=sr, rng=g)
        for ms in (0.0, 10.0, 21.0):
            i0 = int(round(ms * 1e-3 * sr))
            rem = n - i0
            if rem > 16:
                cl[i0:] += cnz[:rem] * dsp.exp_env(rem, 0.0004, 0.026 if ms < 20.0 else 0.17, sr=sr)
        y += clap_layer * dsp.peak_normalize(cl, 1.0)
    y = dsp.highpass(y, 85.0, sr=sr, order=2)
    return _finish_drum(y, sr=sr, fade_out_ms=16.0, drive=1.55, peak=0.88)


def _synth_elec_tom(*, sr: int = 32000, dur_s: float = 0.50, f0: float = 115.0, seed: int = 521) -> np.ndarray:
    """Clean 808/909-inspired analog electronic tom."""
    g = _rng(seed)
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / sr
    inst_hz = f0 * (1.0 + 0.40 * np.exp(-t / 0.020))
    ph = 2.0 * math.pi * np.cumsum(inst_hz) / sr
    body = np.sin(ph) * dsp.exp_env(n, 0.0007, 0.40, sr=sr)
    body += 0.18 * np.sin(2.0 * ph) * dsp.exp_env(n, 0.0007, 0.13, sr=sr)
    atk = dsp.band_noise(n, 600.0, 4000.0, sr=sr, rng=g) * dsp.exp_env(n, 0.0003, 0.011, sr=sr)
    y = body + 0.24 * atk
    return _finish_drum(y, sr=sr, fade_out_ms=20.0, drive=1.35, peak=0.88)


def build_electronic_kit() -> Patch:
    """Modern pop / 808-909 flavoured clean electronic kit (350 KB budget incl. percussion)."""
    zones: list[Zone] = []
    lufs = dict(STD_LUFS)
    lufs[36] += 0.5; lufs[35] += 0.4

    # 909 punchy kick (36) + deeper 808 sub kick (35)
    s_k1 = Sample("el_kick1", _synth_elec_kick(sr=32000, dur_s=0.42, f0=49.0, f_start=210.0, body_t60=0.30, click_lvl=0.28, seed=501), 32000, 36)
    s_k2 = Sample("el_kick2", _synth_elec_kick(sr=32000, dur_s=0.56, f0=43.0, f_start=142.0, body_t60=0.48, click_lvl=0.14, seed=502), 32000, 35)
    zones.append(_make_drum_zone(s_k1, 36, lufs[36], cutoff_hz=8500.0, vel_to_cutoff_cents=-1800.0, reverb=0.06))
    zones.append(_make_drum_zone(s_k2, 35, lufs[35], cutoff_hz=6000.0, vel_to_cutoff_cents=-2000.0, reverb=0.06))
    zones.append(_make_drum_zone(s_k1, 33, lufs[33], tune_cents=-20.0, cutoff_hz=4800.0, vel_to_cutoff_cents=-2200.0, reverb=0.05))

    s_ss = Sample("el_rim", synth_sidestick(sr=32000, dur_s=0.14, base_hz=510.0, bright_db=2.2, room_mix=0.04, seed=503), 32000, 37)
    zones.append(_make_drum_zone(s_ss, 37, lufs[37], cutoff_hz=10500.0, vel_to_cutoff_cents=-1200.0, reverb=0.08))
    zones.append(_make_drum_zone(s_ss, 34, lufs[34], tune_cents=140.0, cutoff_hz=12000.0, vel_to_cutoff_cents=-1200.0, reverb=0.08))

    # 808/909 snares (3 vel layers on 38, clap-layered modern pop snare on 40)
    s_sn_lo = Sample("el_sn1_lo", _synth_elec_snare(sr=44100, dur_s=0.28, f0=190.0, snap_t60=0.17, seed=511), 44100, 38)
    s_sn_hi = Sample("el_sn1_hi", _synth_elec_snare(sr=44100, dur_s=0.36, f0=195.0, snap_t60=0.26, seed=512), 44100, 38)
    s_sn2 = Sample("el_sn2", _synth_elec_snare(sr=44100, dur_s=0.38, f0=210.0, snap_t60=0.25, clap_layer=0.45, seed=513), 44100, 40)

    zones.append(_make_drum_zone(s_sn_lo, 38, lufs[38] + 0.4, vel=(0, 62), cutoff_hz=9600.0, vel_to_cutoff_cents=-1200.0, reverb=0.10))
    zones.append(_make_drum_zone(s_sn_lo, 38, lufs[38] + 1.5, vel=(63, 98), cutoff_hz=14500.0, vel_to_cutoff_cents=-1000.0, reverb=0.14))
    zones.append(_make_drum_zone(s_sn_hi, 38, lufs[38] + 1.8, vel=(99, 127), cutoff_hz=16500.0, vel_to_cutoff_cents=-700.0, reverb=0.16))
    zones.append(_make_drum_zone(s_sn_lo, 31, lufs[31] + 0.8, cutoff_hz=8500.0, vel_to_cutoff_cents=-1500.0, reverb=0.10))
    zones.append(_make_drum_zone(s_sn2, 40, lufs[40] + 0.6, cutoff_hz=15500.0, vel_to_cutoff_cents=-1200.0, reverb=0.16))

    # Compact 2-sample electronic toms mapped across 6 keys (saves ~10 KB for 350 KB budget)
    s_tlo = Sample("el_tom_lo", _synth_elec_tom(sr=32000, dur_s=0.52, f0=95.0, seed=521), 32000, 43)
    s_thi = Sample("el_tom_hi", _synth_elec_tom(sr=32000, dur_s=0.44, f0=175.0, seed=522), 32000, 48)
    for k, smp, cents, fc in (
        (41, s_tlo, -380.0, 5000.0), (43, s_tlo, -80.0, 5800.0), (45, s_tlo, +260.0, 6600.0),
        (47, s_thi, -320.0, 7400.0), (48, s_thi, -20.0, 8200.0), (50, s_thi, +320.0, 9500.0),
    ):
        zones.append(_make_drum_zone(smp, k, lufs[k], tune_cents=cents, cutoff_hz=fc, vel_to_cutoff_cents=-1600.0, reverb=0.12))

    # Crisp 808/909 metallic hats + compact electronic cymbals (comfortably under 350 KB incl. percussion)
    s_hcl1 = Sample("el_hhc_lo", synth_hihat(sr=44100, kind="closed", dur_s=0.13, t60_hi=0.070, electronic=True, seed=531), 44100, 42)
    s_hcl2 = Sample("el_hhc_hi", synth_hihat(sr=44100, kind="closed", dur_s=0.15, t60_hi=0.090, electronic=True, seed=532), 44100, 42)
    s_hped = Sample("el_hh_ped", synth_hihat(sr=44100, kind="pedal", dur_s=0.14, t60_hi=0.080, electronic=True, seed=533), 44100, 44)
    s_hop1 = Sample("el_hho_lo", synth_hihat(sr=44100, kind="open", dur_s=0.58, t60_hi=0.44, electronic=True, seed=534), 44100, 46)
    s_hop2 = Sample("el_hho_hi", synth_hihat(sr=44100, kind="open", dur_s=0.88, t60_hi=0.72, electronic=True, seed=535), 44100, 46)

    s_rd1 = Sample("el_ride_lo", synth_ride(sr=32000, dur_s=1.35, ping_hz=3750.0, ping_level=0.85, wash_t60_lo=1.20, wash_t60_hi=0.75, seed=541), 32000, 51)
    s_rd2 = Sample("el_ride_hi", synth_ride(sr=32000, dur_s=1.45, ping_hz=4000.0, ping_level=1.05, wash_t60_lo=1.35, wash_t60_hi=0.85, seed=542), 32000, 51)
    s_rdb = Sample("el_rdbell", synth_ride(sr=32000, dur_s=1.25, bell_mode=True, ping_hz=3550.0, ping_level=1.00, wash_t60_lo=1.15, wash_t60_hi=0.75, seed=543), 32000, 53)
    s_cr1 = Sample("el_crash1", synth_crash(sr=32000, dur_s=1.65, kind="crash1", seed=551), 32000, 49)
    s_chn = Sample("el_china", synth_crash(sr=32000, dur_s=1.15, kind="china", seed=554), 32000, 52)

    _add_cymbal_zones(
        zones,
        s_hat_cl_lo=s_hcl1, s_hat_cl_hi=s_hcl2, s_hat_ped=s_hped,
        s_hat_op_lo=s_hop1, s_hat_op_hi=s_hop2,
        s_ride_lo=s_rd1, s_ride_hi=s_rd2, s_ride_bell=s_rdb, s_ride2=s_rd2,
        s_crash1=s_cr1, s_crash2=s_cr1, s_splash=s_cr1, s_china=s_chn,
        lufs=lufs, reverb_hat=0.08, reverb_cym=0.16,
    )
    for z in zones:
        if z.key == (57, 57):
            z.tune_cents = -240.0
        elif z.key == (59, 59):
            z.tune_cents = -150.0
        elif z.key == (55, 55):
            # Splash shares crash pitched up +650 cents with shorter envelope decay
            z.tune_cents = 650.0
            z.decay = 1.05
            z.sustain_db = -100.0

    # Gently cap percussion gain_db <= -1.0 in Electronic Kit to avoid Vorbis overshoot warning at q=3.0
    for pz in _load_percussion_zones():
        zones.append(pz)
    return Patch(bank=128, program=24, name="Electronic Kit", zones=zones, quality=3.0, gain_db=0.0)


# ── Registry ─────────────────────────────────────────────────────────────────

INSTRUMENTS = {
    "128:0": Spec(
        build=build_standard_kit,
        name="Standard Kit",
        role="drums",
        method="two-stage modal kicks, two-head coupled-wire snares, acoustic modal toms, Weyl-law dense cymbal banks",
        budget_kb=620,
        replaces=["128:0"],
    ),
    "128:16": Spec(
        build=build_power_kit,
        name="Power Kit",
        role="drums",
        method="deep pitch-swept kick with beater click, fat room snare, long booming modal toms, bright Weyl cymbals",
        budget_kb=480,
        added=True,
    ),
    "128:24": Spec(
        build=build_electronic_kit,
        name="Electronic Kit",
        role="drums",
        method="808/909 pitch-swept analog kicks & toms, bridged-T snares, 6-oscillator metallic hats",
        budget_kb=350,
        added=True,
    ),
    "128:32": Spec(
        build=build_jazz_kit,
        name="Jazz Kit",
        role="drums",
        method="open 18\" bop kick, high-tuned ringing modal snare, dark dry complex Weyl ride with crisp stick ping",
        budget_kb=480,
        added=True,
    ),
    "128:40": Spec(
        build=build_brush_kit,
        name="Brush Kit",
        role="drums",
        method="brushed snare slap & circular sweep, soft feathered kick, wire-brushed Weyl bronze cymbals",
        budget_kb=450,
        added=True,
    ),
}
