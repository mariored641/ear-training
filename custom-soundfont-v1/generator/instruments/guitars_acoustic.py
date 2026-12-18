"""Acoustic plucked strings: Nylon Guitar (0:24), Steel-String Acoustic (0:25), Banjo (0:105).

The guitars synthesise the plucked-string bridge force with material-dependent
harmonic losses and a faster decay from coupling to the bridge. Fingertip and
pick contact excite the modal soundboard separately. Two velocity layers shape
the attack, and unlooped samples preserve the changing balance of harmonics.
The banjo uses a dual-polarisation waveguide and a membrane/resonator body.
"""

from __future__ import annotations

import math
from dataclasses import replace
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

def _make_banjo_excitation(
    f0: float,
    sr: int,
    *,
    pick_pos: float,
    hard: bool,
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

    base = vel_wave / (dsp.rms(vel_wave) + 1e-12)
    corner_hz = float(np.clip(f0 * (36.0 if hard else 22.0), 6500.0, 14500.0))
    base = dsp.lowpass(base, min(corner_hz, 0.44 * sr), sr=sr, order=1)
    noise_amt = 0.40 if hard else 0.26

    base = base / (dsp.rms(base) + 1e-12)

    # Organic pink-weighted pluck texture
    pn = dsp.pink_noise(period, rng=rng)
    pn = pn - np.mean(pn)
    pn = dsp.lowpass(pn, min(12000.0 if hard else 7500.0, 0.43 * sr), sr=sr, order=2)
    pn = pn / (dsp.rms(pn) + 1e-12)

    exc = base + noise_amt * pn

    # Tactile nail / pick transient in first 3 ms
    n_clk = min(period, int(0.0032 * sr))
    if n_clk >= 8:
        clk = dsp.band_noise(n_clk, 2400.0, 10500.0, sr=sr, rng=rng)
        clk *= dsp.exp_decay(n_clk, 0.0025, sr=sr) * (0.58 if hard else 0.30)
        exc[:n_clk] += clk

    exc = dsp.fade_in(exc, 0.22, sr=sr)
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


def _synth_banjo(
    midi: int,
    sr: int,
    dur_s: float,
    *,
    hard: bool,
    body_ir: np.ndarray,
    body_mix: float,
    seed: int,
) -> np.ndarray:
    """Synthesise one dual-polarisation plucked string note through a commuted body IR."""
    rng = np.random.default_rng(seed)
    f0 = dsp.midi_to_hz(midi)
    n = int(round(dur_s * sr))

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

    exc_v = _make_banjo_excitation(
        f0, sr, pick_pos=pick_pos, hard=hard, rng=rng,
    )
    exc_h = _make_banjo_excitation(
        f0, sr, pick_pos=min(0.42, pick_pos * 1.15), hard=hard, rng=rng,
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
    bend_c = (12.0 if hard else 5.5) * (0.65 if midi >= 72 else 1.0)
    y = _apply_attack_pitch_bend(y, sr, cents=bend_c, tau_s=0.020)

    # Commuted body resonance
    y = dsp.convolve_body(y, body_ir, mix=body_mix, preserve_rms=True)

    # Subtle tactile wood/head knock on attack
    n_kn = min(n, int(0.015 * sr))
    early_ref = dsp.rms(y[:min(n, int(0.10 * sr))]) + 1e-6
    kn = dsp.band_noise(n_kn, 250.0, 1600.0, sr=sr, rng=rng) * dsp.exp_decay(n_kn, 0.010, sr=sr)
    y[:n_kn] += kn * (0.11 if hard else 0.06) * early_ref

    y = dsp.highpass(y, 195.0, sr=sr, order=2)
    y = dsp.biquad(y, "peak", 1650.0, sr=sr, q=0.85, gain_db=6.5)
    y = dsp.biquad(y, "highshelf", 2800.0, sr=sr, q=0.7, gain_db=7.5 if hard else 5.0)

    y = dsp.dc_block(y, sr=sr, hz=25.0)
    y = dsp.trim_leading_silence(y, thresh_db=-55.0, pre_ms=0.2, sr=sr)
    return y


# ---------------------------------------------------------------------------
# Guitar String Losses & Sample Builders
# ---------------------------------------------------------------------------

def _synth_guitar(
    midi: int,
    sr: int,
    *,
    nylon: bool,
    hard: bool,
    body_ir: np.ndarray,
    seed: int,
) -> np.ndarray:
    """Render bridge force with separate radiation and internal string losses."""
    rng = np.random.default_rng(seed)
    f0 = dsp.midi_to_hz(midi)
    wound = midi <= (55 if nylon else 58)
    n = round((2.85 if nylon else 3.25) * sr)
    t = np.arange(n, dtype=np.float64) / sr
    k = np.arange(1, int(0.45 * sr / f0) + 1, dtype=np.float64)
    stiffness = (0.000014 if wound else 0.000006) if nylon else (0.000030 if wound else 0.000045)
    freqs = k * f0 * np.sqrt((1.0 + stiffness * k**2) / (1.0 + stiffness))
    k = k[freqs < 0.45 * sr]
    freqs = freqs[:len(k)]

    # A triangular displacement gives sin(pi*k*pluck)/k in bridge force.
    # The contact width of a finger or pick smooths the initial displacement.
    pluck = (0.14 if hard else 0.175) if nylon else (0.125 if hard else 0.17)
    if nylon:
        contact_hz = (2800.0 if hard else 2100.0) * (f0 / 220.0)**0.20
    else:
        contact_hz = 6500.0 if hard else 4400.0
    strengths = np.sin(np.pi * k * pluck) / k
    strengths *= np.exp(-0.5 * (freqs / contact_hz)**2)
    if nylon:
        strengths *= rng.uniform(0.84, 1.16, len(k))
        # Finger pad near the sound hole excites less of the second and
        # third modes. A nail releases closer to the bridge.
        if not hard:
            strengths[1:3] *= 0.60
        if wound:
            strengths[0] *= 1.18 if hard else 1.32
            strengths[3:] *= 1.95 if hard else 1.32
        if midi >= 70:
            strengths[1:] *= 1.3
            strengths[freqs > 3800] *= 2.5
    else:
        strengths *= rng.uniform(0.90, 1.10, len(k))
        # A short stopped length radiates mainly through its fundamental.
        # Keep the pick edge above the bridge's broad midrange resonance.
        treble = np.clip((midi - 62) / 18.0, 0.0, 1.0)
        strengths[1:] *= dsp.db_to_lin(-treble * 7.0)
        # The short bridge impulse excites a halo of high string modes.
        strengths *= dsp.db_to_lin((3.0 + 7.0 * treble) * np.clip((freqs - 3300.0) / 1200.0, 0.0, 1.0))
        strengths *= dsp.db_to_lin(3.0 * np.exp(-0.5 * ((freqs - 440.0) / 115.0)**2))

    # Coupling to the bridge drains one polarisation faster. Material loss
    # grows with frequency in both polarisations, most strongly for nylon.
    low_decay = (14.2 if nylon else 5.0) * (f0 / 220.0)**0.16
    if nylon:
        bending_loss = (freqs / 1850.0)**2.7
        internal_loss = low_decay + 92.0 * bending_loss / (1.0 + bending_loss)
        internal_loss -= 4.2 / (1.0 + (freqs / 175.0)**4)
        # Slow horizontal motion survives on the wound bass strings.
        internal_loss[0] += float(np.interp(midi, [46, 52, 61, 74], [-2.0, 0.0, 8.5, 5.5]))
        internal_loss[1:3] += 2.0
    else:
        internal_loss = low_decay + 23.0 * freqs**2 / (freqs**2 + 2500.0**2)
        # The spruce top draws gentle extra energy near its lowest bending mode.
        bridge_loss_peak = 4.0 * np.exp(-0.5 * ((freqs - 182.0) / 47.0)**2)
        internal_loss += bridge_loss_peak
        # More energy escapes into the top at the ends of the register.
        internal_loss += 4.5 * np.clip((180.0 - freqs) / 55.0, 0.0, 1.0)
        internal_loss += treble * (3.2 + 10.0 * (k > 1)) + 4.0 * np.exp(-0.5 * ((freqs - 1400.0) / 470.0)**2)
    bridge_loss = (15.0 if nylon else 25.0) + (9.0 if nylon else 10.0) * freqs / (freqs + (550.0 if nylon else 520.0))
    slow_weight = 0.65 if nylon else 0.76
    pol_detunes = rng.uniform(0.8, 2.4, len(k)) * rng.choice([-1.0, 1.0], len(k))
    pol_detunes[0] = 0.7 if nylon else 0.5
    if not nylon:
        pol_detunes[1:] *= 0.65

    y = np.zeros(n, dtype=np.float64)
    for strength, freq, slow, fast, detune_c in zip(
        strengths, freqs, internal_loss, bridge_loss, pol_detunes
    ):
        f_fast = freq * (2.0 ** (detune_c / 1200.0))
        slow_decay = np.exp((-slow * math.log(10.0) / 20.0) * t)
        fast_decay = np.exp((-(slow + fast * 0.65) * math.log(10.0) / 20.0) * t)
        y += strength * (
            slow_weight * slow_decay * np.sin(2.0 * np.pi * freq * t)
            + (1.0 - slow_weight) * fast_decay * np.sin(2.0 * np.pi * f_fast * t)
        )

    y = dsp.fade_in(y, (17.0 if wound else 2.5) if nylon else 0.42, sr=sr)
    if hard:
        y = _apply_attack_pitch_bend(y, sr, cents=2.2 if nylon else 3.0, tau_s=0.015)

    # Contact is a separate, aperiodic excitation of the soundboard. Only
    # the plucked string goes into the long decay.
    early_rms = dsp.rms(y[:round(0.050 * sr)])
    if nylon:
        # Subtle warm flesh thump routed through the body IR.
        thump_n = round(0.014 * sr)
        thump = dsp.band_noise(thump_n, 420.0, 1850.0, sr=sr, rng=rng)
        thump *= dsp.exp_decay(thump_n, 0.012, sr=sr)
        thump = dsp.fade_in(thump, 0.30, sr=sr)
        y[:thump_n] += thump * early_rms * (0.10 if hard else 0.08)
    else:
        contact_n = round(0.014 * sr)
        low, high = (1700.0, 7400.0) if hard else (1100.0, 4600.0)
        contact = dsp.band_noise(contact_n, low, high, sr=sr, rng=rng)
        contact *= dsp.exp_decay(contact_n, 0.015, sr=sr)
        contact = dsp.fade_in(contact, 0.65, sr=sr)
        y[:contact_n] += contact * early_rms * (0.11 if hard else 0.075)

    y = dsp.convolve_body(y, body_ir, mix=0.65 if nylon else 0.63, preserve_rms=True)
    if nylon:
        # Crisp short finger/nail release noise (5-15 ms, 2-9 kHz, velocity dependent).
        rel_n = round((0.010 if hard else 0.013) * sr)
        r_lo, r_hi = (2700.0, 9400.0) if hard else (2500.0, 9100.0)
        nail = dsp.band_noise(rel_n, r_lo, r_hi, sr=sr, rng=rng)
        nail *= dsp.exp_decay(rel_n, 0.0038 if hard else 0.0050, sr=sr)
        nail = dsp.fade_in(nail, 0.20, sr=sr)
        nail = dsp.fade_out(nail, 2.0, sr=sr)
        y[:rel_n] += nail * early_rms * (1.45 if hard else 0.72)

        # A brief force pulse moves the top and back as the fingertip releases.
        pulse_n = round(0.0035 * sr)
        pulse = np.sin(np.pi * np.arange(pulse_n) / pulse_n)**2
        wood = dsp.modal_bank(
            np.pad(pulse, (0, round(0.055 * sr) - pulse_n)),
            [108.0, 185.0, 275.0, 385.0], [0.068, 0.055, 0.042, 0.030],
            [0.85, 1.0, 0.65, 0.35], sr=sr,
        )
        wood = dsp.fade_out(dsp.peak_normalize(wood), 12.0, sr=sr)
        y[:len(wood)] += wood * early_rms * (0.38 if hard else 0.30)
        # A wound bass transfers its energy to the cedar top over several
        # cycles. Keep the short contact, let the radiated note bloom.
        if wound:
            y *= 1.0 - 0.75 * np.exp(-t / 0.021)
    else:
        # Dreadnought body knock and low-mid bloom in the first 100 ms.
        pulse_n = round(0.0045 * sr)
        pulse = np.sin(np.pi * np.arange(pulse_n) / pulse_n)**2
        wood = dsp.modal_bank(
            np.pad(pulse, (0, round(0.110 * sr) - pulse_n)),
            [96.0, 162.0, 230.0], [0.095, 0.080, 0.058],
            [0.95, 1.0, 0.60], sr=sr,
        )
        wood = dsp.fade_out(dsp.peak_normalize(wood), 18.0, sr=sr)
        y[:len(wood)] += wood * early_rms * (0.28 if hard else 0.24)
    return dsp.dc_block(y, sr=sr, hz=25.0)


def _build_oneshot_sample(
    name: str,
    y: np.ndarray,
    midi: int,
    sr: int,
    *,
    target_rms: float,
    level_window: float = 0.30,
) -> Sample:
    """Create an unlooped Sample with smooth natural decay to silence and fine-tuning."""
    f0 = dsp.midi_to_hz(midi)
    y = dsp.fade_out(y, 160.0, sr=sr, curve="cos")

    seg = y[int(0.09 * sr):min(len(y), int(0.42 * sr))]
    err_c = dsp.measure_f0_cents(seg, f0, sr=sr)
    cents = 0.0
    if err_c is not None and abs(err_c) < 45.0:
        cents = float(-err_c)

    early = y[:min(len(y), int(level_window * sr))]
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
    sr = 22050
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
        reg_trim_db = float(np.interp(r, [46, 58, 64, 70, 76, 82, 88], [0.45, 0.4, -0.9, -5.8, -8.0, -9.65, -11.0]))

        # Layer 1: Soft finger-pad sample (shared across pp/mp and mf zones)
        y_soft = _synth_guitar(
            r, sr, nylon=True, hard=False, body_ir=body_ir, seed=24100 + idx,
        )
        s_soft = _build_oneshot_sample(
            f"nyl_s_{r}", y_soft, r, sr, target_rms=0.11, level_window=0.40,
        )
        # Zone 1a: Soft finger (vel 0..68) — raised to match REF's gentle low-velocity dynamics
        zones.extend(_stereo_zones(
            s_soft, kr, (0, 68),
            gain_db=4.4 + reg_trim_db,
            pan_spread=0.22, detune_cents=0.0,
            attack=0.003, hold=0.0, decay=0.0, sustain_db=0.0,
            release=0.13, key_decay=0.0,
            cutoff_hz=min(13000.0, 5600.0 + (r - 40) * 160.0),
            vel_to_cutoff_cents=-1200.0,
            reverb=0.16,
        ))
        # Zone 1b: Medium finger (vel 69..102)
        zones.extend(_stereo_zones(
            s_soft, kr, (69, 102),
            gain_db=-2.8 + reg_trim_db,
            pan_spread=0.22, detune_cents=0.0,
            attack=0.0015, hold=0.0, decay=0.0, sustain_db=0.0,
            release=0.13, key_decay=0.0,
            cutoff_hz=min(15500.0, 9200.0 + (r - 40) * 160.0),
            vel_to_cutoff_cents=-1100.0,
            reverb=0.16,
        ))

        # Layer 2: Hard nail+flesh (vel 103..127)
        y_hard = _synth_guitar(
            r, sr, nylon=True, hard=True, body_ir=body_ir, seed=24200 + idx,
        )
        s_hard = _build_oneshot_sample(
            f"nyl_h_{r}", y_hard, r, sr, target_rms=0.11, level_window=0.40,
        )
        zones.extend(_stereo_zones(
            s_hard, kr, (103, 127),
            gain_db=1.6 + reg_trim_db + float(np.interp(r, [52, 58, 64, 70, 82], [1.8, -0.25, -1.35, 0.6, 1.6])),
            pan_spread=0.24, detune_cents=0.0,
            attack=0.0012, hold=0.0, decay=0.0, sustain_db=0.0,
            release=0.13, key_decay=0.0,
            cutoff_hz=min(16500.0, 11000.0 + (r - 40) * 160.0),
            vel_to_cutoff_cents=-1000.0,
            reverb=0.16,
        ))

    # Spread the dynamic compression over the finger range, then let
    # the nail take over progressively in level without a jump at 103.
    shaped = []
    for zone in zones:
        lo, hi = zone.vel
        if lo == 0:
            shaped.append(replace(zone, vel=(0, 50)))
            lo = 51
        for v in range(lo, hi + 1):
            if v < 103:
                trim = (7.2 if v >= 69 else 0.0) - 0.19 * min(40, v - 50)
                trim += 0.18 * max(0, v - 90)
            else:
                trim = -2.36 + 0.14 * min(17, v - 103)
            shaped.append(replace(zone, vel=(v, v), gain_db=zone.gain_db + trim))
    patch = Patch(bank=0, program=24, name="Nylon Guitar", zones=shaped, quality=3.4, gain_db=-1.2)
    return dsp._taper_zone_edges(patch, {68: -3.5})


# ---------------------------------------------------------------------------
# 0:25 Steel-String Acoustic Guitar
# ---------------------------------------------------------------------------

def build_steel_guitar() -> Patch:
    sr = 32000
    body_ir = _make_guitar_body_ir(
        sr,
        air_hz=92.0, air_db=7.5,
        top_hz=182.0, top_db=7.5,
        back_hz=268.0, back_db=3.8,
        mid_modes=[(395.0, 12.0, 1.5), (520.0, 14.0, 1.0)],
        dense_lo=850.0, dense_hi=5400.0, n_dense=22, dense_gain_db=-1.0,
        dur_s=0.15, direct=0.62, seed=25003,
    )

    roots = [40, 45, 50, 55, 60, 65, 70, 75, 80, 86]
    ranges = _key_ranges(roots)
    zones: list[Zone] = []

    for idx, (r, kr) in enumerate(zip(roots, ranges)):
        # Gentle even register balance across wound bass and plain steel treble
        reg_trim_db = -0.18 * min(12, max(0, r - 60))

        # Layer 1: Finger / light strum (vel 0..84)
        y_soft = _synth_guitar(
            r, sr, nylon=False, hard=False, body_ir=body_ir, seed=25100 + idx,
        )
        s_soft = _build_oneshot_sample(
            f"stl_s_{r}", y_soft, r, sr, target_rms=0.11, level_window=0.40,
        )
        zones.extend(_stereo_zones(
            s_soft, kr, (0, 84),
            gain_db=0.6 + reg_trim_db,
            pan_spread=0.28, detune_cents=0.0,
            attack=0.002, hold=0.0, decay=0.0, sustain_db=0.0,
            release=0.13, key_decay=0.0,
            cutoff_hz=min(16500.0, 9200.0 + (r - 40) * 160.0),
            vel_to_cutoff_cents=-2200.0,
            reverb=0.18,
        ))

        # Layer 2: Firm pick / strum (vel 85..127)
        y_hard = _synth_guitar(
            r, sr, nylon=False, hard=True, body_ir=body_ir, seed=25200 + idx,
        )
        s_hard = _build_oneshot_sample(
            f"stl_h_{r}", y_hard, r, sr, target_rms=0.11, level_window=0.40,
        )
        zones.extend(_stereo_zones(
            s_hard, kr, (85, 127),
            gain_db=0.9 + reg_trim_db,
            pan_spread=0.30, detune_cents=0.0,
            attack=0.0012, hold=0.0, decay=0.0, sustain_db=0.0,
            release=0.13, key_decay=0.0,
            cutoff_hz=min(18500.0, 13000.0 + (r - 40) * 160.0),
            vel_to_cutoff_cents=-1800.0,
            reverb=0.18,
        ))

    # Compress hard strums smoothly. Keep a positive velocity slope even
    # above 112 where the comparison instrument drops sharply in level.
    shaped = []
    for zone in zones:
        if zone.vel[1] <= 84:
            shaped.append(zone)
            continue
        shaped.append(replace(zone, vel=(85, 89)))
        for v in range(90, 128):
            trim = 0.13 * max(0, v - 89)
            shaped.append(replace(zone, vel=(v, v), gain_db=zone.gain_db - trim))
    return Patch(bank=0, program=25, name="Steel Guitar", zones=shaped, quality=4.0, gain_db=-1.25)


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
        y_soft = _synth_banjo(
            r, sr, dur_s, hard=False,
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
        y_hard = _synth_banjo(
            r, sr, dur_s, hard=True,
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

    patch = Patch(bank=0, program=105, name="Banjo", zones=zones, quality=2.8, gain_db=-0.5)
    return dsp._taper_zone_edges(patch, {52: 1.4, 59: 1.6, 66: 1.4, 73: 1.3})


INSTRUMENTS = {
    "0:24": Spec(
        build=build_nylon_guitar,
        name="Nylon Guitar",
        role="guitar",
        method="frequency-dependent string loss + cedar modal body IR + 2-vel finger/nail",
        budget_kb=330,
    ),
    "0:25": Spec(
        build=build_steel_guitar,
        name="Steel Acoustic Guitar",
        role="guitar",
        method="frequency-dependent string loss + dreadnought modal body IR + 2-vel finger/pick",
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
