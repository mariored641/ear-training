"""Keyboard & Mallet Instruments for custom-soundfont-v1.

Synthesised from scratch using physical-acoustic and nonlinear pickup models:
  - 0:4  Electric Piano 1 (Rhodes): tonebar + inharmonic tine + asymmetric magnetic pickup
  - 0:5  Electric Piano 2 (Wurlitzer): flat reed + solder tip + electrostatic pickup bark
  - 0:7  Clavinet: tangent-struck string + dual-pickup comb + damper thump
  - 0:11 Vibraphone: 1:4:10 undercut bar + yarn mallet + exact periodic 4.7 Hz tremolo
  - 0:14 Tubular Bells: chime strike-note cylinder cluster + rawhide mallet (gentle)
  - 0:16 Drawbar Organ: 888000000 jazz/reggae + key click + slow periodic stereo Leslie
  - 0:18 Rock Organ: full drawbars + 3rd percussion + tube overdrive + fast periodic Leslie
"""

from __future__ import annotations

import math
from typing import Callable, Sequence

import numpy as np

from generator import dsp
from generator.instruments import Spec
from generator.sf3 import Patch, Sample, Zone


SR_STD = 44100
SR_ORG = 32000
SR_CLAV = 32000
SR_ROCK_ORG = 22050


# ── Shared Synthesis & Loop Helpers ──────────────────────────────────────────

def _key_ranges(roots: Sequence[int], lo: int = 21, hi: int = 108) -> list[tuple[int, tuple[int, int]]]:
    """Split [lo, hi] across sorted root MIDI keys at midpoints."""
    out: list[tuple[int, tuple[int, int]]] = []
    n = len(roots)
    for i, r in enumerate(roots):
        k_lo = lo if i == 0 else (roots[i - 1] + r) // 2 + 1
        k_hi = hi if i == n - 1 else (r + roots[i + 1]) // 2
        out.append((r, (k_lo, k_hi)))
    return out


def _apply_attack_ramp(x: np.ndarray, atk_s: float, sr: int) -> np.ndarray:
    """Apply a smooth cosine rise at sample 0 so onset has zero click."""
    n = max(6, min(len(x), int(round(atk_s * sr))))
    y = x.copy()
    y[:n] *= 0.5 * (1.0 - np.cos(math.pi * np.arange(n, dtype=np.float64) / n))
    return y


def _calibrate_sample_lufs(x: np.ndarray, target_lufs: float, sr: int, win_s: float = 0.5) -> np.ndarray:
    """Scale signal so its first `win_s` K-weighted loudness equals `target_lufs`."""
    n_win = min(len(x), max(256, int(round(win_s * sr))))
    cur = dsp.k_weighted_loudness(x[:n_win], sr=sr)
    if not math.isfinite(cur) or cur < -110.0:
        return x
    gain = float(dsp.db_to_lin(target_lufs - cur))
    return x * gain


def _compensate_and_loop_decaying(
    x: np.ndarray,
    f0: float,
    t_loop_start: float,
    loop_dur_target: float,
    t100_s: float,
    sr: int,
    xfade_s: float = 0.14,
) -> tuple[np.ndarray, tuple[int, int]]:
    """Compensate FluidSynth's exponential decay and build a Vorbis-safe seamless loop."""
    alpha_env = 11.512925 / max(0.5, t100_s)
    ls_init = max(2200, int(round(t_loop_start * sr)))
    n_cyc = max(4, int(round(loop_dur_target * f0)))
    loop_len = max(128, int(round(n_cyc * sr / f0)))
    le_target = min(len(x) - 32, ls_init + loop_len)

    t = np.arange(len(x), dtype=np.float64) / sr
    comp = np.exp(alpha_env * np.minimum(t, le_target / sr))
    y = dsp.dc_block(x * comp, sr=sr, hz=18.0)

    # Align le_target to ls_init by normalised cross-correlation within 1 period
    period = max(4, int(round(sr / max(f0, 20.0))))
    win = min(period * 2, (le_target - ls_init) // 4, 2048)
    search = min(period, le_target - ls_init - win - 32, len(y) - le_target)
    le = le_target
    if win >= 16 and search >= 1:
        ref = y[ls_init:ls_init + win]
        ref_norm = float(np.linalg.norm(ref)) + 1e-12
        lo_e = max(ls_init + 64, le_target - search)
        hi_e = min(len(y) - win, le_target + search)
        if hi_e > lo_e:
            cand = y[lo_e:hi_e + win]
            corr = np.correlate(cand, ref, mode="valid")
            cs = np.concatenate(([0.0], np.cumsum(cand * cand)))
            en = np.sqrt(np.maximum(1e-24, cs[win:] - cs[:-win]))
            scores = corr / (en * ref_norm)
            le = lo_e + int(np.argmax(scores))

    # Snap ls slightly so [ls] is near a rising zero-crossing (and shift le by same delta)
    ls = dsp.find_zero_crossing(y, ls_init, search_radius=min(period, ls_init - 2100), rising=True)
    le = min(len(y) - 1, max(ls + 128, le + (ls - ls_init)))

    xf = max(32, min(int(round(xfade_s * sr)), (le - ls) // 2, ls - 64))
    tail_seg = y[le - xf:le]
    pre_seg = y[ls - xf:ls]

    # Smooth S-curve ending at exact 1.0 on sample le-1 so le-1 -> ls is C1-continuous
    u = np.linspace(0.0, 1.0, xf, endpoint=True)
    s = 0.5 * (1.0 - np.cos(math.pi * u))
    denom = (float(np.linalg.norm(tail_seg)) * float(np.linalg.norm(pre_seg))) + 1e-12
    r = float(np.clip(np.dot(tail_seg, pre_seg) / denom, 0.0, 1.0))
    w_in_ep = np.sin(0.5 * math.pi * u)
    w_out_ep = np.cos(0.5 * math.pi * u)
    w_out = (1.0 - r) * w_out_ep + r * (1.0 - s)
    w_in = (1.0 - r) * w_in_ep + r * s

    margin = 4096
    out = np.empty(le + margin, dtype=np.float64)
    out[:le] = y[:le]
    out[le - xf:le] = tail_seg * w_out + pre_seg * w_in
    # Subtract tiny residual DC inside loop body so wrapped loop has zero DC step
    loop_dc = float(np.mean(out[ls:le]))
    out[ls:le] -= loop_dc
    out[ls - xf:ls] -= loop_dc * s

    loop_body = out[ls:le]
    idx = np.arange(margin) % len(loop_body)
    out[le:le + margin] = loop_body[idx]
    tail_fade = margin // 2
    out[-tail_fade:] *= 0.5 * (1.0 + np.cos(math.pi * np.arange(tail_fade) / tail_fade))
    return out, (ls, le)


def _build_periodic_rotary_pair(
    f0: float,
    harmonics: Sequence[tuple[float, float, float]],  # (ratio, amp, phase)
    mod_hz: float,
    mod_cycles: int,
    am_depth: float,
    fm_cents: float,
    tilt_depth: float,
    attack_fn: Callable[[np.ndarray, int], np.ndarray],
    sr: int,
    loop_s_target: float = 1.15,
    pad_before_s: float = 0.14,
    post_shaper: Callable[[np.ndarray], np.ndarray] | None = None,
    post_hp_hz: float | None = None,
) -> tuple[np.ndarray, np.ndarray, tuple[int, int]]:
    """Build an exactly periodic stereo pair (L, R) with baked rotary/tremolo movement."""
    n_f0 = max(4, int(round(loop_s_target * f0)))
    loop_len = max(256, int(round(n_f0 * sr / f0)))
    while loop_len < int(round(0.62 * sr)):
        n_f0 *= 2
        loop_len = int(round(n_f0 * sr / f0))

    f0_q = n_f0 * sr / loop_len
    f_mod = mod_cycles * sr / loop_len

    ls_base = max(2400, int(round(pad_before_s * sr)))
    zc_room = min(loop_len // 4, max(256, int(round(sr / max(f0_q, 20.0)))))
    post_margin = 4096
    total = ls_base + zc_room + loop_len + post_margin
    t = np.arange(total, dtype=np.float64) / sr

    fm_hz = f0_q * (2.0 ** (fm_cents / 1200.0) - 1.0)
    w_mod = 2.0 * math.pi * f_mod

    def render_channel(chan_phase: float) -> np.ndarray:
        sig = np.zeros(total, dtype=np.float64)
        mod_cos = np.cos(w_mod * t + chan_phase)
        am = 1.0 + am_depth * mod_cos
        fm_phase_mod = (fm_hz / max(f_mod, 0.1)) * np.sin(w_mod * t + chan_phase)

        for ratio, amp, ph in harmonics:
            k_cyc = max(1, int(round(n_f0 * ratio)))
            fk = k_cyc * sr / loop_len
            if fk >= 0.44 * sr or amp == 0.0:
                continue
            h_tilt = 1.0 + tilt_depth * min(1.0, max(0.0, (ratio - 1.0) / 3.0)) * mod_cos
            sig += (amp * h_tilt) * np.sin(2.0 * math.pi * fk * t + (fk / f0_q) * fm_phase_mod + ph)

        sig *= am
        # Tile 3x over exact loop_len starting at t=0 so t=0 stays at peak attack & shaper/HP stay 100% periodic
        body_1 = sig[:loop_len]
        tiled = np.concatenate([body_1, body_1, body_1])
        if post_shaper is not None:
            tiled = post_shaper(tiled)
        clean_1 = tiled[loop_len:2 * loop_len].copy()
        if post_hp_hz is not None and post_hp_hz > 0.0:
            spec = np.fft.rfft(clean_1)
            freqs = np.fft.rfftfreq(loop_len, 1.0 / sr)
            hp = 1.0 / np.sqrt(1.0 + (post_hp_hz / np.maximum(freqs, 1e-6)) ** 4)
            hp[0] = 0.0
            clean_1 = np.fft.irfft(spec * hp, n=loop_len)
        else:
            clean_1 -= float(np.mean(clean_1))
        idx = np.arange(total) % loop_len
        return clean_1[idx]

    sig_l = render_channel(0.0)
    sig_r = render_channel(math.pi * 0.5)

    # Snap loop_start to a rising zero-crossing on L so Vorbis MDCT sees minimal edge jump
    ls = dsp.find_zero_crossing(sig_l, ls_base + zc_room // 2, search_radius=zc_room // 2, rising=True)
    ls = max(ls_base, min(ls_base + zc_room, ls))

    atk_l = dsp.dc_block(attack_fn(t, 0), sr=sr, hz=20.0)
    atk_r = dsp.dc_block(attack_fn(t, 1), sr=sr, hz=20.0)
    fade_end = ls - 48
    fade_start = max(16, int(round(fade_end * 0.58)))
    env_atk = np.ones(total, dtype=np.float64)
    if fade_end > fade_start:
        u = np.linspace(0.0, 1.0, fade_end - fade_start)
        env_atk[fade_start:fade_end] = 0.5 * (1.0 + np.cos(math.pi * u))
    env_atk[fade_end:] = 0.0

    sig_l = sig_l + atk_l * env_atk
    sig_r = sig_r + atk_r * env_atk

    le = ls + loop_len
    for arr in (sig_l, sig_r):
        onset_n = max(8, int(round(0.0018 * sr)))
        arr[:onset_n] *= 0.5 * (1.0 - np.cos(math.pi * np.arange(onset_n) / onset_n))
        tail_fade = max(256, (len(arr) - le) // 2)
        arr[-tail_fade:] *= 0.5 * (1.0 + np.cos(math.pi * np.arange(tail_fade) / tail_fade))

    return sig_l, sig_r, (ls, le)


def _fade_to_loop_tail(
    sig: np.ndarray,
    f0: float,
    t_loop_start: float,
    sr: int,
    max_ratio: float = 2.25,
) -> np.ndarray:
    """Smoothly roll off transient/upper partials before loop_start."""
    n = len(sig)
    cut_hz = min(0.42 * sr, f0 * max_ratio)
    sig_clean = dsp.lowpass(sig, hz=cut_hz, sr=sr, order=2)
    b0 = int(round(t_loop_start * 0.58 * sr))
    b1 = int(round(t_loop_start * 0.92 * sr))
    blend = np.zeros(n, dtype=np.float64)
    if b1 > b0:
        blend[b0:b1] = 0.5 * (1.0 - np.cos(math.pi * np.arange(b1 - b0) / (b1 - b0)))
        blend[b1:] = 1.0
    return (1.0 - blend) * sig + blend * sig_clean


# ── 0:4 Electric Piano 1 (Rhodes) ────────────────────────────────────────────

def _rhodes_t100_s(midi: int) -> float:
    keys = np.array([24, 36, 43, 51, 60, 68, 77, 88, 100], dtype=np.float64)
    vals = np.array([28.0, 24.0, 21.5, 19.5, 18.0, 16.5, 10.5, 6.2, 3.6], dtype=np.float64)
    return float(np.interp(midi, keys, vals))


def _rhodes_pickup_nl(x: np.ndarray, drive: float, asym: float) -> np.ndarray:
    """Asymmetric magnetic pickup field response: bell when soft, bark when hard."""
    u = x * drive + asym
    u0 = asym

    def field(z: np.ndarray) -> np.ndarray:
        return z / np.sqrt(1.0 + 0.52 * z * z) - 0.26 * (z * z) / (1.0 + 0.65 * z * z)

    return (field(u) - field(u0)) / max(drive, 1e-4)


def _synth_rhodes_note(midi: int, vel_norm: float, sr: int, seed: int) -> tuple[np.ndarray, tuple[int, int]]:
    rng = np.random.default_rng(seed)
    f0 = dsp.midi_to_hz(midi)
    t100 = _rhodes_t100_s(midi)

    t_loop_start = 1.20 if midi < 66 else 0.95
    loop_dur = 0.46 if midi < 66 else 0.36
    dur_s = t_loop_start + loop_dur + 0.25
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / sr

    alpha1 = 11.512925 / t100
    x_body = 1.00 * np.exp(-alpha1 * t) * np.sin(2.0 * math.pi * f0 * t)
    # Match REF's warm 2f/3f body voicing across registers (k43-k51 & k68 strong 2f, k60/k77 rounder)
    a2 = float(np.interp(midi, [24, 38, 46, 54, 62, 70, 78, 88], [1.45, 1.60, 1.70, 1.48, 0.55, 1.32, 0.28, 0.16])) * (0.90 + 0.30 * vel_norm)
    a3 = float(np.interp(midi, [24, 38, 46, 54, 62, 70, 78, 88], [1.05, 1.15, 1.15, 0.85, 0.25, 0.44, 0.10, 0.04])) * (0.78 + 0.44 * vel_norm)
    a4 = float(np.interp(midi, [24, 43, 54, 68, 88], [0.42, 0.38, 0.20, 0.10, 0.02])) * (0.35 + 0.75 * vel_norm)
    a5 = float(np.interp(midi, [24, 43, 54, 68, 88], [0.16, 0.14, 0.08, 0.04, 0.00])) * (vel_norm ** 1.3)
    for mult, amp, d_scale, d_add, ph in (
        (2.0, a2, 1.20, 0.18, 0.20),
        (3.0, a3, 1.75, 0.45, 0.50),
        (4.0, a4, 2.40, 0.95, 0.85),
        (5.0, a5, 3.10, 1.60, 1.25),
    ):
        fk = mult * f0
        if fk < 0.43 * sr and amp > 1e-4:
            x_body += amp * np.exp(-(alpha1 * d_scale + d_add) * t) * np.sin(2.0 * math.pi * fk * t + ph)

    # Tine bell modes (exact 3.00x prevents sharp pitch pull + 5.42x / 6.27x / 11.2x fast bell)
    bell_scale = float(np.interp(midi, [24, 43, 52, 68, 77, 96], [1.10, 1.28, 1.18, 1.32, 0.70, 0.32]))
    bell_vel = 0.65 + 0.75 * vel_norm
    tine_modes = [
        (3.00, 0.24 * bell_scale * bell_vel, 0.32 + 0.08 * (1.0 - vel_norm)),
        (5.42, 0.12 * bell_scale * bell_vel, 0.13),
        (6.27, 0.16 * bell_scale * bell_vel, float(np.interp(midi, [24, 60, 90], [0.13, 0.10, 0.06]))),
        (11.2, 0.045 * bell_scale * (0.25 + 0.75 * vel_norm), 0.040),
    ]
    x_tine = np.zeros(n, dtype=np.float64)
    for ratio, amp, t60_m in tine_modes:
        fm = f0 * ratio
        if fm < 0.42 * sr:
            a_m = 6.907755 / t60_m
            x_tine += amp * np.exp(-a_m * t) * np.sin(2.0 * math.pi * fm * t + rng.uniform(0.0, 0.4))

    thump_n = min(n, int(round(0.018 * sr)))
    thump = dsp.band_noise(thump_n, 110.0, min(1600.0, max(450.0, f0 * 4.2)), sr=sr, rng=rng, slope_db_oct=-2.2)
    thump *= dsp.exp_env(thump_n, 0.0008, 0.008, sr=sr) * (0.065 + 0.105 * vel_norm)

    drive = 0.55 + 3.10 * (vel_norm ** 1.30)
    asym = 0.32 + 0.35 * vel_norm
    driven = dsp.oversample_shaper(x_body, lambda z: _rhodes_pickup_nl(z, drive=drive, asym=asym), factor=4)

    sig = driven + 0.72 * x_tine
    sig[:thump_n] += thump

    sig = dsp.eq_minimum_phase(
        sig,
        [(40.0, -1.0), (95.0, +4.5), (210.0, +3.5), (420.0, -0.5), (850.0, +3.8), (1650.0, +0.5), (3200.0, -6.5), (6500.0, -13.0)],
        sr=sr,
    )
    sig = dsp.dc_block(sig, sr=sr, hz=18.0)
    sig = _apply_attack_ramp(sig, 0.0028 - 0.0012 * vel_norm, sr=sr)
    sig = _fade_to_loop_tail(sig, f0, t_loop_start, sr=sr, max_ratio=12.0)

    looped, loop = _compensate_and_loop_decaying(sig, f0, t_loop_start, loop_dur, t100, sr=sr, xfade_s=0.16)
    looped = _calibrate_sample_lufs(looped, -17.2 + float(np.interp(midi, [30, 46, 54, 62, 70, 78, 88], [0.2, -0.35, 0.9, -0.2, -0.15, 2.7, 2.8])) + (vel_norm - 0.5) * 0.65, sr=sr)
    return looped, loop


def build_rhodes() -> Patch:
    roots = [30, 38, 46, 54, 62, 70, 78, 88]
    layers = [
        ("soft", (1, 56), 0.28, 4600.0, -1600.0),
        ("med", (57, 96), 0.65, 8200.0, -2000.0),
        ("hard", (97, 127), 0.96, 12500.0, -2000.0),
    ]
    zones: list[Zone] = []
    for r, krange in _key_ranges(roots, 21, 108):
        t100 = _rhodes_t100_s(r)
        for lname, vrange, vnorm, fc_hz, v_fc in layers:
            data, loop = _synth_rhodes_note(r, vnorm, SR_STD, seed=4000 + r * 17 + len(lname))
            samp = Sample(name=f"rh_{r}_{lname[:1]}", data=data, rate=SR_STD, root=r, loop=loop)
            for pan, det_c, v_hz in ((-0.42, -1.0, 0.55), (+0.42, +1.0, 0.71)):
                zones.append(
                    Zone(
                        sample=samp,
                        key=krange,
                        vel=vrange,
                        pan=pan,
                        tune_cents=det_c,
                        attack=0.001,
                        decay=t100,
                        sustain_db=-96.0,
                        release=0.35,
                        cutoff_hz=1900.0 if r == 62 and lname == "soft" else fc_hz,
                        vel_to_cutoff_cents=v_fc,
                        vib_hz=v_hz,
                        vib_cents=1.8,
                        vib_delay=0.25,
                        reverb=0.16,
                        chorus=0.10,
                    )
                )
    patch = Patch(bank=0, program=4, name="Electric Piano 1", zones=zones, quality=5.4, gain_db=-6.0)
    return dsp.align_encoded_loops(dsp._taper_zone_edges(patch, {75: 2.1}))


# ── 0:5 Electric Piano 2 (Wurlitzer) ─────────────────────────────────────────

def _wurli_t100_s(midi: int) -> float:
    keys = np.array([24, 36, 48, 60, 72, 84, 96], dtype=np.float64)
    vals = np.array([11.0, 9.0, 7.2, 5.8, 4.5, 3.2, 2.2], dtype=np.float64)
    return float(np.interp(midi, keys, vals))


def _wurli_pickup_nl(x: np.ndarray, drive: float) -> np.ndarray:
    """Electrostatic reed pickup C(x)=1/(1-a*x): strong odd+even snarly bite when hard."""
    u = np.clip(x * drive, -0.85, 0.85)
    y = (1.0 / (1.0 - u) - 1.0) / max(drive, 1e-4)
    return np.tanh(0.95 * y) + 0.22 * np.tanh(2.1 * y)


def _synth_wurli_note(midi: int, vel_norm: float, sr: int, seed: int) -> tuple[np.ndarray, tuple[int, int]]:
    rng = np.random.default_rng(seed)
    f0 = dsp.midi_to_hz(midi)
    t100 = _wurli_t100_s(midi)

    t_loop_start = 0.88 if midi < 66 else 0.72
    loop_dur = 0.36 if midi < 66 else 0.30
    dur_s = t_loop_start + loop_dur + 0.22
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / sr

    alpha1 = 11.512925 / t100
    x_reed = 1.00 * np.exp(-alpha1 * t) * np.sin(2.0 * math.pi * f0 * t)
    for mult, base_a, d_mul, ph in (
        (2.0, 0.18 + 0.16 * vel_norm, 1.45, 0.22),
        (3.0, 0.42 + 0.36 * vel_norm, 2.05, 0.55),
        (4.0, 0.12 + 0.16 * vel_norm, 2.85, 1.05),
        (5.0, 0.15 + 0.24 * vel_norm, 3.60, 1.65),
        (7.0, 0.05 + 0.14 * vel_norm, 4.50, 2.15),
    ):
        fk = mult * f0
        if fk < 0.43 * sr:
            x_reed += base_a * np.exp(-(alpha1 * d_mul + 0.45) * t) * np.sin(2.0 * math.pi * fk * t + ph)

    f_inh = 5.45 * f0
    x_tip = np.zeros(n, dtype=np.float64)
    if f_inh < 0.42 * sr:
        x_tip = (0.18 + 0.28 * vel_norm) * np.exp(-t / 0.065) * np.sin(2.0 * math.pi * f_inh * t + rng.uniform(0.0, 0.4))

    thump_n = min(n, int(round(0.015 * sr)))
    thump = dsp.band_noise(thump_n, 260.0, min(2600.0, max(650.0, f0 * 5.5)), sr=sr, rng=rng, slope_db_oct=-1.2)
    thump *= dsp.exp_env(thump_n, 0.0005, 0.0055, sr=sr) * (0.11 + 0.17 * vel_norm)

    drive = 0.34 + 0.66 * (vel_norm ** 1.15)
    driven = dsp.oversample_shaper(x_reed, lambda z: _wurli_pickup_nl(z, drive=drive), factor=4)
    sig = driven + 0.65 * x_tip
    sig[:thump_n] += thump

    # Hollow boxy reed midrange (700-1350 Hz) + clean low phase
    sig = dsp.eq_minimum_phase(
        sig,
        [(45.0, -4.0), (140.0, +1.0), (340.0, -2.5), (850.0, +5.8), (1380.0, +4.5), (2900.0, +0.5), (6500.0, -8.5)],
        sr=sr,
    )
    sig = dsp.dc_block(sig, sr=sr, hz=20.0)
    sig = _apply_attack_ramp(sig, 0.0020 - 0.0009 * vel_norm, sr=sr)
    sig = _fade_to_loop_tail(sig, f0, t_loop_start, sr=sr, max_ratio=12.0)

    looped, loop = _compensate_and_loop_decaying(sig, f0, t_loop_start, loop_dur, t100, sr=sr, xfade_s=0.14)
    lufs_tgt = -17.5 + float(np.interp(midi, [33, 57, 65, 73, 82], [0.0, 0.0, -0.8, 1.5, 3.0])) + (vel_norm - 0.5) * 1.2
    looped = _calibrate_sample_lufs(looped, lufs_tgt, sr=sr)
    return looped, loop


def build_wurlitzer() -> Patch:
    roots = [33, 41, 49, 57, 65, 73, 82]
    layers = [
        ("soft", (1, 56), 0.26, 5200.0, -1400.0),
        ("med", (57, 96), 0.65, 8200.0, -1600.0),
        ("hard", (97, 127), 0.96, 11500.0, -1500.0),
    ]
    zones: list[Zone] = []
    for r, krange in _key_ranges(roots, 21, 108):
        t100 = _wurli_t100_s(r)
        for lname, vrange, vnorm, fc_hz, v_fc in layers:
            data, loop = _synth_wurli_note(r, vnorm, SR_STD, seed=5000 + r * 19 + len(lname))
            samp = Sample(name=f"wu_{r}_{lname[:1]}", data=data, rate=SR_STD, root=r, loop=loop)
            for pan, det_c in ((-0.28, -0.5), (+0.28, +0.5)):
                zones.append(
                    Zone(
                        sample=samp,
                        key=krange,
                        vel=vrange,
                        pan=pan,
                        tune_cents=det_c,
                        attack=0.001,
                        decay=t100,
                        sustain_db=-96.0,
                        release=0.22,
                        cutoff_hz=fc_hz,
                        vel_to_cutoff_cents=v_fc,
                        vib_hz=0.0,
                        vib_cents=0.0,
                        reverb=0.14,
                        chorus=0.06,
                    )
                )
    for zone in zones:
        zone.gain_db += {41: -0.55, 49: 0.4, 65: -0.55}.get(zone.sample.root, 0.0)
    patch = Patch(bank=0, program=5, name="Electric Piano 2", zones=zones, quality=5.4, gain_db=-4.5)
    dsp._taper_zone_edges(patch, {46: 1.0, 62: -2.0, 70: 1.85})
    return dsp.align_encoded_loops(patch, crossfaded=True)


# ── 0:7 Clavinet (Hohner D6) ─────────────────────────────────────────────────

def _clav_t100_s(midi: int) -> float:
    keys = np.array([28, 40, 52, 60, 72, 84, 96], dtype=np.float64)
    vals = np.array([4.8, 3.8, 3.0, 2.3, 1.8, 1.4, 1.1], dtype=np.float64)
    return float(np.interp(midi, keys, vals))


def _synth_clav_note(midi: int, vel_norm: float, sr: int, seed: int) -> tuple[np.ndarray, tuple[int, int]]:
    rng = np.random.default_rng(seed)
    f0 = dsp.midi_to_hz(midi)
    t100 = _clav_t100_s(midi)

    t_loop_start = 0.72 if midi < 66 else 0.58
    loop_dur = 0.24
    dur_s = t_loop_start + loop_dur + 0.16
    n = int(round(dur_s * sr))

    # Minimal string stiffness so f0 stays <= 1.2c across all keys/velocities
    B = float(np.interp(midi, [28, 60, 88], [0.0, 0.08e-4, 0.35e-4]))
    n_max = 28 if midi < 56 else (20 if midi < 74 else 14)
    ks = np.arange(1, n_max + 1, dtype=np.float64)
    freqs = ks * f0 * np.sqrt((1.0 + B * ks * ks) / (1.0 + B))
    keep = freqs < min(0.43 * sr, 11500.0)
    ks, freqs = ks[keep], freqs[keep]

    strike_comb = 0.30 + 0.70 * np.abs(np.sin(math.pi * ks * 0.115))
    # Hohner D6 dual-pickup out-of-phase comb for funky nasal twang
    pickup_comb = np.abs(np.sin(math.pi * ks * 0.145) - 0.82 * np.sin(math.pi * ks * 0.275)) / 1.45

    tilt = 0.90 - 0.52 * vel_norm
    amps = (ks ** (-tilt)) * strike_comb * (0.38 + 0.62 * pickup_comb)
    amps *= dsp.db_to_lin(5.5 * np.exp(-0.5 * ((np.log2(np.maximum(freqs, 60.0) / 1850.0)) / 0.85) ** 2))
    amps[0] = max(amps[0], 1.15)

    t60_base = 0.65 * t100
    decays = t60_base / (1.0 + 0.18 * (ks - 1.0) + 0.025 * ((ks - 1.0) ** 1.5))
    phases = rng.uniform(0.0, 2.0 * math.pi, len(ks))
    phases[0] = 0.0

    sig = dsp.additive(freqs, amps, decays, n=n, sr=sr, phases=phases, attack_s=0.0008)

    click_n = min(n, int(round(0.014 * sr)))
    click = dsp.band_noise(click_n, 260.0, 4400.0, sr=sr, rng=rng, slope_db_oct=-1.2)
    click *= dsp.exp_env(click_n, 0.0004, 0.0045, sr=sr) * (0.14 + 0.24 * vel_norm)
    sig[:click_n] += click

    if vel_norm > 0.35:
        sig = dsp.soft_clip(sig, drive=0.85 + 1.65 * vel_norm, asym=0.22, oversample=4)

    sig = dsp.eq_minimum_phase(
        sig,
        [(50.0, -4.5), (140.0, +0.5), (360.0, +2.0), (1200.0, +3.5), (2900.0, +0.5), (6500.0, -6.5)],
        sr=sr,
    )
    sig = dsp.dc_block(sig, sr=sr, hz=22.0)
    sig = _apply_attack_ramp(sig, 0.0011, sr=sr)
    sig = _fade_to_loop_tail(sig, f0, t_loop_start, sr=sr, max_ratio=12.0)

    looped, loop = _compensate_and_loop_decaying(sig, f0, t_loop_start, loop_dur, t100, sr=sr, xfade_s=0.10)
    lufs_tgt = -12.8 + float(np.interp(midi, [36, 60, 68, 77], [-0.4, 0.4, 0.8, 3.6])) + (vel_norm - 0.5) * 1.4
    looped = _calibrate_sample_lufs(looped, lufs_tgt, sr=sr, win_s=0.35)
    return looped, loop


def build_clavinet() -> Patch:
    roots = [36, 44, 52, 60, 68, 77]
    layers = [
        ("soft", (1, 58), 0.26, 4800.0, -1800.0),
        ("med", (59, 96), 0.66, 8400.0, -2200.0),
        ("hard", (97, 127), 0.96, 12000.0, -2000.0),
    ]
    zones: list[Zone] = []
    for r, krange in _key_ranges(roots, 21, 108):
        t100 = _clav_t100_s(r)
        for lname, vrange, vnorm, fc_hz, v_fc in layers:
            data, loop = _synth_clav_note(r, vnorm, SR_CLAV, seed=7000 + r * 23 + len(lname))
            samp = Sample(name=f"cl_{r}_{lname[:1]}", data=data, rate=SR_CLAV, root=r, loop=loop)
            zones.append(
                Zone(
                    sample=samp,
                    key=krange,
                    vel=vrange,
                    pan=0.0,
                    tune_cents=0.0,
                    attack=0.001,
                    decay=t100,
                    sustain_db=-96.0,
                    release=0.095,
                    cutoff_hz=fc_hz,
                    vel_to_cutoff_cents=v_fc,
                    reverb=0.07,
                )
            )
    patch = Patch(bank=0, program=7, name="Clavinet", zones=zones, quality=5.0, gain_db=-0.55)
    dsp._taper_zone_edges(patch, {49: -2.2, 57: -2.3, 65: -1.8})
    return dsp.align_encoded_loops(patch)


# ── 0:11 Vibraphone ──────────────────────────────────────────────────────────

def _vibe_t100_s(midi: int) -> float:
    keys = np.array([48, 60, 72, 84, 96], dtype=np.float64)
    vals = np.array([15.0, 12.5, 10.0, 7.2, 4.8], dtype=np.float64)
    return float(np.interp(midi, keys, vals))


def _synth_vibe_pair(midi: int, vel_norm: float, sr: int, seed: int) -> tuple[np.ndarray, np.ndarray, tuple[int, int]]:
    f0 = dsp.midi_to_hz(midi)

    harmonics = [
        (1.0, 1.00, 0.0),
        (2.0, 0.055, 0.4),
        (3.0, 0.024, 1.1),
        (4.0, 0.015, 2.0),
    ]

    def attack_fn(t: np.ndarray, ch: int) -> np.ndarray:
        atk = np.zeros(len(t), dtype=np.float64)
        f4 = 3.995 * f0
        if f4 < 0.43 * sr:
            a4 = (0.18 + 0.24 * vel_norm) * float(np.interp(midi, [48, 72, 96], [1.05, 0.85, 0.60]))
            atk += a4 * np.exp(-t / 0.16) * np.sin(2.0 * math.pi * f4 * t + 0.3 * ch)
        f10 = 9.85 * f0
        if f10 < 0.43 * sr:
            a10 = 0.05 + 0.16 * (vel_norm ** 1.3)
            atk += a10 * np.exp(-t / 0.022) * np.sin(2.0 * math.pi * f10 * t + 0.7 * ch)
        th_n = min(len(t), int(round(0.024 * sr)))
        th = dsp.band_noise(th_n, 160.0, 1100.0, sr=sr, rng=np.random.default_rng(seed + ch + 1), slope_db_oct=-2.5)
        th *= dsp.exp_env(th_n, 0.001, 0.011, sr=sr) * (0.060 + 0.080 * vel_norm)
        atk[:th_n] += th
        return atk

    sig_l, sig_r, loop = _build_periodic_rotary_pair(
        f0=f0,
        harmonics=harmonics,
        mod_hz=4.7,
        mod_cycles=2,
        am_depth=0.18,
        fm_cents=1.4,
        tilt_depth=0.0,
        attack_fn=attack_fn,
        sr=sr,
        loop_s_target=0.425,
        pad_before_s=0.34,
    )
    lufs_tgt = -18.0 + float(np.interp(midi, [53, 62, 71, 80], [0.2, -0.4, -1.0, 0.4])) + (vel_norm - 0.5) * 1.0
    sig_l = _calibrate_sample_lufs(sig_l, lufs_tgt, sr=sr)
    sig_r = _calibrate_sample_lufs(sig_r, lufs_tgt, sr=sr)
    return sig_l, sig_r, loop


def build_vibraphone() -> Patch:
    roots = [53, 62, 71, 80]
    layers = [
        ("soft", (1, 78), 0.35, 4200.0, -1600.0),
        ("hard", (79, 127), 0.90, 8600.0, -2000.0),
    ]
    zones: list[Zone] = []
    for r, krange in _key_ranges(roots, 21, 108):
        t100 = _vibe_t100_s(r)
        for lname, vrange, vnorm, fc_hz, v_fc in layers:
            dl, dr, loop = _synth_vibe_pair(r, vnorm, SR_ROCK_ORG, seed=11000 + r * 13 + len(lname))
            sl = Sample(name=f"vb_{r}_{lname[:1]}L", data=dl, rate=SR_ROCK_ORG, root=r, loop=loop)
            sr_ = Sample(name=f"vb_{r}_{lname[:1]}R", data=dr, rate=SR_ROCK_ORG, root=r, loop=loop)
            for samp, pan, det_c in ((sl, -0.35, -0.25), (sr_, +0.35, +0.25)):
                zones.append(
                    Zone(
                        sample=samp,
                        key=krange,
                        vel=vrange,
                        pan=pan,
                        tune_cents=det_c,
                        attack=0.002,
                        decay=t100,
                        sustain_db=-96.0,
                        release=0.90,
                        cutoff_hz=fc_hz,
                        vel_to_cutoff_cents=v_fc,
                        reverb=0.24,
                    )
                )
    patch = Patch(bank=0, program=11, name="Vibraphone", zones=zones, quality=5.2, gain_db=-7.3)
    return dsp._route_sends(dsp.align_encoded_loops(patch, crossfaded=True))


# ── 0:14 Tubular Bells ───────────────────────────────────────────────────────

def _bell_t100_s(midi: int) -> float:
    keys = np.array([48, 60, 67, 72, 76, 84], dtype=np.float64)
    vals = np.array([15.5, 13.0, 11.5, 10.5, 9.5, 7.8], dtype=np.float64)
    return float(np.interp(midi, keys, vals))


def _synth_bell_note(midi: int, vel_norm: float, sr: int, seed: int) -> tuple[np.ndarray, tuple[int, int]]:
    rng = np.random.default_rng(seed)
    f0 = dsp.midi_to_hz(midi)
    t100 = _bell_t100_s(midi)

    t_loop_start = 1.15
    loop_dur = 0.36
    dur_s = t_loop_start + loop_dur + 0.22
    n = int(round(dur_s * sr))

    # Longer-ringing chime strike-note cluster (T20 ~ 1.8-2.0s like REF) + gentle cylinder shimmer
    partials = [
        (1.00, 0.80, t100 * 0.88),
        (2.00, 0.94, 9.5),
        (2.76, 0.11 * (0.7 + 0.4 * vel_norm), 1.35),
        (3.00, 0.98, 7.8),
        (4.00, 0.94, 6.2),
        (4.07, 0.09 * (0.6 + 0.5 * vel_norm), 0.95),
        (5.00, 0.88 * (0.6 + 0.5 * vel_norm), 4.8),
        (5.40, 0.14 * vel_norm, 0.90),
        (6.00, 0.78 * (0.5 + 0.6 * vel_norm), 3.4),
        (7.00, 0.52 * (0.4 + 0.7 * vel_norm), 2.1),
        (8.10, 0.34 * (0.3 + 0.8 * vel_norm), 1.4),
    ]
    freqs, amps, decays = [], [], []
    for ratio, amp, t60 in partials:
        fk = f0 * ratio
        if fk < 0.43 * sr:
            freqs.append(fk)
            amps.append(amp)
            decays.append(t60)

    phases = rng.uniform(0.0, 2.0 * math.pi, len(freqs))
    phases[0] = 0.0
    sig = dsp.additive(np.array(freqs), np.array(amps), np.array(decays), n=n, sr=sr, phases=phases, attack_s=0.002)

    mal_n = min(n, int(round(0.032 * sr)))
    mal = dsp.band_noise(mal_n, 45.0, 4400.0, sr=sr, rng=rng, slope_db_oct=-1.4)
    mal *= dsp.exp_env(mal_n, 0.001, 0.010, sr=sr) * (0.09 + 0.10 * vel_norm)
    sig[:mal_n] += mal

    sig = dsp.eq_minimum_phase(
        sig,
        [(50.0, -1.0), (260.0, -4.5), (750.0, +0.0), (1650.0, +10.5), (2900.0, +12.5), (5800.0, +5.0), (9000.0, -4.5)],
        sr=sr,
    )
    sig = dsp.dc_block(sig, sr=sr, hz=20.0)
    sig = _apply_attack_ramp(sig, 0.0025, sr=sr)
    sig = _fade_to_loop_tail(sig, f0, t_loop_start, sr=sr, max_ratio=6.5)

    looped, loop = _compensate_and_loop_decaying(sig, f0, t_loop_start, loop_dur, t100, sr=sr, xfade_s=0.14)
    looped = _calibrate_sample_lufs(looped, -22.2 + float(np.interp(midi, [55, 63, 71, 80], [0.5, 1.5, 2.8, 4.8])) + (vel_norm - 0.5) * 1.0, sr=sr)
    return looped, loop


def build_tubular_bells() -> Patch:
    roots = [55, 63, 71, 80]
    layers = [
        ("soft", (1, 78), 0.38, 9500.0, -1400.0),
        ("hard", (79, 127), 0.90, 13500.0, -1400.0),
    ]
    zones: list[Zone] = []
    for r, krange in _key_ranges(roots, 21, 108):
        t100 = _bell_t100_s(r)
        for lname, vrange, vnorm, fc_hz, v_fc in layers:
            data, loop = _synth_bell_note(r, vnorm, SR_STD, seed=14000 + r * 11 + len(lname))
            samp = Sample(name=f"tb_{r}_{lname[:1]}", data=data, rate=SR_STD, root=r,
                          cents=-2 if r == 55 else (-1 if r == 63 else 0), loop=loop)
            for pan, det_c in ((-0.40, -0.8), (+0.40, +0.8)):
                zones.append(
                    Zone(
                        sample=samp,
                        key=krange,
                        vel=vrange,
                        pan=pan,
                        tune_cents=det_c,
                        attack=0.001,
                        decay=t100,
                        sustain_db=-96.0,
                        release=1.1,
                        cutoff_hz=fc_hz,
                        vel_to_cutoff_cents=v_fc,
                        reverb=0.28,
                    )
                )
    for zone in zones:
        if zone.vel[1] == 78:
            zone.gain_db += 0.9
    return dsp.align_encoded_loops(Patch(bank=0, program=14, name="Tubular Bells", zones=zones, quality=4.1, gain_db=-6.2))


# ── 0:16 Drawbar Organ (888000000 Jazz/Reggae) ───────────────────────────────

def _synth_drawbar_pair(midi: int, sr: int, seed: int) -> tuple[np.ndarray, np.ndarray, tuple[int, int]]:
    f0 = dsp.midi_to_hz(midi)
    sub_ratio = 1.0 if midi < 36 else 0.5
    harmonics = [
        (sub_ratio, 0.72, 0.2),
        (1.0, 1.00, 0.0),
        (1.5, 0.76, 0.9),
        (2.0, 0.28, 1.7),
        (3.0, 0.14, 2.4),
        (4.0, 0.07, 0.6),
        (5.0, 0.036, 1.5),
        (6.0, 0.026, 2.1),
        (8.0, 0.016, 0.4),
    ]

    def attack_fn(t: np.ndarray, ch: int) -> np.ndarray:
        clk_n = min(len(t), int(round(0.014 * sr)))
        rng_c = np.random.default_rng(seed + ch * 31)
        clk = dsp.band_noise(clk_n, 1100.0, 4800.0, sr=sr, rng=rng_c, slope_db_oct=-1.4)
        clk *= dsp.exp_env(clk_n, 0.0003, 0.0045, sr=sr) * 0.42
        out = np.zeros(len(t), dtype=np.float64)
        out[:clk_n] = clk
        return out

    sig_l, sig_r, loop = _build_periodic_rotary_pair(
        f0=f0,
        harmonics=harmonics,
        mod_hz=0.85,
        mod_cycles=1,
        am_depth=0.14,
        fm_cents=2.0,
        tilt_depth=0.24,
        attack_fn=attack_fn,
        sr=sr,
        loop_s_target=1.18,
        pad_before_s=0.12,
    )
    lufs_tgt = -18.5 + float(np.interp(midi, [36, 54, 63, 72, 82], [0.0, 0.0, -0.6, -0.4, 0.6]))
    sig_l = _calibrate_sample_lufs(sig_l, lufs_tgt, sr=sr)
    sig_r = _calibrate_sample_lufs(sig_r, lufs_tgt, sr=sr)
    return sig_l, sig_r, loop


def build_drawbar_organ() -> Patch:
    roots = [36, 45, 54, 63, 72, 82]
    zones: list[Zone] = []
    for r, krange in _key_ranges(roots, 21, 108):
        dl, dr, loop = _synth_drawbar_pair(r, SR_ORG, seed=16000 + r * 7)
        sl = Sample(name=f"db_{r}L", data=dl, rate=SR_ORG, root=r, loop=loop)
        sr_ = Sample(name=f"db_{r}R", data=dr, rate=SR_ORG, root=r, loop=loop)
        for samp, pan, det_c in ((sl, -0.40, -0.15), (sr_, +0.40, +0.15)):
            zones.append(
                Zone(
                    sample=samp,
                    key=krange,
                    vel=(0, 127),
                    pan=pan,
                    tune_cents=det_c,
                    attack=0.002,
                    sustain_db=0.0,
                    release=0.065,
                    cutoff_hz=max(1300.0, dsp.midi_to_hz(r) * 5.5),
                    vel_to_cutoff_cents=-3300.0,
                    reverb=0.18,
                )
            )
    patch = Patch(bank=0, program=16, name="Drawbar Organ", zones=zones, quality=5.5, gain_db=-5.7)
    return dsp._route_sends(dsp.align_encoded_loops(patch, crossfaded=True))


# ── 0:18 Rock Organ (Overdriven Full Registration + Fast Rotary) ──────────────

def _synth_rock_organ_pair(midi: int, sr: int, seed: int) -> tuple[np.ndarray, np.ndarray, tuple[int, int]]:
    f0 = dsp.midi_to_hz(midi)
    fold2 = 0.5 if midi >= 84 else 1.0
    fold4 = 0.5 if midi >= 78 else 1.0
    fold8 = 0.5 if midi >= 72 else 1.0
    harmonics = [
        (1.0 if midi < 36 else 0.5, 0.55 if midi < 48 else 0.68, 0.1),
        (1.0, 1.00, 0.0),
        (1.5, 0.72, 0.8),
        (2.0 * fold2, 0.68, 1.5),
        (3.0 * fold2, 0.45, 2.2),
        (4.0 * fold4, 0.34, 0.4),
        (6.0 * fold8, 0.16, 1.1),
        (8.0 * fold8, 0.12, 2.7),
    ]

    def attack_fn(t: np.ndarray, ch: int) -> np.ndarray:
        out = np.zeros(len(t), dtype=np.float64)
        f_perc = 3.0 * f0
        if f_perc < 0.43 * sr:
            out += 0.38 * np.exp(-t / 0.065) * np.sin(2.0 * math.pi * f_perc * t + 0.4 * ch)
        clk_n = min(len(t), int(round(0.016 * sr)))
        rng_c = np.random.default_rng(seed + ch * 41)
        clk = dsp.band_noise(clk_n, 1000.0, 5200.0, sr=sr, rng=rng_c, slope_db_oct=-1.2)
        clk *= dsp.exp_env(clk_n, 0.0004, 0.005, sr=sr) * 0.34
        out[:clk_n] += clk
        return out

    def leslie_drive(x: np.ndarray) -> np.ndarray:
        return dsp.tube_drive(x * 0.42, drive=2.25, bias=0.14, oversample=4)

    sig_l, sig_r, loop = _build_periodic_rotary_pair(
        f0=f0,
        harmonics=harmonics,
        mod_hz=5.8,
        mod_cycles=4,
        am_depth=0.20,
        fm_cents=3.2,
        tilt_depth=0.35,
        attack_fn=attack_fn,
        sr=sr,
        loop_s_target=0.69,
        pad_before_s=0.14,
        post_shaper=leslie_drive,
        post_hp_hz=42.0,
    )
    lufs_tgt = -18.2 + float(np.interp(midi, [36, 54, 63, 72, 82], [-0.2, -0.2, -1.4, -0.2, 0.8]))
    sig_l = _calibrate_sample_lufs(sig_l, lufs_tgt, sr=sr)
    sig_r = _calibrate_sample_lufs(sig_r, lufs_tgt, sr=sr)
    return sig_l, sig_r, loop


def build_rock_organ() -> Patch:
    roots = [36, 45, 54, 63, 72, 82]
    zones: list[Zone] = []
    for r, krange in _key_ranges(roots, 21, 108):
        dl, dr, loop = _synth_rock_organ_pair(r, SR_ROCK_ORG, seed=18000 + r * 9)
        sl = Sample(name=f"ro_{r}L", data=dl, rate=SR_ROCK_ORG, root=r, loop=loop)
        sr_ = Sample(name=f"ro_{r}R", data=dr, rate=SR_ROCK_ORG, root=r, loop=loop)
        for samp, pan, det_c in ((sl, -0.44, -0.2), (sr_, +0.44, +0.2)):
            zones.append(
                Zone(
                    sample=samp,
                    key=krange,
                    vel=(0, 127),
                    pan=pan,
                    tune_cents=det_c,
                    attack=0.002,
                    sustain_db=0.0,
                    release=0.075,
                    cutoff_hz=max(2600.0, dsp.midi_to_hz(r) * 7.0),
                    vel_to_cutoff_cents=-3000.0,
                    reverb=0.18,
                )
            )
    patch = Patch(bank=0, program=18, name="Rock Organ", zones=zones, quality=4.4, gain_db=-5.9)
    dsp._taper_zone_edges(patch, {59: -1.55, 68: 1.25, 78: 0.8})
    return dsp.align_encoded_loops(patch)


# ── Instrument Registry ──────────────────────────────────────────────────────

INSTRUMENTS = {
    "0:4": Spec(
        build=build_rhodes,
        name="Electric Piano 1",
        role="keys",
        method="3-layer tonebar + inharmonic tine + asymmetric magnetic pickup nonlinearity",
        budget_kb=330,
        replaces=["0:4"],
    ),
    "0:5": Spec(
        build=build_wurlitzer,
        name="Electric Piano 2",
        role="keys",
        method="3-layer steel reed + solder mode + capacitive electrostatic pickup bark",
        budget_kb=220,
        added=True,
    ),
    "0:7": Spec(
        build=build_clavinet,
        name="Clavinet",
        role="keys",
        method="3-layer tangent-struck string + dual-pickup comb + damper click",
        budget_kb=170,
        added=True,
    ),
    "0:11": Spec(
        build=build_vibraphone,
        name="Vibraphone",
        role="keys",
        method="2-layer 1:4:10 undercut bar + yarn mallet + exact periodic 4.7 Hz tremolo",
        budget_kb=110,
        added=True,
    ),
    "0:14": Spec(
        build=build_tubular_bells,
        name="Tubular Bells",
        role="keys",
        method="2-layer chime strike-note cylinder cluster + rawhide mallet",
        budget_kb=110,
        replaces=["0:14"],
    ),
    "0:16": Spec(
        build=build_drawbar_organ,
        name="Drawbar Organ",
        role="keys",
        method="888000000 tonewheels + key click + slow periodic stereo Leslie",
        budget_kb=110,
        added=True,
    ),
    "0:18": Spec(
        build=build_rock_organ,
        name="Rock Organ",
        role="keys",
        method="Full drawbars + 3rd percussion + tube overdrive + fast periodic Leslie",
        budget_kb=130,
        added=True,
    ),
}
