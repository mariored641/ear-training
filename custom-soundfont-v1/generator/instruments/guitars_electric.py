"""Electric guitar family: Jazz (0:26), Clean (0:27), Palm-Muted (0:28),
Overdrive (0:29), Distortion (0:30).

Physical modeling chain:
  Pick excitation (displacement pulse + shaped pick scrape)
  -> Dual-polarization Karplus-Strong waveguide string (organic beating & decay)
  -> Magnetic pickup comb + RLC resonant low-pass
  -> Body resonance (hollowbody archtop for 0:26, solidbody for 0:27-0:30)
  -> Multi-stage oversampled asymmetric tube amp with inter-stage HPF/LPF & sag
  -> Minimum-phase guitar speaker cabinet EQ (steep roll-off > 5 kHz)
  -> Smoothly level-flattened phase-aligned loop + matched SF2 hold/decay envelope
  -> Early-body RMS normalization for seamless zone-to-zone loudness
"""

from __future__ import annotations

import math
import numpy as np
from scipy import signal

from generator import dsp
from generator.instruments import Spec
from generator.sf3 import Patch, Sample, Zone

SR = 32000


# ---------------------------------------------------------------------------
# Shared DSP helpers (private to this module)
# ---------------------------------------------------------------------------

def _make_pick_excitation(
    f0: float,
    sr: int,
    rng: np.random.Generator,
    *,
    pick_hardness: float = 0.5,
    scrape_level: float = 0.25,
    thump_level: float = 0.0,
) -> np.ndarray:
    """Physically motivated guitar pick excitation burst."""
    period = sr / max(f0, 30.0)
    n_exc = int(np.clip(round(period * 1.25), int(0.0015 * sr), int(0.018 * sr)))
    t = np.arange(n_exc, dtype=np.float64) / sr

    # 1. Smooth asymmetric plucked-string displacement pulse
    pulse_ms = np.clip(3.2 - 2.1 * pick_hardness - 0.002 * f0, 0.65, 3.6)
    n_pulse = max(6, min(n_exc, int(pulse_ms * 0.001 * sr)))
    u = np.linspace(0.0, 1.0, n_pulse, dtype=np.float64)
    pulse = np.sin(np.pi * (u ** 0.72)) ** 1.35
    exc = np.zeros(n_exc, dtype=np.float64)
    exc[:n_pulse] = pulse

    # 2. Pick-on-winding noise burst
    noise = dsp.white_noise(n_exc, rng)
    noise_lp = 1200.0 + 5800.0 * (pick_hardness ** 1.2)
    noise = dsp.lowpass(noise, min(noise_lp, 0.43 * sr), sr=sr, order=2)
    noise = dsp.highpass(noise, 220.0, sr=sr, order=1)
    scrape_tau = 0.0016 + 0.0032 * (1.0 - pick_hardness)
    env_scrape = np.exp(-t / scrape_tau)
    exc += scrape_level * noise * env_scrape / (np.std(noise) + 1e-12)

    # 3. Optional palm/body thump for muted guitar
    if thump_level > 0.0:
        thump_n = min(n_exc, int(0.015 * sr))
        tt = np.arange(thump_n, dtype=np.float64) / sr
        thump = np.sin(2.0 * np.pi * 145.0 * tt) * np.exp(-tt / 0.005)
        exc[:thump_n] += thump_level * thump

    exc = exc - np.mean(exc)
    peak = np.max(np.abs(exc))
    if peak > 1e-12:
        exc = exc / peak
    return exc


def _dual_waveguide_string(
    f0: float,
    dur_s: float,
    sr: int,
    rng: np.random.Generator,
    *,
    t60_s: float,
    brightness: float,
    pick_pos: float,
    stiffness: float = 0.00012,
    pick_hardness: float = 0.5,
    scrape_level: float = 0.22,
    thump_level: float = 0.0,
    pol_detune_cents: float = 0.38,
    pol_mix: float = 0.40,
) -> np.ndarray:
    """Two-polarization waveguide string for organic guitar beating & two-stage decay."""
    n = int(round(dur_s * sr))
    exc1 = _make_pick_excitation(
        f0, sr, rng,
        pick_hardness=pick_hardness,
        scrape_level=scrape_level,
        thump_level=thump_level,
    )
    exc2 = _make_pick_excitation(
        f0, sr, rng,
        pick_hardness=pick_hardness * 0.92,
        scrape_level=scrape_level * 0.85,
        thump_level=thump_level * 0.7,
    )

    ratio = 2.0 ** (pol_detune_cents / 1200.0)
    s1 = dsp.waveguide_string(
        f0 / ratio, n, sr,
        t60_s=t60_s,
        brightness=brightness,
        pick_pos=pick_pos,
        stiffness=stiffness,
        excitation=exc1,
        rng=rng,
    )
    s2 = dsp.waveguide_string(
        f0 * ratio, n, sr,
        t60_s=t60_s * 0.78,
        brightness=max(0.10, brightness * 0.88),
        pick_pos=min(0.45, pick_pos * 1.12),
        stiffness=stiffness * 1.1,
        excitation=exc2,
        rng=rng,
    )
    y = s1 + pol_mix * s2
    return dsp.dc_block(y, sr=sr, hz=25.0)


def _pickup_filter(
    x: np.ndarray,
    f0: float,
    sr: int,
    *,
    pickup_pos: float = 0.22,
    comb_depth: float = 0.50,
    res_hz: float = 2800.0,
    res_q: float = 1.6,
    tone_lp_hz: float | None = None,
    humbucker: bool = False,
) -> np.ndarray:
    """Magnetic pickup comb filter + RLC resonant lowpass + optional tone pot."""
    y = x.copy()

    delay_samps = pickup_pos * (sr / max(f0, 30.0))
    if 1.0 <= delay_samps < len(y) * 0.25:
        d_int = int(math.floor(delay_samps))
        frac = delay_samps - d_int
        delayed = np.zeros_like(y)
        if d_int + 1 < len(y):
            delayed[d_int:] = (1.0 - frac) * y[:len(y) - d_int]
            delayed[d_int + 1:] += frac * y[:len(y) - d_int - 1]
        y = y - comb_depth * delayed

    if humbucker:
        y = dsp.lowpass(y, min(6200.0, 0.43 * sr), sr=sr, order=1)

    y = dsp.biquad(y, "lp", min(res_hz, 0.43 * sr), sr=sr, q=res_q)

    if tone_lp_hz is not None:
        y = dsp.lowpass(y, min(tone_lp_hz, 0.43 * sr), sr=sr, order=2)

    return y


def _envelope_sag(
    x: np.ndarray,
    sr: int,
    *,
    amount: float = 0.25,
    attack_ms: float = 10.0,
    release_ms: float = 160.0,
    thresh: float = 0.22,
) -> np.ndarray:
    """Smooth tube-rectifier / compressor envelope follower."""
    if amount <= 0.0:
        return x
    abs_x = np.abs(x)
    fc = min(1.0 / (0.001 * release_ms * 2.0 * math.pi), 0.4 * sr)
    b_env, a_env = signal.butter(1, fc / (0.5 * sr))
    env = signal.lfilter(b_env, a_env, abs_x)
    n_atk = max(1, int(attack_ms * 0.001 * sr))
    env_del = np.zeros_like(env)
    if n_atk < len(env):
        env_del[n_atk:] = env[:-n_atk]
    over = np.maximum(0.0, env_del / max(thresh, 1e-6) - 1.0)
    gain = 1.0 / (1.0 + amount * over)
    return x * gain


def _tube_amp(
    x: np.ndarray,
    sr: int,
    *,
    pre_hp_hz: float = 90.0,
    pre_mid_hz: float = 900.0,
    pre_mid_db: float = 0.0,
    stage1_drive: float = 1.5,
    stage1_bias: float = 0.14,
    inter_hp_hz: float = 110.0,
    inter_lp_hz: float = 5500.0,
    inter_bright_hz: float = 2400.0,
    inter_bright_db: float = 0.0,
    stage2_drive: float = 1.0,
    stage2_bias: float = 0.10,
    stage3_drive: float = 1.0,
    sag: float = 0.2,
    sustain_comp: float = 0.0,
) -> np.ndarray:
    """Multi-stage oversampled asymmetric tube preamp + power-amp sag."""
    early = x[:min(len(x), int(0.35 * sr))]
    ref_peak = float(np.max(np.abs(early))) + 1e-9
    y = x / ref_peak

    if pre_hp_hz > 25.0:
        y = dsp.highpass(y, pre_hp_hz, sr=sr, order=2)
    if abs(pre_mid_db) > 0.1:
        y = dsp.biquad(y, "peak", pre_mid_hz, sr=sr, q=1.0, gain_db=pre_mid_db)

    if stage1_drive > 1.01:
        y = dsp.tube_drive(y, drive=stage1_drive, bias=stage1_bias, oversample=4)

    if inter_hp_hz > 25.0:
        y = dsp.highpass(y, inter_hp_hz, sr=sr, order=1)
    if abs(inter_bright_db) > 0.1:
        y = dsp.biquad(y, "peak", inter_bright_hz, sr=sr, q=0.9, gain_db=inter_bright_db)
    if inter_lp_hz < 0.44 * sr:
        y = dsp.lowpass(y, inter_lp_hz, sr=sr, order=2)

    if stage2_drive > 1.01:
        y = dsp.tube_drive(y, drive=stage2_drive, bias=stage2_bias, oversample=4)

    if stage3_drive > 1.01:
        y = dsp.lowpass(y, min(5200.0, 0.43 * sr), sr=sr, order=1)
        y = dsp.soft_clip(y, drive=stage3_drive, asym=0.18, oversample=4)

    if sag > 0.0:
        y = _envelope_sag(y, sr, amount=sag, attack_ms=10.0, release_ms=160.0, thresh=0.20)

    if sustain_comp > 0.0:
        abs_y = np.abs(y)
        b_s, a_s = signal.butter(1, 3.5 / (0.5 * sr))
        # Initialize envelope at the actual initial attack level so there is ZERO attack swell!
        init_n = max(32, min(len(abs_y), int(0.015 * sr)))
        env0 = max(float(np.mean(abs_y[:init_n])), 0.08)
        zi_e = signal.lfilter_zi(b_s, a_s) * env0
        env, _ = signal.lfilter(b_s, a_s, abs_y, zi=zi_e)
        env = np.maximum(env, 1e-4)
        # Only boost the decaying sustain tail relative to attack level; never attenuate the pick attack
        target = np.clip((env0 / env) ** sustain_comp, 1.0, 3.0)
        zi_t = signal.lfilter_zi(b_s, a_s) * 1.0
        target, _ = signal.lfilter(b_s, a_s, target, zi=zi_t)
        y = y * target

    return dsp.dc_block(y, sr=sr, hz=25.0)


def _cabinet_filter(
    x: np.ndarray,
    sr: int,
    eq_points: list[tuple[float, float]],
    *,
    cab_modes: list[tuple[float, float, float]] | None = None,
    cab_mix: float = 0.0,
) -> np.ndarray:
    """Minimum-phase speaker cabinet EQ + optional subtle wooden cabinet resonance."""
    y = dsp.eq_minimum_phase(x, eq_points, sr=sr, n_taps=257)
    if cab_modes and cab_mix > 0.0:
        ir = dsp.body_ir(cab_modes, sr=sr, dur_s=0.055, direct=0.78)
        y = dsp.convolve_body(y, ir, mix=cab_mix, preserve_rms=True)
    return dsp.dc_block(y, sr=sr, hz=25.0)


def _flatten_loop_decay(x: np.ndarray, ls: int, le: int, sr: int) -> np.ndarray:
    """Smoothly cancel exponential decay inside [ls, le] with C1-continuous onset."""
    y = x.copy()
    win = max(64, int(0.035 * sr))
    pts = np.linspace(ls, le, 6)
    vals = []
    for p in pts:
        i0 = max(0, int(p) - win // 2)
        i1 = min(len(y), i0 + win)
        r = float(np.sqrt(np.mean(y[i0:i1] ** 2) + 1e-18))
        vals.append(math.log(r))

    t_rel = pts - ls
    denom = float(np.sum((t_rel - np.mean(t_rel)) ** 2)) + 1e-12
    slope = float(np.sum((t_rel - np.mean(t_rel)) * (np.array(vals) - np.mean(vals)))) / denom
    if slope < -1e-7:
        alpha = -slope
        # Integrate a smooth ramp of the compensation rate from 0 to alpha over 40 ms
        # around ls so gain(t) is C1-continuous (no derivative kink!)
        ramp_n = max(128, int(0.040 * sr))
        rate = np.zeros(len(y), dtype=np.float64)
        r0 = max(0, ls - ramp_n)
        r1 = min(len(y), ls)
        if r1 > r0:
            u = np.linspace(0.0, 1.0, r1 - r0, dtype=np.float64)
            rate[r0:r1] = alpha * 0.5 * (1.0 - np.cos(np.pi * u))
        if ls < len(y):
            rate[ls:] = alpha
        log_gain = np.minimum(np.cumsum(rate), math.log(8.0))
        y = y * np.exp(log_gain)
    return y


def _rms_normalize_guitar(
    x: np.ndarray,
    sr: int,
    *,
    t0_s: float = 0.015,
    t1_s: float = 0.45,
    target_rms: float = 0.19,
    max_peak: float = 0.92,
) -> np.ndarray:
    """Normalize by early-body RMS for uniform zone loudness, with gentle peak guard."""
    i0 = min(len(x) - 1, int(round(t0_s * sr)))
    i1 = min(len(x), max(i0 + 64, int(round(t1_s * sr))))
    cur_rms = float(np.sqrt(np.mean(x[i0:i1] ** 2) + 1e-18))
    y = x * (target_rms / cur_rms)
    pk = float(np.max(np.abs(y)))
    if pk > max_peak:
        # Gentle soft-knee peak guard only on extreme transient spikes
        y = max_peak * np.tanh(y / max_peak)
    return y


def _build_looped_sample(
    x: np.ndarray,
    f0: float,
    sr: int,
    name: str,
    root: int,
    *,
    loop_start_s: float,
    loop_dur_s: float,
    xfade_s: float = 0.16,
    target_rms: float = 0.19,
) -> tuple[Sample, float]:
    """Trim silence, flatten decay inside loop, create seamless loop, RMS-normalize."""
    x = dsp.trim_leading_silence(x, thresh_db=-65.0, pre_ms=0.2, sr=sr)
    x = dsp.fade_in(x, ms=0.4, sr=sr, curve="cos")

    ls = max(2100, int(round(loop_start_s * sr)))
    le = ls + max(int(round(loop_dur_s * sr)), int(round(max(10.0, f0 * 0.35) * sr / f0)))
    xf = int(round(xfade_s * sr))
    if le + xf + 2200 >= len(x):
        le = max(ls + 2048, len(x) - xf - 2300)
        xf = min(xf, max(512, (le - ls) // 3))

    x_flat = _flatten_loop_decay(x, ls, le, sr)

    looped, (l0, l1) = dsp.make_crossfade_loop(
        x_flat, ls, le,
        xfade=xf,
        align_period_hz=f0,
        sr=sr,
        equal_power=True,
        post_margin=2048,
    )
    looped = _rms_normalize_guitar(looped, sr, t0_s=0.015, t1_s=0.45, target_rms=target_rms, max_peak=0.92)
    return Sample(name=name[:20], data=looped, rate=sr, root=root, loop=(l0, l1)), (l0 / sr)


def _key_ranges(roots: list[int], lo: int = 24, hi: int = 104) -> list[tuple[int, int]]:
    """Partition [lo, hi] around sorted root MIDI keys."""
    ranges: list[tuple[int, int]] = []
    for i, r in enumerate(roots):
        k_lo = lo if i == 0 else (roots[i - 1] + r) // 2 + 1
        k_hi = hi if i == len(roots) - 1 else (r + roots[i + 1]) // 2
        ranges.append((k_lo, k_hi))
    return ranges


# ---------------------------------------------------------------------------
# 0:26 Jazz Guitar (Hollow-body archtop, neck humbucker, flatwounds, tone rolled off)
# ---------------------------------------------------------------------------

def build_jazz_guitar() -> Patch:
    roots = [38, 44, 50, 55, 60, 66, 72, 80]
    ranges = _key_ranges(roots, lo=28, hi=100)

    jazz_cab_eq = [
        (30.0, -18.0),
        (65.0, -3.0),
        (120.0, +2.5),
        (260.0, +1.8),
        (550.0, +1.0),
        (950.0, +1.5),
        (1600.0, -3.5),
        (2800.0, -13.5),
        (4800.0, -28.0),
        (10000.0, -44.0),
    ]
    archtop_modes = [
        (118.0, 6.5, +2.2),
        (235.0, 8.0, +1.6),
        (420.0, 9.0, +0.9),
        (720.0, 9.5, -1.2),
    ]

    # 2 velocity layers: mellow thumb/comping (0..82) vs clear picked jazz melody (83..127)
    vel_layers = [
        ("lo", (0, 82),   0.30, 0.36, 0.13, 1750.0, 1380.0, -0.5),
        ("hi", (83, 127), 0.44, 0.44, 0.20, 2100.0, 1850.0,  0.0),
    ]

    zones: list[Zone] = []
    for v_tag, (v_lo, v_hi), p_hard, bright_base, scrape, res_hz, tone_lp, v_trim in vel_layers:
        for root, (k_lo, k_hi) in zip(roots, ranges):
            f0 = dsp.midi_to_hz(root)
            rng = np.random.default_rng(2600 + root + (100 if v_tag == "hi" else 0))

            t60 = float(np.clip(5.6 - 0.025 * (root - 40), 3.6, 6.0))
            bright = float(np.clip(bright_base - 0.0010 * (root - 50), 0.30, 0.50))

            raw = _dual_waveguide_string(
                f0, dur_s=2.8, sr=SR, rng=rng,
                t60_s=t60,
                brightness=bright,
                pick_pos=0.27,
                stiffness=0.00010,
                pick_hardness=p_hard,
                scrape_level=scrape,
                pol_detune_cents=0.32,
                pol_mix=0.38,
            )

            y = _pickup_filter(
                raw, f0, SR,
                pickup_pos=0.23,
                comb_depth=0.40,
                res_hz=res_hz,
                res_q=1.12,
                tone_lp_hz=tone_lp + 28.0 * max(0, root - 52),
                humbucker=True,
            )

            y = _tube_amp(
                y, SR,
                pre_hp_hz=60.0,
                stage1_drive=1.22 if v_tag == "lo" else 1.32,
                stage1_bias=0.10,
                inter_hp_hz=55.0,
                inter_lp_hz=4000.0,
                stage2_drive=1.0,
                sag=0.18,
            )

            y = _cabinet_filter(y, SR, jazz_cab_eq, cab_modes=archtop_modes, cab_mix=0.24)

            samp, ls_actual = _build_looped_sample(
                y, f0, SR,
                name=f"jz_{v_tag}_{root}",
                root=root,
                loop_start_s=1.10,
                loop_dur_s=0.65,
                xfade_s=0.16,
                target_rms=0.22,
            )

            env_decay = float(np.clip(t60 * (100.0 / 60.0) * 1.25, 6.2, 11.5))
            # Match REF loudness across neck (especially high melody k72) without over-boosting k66
            if root <= 60:
                neck_trim = +0.5
            elif root <= 66:
                neck_trim = +0.6
            else:
                neck_trim = +3.6
            level_trim = neck_trim + v_trim

            for pan, detune in ((-0.16, -1.1), (+0.16, +1.1)):
                zones.append(Zone(
                    sample=samp,
                    key=(k_lo, k_hi),
                    vel=(v_lo, v_hi),
                    gain_db=level_trim - 3.0,
                    pan=pan,
                    tune_cents=detune,
                    attack=0.002,
                    hold=ls_actual,
                    decay=env_decay,
                    sustain_db=-48.0,
                    release=0.24,
                    cutoff_hz=3400.0 + 40.0 * max(0, root - 50),
                    vel_to_cutoff_cents=-1600.0,
                    reverb=0.14,
                    chorus=0.04,
                ))

    return Patch(bank=0, program=26, name="Jazz Guitar", zones=zones, quality=5.3, gain_db=-2.8)


# ---------------------------------------------------------------------------
# 0:27 Clean Electric (Strat/Tele into clean tube amp, light comp, subtle chorus/width)
# ---------------------------------------------------------------------------

def build_clean_guitar() -> Patch:
    roots = [38, 44, 50, 55, 60, 65, 70, 76, 84]
    ranges = _key_ranges(roots, lo=24, hi=102)

    clean_cab_eq = [
        (30.0, -18.0),
        (70.0, -2.0),
        (130.0, +3.5),
        (260.0, +1.5),
        (550.0, -1.0),
        (1400.0, +1.5),
        (2800.0, +3.0),
        (4600.0, -3.5),
        (6800.0, -18.0),
        (10500.0, -36.0),
    ]
    solid_modes = [
        (165.0, 5.5, +1.3),
        (390.0, 7.0, +0.6),
    ]

    vel_layers = [
        ("lo", (0, 82),   0.48, 0.50, 0.19, 2900.0, 1.45, 1.18, -0.5),
        ("hi", (83, 127), 0.72, 0.62, 0.30, 3600.0, 1.90, 1.45,  0.0),
    ]

    zones: list[Zone] = []
    for v_tag, (v_lo, v_hi), p_hard, bright_base, scrape, res_hz, res_q, drv, v_trim in vel_layers:
        for root, (k_lo, k_hi) in zip(roots, ranges):
            f0 = dsp.midi_to_hz(root)
            rng = np.random.default_rng(2700 + root + (100 if v_tag == "hi" else 0))

            t60 = float(np.clip(6.6 - 0.042 * (root - 40), 3.4, 7.0))
            bright = float(np.clip(bright_base - 0.0012 * (root - 55), 0.38, 0.70))

            raw = _dual_waveguide_string(
                f0, dur_s=2.9, sr=SR, rng=rng,
                t60_s=t60,
                brightness=bright,
                pick_pos=0.18,
                stiffness=0.00014,
                pick_hardness=p_hard,
                scrape_level=scrape,
                pol_detune_cents=0.38,
                pol_mix=0.42,
            )

            y = _pickup_filter(
                raw, f0, SR,
                pickup_pos=0.17,
                comb_depth=0.52,
                res_hz=res_hz,
                res_q=res_q,
                humbucker=False,
            )

            y = _tube_amp(
                y, SR,
                pre_hp_hz=68.0,
                pre_mid_hz=1100.0,
                pre_mid_db=-0.6,
                stage1_drive=drv,
                stage1_bias=0.12,
                inter_hp_hz=58.0,
                inter_lp_hz=6200.0,
                stage2_drive=1.0,
                sag=0.28,
            )

            y = _cabinet_filter(y, SR, clean_cab_eq, cab_modes=solid_modes, cab_mix=0.12)

            samp, ls_actual = _build_looped_sample(
                y, f0, SR,
                name=f"cln_{v_tag}_{root}",
                root=root,
                loop_start_s=1.15,
                loop_dur_s=0.68,
                xfade_s=0.16,
                target_rms=0.20,
            )

            env_decay = float(np.clip(t60 * (100.0 / 60.0) * 1.15, 6.2, 13.0))
            # Gently tame bottom-string bass boom (k42) and top-string hotness (k76)
            neck_trim = float(np.clip(0.22 * min(0, root - 50), -1.8, 0.0))
            if root >= 76:
                neck_trim -= 1.2
            level_trim = neck_trim + v_trim

            for pan, detune in ((-0.32, -1.8), (+0.32, +1.8)):
                zones.append(Zone(
                    sample=samp,
                    key=(k_lo, k_hi),
                    vel=(v_lo, v_hi),
                    gain_db=level_trim - 3.0,
                    pan=pan,
                    tune_cents=detune,
                    attack=0.0015,
                    hold=ls_actual,
                    decay=env_decay,
                    sustain_db=-45.0,
                    release=0.25,
                    cutoff_hz=7200.0,
                    vel_to_cutoff_cents=-1500.0,
                    reverb=0.16,
                    chorus=0.16,
                ))

    return Patch(bank=0, program=27, name="Clean Guitar", zones=zones, quality=5.3, gain_db=-5.0)


# ---------------------------------------------------------------------------
# 0:28 Palm-Muted Guitar (Tight, percussive, 80-250 ms, funk/reggae/pop "chuck")
# ---------------------------------------------------------------------------

def build_muted_guitar() -> Patch:
    roots = [38, 44, 50, 55, 60, 65, 70, 76, 84]
    ranges = _key_ranges(roots, lo=24, hi=100)

    # Warm, punchy funk/reggae clean cab: strong 150-350 Hz palm thump,
    # woody 800-1500 Hz chuck, tamed >2.2 kHz so high reggae/funk skanks stay warm
    mute_cab_eq = [
        (30.0, -24.0),
        (80.0, -3.5),
        (150.0, +4.5),
        (300.0, +3.5),
        (650.0, +1.2),
        (1300.0, +0.5),
        (2200.0, -4.5),
        (3800.0, -16.0),
        (7000.0, -34.0),
    ]

    vel_layers = [
        ("lo", (0, 82),   0.46, 0.28, 0.20, 0.40, 1650.0, -0.8),
        ("hi", (83, 127), 0.68, 0.36, 0.32, 0.54, 2150.0,  0.0),
    ]

    zones: list[Zone] = []
    for v_tag, (v_lo, v_hi), p_hard, bright_base, scrape, thump, res_hz, v_trim in vel_layers:
        for root, (k_lo, k_hi) in zip(roots, ranges):
            f0 = dsp.midi_to_hz(root)
            rng = np.random.default_rng(2800 + root + (100 if v_tag == "hi" else 0))

            # Damped string: 130-250 ms pitched body + palm thump
            t60 = float(np.clip(0.38 - 0.0028 * (root - 42), 0.17, 0.40))

            raw = _dual_waveguide_string(
                f0, dur_s=0.46, sr=SR, rng=rng,
                t60_s=t60,
                brightness=bright_base,
                pick_pos=0.18,
                stiffness=0.00018,
                pick_hardness=p_hard,
                scrape_level=scrape,
                thump_level=thump,
                pol_detune_cents=0.50,
                pol_mix=0.35,
            )

            # Woodier damped palm/fret "chuck" percussive burst (320-1750 Hz)
            n = len(raw)
            t = np.arange(n, dtype=np.float64) / SR
            chuck_noise = dsp.band_noise(n, 320.0, 1750.0, sr=SR, rng=rng, slope_db_oct=-3.0)
            chuck_env = np.exp(-t / 0.016) * (1.0 - np.exp(-t / 0.0012))
            raw = raw + (0.20 if v_tag == "hi" else 0.12) * chuck_noise * chuck_env * (np.max(np.abs(raw)) + 1e-9)

            y = _pickup_filter(
                raw, f0, SR,
                pickup_pos=0.17,
                comb_depth=0.48,
                res_hz=res_hz,
                res_q=1.35,
                humbucker=False,
            )

            y = _tube_amp(
                y, SR,
                pre_hp_hz=75.0,
                stage1_drive=1.40 if v_tag == "hi" else 1.20,
                stage1_bias=0.10,
                inter_hp_hz=70.0,
                inter_lp_hz=4000.0,
                stage2_drive=1.0,
                sag=0.16,
            )

            y = _cabinet_filter(y, SR, mute_cab_eq)

            n_y = len(y)
            t_y = np.arange(n_y, dtype=np.float64) / SR
            tau_damp = float(np.clip(0.165 - 0.0014 * (root - 48), 0.085, 0.185))
            y = y * np.exp(-t_y / tau_damp)
            y = dsp.trim_leading_silence(y, thresh_db=-65.0, pre_ms=0.2, sr=SR)
            y = dsp.apply_fades(y, in_ms=0.4, out_ms=18.0, sr=SR)
            y = _rms_normalize_guitar(y, SR, t0_s=0.005, t1_s=0.14, target_rms=0.35, max_peak=0.94)

            samp = Sample(name=f"mut_{v_tag}_{root}"[:20], data=y, rate=SR, root=root, loop=None)

            # Keep max trim <= 0 dB so SF3 attenuation never clips below 0 dB
            level_trim = float(np.clip(+0.10 * (root - 76), -3.8, 0.0)) + v_trim
            zones.append(Zone(
                sample=samp,
                key=(k_lo, k_hi),
                vel=(v_lo, v_hi),
                gain_db=level_trim,
                pan=0.0,
                attack=0.001,
                decay=0.0,
                sustain_db=0.0,
                release=0.09,
                cutoff_hz=4200.0,
                vel_to_cutoff_cents=-1800.0,
                reverb=0.08,
                chorus=0.04,
            ))

    return Patch(bank=0, program=28, name="Muted Guitar", zones=zones, quality=4.5, gain_db=-0.2)


# ---------------------------------------------------------------------------
# 0:29 Overdrive Guitar (Edge-of-breakup to singing Marshall crunch, mid-focused)
# ---------------------------------------------------------------------------

def build_overdrive_guitar() -> Patch:
    roots = [36, 42, 48, 54, 60, 66, 72, 80]
    ranges = _key_ranges(roots, lo=24, hi=100)

    # Classic open-back / 4x12 Greenback crunch cab: full 85-220 Hz low-end warmth,
    # singing 1.2-4.8 kHz crunch, natural speaker roll-off above 5.4 kHz
    od_cab_eq = [
        (30.0, -18.0),
        (60.0, -1.5),
        (98.0, +7.2),
        (175.0, +5.5),
        (380.0, +0.5),
        (900.0, +2.0),
        (1850.0, +5.5),
        (3300.0, +6.5),
        (4800.0, +3.2),
        (6500.0, -13.0),
        (8800.0, -30.0),
        (12000.0, -45.0),
    ]
    cab_modes = [
        (102.0, 4.5, +2.6),
        (220.0, 5.5, +1.2),
    ]

    vel_layers = [
        # tag, vel,    p_hard, bright, stg1, stg2, mid_db, brt_db, s_comp, v_trim
        ("lo", (0, 82),   0.74, 0.70, 3.8, 2.0, +2.0, +5.8, 0.14, -0.3),
        ("hi", (83, 127), 0.86, 0.78, 5.4, 2.6, +3.0, +6.8, 0.24,  0.0),
    ]

    zones: list[Zone] = []
    for v_tag, (v_lo, v_hi), p_hard, bright_base, stg1, stg2, mid_db, brt_db, s_comp, v_trim in vel_layers:
        for root, (k_lo, k_hi) in zip(roots, ranges):
            f0 = dsp.midi_to_hz(root)
            rng = np.random.default_rng(2900 + root + (100 if v_tag == "hi" else 0))

            t60 = float(np.clip(5.6 - 0.036 * (root - 38), 2.8, 6.0))
            bright = float(np.clip(bright_base + 0.002 * max(0, root - 54), 0.64, 0.82))

            raw = _dual_waveguide_string(
                f0, dur_s=3.0, sr=SR, rng=rng,
                t60_s=t60,
                brightness=bright,
                pick_pos=0.13,
                stiffness=0.00014,
                pick_hardness=p_hard,
                scrape_level=0.38,
                thump_level=0.18,
                pol_detune_cents=0.40,
                pol_mix=0.40,
            )

            # Subtle low-end body/cab thump (70-130 Hz) on pick attack for realistic amp weight
            n_r = len(raw)
            t_r = np.arange(n_r, dtype=np.float64) / SR
            body_thump = (
                np.sin(2.0 * np.pi * 96.0 * t_r) * np.exp(-t_r / 0.045)
                + 0.6 * np.sin(2.0 * np.pi * 145.0 * t_r) * np.exp(-t_r / 0.035)
            )
            raw = raw + 0.12 * body_thump * (np.max(np.abs(raw)) + 1e-9)

            y = _pickup_filter(
                raw, f0, SR,
                pickup_pos=0.12,
                comb_depth=0.40,
                res_hz=3850.0 if root >= 54 else 3500.0,
                res_q=1.70,
                humbucker=True,
            )

            pre_hp = 55.0 if root < 52 else 52.0
            extra_brt = 2.6 if root >= 54 else 0.8
            y = _tube_amp(
                y, SR,
                pre_hp_hz=pre_hp,
                pre_mid_hz=900.0,
                pre_mid_db=mid_db,
                stage1_drive=stg1,
                stage1_bias=0.16,
                inter_hp_hz=52.0,
                inter_lp_hz=7600.0,
                inter_bright_hz=2800.0,
                inter_bright_db=brt_db + extra_brt,
                stage2_drive=stg2,
                stage2_bias=0.11,
                sag=0.20,
                sustain_comp=s_comp,
            )

            y = _cabinet_filter(y, SR, od_cab_eq, cab_modes=cab_modes, cab_mix=0.16)

            samp, ls_actual = _build_looped_sample(
                y, f0, SR,
                name=f"od_{v_tag}_{root}",
                root=root,
                loop_start_s=1.25,
                loop_dur_s=0.72,
                xfade_s=0.16,
                target_rms=0.22,
            )

            env_decay = float(np.clip(13.5 - 0.07 * (root - 40), 8.5, 15.0))
            # Per-zone trim to keep k36..k72 all within ~1 dB of REF
            od_trims = {36: -1.6, 42: +0.2, 48: +0.4, 54: +1.5, 60: -1.0, 66: -0.8, 72: -0.2, 80: -0.2}
            level_trim = od_trims.get(root, 0.0) + v_trim

            for pan, detune in ((-0.20, -1.4), (+0.20, +1.4)):
                zones.append(Zone(
                    sample=samp,
                    key=(k_lo, k_hi),
                    vel=(v_lo, v_hi),
                    gain_db=level_trim - 3.0,
                    pan=pan,
                    tune_cents=detune,
                    attack=0.001,
                    hold=ls_actual,
                    decay=env_decay,
                    sustain_db=-34.0,
                    release=0.26,
                    cutoff_hz=8400.0,
                    vel_to_cutoff_cents=-400.0,
                    reverb=0.14,
                    chorus=0.05,
                ))

    return Patch(bank=0, program=29, name="Overdrive Guitar", zones=zones, quality=5.0, gain_db=-3.1)


# ---------------------------------------------------------------------------
# 0:30 Distortion Guitar (High-gain, tight low end, saturated sustain, distinct from 0:29)
# ---------------------------------------------------------------------------

def build_distortion_guitar() -> Patch:
    roots = [36, 42, 48, 54, 60, 66, 72, 80]
    ranges = _key_ranges(roots, lo=24, hi=100)

    # Modern 4x12 Celestion V30 high-gain cab: tight sub cut, massive 105-175 Hz chug,
    # pronounced 460 Hz mid-scoop, aggressive 2.4-3.8 kHz bite, steep cliff > 4.7 kHz
    dist_cab_eq = [
        (30.0, -28.0),
        (65.0, -8.5),
        (108.0, +6.5),
        (175.0, +3.5),
        (460.0, -6.5),
        (950.0, -1.5),
        (2400.0, +5.5),
        (3600.0, +4.8),
        (4700.0, -4.5),
        (6200.0, -26.0),
        (8800.0, -42.0),
        (12000.0, -54.0),
    ]
    cab_modes = [
        (105.0, 5.5, +2.6),
        (270.0, 6.5, +0.4),
    ]

    vel_layers = [
        # tag, vel,    p_hard, bright, stg1, stg2, stg3, mid_db, brt_db, s_comp, v_trim
        ("lo", (0, 82),   0.72, 0.58, 7.5, 4.0, 2.2, +1.5, +3.2, 0.44, -0.5),
        ("hi", (83, 127), 0.88, 0.68, 11.0, 5.8, 3.2, +2.5, +4.6, 0.56,  0.0),
    ]

    zones: list[Zone] = []
    for v_tag, (v_lo, v_hi), p_hard, bright_base, stg1, stg2, stg3, mid_db, brt_db, s_comp, v_trim in vel_layers:
        for root, (k_lo, k_hi) in zip(roots, ranges):
            f0 = dsp.midi_to_hz(root)
            rng = np.random.default_rng(3000 + root + (100 if v_tag == "hi" else 0))

            t60 = float(np.clip(6.8 - 0.042 * (root - 38), 3.4, 7.2))
            bright = float(np.clip(bright_base - 0.002 * max(0, 56 - root), 0.44, 0.72))

            raw = _dual_waveguide_string(
                f0, dur_s=3.1, sr=SR, rng=rng,
                t60_s=t60,
                brightness=bright,
                pick_pos=0.10,
                stiffness=0.00015,
                pick_hardness=p_hard,
                scrape_level=0.28,
                pol_detune_cents=0.48,
                pol_mix=0.45,
            )

            y = _pickup_filter(
                raw, f0, SR,
                pickup_pos=0.10,
                comb_depth=0.40,
                res_hz=2900.0,
                res_q=1.70,
                humbucker=True,
            )

            pre_hp = 115.0 if root < 52 else 98.0
            y = _tube_amp(
                y, SR,
                pre_hp_hz=pre_hp,
                pre_mid_hz=1100.0,
                pre_mid_db=mid_db,
                stage1_drive=stg1,
                stage1_bias=0.22,
                inter_hp_hz=95.0,
                inter_lp_hz=5400.0,
                inter_bright_hz=2600.0,
                inter_bright_db=brt_db,
                stage2_drive=stg2,
                stage2_bias=0.15,
                stage3_drive=stg3,
                sag=0.34,
                sustain_comp=s_comp,
            )

            y = _cabinet_filter(y, SR, dist_cab_eq, cab_modes=cab_modes, cab_mix=0.18)

            samp, ls_actual = _build_looped_sample(
                y, f0, SR,
                name=f"dst_{v_tag}_{root}",
                root=root,
                loop_start_s=1.30,
                loop_dur_s=0.75,
                xfade_s=0.16,
                target_rms=0.22,
            )

            env_decay = float(np.clip(20.0 - 0.10 * (root - 40), 12.5, 22.0))
            level_trim = v_trim

            for pan, detune in ((-0.32, -2.0), (+0.32, +2.0)):
                zones.append(Zone(
                    sample=samp,
                    key=(k_lo, k_hi),
                    vel=(v_lo, v_hi),
                    gain_db=level_trim - 3.0,
                    pan=pan,
                    tune_cents=detune,
                    attack=0.001,
                    hold=ls_actual,
                    decay=env_decay,
                    sustain_db=-24.0,
                    release=0.28,
                    cutoff_hz=6600.0,
                    vel_to_cutoff_cents=-900.0,
                    reverb=0.14,
                    chorus=0.06,
                ))

    return Patch(bank=0, program=30, name="Distortion Guitar", zones=zones, quality=4.7, gain_db=-2.8)


# ---------------------------------------------------------------------------
# Registry
# ---------------------------------------------------------------------------

INSTRUMENTS: dict[str, Spec] = {
    "0:26": Spec(
        build=build_jazz_guitar,
        name="Jazz Guitar",
        role="hollowbody archtop jazz guitar (neck humbucker, flatwounds, tone rolled off)",
        method="2-vel dual-polarization waveguide + neck humbucker comb/RLC + archtop body IR + warm clean tube + 12in cab EQ",
        budget_kb=230,
        replaces=["1:26"],
    ),
    "0:27": Spec(
        build=build_clean_guitar,
        name="Clean Guitar",
        role="Strat/Tele clean electric guitar into clean tube amp with subtle stereo width",
        method="2-vel dual-polarization waveguide + single-coil RLC + clean tube amp/sag + 12in open-back cab + stereo chorus",
        budget_kb=380,
        replaces=["1:27"],
    ),
    "0:28": Spec(
        build=build_muted_guitar,
        name="Muted Guitar",
        role="tight percussive palm-muted guitar for funk, reggae skank, and pop",
        method="2-vel heavily damped waveguide + palm chuck transient + single-coil pickup + punchy clean cab",
        budget_kb=120,
        replaces=["1:28"],
    ),
    "0:29": Spec(
        build=build_overdrive_guitar,
        name="Overdrive Guitar",
        role="dynamic edge-of-breakup to singing crunch overdrive guitar",
        method="2-vel dual-polarization waveguide + PAF humbucker + cascaded asymmetric tube amp + 4x12 Greenback cab",
        budget_kb=300,
        replaces=["1:29"],
    ),
    "0:30": Spec(
        build=build_distortion_guitar,
        name="Distortion Guitar",
        role="high-gain tight low-end distortion guitar with saturated singing sustain",
        method="2-vel dual-polarization waveguide + bridge ceramic humbucker + 3-stage high-gain tube amp + 4x12 V30 cab",
        budget_kb=300,
        replaces=["1:30"],
        added=True,
    ),
}
