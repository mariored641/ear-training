"""Synthesised SF3 ensemble & pad instruments (0:48, 0:50, 0:52, 0:61, 0:89).

All sounds are generated deterministically from first-principles physical,
formant, analog-chorus, and nonlinear brass models using loop-periodic
multi-player modulation grids so sustained chords and 20 s drones remain
completely organic and click-free without repetition wobble.
"""

from __future__ import annotations

import math
from typing import Sequence

import numpy as np

from generator import dsp
from generator.instruments import Spec
from generator.sf3 import Patch, Sample, Zone


# ── Shared Multi-Player Loop-Periodic Ensemble Engine ────────────────────────

def _quantised_loop_grid(f0: float, target_loop_s: float, sr: int) -> tuple[int, int, float]:
    """Return (n_f0_cycles, loop_len_samples, exact_f0_hz) hitting an exact integer SF2 cent (<0.03c residual)."""
    base_n = max(8, int(round(float(target_loop_s) * float(f0))))
    lo_n = max(8, int(round(base_n * 0.88)))
    hi_n = max(lo_n + 1, int(round(base_n * 1.14)))
    best = (base_n, max(4096, int(round(base_n * sr / float(f0)))), 0.0)
    best_err = 1e9
    for n_cand in range(lo_n, hi_n + 1):
        ideal_len = n_cand * sr / float(f0)
        for l_cand in (int(math.floor(ideal_len)), int(math.ceil(ideal_len))):
            if l_cand < 4096:
                continue
            f_ex = n_cand * sr / float(l_cand)
            cents = 1200.0 * math.log2(float(f0) / f_ex)
            if abs(cents) > 45.0:
                continue
            resid = abs(cents - round(cents))
            # Tie-break toward target_loop_s
            dur_pen = 0.015 * abs((l_cand / float(sr)) - float(target_loop_s))
            score = resid + dur_pen
            if score < best_err:
                best_err = score
                best = (n_cand, l_cand, f_ex)
    return best


def _bandlimited_table(amps: np.ndarray, phases: np.ndarray, table_size: int = 4096) -> np.ndarray:
    """Synthesise one single-cycle bandlimited wavetable via inverse rFFT."""
    spec = np.zeros(table_size // 2 + 1, dtype=np.complex128)
    k_max = min(len(amps), table_size // 2 - 1)
    if k_max > 0:
        a = amps[:k_max]
        ph = phases[:k_max]
        spec[1:k_max + 1] = (0.5 * table_size) * a * np.exp(1j * (ph - 0.5 * math.pi))
    tbl = np.fft.irfft(spec, n=table_size)
    out = np.empty(table_size + 1, dtype=np.float64)
    out[:table_size] = tbl
    out[table_size] = tbl[0]
    return out


def _lookup_table(tbl: np.ndarray, phase_0_1: np.ndarray) -> np.ndarray:
    """Fast vectorised linear-interpolated wavetable lookup on phase in [0, 1)."""
    n_tbl = len(tbl) - 1
    pos = (phase_0_1 - np.floor(phase_0_1)) * n_tbl
    i0 = pos.astype(np.int32)
    frac = pos - i0
    return tbl[i0] + frac * (tbl[i0 + 1] - tbl[i0])


def _periodic_multi_sine(
    loop_len: int,
    bins: Sequence[int],
    amps: Sequence[float],
    phases: Sequence[float],
) -> np.ndarray:
    """Generate a real signal of length loop_len from exact integer FFT bins."""
    spec = np.zeros(loop_len // 2 + 1, dtype=np.complex128)
    half = loop_len // 2
    for b, a, ph in zip(bins, amps, phases):
        bi = int(b)
        if 1 <= bi < half and a != 0.0:
            spec[bi] += (0.5 * loop_len) * float(a) * complex(
                math.cos(ph - 0.5 * math.pi), math.sin(ph - 0.5 * math.pi)
            )
    return np.fft.irfft(spec, n=loop_len)


def _periodic_shaped_noise(
    loop_len: int,
    sr: int,
    eq_points: Sequence[tuple[float, float]],
    rng: np.random.Generator,
) -> np.ndarray:
    """Exact loop-periodic shaped noise via random-phase circular FFT."""
    n_bins = loop_len // 2 + 1
    freqs = np.fft.rfftfreq(loop_len, 1.0 / sr)
    pts = sorted((max(1.0, float(f)), float(db)) for f, db in eq_points)
    log_pf = np.log([p[0] for p in pts])
    p_db = np.array([p[1] for p in pts], dtype=np.float64)
    mag = np.power(10.0, np.interp(np.log(np.maximum(freqs, 1.0)), log_pf, p_db) / 20.0)
    mag[0] = 0.0
    mag[freqs >= 0.45 * sr] = 0.0
    phases = rng.uniform(0.0, 2.0 * math.pi, size=n_bins)
    mag_rand = rng.rayleigh(scale=1.0, size=n_bins)
    spec = mag * mag_rand * np.exp(1j * phases)
    y = np.fft.irfft(spec, n=loop_len)
    r = dsp.rms(y)
    return y / r if r > 1e-12 else y


def _circular_eq(ring: np.ndarray, points: Sequence[tuple[float, float]], sr: int) -> np.ndarray:
    """Apply zero-seam circular FFT EQ to a periodic loop ring."""
    n = len(ring)
    freqs = np.fft.rfftfreq(n, 1.0 / sr)
    pts = sorted((max(1.0, float(f)), float(db)) for f, db in points)
    log_pf = np.log([p[0] for p in pts])
    p_db = np.array([p[1] for p in pts], dtype=np.float64)
    mag = np.power(10.0, np.interp(np.log(np.maximum(freqs, 1.0)), log_pf, p_db) / 20.0)
    mag[0] = 0.0
    mag[freqs >= 0.46 * sr] = 0.0
    return np.fft.irfft(np.fft.rfft(ring) * mag, n=n)


def _circular_resonances(
    ring: np.ndarray,
    modes: Sequence[tuple[float, float, float]],
    sr: int,
) -> np.ndarray:
    """Apply parametric peaking/notch resonances (hz, q, gain_db) circularly on a loop ring."""
    n = len(ring)
    w = 2.0 * math.pi * np.fft.rfftfreq(n, 1.0 / sr) / sr
    ejw = np.exp(-1j * w)
    ej2w = ejw * ejw
    H = np.ones_like(ejw, dtype=np.complex128)
    for hz, q, gdb in modes:
        if hz <= 10.0 or hz >= 0.46 * sr or abs(gdb) < 0.05:
            continue
        b, a = dsp.biquad_coeffs("peak", hz, sr=sr, q=q, gain_db=gdb)
        num = b[0] + b[1] * ejw + b[2] * ej2w
        den = a[0] + a[1] * ejw + a[2] * ej2w
        H *= num / den
    return np.fft.irfft(np.fft.rfft(ring) * H, n=n)


def _stabilize_ring_envelope(
    ring: np.ndarray,
    sr: int,
    strength: float = 0.86,
    max_bin_hz: float = 2.2,
) -> np.ndarray:
    """Circularly level slow (<2.2 Hz) broadband RMS swells/dips while preserving fast vibrato & chorus."""
    n = len(ring)
    r_target = dsp.rms(ring)
    if n < 1024 or r_target < 1e-12 or strength <= 0.0:
        return ring
    actual_s = n / float(sr)
    k_cut = max(2, min(n // 4, int(round(max_bin_hz * actual_s))))
    p_spec = np.fft.rfft(ring * ring)
    bins = np.arange(len(p_spec), dtype=np.float64)
    sigma = max(1.0, 0.55 * k_cut)
    win = np.where(bins <= k_cut * 1.8, np.exp(-0.5 * (bins / sigma) ** 2), 0.0)
    p_smooth = np.fft.irfft(p_spec * win, n=n)
    env_rms = np.sqrt(np.maximum(p_smooth, (0.12 * r_target) ** 2))
    gain = np.clip(np.power(r_target / env_rms, strength), 0.42, 2.35)
    leveled = ring * gain
    r_new = dsp.rms(leveled)
    return leveled * (r_target / r_new) if r_new > 1e-12 else leveled


def _choose_balanced_ring_phase(ring: np.ndarray, sr: int, f0_hz: float = 220.0, side_i: int = 0) -> int:
    """Pick circular offset so initial 0.42 s RMS matches loop RMS with controlled L/R phase angle."""
    n = len(ring)
    win = min(n // 2, max(256, int(round(0.42 * sr))))
    half_w = win // 2
    target_r = dsp.rms(ring) + 1e-12
    n_cand = 32
    best_off = 0
    best_score = 1e9
    sub_w = max(64, int(round(0.025 * sr)))
    period = max(8, int(round(sr / max(20.0, float(f0_hz)))))
    for c in range(n_cand):
        base_off = (c * n) // n_cand
        # Snap to rising zero crossing (+ ~90 deg quadrature offset on R channel so L/R never start 180 deg anti-phase!)
        zc = dsp.find_zero_crossing(ring, base_off, search_radius=max(16, period), rising=True)
        off = (zc + (period // 4 if side_i == 1 else 0)) % n
        seg = ring[(np.arange(win) + off) % n]
        r_seg = dsp.rms(seg) + 1e-12
        err_db = abs(20.0 * math.log10(r_seg / target_r))
        r_h1 = dsp.rms(seg[:half_w]) + 1e-12
        r_h2 = dsp.rms(seg[half_w:]) + 1e-12
        swell_db = max(0.0, 20.0 * math.log10(r_h2 / r_h1))
        chk_len = min(n, int(round(1.8 * sr)))
        seg_long = ring[(np.arange(chk_len) + off) % n]
        nf = len(seg_long) // sub_w
        if nf >= 4:
            fr = seg_long[:nf * sub_w].reshape(nf, sub_w)
            f_rms = np.sqrt(np.mean(fr * fr, axis=1)) + 1e-12
            min_drop_db = max(0.0, 20.0 * math.log10(target_r / float(np.min(f_rms))))
        else:
            min_drop_db = 0.0
        score = err_db + 0.45 * swell_db + 0.25 * max(0.0, min_drop_db - 3.5)
        if score < best_score:
            best_score = score
            best_off = off
    return best_off


def _assemble_preloop_and_ring(
    pre_signal: np.ndarray,
    ring: np.ndarray,
    ls: int,
    sr: int,
    target_lufs: float = -16.0,
    post_pad: int = 2304,
) -> tuple[np.ndarray, tuple[int, int]]:
    """Join an attack pre-segment [0:ls] with periodic ring [ls:ls+N] seamlessly."""
    n_loop = len(ring)
    le = ls + n_loop
    total = le + post_pad
    out = np.empty(total, dtype=np.float64)
    out[:ls] = pre_signal[:ls]
    idx_ring = (np.arange(n_loop + post_pad) + ls) % n_loop
    out[ls:] = ring[idx_ring]

    fi = max(8, int(round(0.0006 * sr)))
    out[:fi] *= 0.5 * (1.0 - np.cos(np.linspace(0.0, math.pi, fi)))
    tail_fade = post_pad // 2
    out[-tail_fade:] *= 0.5 * (1.0 + np.cos(np.linspace(0.0, math.pi, tail_fade)))

    cur_lufs = dsp.k_weighted_loudness(out[ls:le], sr=sr)
    if cur_lufs > -100.0:
        out *= dsp.db_to_lin(target_lufs - cur_lufs)
    pk = float(np.max(np.abs(out)))
    if pk > 0.50:
        out *= 0.50 / pk
    return out, (ls, le)


def _render_ensemble_channel(
    *,
    f0: float,
    sr: int,
    loop_s: float,
    pre_s: float,
    n_players: int,
    make_player_tables,
    vib_hz_range: tuple[float, float],
    vib_cents_range: tuple[float, float],
    drift_cents: float,
    am_db: float,
    stagger_max_s: float,
    entry_rise_s: float,
    detune_cycles_max: int,
    noise_eq: Sequence[tuple[float, float]] | None,
    noise_db: float,
    onset_noise_db: float | None,
    onset_noise_dur_s: float,
    onset_bright_boost: float,
    onset_bright_dur_s: float,
    onset_amp_boost_db: float = 0.0,
    onset_amp_dur_s: float = 0.09,
    onset_scoop_cents: float = 0.0,
    pre_vib_onset_scale: float = 1.0,
    max_drift_cycles: float = 0.14,
    post_modes: Sequence[tuple[float, float, float]],
    post_eq: Sequence[tuple[float, float]],
    target_lufs: float,
    rng: np.random.Generator,
    side_i: int = 0,
) -> tuple[np.ndarray, tuple[int, int], float]:
    """Render one stereo half of an ensemble with exact MDCT-safe periodic looping."""
    n_f0, loop_len, f0_exact = _quantised_loop_grid(f0, loop_s, sr)
    actual_loop_s = loop_len / float(sr)

    guard = 2176
    ls = max(guard + int(round(pre_s * sr)), guard + 1024)
    active_pre = ls - guard

    u_ring = np.arange(loop_len, dtype=np.float64) / float(loop_len)
    thetas_ring: list[np.ndarray] = []
    betas_ring: list[np.ndarray] = []
    ams_ring: list[np.ndarray] = []
    detune_cycles: list[int] = []

    one_cycle_cents = 1200.0 * math.log2((n_f0 + 1) / float(n_f0)) if n_f0 > 4 else 999.0
    max_cyc = min(int(detune_cycles_max), int(2.6 // max(0.1, one_cycle_cents)))
    anchor_count = max(2, n_players // 3)

    for m in range(n_players):
        if max_cyc >= 1 and m >= anchor_count and f0_exact < 820.0:
            pair_idx = ((m - anchor_count) // 2) % max_cyc + 1
            cyc = pair_idx if ((m - anchor_count) % 2 == 0) else -pair_idx
        else:
            cyc = 0
        detune_cycles.append(cyc)

        vib_hz = rng.uniform(vib_hz_range[0], vib_hz_range[1])
        vib_bin = max(4, int(round(vib_hz * actual_loop_s)))
        c_scale = 0.65 if m < 2 else 1.0
        vib_depth_c = c_scale * rng.uniform(vib_cents_range[0], vib_cents_range[1])
        df_hz = f0_exact * (2.0 ** (vib_depth_c / 1200.0) - 1.0)
        f_vib_actual = vib_bin / actual_loop_s
        pm_vib = df_hz / (2.0 * math.pi * f_vib_actual)

        bins_pm = [vib_bin, max(3, vib_bin - 1), vib_bin + 1, 1, 2, 3]
        df_drift = c_scale * f0_exact * (2.0 ** (drift_cents / 1200.0) - 1.0)
        pm_d1 = 0.48 * df_drift / (2.0 * math.pi * (1.0 / actual_loop_s))
        pm_d2 = 0.30 * df_drift / (2.0 * math.pi * (2.0 / actual_loop_s))
        pm_d3 = 0.18 * df_drift / (2.0 * math.pi * (3.0 / actual_loop_s))
        drift_tot = math.sqrt(pm_d1 * pm_d1 + pm_d2 * pm_d2 + pm_d3 * pm_d3) + 1e-12
        if drift_tot > max_drift_cycles:
            d_scale = max_drift_cycles / drift_tot
            pm_d1 *= d_scale
            pm_d2 *= d_scale
            pm_d3 *= d_scale

        amps_pm = [pm_vib, 0.25 * pm_vib, 0.21 * pm_vib, pm_d1, pm_d2, pm_d3]
        phs_pm = rng.uniform(0.0, 2.0 * math.pi, size=len(bins_pm))
        thetas_ring.append(_periodic_multi_sine(loop_len, bins_pm, amps_pm, phs_pm))

        b_chs = [1, 2, 3, 5]
        b_amps = [0.20, 0.14, 0.08, 0.05]
        b_phs = rng.uniform(0.0, 2.0 * math.pi, size=len(b_chs))
        beta = 0.50 + _periodic_multi_sine(loop_len, b_chs, b_amps, b_phs)
        betas_ring.append(np.clip(beta, 0.05, 0.95))

        a_chs = [1, 2, 4, 7]
        a_amps = [0.45 * am_db, 0.30 * am_db, 0.18 * am_db, 0.10 * am_db]
        a_phs = rng.uniform(0.0, 2.0 * math.pi, size=len(a_chs))
        am_curve_db = _periodic_multi_sine(loop_len, a_chs, a_amps, a_phs)
        ams_ring.append(am_curve_db)

    if n_players >= 2:
        mean_theta = sum(thetas_ring) / float(n_players)
        thetas_ring = [th - mean_theta for th in thetas_ring]
        mean_am_db = sum(ams_ring) / float(n_players)
        ams_ring_lin = [dsp.db_to_lin(a - mean_am_db) for a in ams_ring]
    else:
        ams_ring_lin = [dsp.db_to_lin(a) for a in ams_ring]

    ring = np.zeros(loop_len, dtype=np.float64)
    k_max = max(1, int(math.floor(0.45 * sr / f0_exact)))

    player_records = []
    k1_coherent = (detune_cycles_max == 0 and n_players >= 4)
    k1_comp = 1.0 / math.sqrt(0.76 * n_players) if k1_coherent else 1.0
    for m in range(n_players):
        w_dark, w_bright, player_gain = make_player_tables(m, n_players, f0_exact, k_max, sr, rng)
        ph_shared = rng.uniform(0.0, 2.0 * math.pi, size=max(len(w_dark), len(w_bright)))
        if k1_coherent and len(ph_shared) > 0:
            # Stabilize k=1 phasors against loop cancellation nodes while compensating coherent gain 1/sqrt(0.76*N)
            ph_shared[0] = ((m / float(n_players - 1)) - 0.5) * 0.55 * math.pi + float(rng.uniform(-0.15, 0.15))
            w_dark = w_dark.copy()
            w_bright = w_bright.copy()
            w_dark[0] *= k1_comp
            w_bright[0] *= k1_comp
        tbl_dark = _bandlimited_table(w_dark, ph_shared[:len(w_dark)])
        tbl_bright = _bandlimited_table(w_bright, ph_shared[:len(w_bright)])

        n_cyc = n_f0 + detune_cycles[m]
        ph0 = float(rng.uniform(-0.07, 0.07)) if k1_coherent else float(rng.uniform(0.0, 1.0))

        phase_ring = ph0 + n_cyc * u_ring + thetas_ring[m]
        s_dark = _lookup_table(tbl_dark, phase_ring)
        s_bright = _lookup_table(tbl_bright, phase_ring)
        bm = betas_ring[m]
        sig_ring = player_gain * ams_ring_lin[m] * ((1.0 - bm) * s_dark + bm * s_bright)
        ring += sig_ring
        player_records.append((tbl_dark, tbl_bright, player_gain, n_cyc, ph0))

    phase_shift = _choose_balanced_ring_phase(ring, sr, f0_hz=f0_exact, side_i=side_i)
    if phase_shift != 0:
        ring = np.roll(ring, -phase_shift)
        thetas_ring = [np.roll(th, -phase_shift) for th in thetas_ring]
        betas_ring = [np.roll(bt, -phase_shift) for bt in betas_ring]
        ams_ring_lin = [np.roll(am, -phase_shift) for am in ams_ring_lin]

    pre = np.zeros(ls, dtype=np.float64)
    idx_pre_mod = np.arange(ls) % loop_len
    u_pre_shifted = (np.arange(ls, dtype=np.float64) + phase_shift) / float(loop_len)

    # Optional delayed-vibrato bloom envelope over pre-loop segment (1.0 at active_pre..ls)
    vib_bloom = np.ones(ls, dtype=np.float64)
    if pre_vib_onset_scale < 0.99 and active_pre > 32:
        u_vb = np.linspace(0.0, 1.0, active_pre)
        vib_bloom[:active_pre] = pre_vib_onset_scale + (1.0 - pre_vib_onset_scale) * (
            0.5 * (1.0 - np.cos(math.pi * u_vb))
        )

    for m in range(n_players):
        tbl_dark, tbl_bright, player_gain, n_cyc, ph0 = player_records[m]
        delay_s = (m / max(1, n_players - 1)) * stagger_max_s * rng.uniform(0.75, 1.15) if n_players > 1 else 0.0
        delay_s = min(delay_s, max(0.0, (active_pre / sr) * 0.42))
        rise_s = min(entry_rise_s * rng.uniform(0.85, 1.15), max(0.006, (active_pre / sr) - delay_s - 0.005))

        env_pre = np.ones(ls, dtype=np.float64)
        n_d = int(round(delay_s * sr))
        n_r = max(12, int(round(rise_s * sr)))
        if n_d > 0:
            env_pre[:min(ls, n_d)] = 0.0
        r_end = min(active_pre, n_d + n_r)
        if r_end > n_d:
            u_e = np.linspace(0.0, 1.0, r_end - n_d, endpoint=False)
            env_pre[n_d:r_end] = 0.5 * (1.0 - np.cos(math.pi * u_e))

        if onset_amp_boost_db > 0.05:
            acc_n = min(active_pre - n_d, max(32, int(round(onset_amp_dur_s * sr))))
            if acc_n > 16 and n_d + acc_n <= active_pre:
                u_ac = np.linspace(0.0, 1.0, acc_n)
                acc_db = onset_amp_boost_db * (np.sin(math.pi * (u_ac ** 0.40)) ** 1.6)
                env_pre[n_d:n_d + acc_n] *= dsp.db_to_lin(acc_db)

        th_pre = thetas_ring[m][idx_pre_mod] * vib_bloom
        phase_pre = ph0 + n_cyc * u_pre_shifted + th_pre

        if abs(onset_scoop_cents) > 0.1:
            scoop_n = min(active_pre - n_d, max(24, int(round(0.026 * sr))))
            if scoop_n > 16 and n_d + scoop_n <= active_pre:
                u_sc = np.linspace(0.0, 1.0, scoop_n)
                player_scoop = onset_scoop_cents * rng.uniform(0.6, 1.35)
                df_sc = f0_exact * (2.0 ** (player_scoop / 1200.0) - 1.0) * (0.5 * (1.0 + np.cos(math.pi * u_sc))) ** 2
                d_ph = -np.cumsum(df_sc[::-1])[::-1] / float(sr)
                phase_pre[n_d:n_d + scoop_n] += d_ph
                if n_d > 0:
                    phase_pre[:n_d] += d_ph[0]

        bm_pre = betas_ring[m][idx_pre_mod].copy()
        if onset_bright_boost > 0.01:
            fl_n = min(active_pre - n_d, max(32, int(round(onset_bright_dur_s * sr))))
            if fl_n > 16 and n_d + fl_n <= active_pre:
                u_fl = np.linspace(0.0, 1.0, fl_n)
                flare = onset_bright_boost * (np.sin(math.pi * (u_fl ** 0.48)) ** 1.5)
                bm_pre[n_d:n_d + fl_n] = np.clip(bm_pre[n_d:n_d + fl_n] + flare, 0.0, 1.0)

        sd_p = _lookup_table(tbl_dark, phase_pre)
        sb_p = _lookup_table(tbl_bright, phase_pre)
        sig_pre = env_pre * player_gain * ams_ring_lin[m][idx_pre_mod] * ((1.0 - bm_pre) * sd_p + bm_pre * sb_p)
        pre += sig_pre

    tone_rms = dsp.rms(ring) + 1e-12
    ring /= tone_rms
    pre /= tone_rms

    # Support BOTH steady loop noise AND onset-only breath/lip puff (when steady noise_db <= -80)
    if noise_eq is not None and (noise_db > -80.0 or (onset_noise_db is not None and onset_noise_db > -70.0)):
        n_pre_vec = np.zeros(ls, dtype=np.float64)
        if noise_db > -80.0:
            n_ring = _periodic_shaped_noise(loop_len, sr, noise_eq, rng)
            n_mod = 1.0 + 0.14 * _periodic_multi_sine(loop_len, [1, 3, 5], [0.5, 0.3, 0.2], rng.uniform(0, 6.28, 3))
            n_steady = dsp.db_to_lin(noise_db) * n_ring * n_mod
            ring = ring + n_steady
            n_pre_vec = n_steady[idx_pre_mod].copy()
            fi_n = min(active_pre, max(32, int(round(0.020 * sr))))
            n_pre_vec[:fi_n] *= 0.5 * (1.0 - np.cos(np.linspace(0.0, math.pi, fi_n)))

        if onset_noise_db is not None and onset_noise_db > -70.0:
            on_len = min(active_pre, max(64, int(round(onset_noise_dur_s * sr))))
            on_burst = _periodic_shaped_noise(max(512, on_len * 2), sr, noise_eq, rng)[:on_len]
            u_on = np.linspace(0.0, 1.0, on_len)
            on_env = np.sin(math.pi * (u_on ** 0.45)) ** 1.8
            n_pre_vec[:on_len] += dsp.db_to_lin(onset_noise_db) * on_burst * on_env

        pre = pre + n_pre_vec

    delta_pre = pre - ring[idx_pre_mod]

    if post_modes:
        ring_f = _circular_resonances(ring, post_modes, sr)
        for hz, q, gdb in post_modes:
            if hz <= 10.0 or hz >= 0.46 * sr or abs(gdb) < 0.05:
                continue
            delta_pre = dsp.biquad(delta_pre, "peak", hz, sr=sr, q=q, gain_db=gdb)
    else:
        ring_f = ring

    if post_eq:
        ring_f = _circular_eq(ring_f, post_eq, sr)
        delta_pre = dsp.eq_minimum_phase(delta_pre, post_eq, sr=sr, n_taps=257)

    # Stabilize slow (<2.2 Hz) loop RMS swells so 20s drones & FluidSynth random-loop-phase noteOns stay rock-steady!
    ring_raw = ring_f
    ring_f = _stabilize_ring_envelope(ring_raw, sr, strength=0.88, max_bin_hz=2.2)
    gain_pre = (ring_f / np.where(np.abs(ring_raw) > 1e-9, ring_raw, 1.0))[idx_pre_mod]
    gain_pre = np.clip(gain_pre, 0.42, 2.35)
    delta_pre = delta_pre * gain_pre

    mdct_safe = ls - 2048
    taper_len = min(512, max(64, mdct_safe // 4))
    delta_pre[mdct_safe:] = 0.0
    delta_pre[mdct_safe - taper_len: mdct_safe] *= 0.5 * (1.0 + np.cos(np.linspace(0.0, math.pi, taper_len)))

    pre_final = ring_f[idx_pre_mod] + delta_pre
    sample_data, loop = _assemble_preloop_and_ring(pre_final, ring_f, ls, sr, target_lufs=target_lufs)
    return sample_data, loop, f0_exact


def _key_zones_from_roots(roots: Sequence[int], lo_key: int = 0, hi_key: int = 127) -> list[tuple[int, int, int]]:
    """Partition [lo_key, hi_key] into contiguous (root, k_lo, k_hi) zones."""
    out = []
    for i, r in enumerate(roots):
        k_lo = lo_key if i == 0 else (roots[i - 1] + r) // 2 + 1
        k_hi = hi_key if i == len(roots) - 1 else (r + roots[i + 1]) // 2
        out.append((int(r), int(k_lo), int(k_hi)))
    return out


# ── 1. 0:48 String Ensemble ──────────────────────────────────────────────────

def _string_body_profile(midi_root: int) -> tuple[list[tuple[float, float, float]], list[tuple[float, float]]]:
    """Register-appropriate acoustic string section body resonances + open wooden hall presence."""
    if midi_root <= 46:  # Double Bass + Cello section (target centroid ~420-445 Hz @ k46, rich 250-500 Hz wood)
        modes = [
            (120.0, 2.5, 2.0),   # Cello air Helmholtz
            (255.0, 2.2, 3.6),   # Main cello chest wood mode
            (445.0, 2.1, 3.4),   # Upper cello body warmth
            (1050.0, 2.0, -1.4), # Gentle boxiness dip (preserves 1-2 kHz wood presence!)
            (2150.0, 1.8, 3.4),  # Cello bridge/rosin presence
        ]
        eq = [(28.0, -16.0), (65.0, -0.5), (340.0, 3.0), (1350.0, 1.4), (2550.0, 2.6), (5600.0, -2.5), (10800.0, -17.0)]
    elif midi_root <= 62:  # Cello + Viola divisi (target centroid ~500 Hz @ k54, ~685 Hz @ k63, full 250-500 Hz & 1-2k)
        modes = [
            (225.0, 2.4, 2.8),
            (375.0, 2.1, 3.8),   # Rich viola wood body (fills 250-500 Hz warmth!)
            (720.0, 2.2, 1.4),
            (1180.0, 2.2, -1.2), # Subtle anti-honk without scooping 1-2 kHz!
            (2480.0, 1.8, 3.2),  # Warm viola/violin bridge hill
        ]
        eq = [(45.0, -18.0), (130.0, 0.0), (360.0, 3.2), (1450.0, 1.4), (2850.0, 2.0), (6600.0, -3.5), (12000.0, -17.0)]
    elif midi_root <= 72:  # 2nd & 1st Violins mid-high (target centroid ~1125 Hz @ k71, open wooden sheen)
        modes = [
            (282.0, 2.8, 2.8),
            (455.0, 2.4, 3.4),   # Violin B1- main wood warmth
            (1180.0, 2.2, -1.4),
            (2850.0, 1.8, 3.4),  # Dunnwald violin bridge hill
        ]
        eq = [(80.0, -20.0), (220.0, 0.4), (440.0, 2.4), (1550.0, 1.2), (3100.0, 2.4), (7200.0, -2.8), (13200.0, -16.0)]
    else:  # High Violins (target centroid ~1380 Hz @ k79 — airy & sweet, never shrill!)
        modes = [
            (290.0, 2.8, 2.6),
            (480.0, 2.6, 2.6),
            (1420.0, 2.2, -1.8),
            (2750.0, 1.9, 2.6),
        ]
        eq = [(100.0, -20.0), (250.0, 0.0), (680.0, 1.0), (1650.0, 0.6), (3400.0, -0.4), (7000.0, -7.5), (12800.0, -20.0)]
    return modes, eq


def build_string_ensemble() -> Patch:
    """0:48 String Ensemble — 28-player bowed string orchestra, warm, wide & non-synthy."""
    sr = 32000
    roots = [28, 37, 45, 53, 61, 69, 77, 85]
    zones: list[Zone] = []

    for idx, (root, klo, khi) in enumerate(_key_zones_from_roots(roots)):
        f0 = dsp.midi_to_hz(root)
        modes_base, eq_base = _string_body_profile(root)

        def _make_bowed_tables(m: int, n_p: int, f0_hz: float, k_max: int, sr_: int, rng_: np.random.Generator):
            k = np.arange(1, k_max + 1, dtype=np.float64)
            beta_bow = rng_.uniform(0.078, 0.126)
            # Acoustic cello/viola f-hole radiation rolls off below ~200 Hz so k=2,3,4 project warmly over k=1
            raw_comb = 0.60 + 0.40 * np.abs(np.sin(math.pi * k * beta_bow))
            if root <= 46:
                raw_comb[0] = 0.50
                alpha_dark = rng_.uniform(0.026, 0.042)
                alpha_bright = rng_.uniform(0.013, 0.023)
                tilt_d, tilt_b = 0.90, 0.82
            elif root <= 56:
                raw_comb[0] = 0.74
                alpha_dark = rng_.uniform(0.033, 0.048)
                alpha_bright = rng_.uniform(0.016, 0.027)
                tilt_d, tilt_b = 0.96, 0.87
            elif root <= 72:
                raw_comb[0] = 0.71
                alpha_dark = rng_.uniform(0.026, 0.040)
                alpha_bright = rng_.uniform(0.012, 0.022)
                tilt_d, tilt_b = 0.91, 0.82
            else:
                raw_comb[0] = 0.84
                alpha_dark = rng_.uniform(0.052, 0.072)
                alpha_bright = rng_.uniform(0.028, 0.042)
                tilt_d, tilt_b = 1.03, 0.94

            if k_max >= 2:
                raw_comb[1] = max(0.88, raw_comb[1])
            micro = dsp.db_to_lin(rng_.normal(0.0, 1.15, size=k_max))

            w_dark = (1.0 / (k ** tilt_d)) * np.abs(np.sinc(k * alpha_dark)) * raw_comb * micro
            w_bright = (1.0 / (k ** tilt_b)) * np.abs(np.sinc(k * alpha_bright)) * raw_comb * micro
            return w_dark, w_bright, float(rng_.uniform(0.85, 1.15))

        is_low = root < 48
        vib_hz_r = (4.2, 5.3) if is_low else (4.9, 6.1)
        vib_c_r = (7.0, 13.0) if is_low else (11.5, 19.5)

        reg_db = float(np.interp(root, [28, 45, 53, 61, 69, 77, 85], [0.8, 1.0, 0.95, -0.65, -0.35, 2.45, 2.45]))
        # The upper desks previously spoke before the cellos, even at pp.
        atk_env = 0.105 if root <= 53 else (0.135 if root <= 61 else 0.160)
        rel_env = 0.38 if root <= 45 else (0.34 if root <= 61 else 0.30)
        cutoff = min(13600.0, max(6200.0, f0 * 22.0))
        shared_loop_s = 3.25 + (idx % 3) * 0.12

        for side_i, (side_tag, pan_val) in enumerate((("L", -0.82), ("R", 0.82))):
            rng = np.random.default_rng(48500 + root * 17 + side_i * 7)
            shift = 0.968 if side_i == 0 else 1.034
            modes_side = [(hz * shift, q, gdb) for hz, q, gdb in modes_base]
            rosin_eq = [(250.0, -24.0), (1200.0, -8.0), (3100.0, 0.0), (6200.0, -1.5), (10500.0, -16.0)]

            data, loop, f0_ex = _render_ensemble_channel(
                f0=f0,
                sr=sr,
                loop_s=shared_loop_s,
                pre_s=0.16,
                n_players=14,
                make_player_tables=_make_bowed_tables,
                vib_hz_range=vib_hz_r,
                vib_cents_range=vib_c_r,
                drift_cents=4.0 if is_low else 5.5,
                am_db=0.60,
                stagger_max_s=0.070,
                entry_rise_s=0.065,
                detune_cycles_max=2,
                noise_eq=rosin_eq,
                noise_db=-33.5,
                onset_noise_db=-31.0,
                onset_noise_dur_s=0.090,
                onset_bright_boost=0.0,
                onset_bright_dur_s=0.090,
                onset_scoop_cents=-3.0,
                pre_vib_onset_scale=0.35,
                max_drift_cycles=0.18,
                post_modes=modes_side,
                post_eq=eq_base,
                target_lufs=-16.0,
                rng=rng,
                side_i=side_i,
            )
            cents_corr = 1200.0 * math.log2(f0 / f0_ex)
            smp = Sample(name=f"str_k{root}_{side_tag}", data=data, rate=sr, root=root, cents=cents_corr, loop=loop)
            zones.append(
                Zone(
                    sample=smp,
                    key=(klo, khi),
                    pan=pan_val,
                    gain_db=reg_db,
                    attack=atk_env,
                    release=rel_env,
                    cutoff_hz=cutoff,
                    vel_to_cutoff_cents=-1650.0,
                    reverb=0.30,
                )
            )

    patch = Patch(bank=0, program=48, name="String Ensemble", zones=zones, quality=3.8, gain_db=-4.8)
    return dsp._taper_zone_edges(patch, {58: -2.3, 74: 2.0})


# ── 2. 0:50 Synth Strings ────────────────────────────────────────────────────

def build_synth_strings() -> Patch:
    """0:50 Synth Strings — warm Solina / VP-330 divide-down string machine + silky top BBD chorus."""
    sr = 22050  # Anti-aliased to 9.9 kHz (covers >4 kHz BBD air shelf!) while staying ~158 KB < 180 KB budget!
    roots = [36, 48, 60, 71, 82]
    zones: list[Zone] = []

    for idx, (root, klo, khi) in enumerate(_key_zones_from_roots(roots)):
        f0 = dsp.midi_to_hz(root)

        def _make_solina_tables(m: int, n_p: int, f0_hz: float, k_max: int, sr_: int, rng_: np.random.Generator):
            k = np.arange(1, k_max + 1, dtype=np.float64)
            fk = k * f0_hz
            pw_dark = rng_.uniform(0.27, 0.37)
            pw_bright = rng_.uniform(0.15, 0.24)
            saw = 1.0 / k
            pulse_d = (2.0 / (math.pi * k)) * np.abs(np.sin(math.pi * k * pw_dark))
            pulse_b = (2.0 / (math.pi * k)) * np.abs(np.sin(math.pi * k * pw_bright))
            oct4 = np.where((k % 2) == 0, 0.16 / (0.5 * k), 0.0)

            # Warm fundamental body (~300 Hz @ k57, ~630 Hz @ k67) + balanced BBD top shimmer (-33 dB >4 kHz)
            roll_k = 3.4 if root <= 60 else 4.9
            bbd_air = np.where(
                fk >= 3400.0,
                0.0032 / (1.0 + (np.maximum(0.0, fk - 3400.0) / 3600.0) ** 1.6),
                0.0,
            )
            w_dark = (0.60 * saw + 0.40 * pulse_d + 0.75 * oct4) / (1.0 + (k / roll_k) ** 1.44) + bbd_air * 0.8
            w_bright = (0.54 * saw + 0.46 * pulse_b + oct4) / (1.0 + (k / (roll_k * 1.32)) ** 1.34) + bbd_air * 1.25
            if root <= 60:
                w_dark[0] *= 1.36
                w_bright[0] *= 1.28
            return w_dark, w_bright, 1.0

        eq = [
            (max(20.0, f0 * 0.45), -16.0),
            (f0, 1.6 if root <= 60 else 0.2),
            (min(1400.0, f0 * 2.5), -0.6),
            (4600.0, -0.6),
            (8400.0, -4.8),
            (9900.0, -20.0),
        ]
        modes = [(min(1900.0, max(340.0, f0 * 2.3)), 1.2, 1.2)]

        reg_db = float(np.interp(root, [36, 48, 60, 71, 82], [2.1, 2.0, 1.2, 1.15, 1.35]))
        cutoff = min(9800.0, max(4800.0, f0 * 18.0))
        shared_loop_s = 2.48 + (idx % 2) * 0.10

        for side_i, (side_tag, pan_val) in enumerate((("L", -0.80), ("R", 0.80))):
            rng = np.random.default_rng(50500 + root * 19 + side_i * 11)
            data, loop, f0_ex = _render_ensemble_channel(
                f0=f0,
                sr=sr,
                loop_s=shared_loop_s,
                pre_s=0.12,
                n_players=8,
                make_player_tables=_make_solina_tables,
                vib_hz_range=(5.3, 6.1),
                vib_cents_range=(11.5, 17.5),
                drift_cents=6.0,
                am_db=0.50,
                stagger_max_s=0.018,
                entry_rise_s=0.058,
                detune_cycles_max=2,
                noise_eq=None,
                noise_db=-90.0,
                onset_noise_db=None,
                onset_noise_dur_s=0.05,
                onset_bright_boost=0.0,
                onset_bright_dur_s=0.05,
                onset_scoop_cents=0.0,
                max_drift_cycles=0.18,
                post_modes=modes,
                post_eq=eq,
                target_lufs=-16.0,
                rng=rng,
                side_i=side_i,
            )
            cents_corr = 1200.0 * math.log2(f0 / f0_ex)
            smp = Sample(name=f"sstr_k{root}_{side_tag}", data=data, rate=sr, root=root, cents=cents_corr, loop=loop)
            zones.append(
                Zone(
                    sample=smp,
                    key=(klo, khi),
                    pan=pan_val,
                    gain_db=reg_db,
                    attack=0.18 if root > 60 else 0.14,
                    release=0.36,
                    cutoff_hz=cutoff,
                    vel_to_cutoff_cents=-1150.0,
                    reverb=0.26,
                    chorus=0.0,
                )
            )

    patch = Patch(bank=0, program=50, name="Synth Strings 1", zones=zones, quality=3.1, gain_db=-4.35)
    return dsp._route_sends(dsp._taper_zone_edges(patch, {55: -1.75, 66: -1.6}))


# ── 3. 0:52 Choir Aahs ───────────────────────────────────────────────────────

def _vocal_formants_for_root(midi_root: int, f0_hz: float) -> list[tuple[float, float]]:
    """Return cascade vocal-tract poles [(F_hz, BW_hz), ...] for open, warm SATB 'aaah'."""
    if midi_root <= 49:  # Bass / Baritone section (clear open 'aaah' F1/F2)
        return [
            (675.0, 78.0),
            (1085.0, 112.0),
            (2580.0, 165.0),
            (3350.0, 220.0),
            (4700.0, 360.0),
        ]
    if midi_root <= 68:  # Tenor / Alto blended section (open 'aaah' F1 ~705, F2 ~1125)
        return [
            (705.0, 84.0),
            (1125.0, 120.0),
            (2720.0, 175.0),
            (3500.0, 235.0),
            (4850.0, 380.0),
        ]
    # Soprano section (head-voice vowel tracking F1 above f0)
    f1 = max(730.0, f0_hz * 1.03)
    f2 = max(1210.0, f1 * 1.56)
    return [
        (f1, 92.0),
        (f2, 130.0),
        (max(2920.0, f2 * 1.75), 185.0),
        (max(3720.0, f2 * 2.18), 240.0),
        (max(5050.0, f2 * 2.88), 380.0),
    ]


def _eval_cascade_formants(freqs: np.ndarray, poles: Sequence[tuple[float, float]], peak_comp: float = 0.90) -> np.ndarray:
    """True Fant all-pole cascade vocal-tract transfer function with balanced higher-pole correction."""
    H = np.ones_like(freqs, dtype=np.float64)
    for f_c, bw in poles:
        q = max(1.5, f_c / max(25.0, bw))
        r = freqs / f_c
        mag = 1.0 / np.sqrt((1.0 - r * r) ** 2 + (r / q) ** 2)
        H *= np.power(mag, peak_comp)
    # Balanced higher-pole correction (~4-5 dB less 2-4 kHz buzz than +2.10, keeping 'aah' clarity)
    hpc = 1.0 + 1.15 * np.exp(-0.5 * ((np.log(np.maximum(freqs, 40.0) / 3050.0)) / 0.38) ** 2)
    return H * hpc


def build_choir_aahs() -> Patch:
    """0:52 Choir Aahs — 24-voice SATB choir with moving formants, true pitch spread & breath (<380 KB)."""
    sr = 22050
    roots = [34, 42, 50, 57, 64, 72, 80]
    zones: list[Zone] = []

    def _render_choir_channel(
        *,
        root: int,
        f0: float,
        base_poles: list[tuple[float, float]],
        loop_s: float,
        pre_s: float,
        n_singers: int,
        noise_db: float,
        target_lufs: float,
        rng: np.random.Generator,
        side_i: int,
    ) -> tuple[np.ndarray, tuple[int, int], float]:
        n_f0, loop_len, f0_exact = _quantised_loop_grid(f0, loop_s, sr)
        actual_loop_s = loop_len / float(sr)

        guard = 2800
        ls = max(guard + int(round(pre_s * sr)), guard + 1024)
        active_pre = ls - guard
        u_ring = np.arange(loop_len, dtype=np.float64) / float(loop_len)

        # True choir chorus spread: symmetric cycle pairs across 0..22 cents (exact 0 weighted pitch error)
        one_cycle_cents = 1200.0 * math.log2((n_f0 + 1) / float(n_f0)) if n_f0 > 4 else 999.0
        target_pair_cents = [0.0, 2.5, 9.5, 13.5, 17.5, 22.0]
        pair_indices = list(range(n_singers // 2))
        rng.shuffle(pair_indices)
        detune_cycles: list[int] = [0] * n_singers
        pair_gains: list[float] = [1.0] * n_singers
        pair_ph0: list[float] = [0.0] * n_singers
        for slot, idx_p in enumerate(pair_indices):
            c_tgt = target_pair_cents[idx_p % len(target_pair_cents)]
            if c_tgt < 0.5:
                cyc = 0
            else:
                c_tgt += float(rng.uniform(-0.8, 0.8))
                cyc = max(1, int(round(abs(c_tgt) / max(0.05, one_cycle_cents))))
                max_c = max(1, int(round(24.0 / max(0.05, one_cycle_cents))))
                cyc = min(cyc, max_c)
            pg = float(rng.uniform(0.86, 1.16))
            ph_base = float(rng.uniform(0.0, 1.0))
            m_a = 2 * slot
            m_b = 2 * slot + 1
            detune_cycles[m_a] = cyc
            detune_cycles[m_b] = -cyc
            pair_gains[m_a] = pg
            pair_gains[m_b] = pg
            pair_ph0[m_a] = ph_base
            pair_ph0[m_b] = (ph_base + 0.25) % 1.0

        # Per-singer pitch modulation: subtle organic vibrato with wandering rate, bounded drift, fast noise-like pitch jitter
        n_bins = loop_len // 2 + 1
        freqs_loop = np.fft.rfftfreq(loop_len, 1.0 / sr)
        jit_mask = np.where(
            (freqs_loop >= 10.0) & (freqs_loop <= 60.0),
            np.sin(math.pi * np.clip((freqs_loop - 10.0) / 50.0, 0.0, 1.0)) / np.sqrt(1.0 + (freqs_loop / 24.0) ** 2),
            0.0,
        )
        thetas_ring: list[np.ndarray] = []
        betas_ring: list[np.ndarray] = []
        ams_ring_lin: list[np.ndarray] = []
        vib_delays: list[float] = []
        vib_rises: list[float] = []

        for m in range(n_singers):
            has_vib = ((m // 2) % 4 != 0)
            if has_vib:
                vib_hz = float(rng.uniform(4.6, 6.4))
                vib_bin = max(4, int(round(vib_hz * actual_loop_s)))
                max_vib_c = 6.5 if root >= 72 else 8.2
                min_vib_c = 2.8 if root >= 72 else 3.8
                vib_depth_c = float(rng.uniform(min_vib_c, max_vib_c))
                f_vib_act = vib_bin / actual_loop_s
                df_vib = f0_exact * (2.0 ** (vib_depth_c / 1200.0) - 1.0)
                pm_vib = df_vib / (2.0 * math.pi * f_vib_act)
                vib_phase = float(rng.uniform(0.0, 2.0 * math.pi))
                rate_wander = _periodic_multi_sine(
                    loop_len,
                    [1, 2, 3, 4, 5, 6],
                    [0.32, 0.25, 0.18, 0.12, 0.08, 0.05],
                    rng.uniform(0.0, 2.0 * math.pi, size=6),
                )
                fm_depth_rad = float(rng.uniform(1.4, 2.6))
                phi_vib = vib_phase + 2.0 * math.pi * vib_bin * u_ring + fm_depth_rad * rate_wander
                vib_am = 0.65 + 0.35 * _periodic_multi_sine(
                    loop_len, [1, 2, 3, 4], [0.40, 0.30, 0.20, 0.10], rng.uniform(0.0, 2.0 * math.pi, size=4)
                )
                vib_sig = vib_am * pm_vib * np.sin(phi_vib)
                vib_delays.append(float(rng.uniform(0.08, 0.22)))
                vib_rises.append(float(rng.uniform(0.08, 0.14)))
            else:
                vib_sig = np.zeros(loop_len, dtype=np.float64)
                vib_delays.append(0.10)
                vib_rises.append(0.10)

            drift_c = float(rng.uniform(1.5, 2.5))
            df_drift = f0_exact * (2.0 ** (drift_c / 1200.0) - 1.0)
            drift_sig = _periodic_multi_sine(
                loop_len,
                [2, 3, 4, 5],
                [
                    0.38 * df_drift / (2.0 * math.pi * (2.0 / actual_loop_s)),
                    0.28 * df_drift / (2.0 * math.pi * (3.0 / actual_loop_s)),
                    0.20 * df_drift / (2.0 * math.pi * (4.0 / actual_loop_s)),
                    0.14 * df_drift / (2.0 * math.pi * (5.0 / actual_loop_s)),
                ],
                rng.uniform(0.0, 2.0 * math.pi, size=4),
            )

            df_spec = jit_mask * rng.rayleigh(scale=1.0, size=n_bins) * np.exp(
                1j * rng.uniform(0.0, 2.0 * math.pi, size=n_bins)
            )
            df_raw = np.fft.irfft(df_spec, n=loop_len)
            dr = dsp.rms(df_raw)
            if dr > 1e-12:
                df_spec /= dr
            jit_c = float(rng.uniform(6.5, 10.0))
            df_jit = f0_exact * (2.0 ** (jit_c / 1200.0) - 1.0)
            theta_jit_spec = np.zeros_like(df_spec)
            theta_jit_spec[1:] = (df_jit * df_spec[1:]) / (1j * 2.0 * math.pi * freqs_loop[1:])
            jit_sig = np.fft.irfft(theta_jit_spec, n=loop_len)

            thetas_ring.append(vib_sig + drift_sig + jit_sig)

            b_center = float(rng.uniform(0.32, 0.68))
            b_curve = b_center + _periodic_multi_sine(
                loop_len, [1, 2, 3], [0.20, 0.13, 0.08], rng.uniform(0.0, 2.0 * math.pi, size=3)
            )
            betas_ring.append(np.clip(b_curve, 0.0, 1.0))

            am_db = float(rng.uniform(0.60, 1.15))
            am_curve = _periodic_multi_sine(
                loop_len, [1, 2, 4, 6], [0.45 * am_db, 0.30 * am_db, 0.17 * am_db, 0.08 * am_db],
                rng.uniform(0.0, 2.0 * math.pi, size=4),
            )
            ams_ring_lin.append(dsp.db_to_lin(am_curve))

        # Build 3 vowel-pole tables per singer + inline harmonic spectral shaping
        k_max = max(1, int(math.floor(0.45 * sr / f0_exact)))
        k = np.arange(1, k_max + 1, dtype=np.float64)
        fk = k * f0_exact
        # Keep the voiced chest register below F1. A steep high-pass here
        # left only the nasal second formant on low vowels.
        harm_env = (
            np.power(fk / np.sqrt(fk ** 2 + 570.0 ** 2), 1.38)
            / np.sqrt(1.0 + (fk / 4200.0) ** 2)
            / np.sqrt(1.0 + (fk / 7500.0) ** 4)
        )

        # The clustered upper formants project independently of the breath.
        harm_env *= dsp.db_to_lin(
            6.0 * np.exp(-0.5 * ((fk - 2850.0) / 660.0)**2)
            - 4.0 * np.exp(-0.5 * ((fk - 1280.0) / 290.0)**2)
        )
        ring = np.zeros(loop_len, dtype=np.float64)
        player_records = []
        for m in range(n_singers):
            tract_scale = float(rng.uniform(0.93, 1.08))
            f_jits = [float(rng.uniform(0.94, 1.06)), float(rng.uniform(0.93, 1.07)),
                      float(rng.uniform(0.93, 1.08)), float(rng.uniform(0.94, 1.06)),
                      float(rng.uniform(0.94, 1.06))]
            bw_jit = float(rng.uniform(0.88, 1.14))

            p_dark = [
                (fc * tract_scale * f_jits[i] * (0.95 if i == 0 else (0.94 if i == 1 else 0.96)), bw * bw_jit * 1.06)
                for i, (fc, bw) in enumerate(base_poles)
            ]
            p_mid = [
                (fc * tract_scale * f_jits[i], bw * bw_jit)
                for i, (fc, bw) in enumerate(base_poles)
            ]
            p_open = [
                (fc * tract_scale * f_jits[i] * (1.05 if i == 0 else (1.06 if i == 1 else 1.04)), bw * bw_jit * 0.94)
                for i, (fc, bw) in enumerate(base_poles)
            ]

            base_slope = 1.40 if root <= 68 else 1.15
            oq = float(rng.uniform(0.54, 0.74))
            base_slope += 1.6 * (oq - 0.64)
            glot_dark = 1.0 / (k ** (base_slope + 0.16))
            glot_mid = 1.0 / (k ** base_slope)
            glot_open = 1.0 / (k ** (base_slope - 0.14))

            oq_shape = 0.78 + 0.22 * np.abs(np.sin(math.pi * k * oq))
            comp = 0.90 if root <= 68 else 0.88
            w0 = harm_env * glot_dark * oq_shape * _eval_cascade_formants(fk, p_dark, peak_comp=comp)
            w1 = harm_env * glot_mid * oq_shape * _eval_cascade_formants(fk, p_mid, peak_comp=comp)
            w2 = harm_env * glot_open * oq_shape * _eval_cascade_formants(fk, p_open, peak_comp=comp)
            if root >= 80:
                for wt in (w0, w1, w2):
                    wt[0] *= 0.70

            ph_shared = rng.uniform(0.0, 2.0 * math.pi, size=k_max)
            tbl_0 = _bandlimited_table(w0, ph_shared)
            tbl_1 = _bandlimited_table(w1, ph_shared)
            tbl_2 = _bandlimited_table(w2, ph_shared)

            n_cyc = n_f0 + detune_cycles[m]
            ph0 = pair_ph0[m]
            p_gain = pair_gains[m]

            phase_ring = ph0 + n_cyc * u_ring + thetas_ring[m]
            s0 = _lookup_table(tbl_0, phase_ring)
            s1 = _lookup_table(tbl_1, phase_ring)
            s2 = _lookup_table(tbl_2, phase_ring)
            bm = betas_ring[m]
            omb = 1.0 - bm
            sig_ring = p_gain * ams_ring_lin[m] * ((omb * omb) * s0 + (2.0 * bm * omb) * s1 + (bm * bm) * s2)
            ring += sig_ring
            player_records.append((tbl_0, tbl_1, tbl_2, p_gain, n_cyc, ph0))

        phase_shift = _choose_balanced_ring_phase(ring, sr, f0_hz=f0_exact, side_i=side_i)
        if phase_shift != 0:
            ring = np.roll(ring, -phase_shift)
            thetas_ring = [np.roll(th, -phase_shift) for th in thetas_ring]
            betas_ring = [np.roll(bt, -phase_shift) for bt in betas_ring]
            ams_ring_lin = [np.roll(am, -phase_shift) for am in ams_ring_lin]

        # Pre-loop staggered singer entrances (0-75 ms) + soft attack (80-135 ms to full) + delayed vibrato onset
        pre = np.zeros(ls, dtype=np.float64)
        idx_pre_mod = np.arange(ls) % loop_len
        u_pre_shifted = (np.arange(ls, dtype=np.float64) + phase_shift) / float(loop_len)
        t_pre = np.arange(ls, dtype=np.float64) / float(sr)
        ensemble_env_pre = np.zeros(ls, dtype=np.float64)

        for m in range(n_singers):
            tbl_0, tbl_1, tbl_2, p_gain, n_cyc, ph0 = player_records[m]
            delay_s = float(rng.uniform(0.0, 0.075))
            rise_s = float(rng.uniform(0.105, 0.175))
            if delay_s + rise_s > (active_pre / float(sr)) - 0.012:
                rise_s = max(0.040, (active_pre / float(sr)) - 0.012 - delay_s)

            env_pre = np.ones(ls, dtype=np.float64)
            n_d = int(round(delay_s * sr))
            n_r = max(16, int(round(rise_s * sr)))
            if n_d > 0:
                env_pre[:min(ls, n_d)] = 0.0
            r_end = min(active_pre, n_d + n_r)
            if r_end > n_d:
                u_e = np.linspace(0.0, 1.0, r_end - n_d, endpoint=False)
                env_pre[n_d:r_end] = 0.5 * (1.0 - np.cos(math.pi * u_e))

            v_del = delay_s + vib_delays[m]
            v_end = min((active_pre / float(sr)) - 0.005, v_del + vib_rises[m])
            if v_end > v_del + 0.005:
                u_v = np.clip((t_pre - v_del) / (v_end - v_del), 0.0, 1.0)
                vib_env = 0.5 * (1.0 - np.cos(math.pi * u_v))
            else:
                vib_env = np.where(t_pre >= v_del, 1.0, 0.0)
            vib_env[active_pre:] = 1.0

            th_pre = thetas_ring[m][idx_pre_mod] * vib_env
            phase_pre = ph0 + n_cyc * u_pre_shifted + th_pre

            sd0 = _lookup_table(tbl_0, phase_pre)
            sd1 = _lookup_table(tbl_1, phase_pre)
            sd2 = _lookup_table(tbl_2, phase_pre)
            bm_p = betas_ring[m][idx_pre_mod]
            omb_p = 1.0 - bm_p
            sig_pre = env_pre * p_gain * ams_ring_lin[m][idx_pre_mod] * (
                (omb_p * omb_p) * sd0 + (2.0 * bm_p * omb_p) * sd1 + (bm_p * bm_p) * sd2
            )
            pre += sig_pre
            ensemble_env_pre += env_pre * p_gain

        tone_rms = dsp.rms(ring) + 1e-12
        ring /= tone_rms
        pre /= tone_rms
        if float(np.max(ensemble_env_pre[active_pre:])) > 1e-9:
            ensemble_env_pre /= float(np.max(ensemble_env_pre[active_pre:]))

        # Formant-shaped aspiration noise + supraglottal >5 kHz breath air, tied strictly to tone envelope
        h_tract_b = _eval_cascade_formants(freqs_loop, base_poles[:2], peak_comp=0.42)
        h_tract_b /= max(1.0, float(np.max(h_tract_b)))
        air_band = 0.65 * np.exp(-0.5 * ((np.log(np.maximum(freqs_loop, 80.0) / 6200.0)) / 0.44) ** 2)
        sub_breath = 0.30 * np.exp(-0.5 * ((freqs_loop - 42.0) / 18.0) ** 2)
        h_src_b = (freqs_loop / np.sqrt(freqs_loop ** 2 + 180.0 ** 2)) / np.sqrt(1.0 + (freqs_loop / 9500.0) ** 4)
        mag_n = (0.55 * h_tract_b + air_band) * h_src_b + sub_breath
        mag_n[0] = 0.0
        mag_n[freqs_loop >= 0.45 * sr] = 0.0
        spec_n = mag_n * rng.rayleigh(scale=1.0, size=n_bins) * np.exp(
            1j * rng.uniform(0.0, 2.0 * math.pi, size=n_bins)
        )
        n_ring = np.fft.irfft(spec_n, n=loop_len)
        nr = dsp.rms(n_ring)
        if nr > 1e-12:
            n_ring /= nr
        n_mod = 1.0 + 0.18 * _periodic_multi_sine(loop_len, [1, 2, 5], [0.5, 0.3, 0.2], rng.uniform(0, 6.28, 3))
        n_steady = dsp.db_to_lin(noise_db) * n_ring * n_mod
        ring = ring + n_steady
        pre = pre + n_steady[idx_pre_mod] * ensemble_env_pre

        ring_f = _stabilize_ring_envelope(ring, sr, strength=0.86, max_bin_hz=2.0)
        mdct_safe = ls - 2048
        pre_final = pre.copy()
        if mdct_safe > active_pre:
            xf_len = mdct_safe - active_pre
            u_xf = np.linspace(0.0, 1.0, xf_len, endpoint=False)
            w_xf = 0.5 * (1.0 - np.cos(math.pi * u_xf))
            pre_final[active_pre:mdct_safe] = (1.0 - w_xf) * pre[active_pre:mdct_safe] + w_xf * ring_f[idx_pre_mod[active_pre:mdct_safe]]
            pre_final[mdct_safe:] = ring_f[idx_pre_mod[mdct_safe:]]
        else:
            pre_final[active_pre:] = ring_f[idx_pre_mod[active_pre:]]

        sample_data, loop = _assemble_preloop_and_ring(pre_final, ring_f, ls, sr, target_lufs=target_lufs)
        return sample_data, loop, f0_exact

    for idx, (root, klo, khi) in enumerate(_key_zones_from_roots(roots)):
        f0 = dsp.midi_to_hz(root)
        base_poles = _vocal_formants_for_root(root, f0)
        f3_hz = base_poles[2][0]

        reg_db = float(np.interp(root, [34, 42, 50, 57, 64, 72, 80], [-3.0, -3.0, -0.3, 0.3, 0.4, 2.5, 4.3]))
        cutoff = min(9200.0, max(7400.0, f3_hz * 3.0))
        shared_loop_s = 4.35 + (idx % 3) * 0.16

        for side_i, (side_tag, pan_val) in enumerate((("L", -0.80), ("R", 0.80))):
            rng = np.random.default_rng(52500 + root * 29 + side_i * 17)
            data, loop, f0_ex = _render_choir_channel(
                root=root,
                f0=f0,
                base_poles=base_poles,
                loop_s=shared_loop_s,
                pre_s=0.25,
                n_singers=12,
                noise_db=-25.5 if root >= 72 else -30.0,
                target_lufs=-20.5,
                rng=rng,
                side_i=side_i,
            )
            cents_corr = 1200.0 * math.log2(f0 / f0_ex)
            smp = Sample(name=f"chr_k{root}_{side_tag}", data=data, rate=sr, root=root,
                         cents=cents_corr - (0 if root in (64, 72) else 2 if root == 80 else 1), loop=loop)
            zones.append(
                Zone(
                    sample=smp,
                    key=(klo, khi),
                    pan=pan_val,
                    gain_db=reg_db,
                    attack=0.075,
                    release=0.42,
                    cutoff_hz=cutoff,
                    vel_to_cutoff_cents=-1550.0,
                    reverb=0.35,
                )
            )

    patch = Patch(bank=0, program=52, name="Choir Aahs", zones=zones, quality=2.6, gain_db=0.8)
    return dsp._route_sends(dsp._taper_zone_edges(patch, {47: 1.7}))


# ── 4. 0:89 Warm Pad ─────────────────────────────────────────────────────────

def build_warm_pad() -> Patch:
    """0:89 Warm Pad — velvety low-passed analog cushion pad (<130 KB, zero loop bump or wobble)."""
    sr = 22050
    # Ease the register shelf into the high pad without doubling voices.
    roots = [38, 52, 63, 75]
    zones: list[Zone] = []

    for idx, (root, klo, khi) in enumerate(_key_zones_from_roots(roots)):
        f0 = dsp.midi_to_hz(root)

        def _make_warm_tables(m: int, n_p: int, f0_hz: float, k_max: int, sr_: int, rng_: np.random.Generator):
            k = np.arange(1, k_max + 1, dtype=np.float64)
            fk = k * f0_hz
            even_warmth = np.where((k % 2) == 0, 0.90, 1.0)
            glow = np.where(fk <= 3600.0, 0.0095 / (1.0 + (k / 7.5) ** 1.28), 0.0)
            w_dark = even_warmth / (k ** 1.78) + glow
            w_bright = even_warmth / (k ** 1.40) + glow * 1.35
            return w_dark, w_bright, float(rng_.uniform(0.90, 1.10))

        lp_hz = max(220.0, min(3400.0, f0 * 3.30))
        eq = [
            (max(18.0, f0 * 0.5), -16.0),
            (f0, 0.8),
            (lp_hz, 0.5),
            (min(7500.0, lp_hz * 2.4), -8.0),
            (min(9700.0, lp_hz * 4.0), -23.0),
        ]

        # Calibrated against REF 0:89 (-25.5 @ k41, -22.1 @ k52, -22.6 @ k64, -26.4 @ k73, -25.8 @ k82)
        reg_db = float(np.interp(root, [38, 52, 63, 75], [-0.8, 2.55, 1.8, -1.15]))
        cutoff = min(6200.0, max(1400.0, f0 * 7.0))
        shared_loop_s = 2.34 + (idx % 2) * 0.10

        for side_i, (side_tag, pan_val) in enumerate((("L", -0.90), ("R", 0.90))):
            rng = np.random.default_rng(89600 + root * 29 + side_i * 17)
            data, loop, f0_ex = _render_ensemble_channel(
                f0=f0,
                sr=sr,
                loop_s=shared_loop_s,
                pre_s=0.13,
                n_players=10,
                make_player_tables=_make_warm_tables,
                vib_hz_range=(4.2, 5.2),
                vib_cents_range=(7.0, 11.5),
                drift_cents=1.6,
                am_db=0.38,
                stagger_max_s=0.075,
                entry_rise_s=0.075,
                detune_cycles_max=0,
                noise_eq=None,
                noise_db=-90.0,
                onset_noise_db=None,
                onset_noise_dur_s=0.05,
                onset_bright_boost=0.0,
                onset_bright_dur_s=0.05,
                onset_scoop_cents=0.0,
                max_drift_cycles=0.14,
                post_modes=[(lp_hz * 0.92, 1.2, 1.4)],
                post_eq=eq,
                target_lufs=-16.0,
                rng=rng,
                side_i=side_i,
            )
            cents_corr = 1200.0 * math.log2(f0 / f0_ex)
            smp = Sample(name=f"wpad_k{root}_{side_tag}", data=data, rate=sr, root=root, cents=cents_corr, loop=loop)
            zones.append(
                Zone(
                    sample=smp,
                    key=(klo, khi),
                    pan=pan_val,
                    gain_db=reg_db,
                    attack=0.36,
                    release=0.45,
                    cutoff_hz=cutoff,
                    vel_to_cutoff_cents=-2100.0,
                    reverb=0.35,
                    chorus=0.0,
                )
            )

    patch = Patch(bank=0, program=89, name="Warm Pad", zones=zones, quality=3.6, gain_db=-4.8)
    return dsp._route_sends(dsp._taper_zone_edges(patch, {46: 1.6, 70: -4.3}))


# ── 5. 0:61 Brass Section (added) ────────────────────────────────────────────

def _shock_brass_harmonics(
    k_max: int,
    f0_hz: float,
    drive: float,
    pulse_width: float,
    bell_hz: float,
    sax_blend: float = 0.0,
    n_grid: int = 2048,
) -> np.ndarray:
    """Monotonic shock-steepened lip-reed brass bore + flaring bell radiation (zero FM Bessel notches!)."""
    th = np.linspace(0.0, 2.0 * math.pi, n_grid, endpoint=False)
    lip = np.exp(-((np.sin(0.5 * th)) ** 2) / max(0.02, pulse_width ** 2)) - 0.35 * np.cos(th)
    steep = np.tanh(drive * (lip + 0.42 * np.sin(th + 0.35 * np.sin(th))))
    steep -= np.mean(steep)
    spec = np.abs(np.fft.rfft(steep))[1:k_max + 1] / (0.5 * n_grid)
    if len(spec) < k_max:
        spec = np.pad(spec, (0, k_max - len(spec)))

    k = np.arange(1, k_max + 1, dtype=np.float64)
    fk = k * f0_hz
    # Real flaring horn bell radiates 1-4 kHz strongly!
    bell_hp = 0.24 + 0.76 * ((fk / (fk + 0.65 * bell_hz)) ** 1.28)
    amps = spec * bell_hp
    if sax_blend > 0.01:
        sax = (1.0 / (k ** 1.05)) / (1.0 + (fk / 2500.0) ** 2.0)
        amps = (1.0 - sax_blend) * amps + sax_blend * sax * (amps[0] if len(amps) else 1.0)
    return amps


def _render_brass_attack_transient(
    f0: float,
    sr: int,
    modes: Sequence[tuple[float, float, float]],
    eq: Sequence[tuple[float, float]],
    rng: np.random.Generator,
) -> np.ndarray:
    """Unlooped 0.19 s multi-horn 'TAH-BLAT' tongue chiff + lip scoop + bell flare (always fires at sample 0!)."""
    dur_s = 0.19
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / float(sr)
    k_max = max(1, int(math.floor(0.45 * sr / f0)))
    out = np.zeros(n, dtype=np.float64)

    n_horns = 6
    for m in range(n_horns):
        role = m % 3  # 2 trumpets + 1 trombone per stereo half
        bell_hz = 1750.0 if role < 2 else 1050.0
        w_blat = _shock_brass_harmonics(k_max, f0, rng.uniform(3.6, 4.9), rng.uniform(0.15, 0.22), bell_hz)
        w_warm = _shock_brass_harmonics(k_max, f0, rng.uniform(1.6, 2.2), rng.uniform(0.30, 0.38), bell_hz)
        fk = np.arange(1, k_max + 1, dtype=np.float64) * f0
        hf = 1.0 / (1.0 + (fk / 9200.0) ** 2.2)
        ph = rng.uniform(0.0, 2.0 * math.pi, size=k_max)
        tbl_blat = _bandlimited_table(w_blat * hf, ph)
        tbl_warm = _bandlimited_table(w_warm * hf, ph)

        # Micro-staggered player tongue entry (0..19 ms) + quick -26 -> +3 -> 0 cent lip lock-in
        d_s = (m / max(1, n_horns - 1)) * 0.019 * rng.uniform(0.75, 1.20)
        n_d = min(n // 3, int(round(d_s * sr)))
        t_p = np.maximum(0.0, t - d_s)

        scoop_c = rng.uniform(-28.0, -16.0)
        c_curve = scoop_c * np.exp(-t_p / 0.011) + 3.5 * np.exp(-((t_p - 0.026) / 0.014) ** 2)
        inst_hz = f0 * np.power(2.0, (c_curve + rng.uniform(-3.0, 3.0)) / 1200.0)
        phase = rng.uniform(0.0, 1.0) + np.cumsum(inst_hz) / float(sr)

        # Fast 6 ms tongue attack, peak blat at ~24 ms, smooth cosine decay into the looped sustain by 180 ms
        atk = 1.0 - np.exp(-t_p / 0.0045)
        decay = np.exp(-t_p / 0.068)
        env = atk * decay
        if n_d > 0:
            env[:n_d] = 0.0
        blat_mix = np.clip(np.exp(-t_p / 0.055), 0.0, 1.0)
        sig = env * (blat_mix * _lookup_table(tbl_blat, phase) + (1.0 - blat_mix) * _lookup_table(tbl_warm, phase))
        out += sig * rng.uniform(0.85, 1.15)

    # Crisp mouthpiece tongue/air burst ("tah" chiff, first 28 ms)
    chiff = dsp.band_noise(n, 900.0, min(9500.0, 0.43 * sr), sr=sr, rng=rng, slope_db_oct=-2.0)
    chiff_env = np.sin(np.pi * np.clip(t / 0.032, 0.0, 1.0)) ** 1.6
    out = out / (dsp.rms(out) + 1e-12) + 0.24 * chiff * chiff_env

    for hz, q, gdb in modes:
        if 15.0 < hz < 0.45 * sr and abs(gdb) >= 0.05:
            out = dsp.biquad(out, "peak", hz, sr=sr, q=q, gain_db=gdb)
    if eq:
        out = dsp.eq_minimum_phase(out, eq, sr=sr, n_taps=257)

    out = dsp.apply_fades(out, in_ms=0.6, out_ms=28.0, sr=sr)
    pk = float(np.max(np.abs(out)))
    if pk > 1e-9:
        out *= 0.55 / pk
    return out


def _brass_bell_and_formants(midi_root: int) -> tuple[list[tuple[float, float, float]], list[tuple[float, float]]]:
    """Horn section mouthpiece + flaring bell formants (2 Trumpets + 2 Trombones + Tenor/Alto Sax)."""
    if midi_root <= 48:  # Bass & Tenor Trombones + Bari Sax
        modes = [
            (285.0, 1.8, 2.4),
            (720.0, 2.2, 3.6),
            (1480.0, 2.1, 3.6),
            (2850.0, 1.9, 3.0),
        ]
        eq = [(35.0, -16.0), (95.0, 0.2), (480.0, 1.6), (1550.0, 3.0), (3500.0, 1.5), (7600.0, -7.5), (12800.0, -20.0)]
    elif midi_root <= 65:  # 2 Trumpets + 2 Trombones + Tenor Sax section
        modes = [
            (480.0, 1.8, 2.2),
            (1150.0, 2.3, 3.8),
            (2320.0, 2.2, 3.8),
            (3750.0, 1.9, 2.8),
        ]
        eq = [(55.0, -18.0), (160.0, 0.2), (620.0, 1.5), (1950.0, 3.2), (4300.0, 1.4), (9000.0, -7.5), (13600.0, -20.0)]
    else:  # Lead & 2nd Trumpets + Alto Sax top (warm 750-1100 Hz horn body + crisp trumpet projection)
        modes = [
            (780.0, 1.8, 3.2),
            (1450.0, 2.3, 3.8),
            (2750.0, 2.2, 3.6),
            (4350.0, 2.0, 2.0),
        ]
        eq = [(100.0, -20.0), (260.0, 0.5), (900.0, 2.6), (2450.0, 2.8), (5200.0, 0.6), (10200.0, -8.5), (14200.0, -20.0)]
    return modes, eq


def build_brass_section() -> Patch:
    """0:61 Brass Section — shock-wave horn section + unlooped 'tah-blat' attack transient (<280 KB)."""
    sr = 32000
    roots = [39, 51, 63, 75]
    zones: list[Zone] = []

    for idx, (root, klo, khi) in enumerate(_key_zones_from_roots(roots)):
        f0 = dsp.midi_to_hz(root)
        modes_base, eq_base = _brass_bell_and_formants(root)

        layer_specs = [
            ("mp", (0, 88), False),
            ("ff", (89, 127), True),
        ]

        for layer_tag, vel_range, is_ff in layer_specs:
            def _make_brass_tables(
                m: int, n_p: int, f0_hz: float, k_max: int, sr_: int, rng_: np.random.Generator, _ff: bool = is_ff
            ):
                k = np.arange(1, k_max + 1, dtype=np.float64)
                fk = k * f0_hz
                role = m % 4  # 0,1 = Trumpets, 2 = Trombone, 3 = Tenor/Alto Sax glue
                bell_hz = 1650.0 if role < 2 else (1000.0 if role == 2 else 1200.0)
                sax_b = 0.38 if role == 3 else (0.10 if role == 2 else 0.0)
                if _ff:
                    drv_d = rng_.uniform(1.85, 2.55) if role < 2 else rng_.uniform(1.50, 2.10)
                    drv_b = rng_.uniform(3.40, 4.60) if role < 2 else rng_.uniform(2.65, 3.60)
                    pw_d, pw_b = rng_.uniform(0.28, 0.36), rng_.uniform(0.17, 0.24)
                else:
                    drv_d = rng_.uniform(0.95, 1.35)
                    drv_b = rng_.uniform(1.55, 2.15)
                    pw_d, pw_b = rng_.uniform(0.40, 0.50), rng_.uniform(0.28, 0.36)

                w_dark = _shock_brass_harmonics(k_max, f0_hz, drv_d, pw_d, bell_hz, sax_blend=sax_b)
                w_bright = _shock_brass_harmonics(k_max, f0_hz, drv_b, pw_b, bell_hz * 1.15, sax_blend=sax_b * 0.5)

                # Bell radiation suppresses the fundamental as the low horns
                # overblow. Otherwise the forte layer here gets darker.
                if _ff and root == 51:
                    w_dark[0] *= 0.63
                    w_bright[0] *= 0.63
                hf_corner = 8200.0 if _ff else 4200.0
                hf_tame = 1.0 / (1.0 + (fk / hf_corner) ** 2.3)
                micro = dsp.db_to_lin(rng_.normal(0.0, 0.85, size=k_max))
                return (w_dark * hf_tame) * micro, (w_bright * hf_tame) * micro, float(rng_.uniform(0.86, 1.14))

            air_eq = [(220.0, -22.0), (950.0, -1.0), (2400.0, 1.0), (4800.0, -2.5), (9200.0, -16.0)]
            cutoff = min(13600.0, max(3800.0, f0 * (26.0 if is_ff else 12.5)))
            vel_mod = -2100.0 if is_ff else -2500.0
            reg_trim = float(np.interp(root, [39, 51, 63, 75], [0.0, 0.3, 1.1, 0.5]))
            layer_gain = (0.8 if is_ff else 0.0) + reg_trim
            # Sustain blooms smoothly right under the prominent unlooped 'TAH-BLAT' attack transient!
            atk_env = 0.048 if is_ff else 0.032
            rel_env = 0.20 if is_ff else 0.26
            shared_loop_s = 1.62 + (idx % 2) * 0.08

            for side_i, (side_tag, pan_val) in enumerate((("L", -0.78), ("R", 0.78))):
                rng = np.random.default_rng(61500 + root * 31 + (100 if is_ff else 0) + side_i * 19)
                shift = 0.972 if side_i == 0 else 1.032
                modes_side = [(hz * shift, q, gdb + (1.0 if is_ff and hz > 1300 else 0.0)) for hz, q, gdb in modes_base]

                data, loop, f0_ex = _render_ensemble_channel(
                    f0=f0,
                    sr=sr,
                    loop_s=shared_loop_s,
                    pre_s=0.11,
                    n_players=8,
                    make_player_tables=_make_brass_tables,
                    vib_hz_range=(4.9, 5.8),
                    vib_cents_range=(8.0, 14.0),
                    drift_cents=3.8,
                    am_db=0.42,
                    stagger_max_s=0.014 if is_ff else 0.025,
                    entry_rise_s=0.012 if is_ff else 0.024,
                    detune_cycles_max=1,
                    noise_eq=air_eq,
                    noise_db=-90.0,
                    onset_noise_db=-20.0 if is_ff else -26.0,
                    onset_noise_dur_s=0.040 if is_ff else 0.052,
                    onset_bright_boost=0.45 if is_ff else 0.22,
                    onset_bright_dur_s=0.080,
                    onset_amp_boost_db=1.8 if is_ff else 0.8,
                    onset_amp_dur_s=0.075,
                    onset_scoop_cents=-12.0 if is_ff else -6.0,
                    max_drift_cycles=0.15,
                    post_modes=modes_side,
                    post_eq=eq_base,
                    target_lufs=-16.0,
                    rng=rng,
                    side_i=side_i,
                )
                cents_corr = 1200.0 * math.log2(f0 / f0_ex)
                smp = Sample(
                    name=f"brs_k{root}_{layer_tag}_{side_tag}",
                    data=data,
                    rate=sr,
                    root=root,
                    cents=cents_corr,
                    loop=loop,
                )
                zones.append(
                    Zone(
                        sample=smp,
                        key=(klo, khi),
                        vel=vel_range,
                        pan=pan_val,
                        gain_db=layer_gain,
                        attack=atk_env,
                        hold=0.04 if is_ff else 0.02,
                        decay=1.20 if is_ff else 1.60,
                        sustain_db=-1.6 if is_ff else -0.6,
                        release=rel_env,
                        cutoff_hz=cutoff,
                        vel_to_cutoff_cents=vel_mod,
                        reverb=0.25,
                    )
                )

                # Prominent unlooped sample-0 'TAH-BLAT' tongue/scoop/flare transient layer for mf..ff punches!
                if is_ff:
                    rng_atk = np.random.default_rng(61900 + root * 37 + side_i * 23)
                    atk_eq = list(eq_base) + [(3200.0, 3.8)]
                    atk_pcm = _render_brass_attack_transient(f0, sr, modes_side, atk_eq, rng_atk)
                    smp_atk = Sample(name=f"brs_atk{root}_{side_tag}", data=atk_pcm, rate=sr, root=root, loop=None)
                    zones.append(
                        Zone(
                            sample=smp_atk,
                            key=(klo, khi),
                            vel=(68, 127),
                            pan=pan_val,
                            gain_db=1.4 + reg_trim,
                            attack=0.002,
                            release=0.15,
                            cutoff_hz=min(14000.0, max(5400.0, f0 * 30.0)),
                            vel_to_cutoff_cents=-4200.0,
                            reverb=0.25,
                        )
                    )

    patch = Patch(bank=0, program=61, name="Brass Section", zones=zones, quality=3.0, gain_db=-5.1)
    return dsp._route_sends(dsp._taper_zone_edges(patch, {70: -1.3}))


# ── Exported Registry ────────────────────────────────────────────────────────

INSTRUMENTS = {
    "0:48": Spec(
        build=build_string_ensemble,
        name="String Ensemble",
        role="pad",
        method="28-player bowed Helmholtz ensemble + violin/viola/cello body resonances",
        budget_kb=560.0,
        replaces=["0:48"],
    ),
    "0:50": Spec(
        build=build_synth_strings,
        name="Synth Strings 1",
        role="pad",
        method="divide-down saw+PWM string machine + stereo multi-phase BBD ensemble chorus",
        budget_kb=180.0,
        replaces=["0:50"],
    ),
    "0:52": Spec(
        build=build_choir_aahs,
        name="Choir Aahs",
        role="pad",
        method="20-voice SATB LF-glottal choir + fixed-Hz per-singer Klatt formants",
        budget_kb=380.0,
        replaces=["0:52"],
    ),
    "0:61": Spec(
        build=build_brass_section,
        name="Brass Section",
        role="pad",
        method="2-vel-layer nonlinear FM shock-wave horn section + bell radiation & tongue accent",
        budget_kb=280.0,
        added=True,
    ),
    "0:89": Spec(
        build=build_warm_pad,
        name="Warm Pad",
        role="pad",
        method="20-voice detuned analog cushion pad + steep resonant low-pass",
        budget_kb=130.0,
        replaces=["0:89"],
    ),
}



