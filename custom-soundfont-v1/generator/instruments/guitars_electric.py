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
                neck_trim = -0.4
            else:
                neck_trim = +4.0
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

    patch = Patch(bank=0, program=26, name="Jazz Guitar", zones=zones, quality=5.3, gain_db=-2.5)
    return dsp._taper_zone_edges(patch, {70: 5.6})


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
        ("lo", (0, 82),   0.48, 0.50, 0.16, 2600.0, 1.20, 1.18, -0.2),
        ("hi", (83, 127), 0.72, 0.62, 0.24, 3100.0, 1.30, 1.45,  0.0),
    ]

    zones: list[Zone] = []
    for v_tag, (v_lo, v_hi), p_hard, bright_base, scrape, res_hz, res_q, drv, v_trim in vel_layers:
        for root, (k_lo, k_hi) in zip(roots, ranges):
            f0 = dsp.midi_to_hz(root)
            rng = np.random.default_rng(2700 + root + (100 if v_tag == "hi" else 0))

            t60 = float(np.clip(8.0 - 0.032 * (root - 40), 5.0, 8.3))
            bright = float(np.clip(bright_base + 0.07 - 0.0008 * (root - 55), 0.38, 0.74))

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
            y = dsp.fade_in(y, 9.0 if root < 55 else 5.5, sr=SR)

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
                neck_trim -= 1.55
            elif 48 <= root <= 70:
                neck_trim += 0.55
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

    patch = Patch(bank=0, program=27, name="Clean Guitar", zones=zones, quality=5.3, gain_db=-5.0)
    return dsp._taper_zone_edges(patch, {48: 2.4})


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
            t60 = float(np.clip(0.88 - 0.007 * (root - 42), 0.40, 0.90))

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
            tau_damp = 0.55  # The string already loses energy into the palm.
            y = y * np.exp(-t_y / tau_damp)
            y = dsp.trim_leading_silence(y, thresh_db=-65.0, pre_ms=0.2, sr=SR)
            y = dsp.apply_fades(y, in_ms=7.0, out_ms=48.0, sr=SR)
            y = _rms_normalize_guitar(y, SR, t0_s=0.005, t1_s=0.14, target_rms=0.36, max_peak=0.96)

            samp = Sample(name=f"mut_{v_tag}_{root}"[:20], data=y, rate=SR, root=root, loop=None)

            # Keep max trim <= 0 dB so SF3 attenuation never clips below 0 dB
            level_trim = float(np.interp(root, [44, 50, 55, 60, 65, 70, 76], [-5.0, -5.0, -2.3, -2.1, -0.3, 0.0, 0.0])) + v_trim * 0.25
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

    patch = Patch(bank=0, program=28, name="Muted Guitar", zones=zones, quality=4.1, gain_db=-0.2)
    return dsp._taper_zone_edges(patch, {53: 3.3, 58: 1.5, 63: 2.7, 68: 1.5})


# ---------------------------------------------------------------------------
# Dedicated physical modeling chain for 0:29 Overdrive & 0:30 Distortion
# (Kept strictly separate from 0:26-0:28 so their packs stay byte-identical.)
#
# Architecture (Pass 5 — physical waveguide + circuit-staged 12AX7 + 4x12 IR):
#   1. Physical dual-polarization Karplus-Strong / digital waveguide string
#      (vertical fast-decay punch + horizontal long-sustain shimmer, zero-mean
#      micro-detune for organic beating & two-stage decay, pluck-tension pitch
#      snap, pick-on-winding noise circulating inside the string, integrated
#      low-mid body impact thump & woody midrange plectrum tick, subtle
#      mahogany solidbody wood resonance).
#   2. Magnetic humbucker spatial pickup comb (balanced fundamental/low-mid
#      body) + pole-aperture LPF + RLC coil resonance + mild flux saturation.
#   3. 8x-oversampled (256 kHz) cascaded 12AX7 triode amplifier: single tight
#      input HPF (preserves 82-150 Hz power-chord chest), asymmetric triode
#      stages with dynamic grid-current bias shift (pick bloom & compression),
#      real interstage voltage dividers + Miller capacitance LPFs (prevents
#      brickwall square-wave railing so the 2nd harmonic stays rich and the
#      tone naturally un-clips & warms up over 0.1->4.0 s), passive FMV tone
#      stack, tube rectifier sag, and push-pull EL34/6L6 power stage.
#   4. Real causal 68 ms 4x12 speaker cabinet + dual-mic IR (Celestion G12M-25
#      Greenback for 0:29, Vintage 30 for 0:30): closed-back ~100 Hz resonance,
#      12" paper-cone breakup peaks & nodal notches, steep >4.1 kHz cliff
#      (zero raw amp fizz), SM57 off-axis + Royer R-121 ribbon blend, birch
#      enclosure cavity modes, and tight studio booth early reflections.
#   5. Long naturally evolving unlooped samples (5.4-7.4 s), 3 velocity layers
#      hitting the same unified amp/cab at soft/medium/hard string levels,
#      dead-center mono (zero FluidSynth dry reverb smear), natural damped stop.
# ---------------------------------------------------------------------------

_DRV_CAB_CACHE: dict[tuple[str, int], np.ndarray] = {}


def _drv_guitar_length_mm(midi: float) -> tuple[float, float]:
    """Smooth effective vibrating string length (mm) and wound-string factor [0..1]."""
    eff_frets = max(0.0, (float(midi) - 42.0) * 0.42)
    length_mm = float(np.clip(648.0 * (2.0 ** (-eff_frets / 12.0)), 255.0, 648.0))
    wound = float(np.clip((55.0 - float(midi)) / 6.0, 0.0, 1.0))
    return length_mm, wound


def _drv_pluck_excitation(
    f0: float,
    sr: int,
    rng: np.random.Generator,
    *,
    vel_norm: float,
    wound: float,
    scrape_amt: float,
) -> np.ndarray:
    """Physical plectrum velocity pulse + pick-on-winding noise burst for waveguide."""
    period = sr / max(f0, 35.0)
    n_exc = int(np.clip(round(period * 1.15), int(0.0020 * sr), int(0.018 * sr)))
    t = np.arange(n_exc, dtype=np.float64) / sr

    # Asymmetric plucked-string velocity pulse (tighter/brighter when picked hard)
    pulse_ms = float(np.clip(2.6 - 1.35 * vel_norm - 0.0014 * f0, 0.70, 2.9))
    n_p = max(6, min(n_exc, int(round(pulse_ms * 0.001 * sr))))
    u = np.linspace(0.0, 1.0, n_p, dtype=np.float64)
    pulse = np.sin(math.pi * (u ** 0.74)) ** 1.30
    exc = np.zeros(n_exc, dtype=np.float64)
    exc[:n_p] = pulse

    # Pick-on-winding noise circulating inside the waveguide (natural string texture)
    noise = dsp.band_noise(n_exc, 320.0, min(2200.0 + 1400.0 * vel_norm, 0.42 * sr), sr=sr, rng=rng, slope_db_oct=-2.5)
    tau_n = 0.0020 + 0.0024 * (1.0 - vel_norm) + 0.0012 * wound
    env_n = np.exp(-t / tau_n)
    if wound > 0.05:
        f_zip = 780.0 + 320.0 * vel_norm + rng.uniform(-45.0, 45.0)
        env_n *= (1.0 - 0.25 * wound) + (0.25 * wound) * np.sin(2.0 * math.pi * f_zip * t)
    exc += scrape_amt * (0.55 + 0.65 * vel_norm) * noise * env_n

    exc -= np.mean(exc)
    pk = float(np.max(np.abs(exc)))
    if pk > 1e-12:
        exc /= pk
    return exc


def _drv_apply_tension_snap(x: np.ndarray, sr: int, bend_cents: float, tau_s: float) -> np.ndarray:
    """Apply clean 4x-oversampled pluck-tension pitch snap on the first 75 ms (0c steady-state)."""
    if bend_cents <= 0.1 or len(x) < 128:
        return x
    n_seg = min(len(x), int(round(0.090 * sr)))
    os_f = 4
    sr_os = sr * os_f
    head_os = signal.resample_poly(x[:n_seg], os_f, 1)
    n_os = len(head_os)
    t_os = np.arange(n_os, dtype=np.float64) / sr_os
    # Instantaneous rate ratio > 1 at t=0 decaying smoothly to 1.0
    # Smooth window ensures phase offset returns cleanly to integer continuity
    decay = np.exp(-t_os / max(tau_s, 0.004))
    ratio = 2.0 ** ((bend_cents * decay) / 1200.0)
    # Integrate backward from end of window so the seam at n_os-1 matches x[n_seg-1] exactly!
    dt = np.cumsum(ratio)
    dt = dt - dt[-1] + (n_os - 1.0)
    src_idx = np.clip(dt, 0.0, n_os - 1.0)
    warped_os = np.interp(src_idx, np.arange(n_os, dtype=np.float64), head_os)
    warped = signal.resample_poly(warped_os, 1, os_f)[:n_seg]

    out = x.copy()
    xf = min(n_seg // 4, int(round(0.012 * sr)))
    if xf > 4:
        w = 0.5 * (1.0 - np.cos(math.pi * np.linspace(0.0, 1.0, xf)))
        out[:n_seg - xf] = warped[:n_seg - xf]
        out[n_seg - xf:n_seg] = (1.0 - w) * warped[n_seg - xf:n_seg] + w * x[n_seg - xf:n_seg]
    else:
        out[:n_seg] = warped
    return out


def _drv_waveguide_brightness(f0: float, sr: int, tau_3k_s: float) -> float:
    """Exact dsp.waveguide_string brightness giving uniform physical HF decay tau_3k_s at 3 kHz.

    Because the 1-zero loop loss filter acts f0 times/second, higher strings need smaller b_lp
    (higher brightness) so steel-string harmonics decay naturally across the whole fretboard.
    """
    f_ref = min(3000.0, 0.35 * sr)
    w_r = 2.0 * math.pi * f_ref / sr
    c_r = max(1e-4, 1.0 - math.cos(w_r))
    b_lp = 1.0 / max(1e-4, float(f0) * float(tau_3k_s) * c_r)
    b_lp = float(np.clip(b_lp, 0.0025, 0.30))
    return float(np.clip(1.0 - b_lp / 0.49, 0.35, 0.995))


def _drv_waveguide_string(
    root: int,
    dur_s: float,
    sr: int,
    rng: np.random.Generator,
    *,
    vel_norm: float,
    pick_pos: float,
    t60_v: float,
    t60_h_mul: float,
    tau_3k_s: float,
    stiffness: float,
    scrape_amt: float,
    tick_lvl: float,
    thump_lvl: float,
    bend_cents: float,
    body_mix: float = 0.12,
    feedback_bloom: float = 0.0,
) -> np.ndarray:
    """Physical dual-polarization waveguide steel guitar string + integrated pick onset."""
    f0 = dsp.midi_to_hz(root)
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / sr
    _, wound = _drv_guitar_length_mm(root)

    # Symmetric zero-mean polarization micro-detune -> 0.0c tuning bias + organic shimmer
    pol_det = (0.75 + 0.53 * wound) * rng.uniform(0.85, 1.15)
    r_det = 2.0 ** (pol_det / 1200.0)

    exc_v = _drv_pluck_excitation(f0, sr, rng, vel_norm=vel_norm, wound=wound, scrape_amt=scrape_amt)
    exc_h = _drv_pluck_excitation(f0, sr, rng, vel_norm=vel_norm * 0.92, wound=wound, scrape_amt=scrape_amt * 0.80)

    # Calibrate per-cycle HF loop damping to physical steel-string decay at 3 kHz
    br_v = _drv_waveguide_brightness(f0, sr, tau_3k_s)
    br_h = _drv_waveguide_brightness(f0, sr, tau_3k_s * 1.18)

    # Vertical plane: faster initial bridge-coupled decay, punchier attack
    # Horizontal plane: slower parallel decay (1.55x longer), long singing sustain
    st_eff = float(np.clip(stiffness * (0.65 + 0.55 * (1.0 - wound)), 0.0, 0.08))
    s_v = dsp.waveguide_string(
        f0 / r_det, n, sr,
        t60_s=t60_v,
        brightness=br_v,
        pick_pos=pick_pos,
        stiffness=st_eff,
        excitation=exc_v,
        rng=rng,
    )
    s_h = dsp.waveguide_string(
        f0 * r_det, n, sr,
        t60_s=t60_v * t60_h_mul,
        brightness=br_h,
        pick_pos=min(0.42, pick_pos * 1.09),
        stiffness=st_eff * 0.85,
        excitation=exc_h,
        rng=rng,
    )

    # Horizontal polarization enters slightly softer and carries the warm sustaining body
    y = s_v + 0.65 * s_h

    # Subtle solidbody mahogany wood resonance (organic low-mid cohesion)
    if body_mix > 0.0:
        wood_modes = [(132.0, 5.2, +1.6), (268.0, 6.5, +0.9), (485.0, 7.5, -0.5)]
        w_ir = dsp.body_ir(wood_modes, sr=sr, dur_s=0.045, direct=0.82)
        y = dsp.convolve_body(y, w_ir, mix=body_mix, preserve_rms=True)

    # Pluck tension pitch-snap (fast 10-14 ms decay -> tactile steel twang, <0.5c steady pitch)
    bend_c = bend_cents * (0.45 + 0.65 * vel_norm) * (1.0 + 0.25 * wound)
    y = _drv_apply_tension_snap(y, sr, bend_c, tau_s=0.010 + 0.004 * wound)

    # Subtle amp-to-string acoustic sustain bloom (fundamental / 2nd harmonic support on 0:30)
    if feedback_bloom > 0.0:
        s_early = float(np.sqrt(np.mean(y[int(0.04 * sr):int(0.24 * sr)] ** 2) + 1e-18))
        f_fb = f0 if root >= 50 else 2.0 * f0
        fb_sig = dsp.biquad(y, "bp", min(f_fb, 0.40 * sr), sr=sr, q=4.5)
        fb_rms = float(np.sqrt(np.mean(fb_sig[int(0.05 * sr):int(0.30 * sr)] ** 2) + 1e-18))
        if fb_rms > 1e-12:
            t_pk = 1.05 + 0.30 * wound
            fb_env = feedback_bloom * (t / t_pk) * np.exp(1.0 - t / t_pk)
            y = y + (s_early / fb_rms) * fb_env * fb_sig

    # A stiff string's upper partials run ahead of the harmonic grid. Let their
    # phase move through the clipper rather than driving it with a fixed cycle.
    # The fundamental stays with the two waveguides.
    harmonics = np.arange(2, 13)
    dispersion = (0.00013 + 0.00012 * wound) * rng.uniform(0.8, 1.2)
    freqs = f0 * harmonics * np.sqrt(1 + dispersion * (harmonics**2 - 1))
    secondary = dsp.additive(
        freqs, np.sin(math.pi * pick_pos * harmonics) / harmonics,
        t60_v / (1 + 0.034 * harmonics**2), n, sr=sr,
        phases=rng.uniform(0, 2 * math.pi, len(freqs)), attack_s=0.004,
    )
    body = slice(int(.04 * sr), int(.22 * sr))
    y += secondary * (0.24 * dsp.rms(y[body]) / dsp.rms(secondary[body]))

    # The section of string between fret and nut also moves at release. A
    # little of that energy returns through the neck, producing a short
    # inharmonic rasp in the amp. The upper strings carry more of it.
    length_mm, _ = _drv_guitar_length_mm(root)
    back_hz = f0 * length_mm / max(95, 648 - length_mm)
    back = dsp.additive(
        back_hz * np.array([1, 2.006, 3.022, 4.048]),
        [1, .46, .26, .17], [1.45, .87, .61, .43], n, sr=sr,
        phases=rng.uniform(0, 2 * math.pi, 4), attack_s=.014,
    )
    y += (.125 - .07 * wound) * dsp.rms(y[body]) * back

    # Natural physical stick-slip string launch & 4x12 speaker-cone acceleration:
    #   0..t_slip (~9-11 ms): tactile un-crushed plectrum touch & mahogany body thump
    #   t_slip..t_slip+atk_ms: string snaps off pick -> blooms smoothly into full tube crunch!
    t_slip_s = float(np.clip(0.0102 * wound + 0.0098 * (1.0 - wound) - 0.0008 * vel_norm, 0.0085, 0.0110))
    n_slip = int(round(t_slip_s * sr))
    atk_ms = float(np.clip(20.5 * wound + 18.8 * (1.0 - wound) - 1.4 * vel_norm, 16.8, 21.5))
    y = dsp.fade_in(y, atk_ms, sr=sr, curve="cos")
    if 0 < n_slip < n:
        y_del = np.zeros_like(y)
        y_del[n_slip:] = y[:n - n_slip]
        y = y_del

    s_ref = float(np.sqrt(np.mean(y[int(0.044 * sr):int(0.22 * sr)] ** 2) + 1e-18))

    # --- Integrated Stick-Slip Plectrum Contact & Mahogany Body Thump Onset ---
    # Calibrated below preamp rail (~-22..-26 dB pre-amp) so the initial 0..10 ms pick
    # contact stays articulate and woody while body thump blooms naturally into 20-80 ms.
    n_pk = min(n, int(0.095 * sr))
    tp = np.arange(n_pk, dtype=np.float64) / sr

    # 1. Warm low-mid pick/body impact thump (blooms smoothly into 20-60 ms 4x12 chest)
    f_th1 = 92.0 + 14.0 * (1.0 - wound)
    f_th2 = 168.0 + 22.0 * (1.0 - wound)
    th_env = (1.0 - np.exp(-tp / 0.0115)) * np.exp(-tp / 0.046)
    thump = th_env * (
        0.88 * np.sin(2.0 * math.pi * f_th1 * tp)
        + 0.34 * np.sin(2.0 * math.pi * f_th2 * tp) * np.exp(-tp / 0.022)
    )

    # 2. Compact woody plectrum contact-drag & release tick (500-2100 Hz)
    tick_hi = 1620.0 + 460.0 * vel_norm
    tick_n = dsp.band_noise(n_pk, 480.0, tick_hi, sr=sr, rng=rng, slope_db_oct=-3.5)
    pre_c = 0.18 + 0.82 * np.clip(tp / max(t_slip_s, 0.002), 0.0, 1.0)
    post_c = np.exp(-np.maximum(0.0, tp - t_slip_s) / (0.0032 + 0.0012 * wound))
    tick_env = pre_c * post_c * (1.0 - np.exp(-tp / 0.0014))
    t_rel = np.maximum(0.0, tp - t_slip_s)
    f_wood = 1180.0 + 260.0 * vel_norm + rng.uniform(-55.0, 55.0)
    tick_snap = np.where(tp >= t_slip_s, np.sin(2.0 * math.pi * f_wood * t_rel) * np.exp(-t_rel / 0.0025), 0.0)
    tick = 0.72 * tick_n * tick_env + 0.28 * tick_snap

    th_scale = thump_lvl * (0.68 + 0.32 * vel_norm) * s_ref
    tk_scale = tick_lvl * (0.64 + 0.36 * vel_norm) * s_ref
    y[:n_pk] += th_scale * thump + tk_scale * tick

    # Pick rake and a brief rattle against the next fret, before saturation.
    rake = dsp.band_noise(n_pk, 510, 4300, sr=sr, rng=rng, slope_db_oct=-2.0)
    contact = dsp.exp_env(n_pk, t_slip_s, 0.069, sr=sr)
    buzz = dsp.band_noise(n, 160, 3200, sr=sr, rng=rng, slope_db_oct=-3.0)
    y[:n_pk] += s_ref * (0.085 + 0.08 * vel_norm) * rake * contact
    y += s_ref * buzz * dsp.exp_env(n, 0.013, 0.95, sr=sr) * (0.045 + 0.03 * wound)
    return dsp.dc_block(y, sr=sr, hz=20.0)


def _drv_pickup(
    x: np.ndarray,
    root: int,
    sr: int,
    *,
    base_pos: float,
    comb_depth: float,
    res_hz: float,
    res_q: float,
    aperture_lp_hz: float = 5400.0,
    mag_sat: float = 0.0,
) -> np.ndarray:
    """Magnetic humbucker spatial sensing comb + pole aperture LPF + RLC coil resonance."""
    f0 = dsp.midi_to_hz(root)
    length_mm, _ = _drv_guitar_length_mm(root)
    # Effective pickup fraction grows gently up the neck as vibrating length shortens
    pu_pos = float(np.clip(base_pos * (648.0 / length_mm) ** 0.55, 0.14, 0.42))

    y = x.copy()
    d_pu = pu_pos * (sr / max(f0, 35.0))
    if 1.0 <= d_pu < len(y) * 0.25:
        di = int(math.floor(d_pu))
        df = d_pu - di
        delayed = np.zeros_like(y)
        if di + 1 < len(y):
            delayed[di:] += (1.0 - df) * y[:len(y) - di]
            delayed[di + 1:] += df * y[:len(y) - di - 1]
        y = y - comb_depth * delayed

    # Dual-coil humbucker magnetic aperture smoothing (tames raw ultra-high string hash)
    y = dsp.lowpass(y, min(aperture_lp_hz, 0.43 * sr), sr=sr, order=1)
    # Inductance-capacitance RLC resonance
    y = dsp.biquad(y, "lp", min(res_hz, 0.43 * sr), sr=sr, q=res_q)

    if mag_sat > 0.01:
        ref = float(np.sqrt(np.mean(y[:min(len(y), int(0.25 * sr))] ** 2) + 1e-18)) * 3.0
        u = y / max(ref, 1e-9)
        y = dsp.soft_clip(u, drive=1.0 + mag_sat, asym=0.07, oversample=4) * ref

    return dsp.dc_block(y, sr=sr, hz=20.0)


def _drv_triode_stage_os(
    x_os: np.ndarray,
    sr_os: int,
    os_factor: int,
    *,
    drive: float,
    bias: float,
    neg_knee: float = 1.85,
    dyn_bias_amt: float = 0.26,
    dyn_rel_ms: float = 105.0,
    out_pad: float = 0.58,
    inter_hp_hz: float = 38.0,
    miller_lp_hz: float = 4200.0,
) -> np.ndarray:
    """Single 12AX7 triode stage at 8x oversampling (256 kHz) with asymmetric cutoff,
    dynamic grid-current bias shift, interstage voltage divider, and Miller LPF."""
    if dyn_bias_amt > 0.0:
        sr_base = sr_os / os_factor
        x_dec = x_os[::os_factor]
        # Grid current flows when signal drives grid positive past ~0.25 V
        grid_cur = np.maximum(0.0, drive * x_dec + bias - 0.25)
        fc_rel = min(1.0 / (2.0 * math.pi * 0.001 * dyn_rel_ms), 0.4 * sr_base)
        b_e, a_e = signal.butter(1, fc_rel / (0.5 * sr_base))
        env_base = signal.lfilter(b_e, a_e, grid_cur)
        idx = np.linspace(0.0, len(env_base) - 1.0, len(x_os), dtype=np.float64)
        b_dyn = np.minimum(np.interp(idx, np.arange(len(env_base), dtype=np.float64), env_base), 1.10)
    else:
        b_dyn = 0.0

    # Asymmetric triode transfer:
    #   v >= 0: smooth grid-conduction clamp (tanh)
    #   v <  0: wider soft cutoff knee (neg_knee ~ 1.8-2.1) -> rich warm 2nd harmonic!
    v = drive * x_os + bias - dyn_bias_amt * b_dyn
    pos = np.tanh(v)
    av = np.abs(v)
    neg = v / np.power(1.0 + np.power(av / neg_knee, 1.65), 1.0 / 1.65)
    y = np.where(v >= 0.0, pos, neg)

    z0 = math.tanh(bias) if bias >= 0.0 else bias / ((1.0 + (abs(bias) / neg_knee) ** 1.65) ** (1.0 / 1.65))
    y = (y - z0) * out_pad

    if inter_hp_hz > 15.0:
        b_hp, a_hp = signal.butter(1, inter_hp_hz / (0.5 * sr_os), btype="high")
        y = signal.lfilter(b_hp, a_hp, y)

    if miller_lp_hz < 0.42 * sr_os:
        b_lp, a_lp = signal.butter(1, miller_lp_hz / (0.5 * sr_os), btype="low")
        y = signal.lfilter(b_lp, a_lp, y)

    return y


def _drv_tube_amp_8x(
    x: np.ndarray,
    sr: int,
    *,
    input_gain: float,
    pre_hp_hz: float,
    pre_mid_hz: float,
    pre_mid_db: float,
    bright_hz: float,
    bright_db: float,
    stages: list[tuple[float, float, float, float, float, float, float]],
    tone_bass_db: float,
    tone_mid_hz: float,
    tone_mid_db: float,
    tone_treble_db: float,
    pwr_drive: float,
    pwr_asym: float,
    sag_amt: float,
    spk_res_hz: float,
    spk_res_db: float,
    spk_pres_db: float,
) -> np.ndarray:
    """Circuit-staged 8x-oversampled (256 kHz) tube guitar amplifier."""
    i0 = min(len(x) - 1, int(0.030 * sr))
    i1 = min(len(x), max(i0 + 64, int(0.22 * sr)))
    body_rms = float(np.sqrt(np.mean(x[i0:i1] ** 2) + 1e-18))
    y0 = x * (0.28 * input_gain / body_rms)

    # Single gentle input HPF (keeps E2=82 Hz & A2=110 Hz chest muscular, never flubby)
    if pre_hp_hz > 20.0:
        y0 = dsp.highpass(y0, pre_hp_hz, sr=sr, order=1)
    if abs(pre_mid_db) > 0.05:
        y0 = dsp.biquad(y0, "peak", pre_mid_hz, sr=sr, q=0.80, gain_db=pre_mid_db)
    if abs(bright_db) > 0.05:
        y0 = dsp.biquad(y0, "highshelf", bright_hz, sr=sr, q=0.72, gain_db=bright_db)

    os_fac = 8
    sr_os = sr * os_fac
    y = signal.resample_poly(y0, os_fac, 1)

    for (drv, bias, knee, dyn_b, out_pad, hp_hz, lp_hz) in stages:
        y = _drv_triode_stage_os(
            y, sr_os, os_fac,
            drive=drv,
            bias=bias,
            neg_knee=knee,
            dyn_bias_amt=dyn_b,
            dyn_rel_ms=105.0,
            out_pad=out_pad,
            inter_hp_hz=hp_hz,
            miller_lp_hz=lp_hz,
        )

    # Passive FMV tone stack (post-preamp, pre-power-amp; preserves woody mids)
    if abs(tone_bass_db) > 0.05:
        y = dsp.biquad(y, "lowshelf", 155.0, sr=sr_os, q=0.72, gain_db=tone_bass_db)
    if abs(tone_mid_db) > 0.05:
        y = dsp.biquad(y, "peak", tone_mid_hz, sr=sr_os, q=0.82, gain_db=tone_mid_db)
    if abs(tone_treble_db) > 0.05:
        y = dsp.biquad(y, "peak", 2500.0, sr=sr_os, q=0.75, gain_db=tone_treble_db)

    # Tube rectifier power-supply sag (fast pick punch through, smooth musical bloom)
    if sag_amt > 0.0:
        y_dec = np.abs(y[::os_fac])
        fc_sag = min(1.0 / (2.0 * math.pi * 0.135), 0.4 * sr)
        b_s, a_s = signal.butter(1, fc_sag / (0.5 * sr))
        env_s = signal.lfilter(b_s, a_s, y_dec)
        d_s = max(1, int(0.014 * sr))
        env_del = np.zeros_like(env_s)
        if d_s < len(env_s):
            env_del[d_s:] = env_s[:-d_s]
        g_base = 1.0 / (1.0 + sag_amt * np.maximum(0.0, env_del / 0.24 - 0.25))
        idx = np.linspace(0.0, len(g_base) - 1.0, len(y), dtype=np.float64)
        g_os = np.interp(idx, np.arange(len(g_base), dtype=np.float64), g_base)
        y = y * g_os

    # Push-pull EL34/6L6 power stage + phase-inverter warmth (keeps 2nd harmonic intact!)
    if pwr_drive > 0.5:
        v = pwr_drive * y + pwr_asym
        y = (np.tanh(v) - math.tanh(pwr_asym)) / math.tanh(pwr_drive)

    y = signal.resample_poly(y, 1, os_fac)
    if len(y) > len(x):
        y = y[:len(x)]
    elif len(y) < len(x):
        y = np.pad(y, (0, len(x) - len(y)))

    # Tube output-transformer × reactive speaker-impedance damping resonance
    if abs(spk_res_db) > 0.05:
        y = dsp.biquad(y, "peak", spk_res_hz, sr=sr, q=1.65, gain_db=spk_res_db)
    if abs(spk_pres_db) > 0.05:
        y = dsp.biquad(y, "peak", 2850.0, sr=sr, q=0.82, gain_db=spk_pres_db)

    return dsp.dc_block(y, sr=sr, hz=20.0)


def _drv_make_cabinet_ir(kind: str, sr: int) -> np.ndarray:
    """Synthesize a physically authentic 68 ms causal 4x12 speaker cabinet + dual-mic IR."""
    cache_key = (kind, sr)
    if cache_key in _DRV_CAB_CACHE:
        return _DRV_CAB_CACHE[cache_key]

    rng = np.random.default_rng(29510 if kind == "greenback" else 30510)
    dur_s = 0.068
    n = int(round(dur_s * sr))
    imp = np.zeros(n, dtype=np.float64)
    imp[0] = 1.0

    if kind == "greenback":
        # 4x12 Celestion G12M-25 Greenback (Marshall 1960A):
        # Muscular 92 Hz closed-back 4x12 chest, woody vocal 1-2 kHz throat,
        # lively 2.5-4.7 kHz close-mic crunch presence, steep paper-cone cliff > 5.7 kHz.
        sub_hp_hz = 42.0
        cab_res = (92.0, 1.38, +6.0)
        cliff1_hz, cliff1_ord = 5750.0, 3
        cliff2_hz, cliff2_ord = 7000.0, 2
        cone_filters = [
            ("peak", 160.0, 1.25, +1.6),
            ("peak", 355.0, 1.15, -1.8),
            ("peak", 880.0, 1.40, +2.0),
            ("peak", 1420.0, 1.55, +5.4),
            ("peak", 1880.0, 2.00, +2.0),
            ("peak", 2620.0, 2.00, +3.8),
            ("peak", 3650.0, 2.25, +3.8),
            ("peak", 4650.0, 2.40, +4.4),
            # Realistic 12" paper-cone nodal breakup notches
            ("peak", 580.0, 5.5, -2.0),
            ("peak", 1120.0, 6.2, -2.2),
            ("peak", 2140.0, 6.0, -2.8),
            ("peak", 3120.0, 6.0, -2.4),
        ]
        ribbon_mix = 0.20
        ribbon_delay_ms = 0.09
        room_mix = 0.16
    else:
        # 4x12 Celestion Vintage 30:
        # Muscular tight ~98 Hz low end (preserves E2=82 Hz & A2=110 Hz!), clean
        # 380 Hz mud control, thick 850-1600 Hz growl, iconic 2.4-3.7 kHz V30 bark,
        # ultra-steep speaker cliff > 4.4 kHz -> zero 6-10 kHz bees-in-a-jar fizz!
        sub_hp_hz = 52.0
        cab_res = (98.0, 1.50, +4.8)
        cliff1_hz, cliff1_ord = 4450.0, 4
        cliff2_hz, cliff2_ord = 5250.0, 2
        cone_filters = [
            ("peak", 175.0, 1.35, -0.2),
            ("peak", 380.0, 1.15, -3.2),
            ("peak", 920.0, 1.45, +2.2),
            ("peak", 1560.0, 1.75, +3.6),
            ("peak", 2580.0, 2.00, +6.8),
            ("peak", 3520.0, 2.25, +6.4),
            # V30 cone-nodal breakup notches
            ("peak", 640.0, 5.5, -2.2),
            ("peak", 1220.0, 6.0, -2.5),
            ("peak", 1980.0, 6.0, -2.8),
            ("peak", 3040.0, 6.2, -2.5),
        ]
        ribbon_mix = 0.15
        ribbon_delay_ms = 0.09
        room_mix = 0.15

    h = dsp.highpass(imp, sub_hp_hz, sr=sr, order=2)
    h = dsp.biquad(h, "peak", cab_res[0], sr=sr, q=cab_res[1], gain_db=cab_res[2])
    for fkind, fhz, fq, fdb in cone_filters:
        h = dsp.biquad(h, fkind, fhz, sr=sr, q=fq, gain_db=fdb)
    h = dsp.lowpass(h, cliff1_hz, sr=sr, order=cliff1_ord)
    h = dsp.lowpass(h, cliff2_hz, sr=sr, order=cliff2_ord)

    # Dual close mic capture: SM57 off-axis cap-edge + Royer R-121 warm ribbon
    h_57 = dsp.biquad(h, "peak", 135.0, sr=sr, q=1.0, gain_db=+0.6)
    h_57 = dsp.biquad(h_57, "peak", 3350.0, sr=sr, q=1.45, gain_db=+2.2)
    d_gr = max(1, int(round(0.00014 * sr)))
    if d_gr < n:
        h_57_g = np.zeros_like(h_57)
        h_57_g[d_gr:] = -0.10 * h_57[:-d_gr]
        h_57 = h_57 + h_57_g

    h_121 = dsp.lowpass(h, 2500.0, sr=sr, order=2)
    h_121 = dsp.biquad(h_121, "peak", 130.0, sr=sr, q=1.0, gain_db=+1.8)
    h_121 = dsp.biquad(h_121, "peak", 680.0, sr=sr, q=0.95, gain_db=+1.5)
    d_rib = ribbon_delay_ms * 0.001 * sr
    di = int(math.floor(d_rib))
    df = d_rib - di
    h_121_del = np.zeros_like(h_121)
    if di + 1 < n:
        h_121_del[di:] += (1.0 - df) * h_121[:n - di]
        h_121_del[di + 1:] += df * h_121[:n - di - 1]

    ir_direct = (1.0 - ribbon_mix) * h_57 + ribbon_mix * h_121_del

    # Birch 4x12 internal cabinet cavity resonances
    cav_modes = [(195.0, 6.2, 0.0), (390.0, 7.5, -2.5), (610.0, 8.5, -5.0)]
    cav_ir = dsp.body_ir(cav_modes, sr=sr, dur_s=0.035, direct=0.0)
    cav_part = signal.fftconvolve(ir_direct, cav_ir, mode="full")[:n]
    cav_rms = dsp.rms(cav_part)
    dir_rms = dsp.rms(ir_direct)
    if cav_rms > 1e-12:
        ir_direct = ir_direct + 0.12 * (dir_rms / cav_rms) * cav_part

    # Floor bounce + tight studio live-room early reflections (3..55 ms)
    er = np.zeros(n, dtype=np.float64)
    refl_specs = [
        (3.2,  -0.22, 3100.0),
        (5.8,  +0.16, 2700.0),
        (8.9,  -0.13, 2400.0),
        (12.6, +0.10, 2100.0),
        (16.8, -0.085, 1900.0),
        (21.5, +0.068, 1750.0),
        (27.0, -0.052, 1600.0),
        (33.4, +0.038, 1450.0),
        (41.0, -0.026, 1300.0),
        (49.5, +0.016, 1150.0),
    ]
    for d_ms, g_r, lp_r in refl_specs:
        d_s = int(round(d_ms * 0.001 * sr))
        if d_s < n:
            tap = dsp.lowpass(ir_direct, lp_r, sr=sr, order=1)
            er[d_s:] += g_r * tap[:n - d_s]

    t_ir = np.arange(n, dtype=np.float64) / sr
    air = dsp.band_noise(n, 130.0, 2200.0, sr=sr, rng=rng, slope_db_oct=-3.5)
    air_env = np.clip((t_ir - 0.007) / 0.006, 0.0, 1.0) * np.exp(-np.maximum(0.0, t_ir - 0.007) / 0.016)
    air = air * air_env
    if dsp.rms(air) > 1e-12:
        er += 0.055 * (dir_rms / dsp.rms(air)) * air

    ir = ir_direct + room_mix * er
    ir = dsp.fade_out(ir, 8.0, sr=sr, curve="cos")
    ir = dsp.dc_block(ir, sr=sr, hz=20.0)
    ir = ir / float(np.sqrt(np.sum(ir * ir) + 1e-18))

    _DRV_CAB_CACHE[cache_key] = ir
    return ir


def _drv_convolve_cab(
    x: np.ndarray,
    kind: str,
    sr: int,
    *,
    root: int = 45,
    rng: np.random.Generator | None = None,
    cab_air_db: float = -34.0,
) -> np.ndarray:
    """Convolve tube-amp output through the real causal 4x12 cabinet + dual-mic IR,
    plus realistic post-cab sympathetic 4x12 enclosure/unplayed-string air on high notes."""
    ir = _drv_make_cabinet_ir(kind, sr)
    y = signal.fftconvolve(x, ir, mode="full")[:len(x)]
    # Mic off the dust cap. A low-mid push that recedes as the cone settles,
    # with firmer damping on the wound strings for short rhythm strokes.
    high_gain = kind == "v30"
    t = np.arange(len(y)) / sr
    wound = np.clip((57 - root) / 12, 0, 1)
    y = dsp.biquad(y, "peak", 335, sr=sr, q=0.71, gain_db=2.4 if high_gain else 2.2)
    y = dsp.biquad(y, "peak", 940, sr=sr, q=0.82, gain_db=1.3 if high_gain else 1.1)
    punch = dsp.lowpass(y, 430, sr=sr, order=1)
    y += (0.41 + 0.48 * wound) * punch * np.exp(-t / 0.105)
    y *= (1 + 0.26 * wound * np.exp(-t / 0.084)) * np.exp(-0.26 * t)
    # Bring out pick harmonics as the initial low-string thump recedes.
    presence = dsp.highpass(y, 1560, sr=sr, order=1)
    y += presence * (.22 if high_gain else .15) * (1 - np.exp(-t / .085))
    # Post-cab (NEVER amplified by preamp): real mic'd 4x12 enclosure & open-string
    # low-end air (-34..-42 dB) on high notes whose fundamental lies above 250 Hz.
    if root >= 55 and cab_air_db > -55.0 and rng is not None:
        n = len(y)
        t = np.arange(n, dtype=np.float64) / sr
        ref_rms = float(np.sqrt(np.mean(y[int(0.035 * sr):min(n, int(0.30 * sr))] ** 2) + 1e-18))
        w_hi = min(1.0, (root - 53) / 10.0)
        bed = dsp.band_noise(n, 85.0, 225.0, sr=sr, rng=rng, slope_db_oct=-2.5)
        b_env = (1.0 - np.exp(-t / 0.028)) * np.exp(-t / 1.75)
        y = y + (ref_rms * dsp.db_to_lin(cab_air_db) * w_hi) * bed * b_env
    return dsp.dc_block(y, sr=sr, hz=20.0)


def _drv_finalize_sample(
    y: np.ndarray,
    sr: int,
    name: str,
    root: int,
    *,
    out_sr: int = 22050,
    target_lufs: float = -13.5,
    fade_out_ms: float = 750.0,
) -> Sample:
    """Trim silence (<0.3 ms onset), fade natural tail to 0, normalize LUFS, resample."""
    y = dsp.trim_leading_silence(y, thresh_db=-38.0, pre_ms=0.2, sr=sr)
    y = dsp.fade_in(y, ms=0.4, sr=sr, curve="cos")
    y = dsp.fade_out(y, ms=fade_out_ms, sr=sr, curve="cos")

    n_half = min(len(y), int(round(0.5 * sr)))
    cur_lufs = dsp.k_weighted_loudness(y[:n_half], sr=sr)
    if math.isfinite(cur_lufs) and cur_lufs > -80.0:
        y = y * dsp.db_to_lin(target_lufs - cur_lufs)
    pk = float(np.max(np.abs(y)))
    if pk > 0.94:
        y = 0.94 * np.tanh(y / 0.94)
    if out_sr != sr:
        y = dsp.resample(y, sr, out_sr)
        y = dsp.fade_out(y, ms=min(fade_out_ms, 80.0), sr=out_sr, curve="cos")
        pk2 = float(np.max(np.abs(y)))
        if pk2 > 0.95:
            y = y * (0.95 / pk2)
    return Sample(name=name[:20], data=y, rate=out_sr, root=root, loop=None)


# ---------------------------------------------------------------------------
# 0:29 Overdrive Guitar (Edge-of-breakup -> classic Marshall Plexi/JCM800 crunch)
# ---------------------------------------------------------------------------

def build_overdrive_guitar() -> Patch:
    roots = [38, 43, 49, 55, 61, 67, 73]
    ranges = _key_ranges(roots, lo=24, hi=100)

    # Unified 3-stage cascaded Marshall Plexi/JCM800 12AX7 preamp with real interstage
    # voltage dividers & Miller LPFs: soft picks clean up into articulate edge-of-breakup,
    # medium/hard picks dig into rich, woody, singing Marshall crunch!
    od_stages = [
        # (drive, bias, neg_knee, dyn_bias, out_pad, inter_hp_hz, miller_lp_hz)
        (5.15, 0.28, 2.05, 0.35, 0.65, 38.0, 6600.0),
        (4.35, 0.24, 1.95, 0.28, 0.65, 32.0, 6200.0),
        (3.10, 0.18, 1.90, 0.20, 0.74, 26.0, 6000.0),
    ]

    vel_layers = [
        # tag, vel_range, vel_norm, input_gain, dur_mul, tau3k_mul, scrape, tick, thump, v_trim
        ("lo",  (0, 64),    0.38, 0.72, 0.80, 1.00, 0.13, 0.048, 0.14, +0.2),
        ("mid", (65, 102),  0.70, 1.12, 0.96, 1.06, 0.16, 0.062, 0.18,  0.0),
        ("hi",  (103, 127), 0.98, 1.54, 1.02, 1.14, 0.19, 0.072, 0.20, +0.2),
    ]

    zones: list[Zone] = []
    for (
        v_tag, (v_lo, v_hi), vel_norm, in_gain, dur_mul, t3k_mul,
        scrape_amt, tick_lvl, thump_lvl, v_trim,
    ) in vel_layers:
        for root, (k_lo, k_hi) in zip(roots, ranges):
            rng = np.random.default_rng(29500 + root * 7 + (0 if v_tag == "lo" else 1 if v_tag == "mid" else 2))

            dur_base = float(np.clip(6.58 - 0.013 * (root - 38), 6.1, 6.58))
            dur_s = dur_base * dur_mul
            t60_v = float(np.clip(8.8 - 0.050 * (root - 38), 6.4, 9.0))
            tau_3k = float(np.clip(1.80 - 0.006 * (root - 38), 1.45, 1.85)) * t3k_mul

            raw = _drv_waveguide_string(
                root, dur_s, SR, rng,
                vel_norm=vel_norm,
                pick_pos=0.17,
                t60_v=t60_v,
                t60_h_mul=1.55,
                tau_3k_s=tau_3k,
                stiffness=0.0012,
                scrape_amt=scrape_amt,
                tick_lvl=tick_lvl,
                thump_lvl=thump_lvl,
                bend_cents=5.5,
                body_mix=0.11,
                feedback_bloom=0.0,
            )

            comb_d = 0.28 if root <= 52 else 0.44
            y = _drv_pickup(
                raw, root, SR,
                base_pos=0.19,
                comb_depth=comb_d,
                res_hz=2800.0 + 22.0 * max(0, root - 48),
                res_q=1.64,
                aperture_lp_hz=7600.0,
                mag_sat=0.12 + 0.16 * vel_norm,
            )

            y = _drv_tube_amp_8x(
                y, SR,
                input_gain=in_gain,
                pre_hp_hz=38.0,
                pre_mid_hz=1020.0,
                pre_mid_db=+2.5,
                bright_hz=2200.0,
                bright_db=+3.0,
                stages=od_stages,
                tone_bass_db=+3.8,
                tone_mid_hz=580.0,
                tone_mid_db=+0.2,
                tone_treble_db=+2.8,
                pwr_drive=1.80,
                pwr_asym=0.16,
                sag_amt=0.30,
                spk_res_hz=92.0,
                spk_res_db=+3.8,
                spk_pres_db=+2.4,
            )

            y = _drv_convolve_cab(y, "greenback", SR, root=root, rng=rng, cab_air_db=-37.0)

            samp = _drv_finalize_sample(
                y, SR,
                name=f"od_{v_tag}_{root}",
                root=root,
                out_sr=22050,
                target_lufs=-13.2,
                fade_out_ms=720.0,
            )

            neck_trim = float(np.interp(root, [38, 43, 49, 55, 61, 67, 73], [-2.6, -1.1, +0.1, +1.1, -0.2, +0.6, +1.6]))
            level_trim = neck_trim + v_trim

            zones.append(Zone(
                sample=samp,
                key=(k_lo, k_hi),
                vel=(v_lo, v_hi),
                gain_db=level_trim,
                pan=0.0,
                tune_cents=0.0,
                attack=0.0005,
                hold=0.0,
                decay=0.0,
                sustain_db=0.0,
                release=0.42,
                cutoff_hz=9800.0,
                vel_to_cutoff_cents=-400.0,
                reverb=0.0,
                chorus=0.0,
            ))

    return Patch(bank=0, program=29, name="Overdrive Guitar", zones=zones, quality=1.98, gain_db=-1.4)


# ---------------------------------------------------------------------------
# 0:30 Distortion Guitar (Tight muscular high-gain tube head + 4x12 Vintage 30 cab)
# ---------------------------------------------------------------------------

def build_distortion_guitar() -> Patch:
    roots = [38, 43, 49, 55, 61, 67, 73]
    ranges = _key_ranges(roots, lo=24, hi=100)

    # Unified 4-stage cascaded high-gain 12AX7 preamp (Mesa/hot-rodded JCM800) with real
    # interstage voltage dividers & warm Miller LPFs: roars on 0.05-1.8 s then smoothly
    # releases saturation and warms down naturally over 2.0-6.5 s!
    dist_stages = [
        # (drive, bias, neg_knee, dyn_bias, out_pad, inter_hp_hz, miller_lp_hz)
        (6.05, 0.28, 1.90, 0.38, 0.66, 50.0, 5600.0),
        (5.10, 0.24, 1.84, 0.32, 0.66, 42.0, 5100.0),
        (3.90, 0.19, 1.80, 0.24, 0.68, 34.0, 4900.0),
        (2.60, 0.14, 1.82, 0.16, 0.76, 26.0, 4700.0),
    ]

    vel_layers = [
        # tag, vel_range, vel_norm, input_gain, dur_mul, tau3k_mul, scrape, tick, thump, fb_bloom, v_trim
        ("lo",  (0, 64),    0.42, 0.89, 0.80, 0.98, 0.14, 0.050, 0.13, 0.05, +1.2),
        ("mid", (65, 102),  0.72, 1.20, 0.96, 1.06, 0.17, 0.064, 0.16, 0.15, +0.2),
        ("hi",  (103, 127), 0.98, 1.58, 1.02, 1.12, 0.20, 0.074, 0.18, 0.22, -0.6),
    ]

    zones: list[Zone] = []
    for (
        v_tag, (v_lo, v_hi), vel_norm, in_gain, dur_mul, t3k_mul,
        scrape_amt, tick_lvl, thump_lvl, fb_bloom, v_trim,
    ) in vel_layers:
        for root, (k_lo, k_hi) in zip(roots, ranges):
            rng = np.random.default_rng(30500 + root * 7 + (0 if v_tag == "lo" else 1 if v_tag == "mid" else 2))

            dur_base = float(np.clip(6.58 - 0.013 * (root - 38), 6.1, 6.58))
            dur_s = dur_base * dur_mul
            t60_v = float(np.clip(9.0 - 0.050 * (root - 38), 6.5, 9.2))
            tau_3k = float(np.clip(1.68 - 0.005 * (root - 38), 1.42, 1.72)) * t3k_mul

            raw = _drv_waveguide_string(
                root, dur_s, SR, rng,
                vel_norm=vel_norm,
                pick_pos=0.140,
                t60_v=t60_v,
                t60_h_mul=1.55,
                tau_3k_s=tau_3k,
                stiffness=0.0012,
                scrape_amt=scrape_amt,
                tick_lvl=tick_lvl,
                thump_lvl=thump_lvl,
                bend_cents=6.0,
                body_mix=0.09,
                feedback_bloom=fb_bloom,
            )

            comb_d = 0.34 if root <= 52 else 0.48
            y = _drv_pickup(
                raw, root, SR,
                base_pos=0.165,
                comb_depth=comb_d,
                res_hz=2950.0 + 22.0 * max(0, root - 48),
                res_q=1.84,
                aperture_lp_hz=7800.0,
                mag_sat=0.16 + 0.20 * vel_norm,
            )

            y = _drv_tube_amp_8x(
                y, SR,
                input_gain=in_gain,
                pre_hp_hz=52.0,
                pre_mid_hz=1100.0,
                pre_mid_db=+2.9,
                bright_hz=2400.0,
                bright_db=+2.9,
                stages=dist_stages,
                tone_bass_db=+1.6,
                tone_mid_hz=540.0,
                tone_mid_db=-0.5,
                tone_treble_db=+3.2,
                pwr_drive=1.95,
                pwr_asym=0.14,
                sag_amt=0.36,
                spk_res_hz=98.0,
                spk_res_db=+2.6,
                spk_pres_db=+3.2,
            )

            y = _drv_convolve_cab(y, "v30", SR, root=root, rng=rng, cab_air_db=-52.0)

            samp = _drv_finalize_sample(
                y, SR,
                name=f"dst_{v_tag}_{root}",
                root=root,
                out_sr=22050,
                target_lufs=-12.8,
                fade_out_ms=720.0,
            )

            neck_trim = float(np.interp(root, [38, 43, 49, 55, 61, 67, 73], [-1.6, -0.35, -1.3, -0.5, -0.2, +0.4, +2.55]))
            level_trim = neck_trim + v_trim

            zones.append(Zone(
                sample=samp,
                key=(k_lo, k_hi),
                vel=(v_lo, v_hi),
                gain_db=level_trim,
                pan=0.0,
                tune_cents=0.0,
                attack=0.0005,
                hold=0.0,
                decay=0.0,
                sustain_db=0.0,
                release=0.37,
                cutoff_hz=8800.0,
                vel_to_cutoff_cents=-350.0,
                reverb=0.0,
                chorus=0.0,
            ))

    return Patch(bank=0, program=30, name="Distortion Guitar", zones=zones, quality=2.05, gain_db=-0.6)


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
        method="3-vel dispersive strings + fret contact + PAF RLC + 8x circuit-staged 12AX7 tube amp + 4x12 Greenback/SM57+R121 IR",
        budget_kb=550,
        replaces=["1:29"],
    ),
    "0:30": Spec(
        build=build_distortion_guitar,
        name="Distortion Guitar",
        role="high-gain tight low-end distortion guitar with saturated singing sustain",
        method="3-vel dispersive strings + fret contact + hot bridge RLC + 8x circuit-staged high-gain tube amp + 4x12 V30/SM57+R121 IR",
        budget_kb=550,
        replaces=["1:30"],
        added=True,
    ),
}
