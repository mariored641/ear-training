"""Physically modelled acoustic & electronic drum kits (bank 128) for custom-soundfont-v1.

Provides five complete GM/XG-mapped kits built around a shared 3D image-source studio room,
multi-mic close/overhead/room mixing, sympathetic kit bleed, coupled bottom-head snare wire
physics, and full-bandwidth B20 bronze plate nonlinear wave-turbulence cymbals:
  - 128:0  Standard Kit   (studio maple acoustic kit, medium wood room, 800 KB budget)
  - 128:16 Power Kit      (24" rock kick, fat deep snare, big live room, 520 KB budget)
  - 128:24 Electronic Kit (clean modern 808/909 hybrid pop kit, tight studio polish, 520 KB)
  - 128:32 Jazz Kit       (open 18" bop kick, ringing snare, dark complex K-ride, OH-led, 520 KB)
  - 128:40 Brush Kit      (coated-head circular brush sweeps & slaps, feathered kick, 520 KB)

Every sample is computed deterministically from scratch in Python (no recordings, no mining).
Auxiliary percussion keys are imported tolerantly from generator.instruments.percussion.
"""

from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Sequence

import numpy as np
from scipy import signal

from generator import dsp
from generator.instruments import Spec
from generator.sf3 import Patch, Sample, Zone

# ── Shared Constants & Calibration ───────────────────────────────────────────

# Audience-perspective stereo pan map matching REF 128:0
PAN_MAP = {
    31: 0.10,   # Snare soft
    33: 0.00,   # Kick soft
    34: 0.04,   # Rim / side stick alt
    35: 0.00,   # Kick 2
    36: 0.00,   # Kick 1
    37: 0.02,   # Side stick
    38: 0.08,   # Snare 1
    40: 0.06,   # Snare 2
    41: -0.54,  # Low floor tom
    42: 0.24,   # Closed hi-hat
    43: -0.44,  # High floor tom
    44: 0.24,   # Pedal hi-hat
    45: -0.24,  # Low tom
    46: 0.24,   # Open hi-hat
    47: 0.10,   # Low-mid tom
    48: 0.28,   # High-mid tom
    49: 0.24,   # Crash 1
    50: 0.38,   # High tom
    51: -0.26,  # Ride 1
    52: -0.20,  # China
    53: -0.25,  # Ride bell
    55: -0.14,  # Splash
    57: -0.24,  # Crash 2
    59: -0.26,  # Ride 2
}

OWNED_KEYS = set(PAN_MAP.keys())

# Circular membrane modal ratios (Bessel J_mn zeros normalised to J_01 = 2.4048)
MEMBRANE_RATIOS = np.array([1.000, 1.593, 2.136, 2.295, 2.653, 2.917, 3.155, 3.500, 3.652, 4.059])

# Empirical offset (dB) from dry mono 0.5s K-weighted loudness of sample.data
# to FluidSynth dry render at vel=90, DEFAULT_GAIN=1.5, DEFAULT_VOL=0.85.
SYNTH_V90_OFFSET_DB = -3.85

# Reference loudness targets (LUFS at vel=90, calibrated to REF 128:0 balance)
STD_LUFS = {
    31: -27.5, 33: -25.0, 34: -31.5, 35: -25.0, 36: -23.6, 37: -31.4,
    38: -22.9, 40: -24.5, 41: -24.4, 42: -31.2, 43: -22.3, 44: -32.8,
    45: -24.1, 46: -24.9, 47: -25.4, 48: -27.5, 49: -22.6, 50: -28.0,
    51: -33.8, 52: -25.1, 53: -33.7, 55: -23.4, 57: -23.9, 59: -32.7,
}

# 3D acoustic kit piece positions (offsets in metres from kit centre)
KIT_POS = {
    "kick":  (0.00, 0.00, -0.45),
    "snare": (0.20, 0.12, -0.10),
    "hat":   (0.45, 0.08,  0.18),
    "tom_l": (-0.52, 0.10, -0.15),
    "tom_m": (-0.15, -0.18, 0.08),
    "tom_h": (0.25, -0.18, 0.16),
    "ride":  (-0.52, -0.10, 0.30),
    "crash1": (0.55, -0.28, 0.62),
    "crash2": (-0.58, -0.22, 0.60),
}


# ── Utility Helpers ──────────────────────────────────────────────────────────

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


def _finish_drum(
    x: np.ndarray,
    sr: int,
    fade_out_ms: float = 30.0,
    drive: float = 0.0,
    asym: float = 0.0,
    peak: float = 0.88,
    pre_ms: float = 0.15,
    trim: bool = True,
) -> np.ndarray:
    """DC-block, optional warm tape/bus soft-clip, tight onset trim, smooth fade-out, peak-norm."""
    y = dsp.dc_block(x, sr=sr, hz=20.0)
    if drive > 0.0:
        m = float(np.max(np.abs(y))) + 1e-12
        y = dsp.soft_clip(y / m, drive=drive, asym=asym, oversample=4)
        y = dsp.dc_block(y, sr=sr, hz=20.0)
    if trim:
        y = dsp.trim_leading_silence(y, thresh_db=-56.0, pre_ms=pre_ms, sr=sr)
        y = dsp.fade_in(y, 0.18, sr=sr, curve="cos")
    y = dsp.fade_out(y, min(fade_out_ms, 0.35 * len(y) * 1000.0 / sr), sr=sr, curve="cos")
    y = dsp.peak_normalize(y, peak=peak)
    return y


def _finish_stereo_pair(
    xL: np.ndarray,
    xR: np.ndarray,
    sr: int,
    fade_out_ms: float = 40.0,
    drive: float = 0.0,
    peak: float = 0.88,
    pre_ms: float = 0.15,
    trim: bool = True,
) -> tuple[np.ndarray, np.ndarray]:
    """Synchronised finish for a stereo L/R sample pair (identical trim & shared peak gain)."""
    yL = dsp.dc_block(xL, sr=sr, hz=20.0)
    yR = dsp.dc_block(xR, sr=sr, hz=20.0)
    if drive > 0.0:
        m = max(float(np.max(np.abs(yL))), float(np.max(np.abs(yR)))) + 1e-12
        yL = dsp.dc_block(dsp.soft_clip(yL / m, drive=drive, asym=0.04, oversample=4), sr=sr, hz=20.0)
        yR = dsp.dc_block(dsp.soft_clip(yR / m, drive=drive, asym=0.04, oversample=4), sr=sr, hz=20.0)
    if trim:
        env = np.maximum(np.abs(yL), np.abs(yR))
        pk = float(np.max(env)) if env.size else 0.0
        if pk > 0.0:
            idx = np.flatnonzero(env >= pk * dsp.db_to_lin(-56.0))
            if idx.size > 0:
                s0 = max(0, int(idx[0]) - int(round(pre_ms * 1e-3 * sr)))
                yL = yL[s0:].copy()
                yR = yR[s0:].copy()
        yL = dsp.fade_in(yL, 0.18, sr=sr, curve="cos")
        yR = dsp.fade_in(yR, 0.18, sr=sr, curve="cos")
    fo = min(fade_out_ms, 0.35 * len(yL) * 1000.0 / sr)
    yL = dsp.fade_out(yL, fo, sr=sr, curve="cos")
    yR = dsp.fade_out(yR, fo, sr=sr, curve="cos")
    m = max(float(np.max(np.abs(yL))), float(np.max(np.abs(yR)))) + 1e-12
    scale = float(peak) / m
    return yL * scale, yR * scale


def _raw_gain_for_target_lufs(data: np.ndarray, sr: int, target_lufs_v90: float) -> float:
    """Unclamped zone gain_db so dry vel=90 render hits target_lufs_v90."""
    n_half = int(round(0.5 * sr))
    buf = np.zeros(n_half, dtype=np.float64)
    copy_n = min(len(data), n_half)
    if copy_n < 64:
        return -6.0
    buf[:copy_n] = data[:copy_n]
    raw_lufs = dsp.k_weighted_loudness(buf, sr=sr)
    predicted_v90 = raw_lufs + SYNTH_V90_OFFSET_DB
    return float(target_lufs_v90) - predicted_v90


def _gain_for_target_lufs(data: np.ndarray, sr: int, target_lufs_v90: float) -> float:
    """Compute zone gain_db (clamped <= -0.25) so dry vel=90 render hits target_lufs_v90."""
    return min(-0.25, max(-42.0, _raw_gain_for_target_lufs(data, sr, target_lufs_v90)))


def _add_drum_zone(
    zones: list[Zone],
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
    reverb: float = 0.08,
    gain_trim_db: float = 0.0,
    decay: float = 0.0,
    sustain_db: float = 0.0,
    attack: float = 0.001,
) -> None:
    """Append calibrated one-shot drum zone(s). Automatically uses zero-byte-cost dual-pan
    (-1/+1 sharing the same Sample) when high-crest drums need up to +3 dB extra headroom."""
    p = PAN_MAP.get(key, 0.0) if pan is None else float(pan)
    raw_g = _raw_gain_for_target_lufs(sample.data, sample.rate, target_lufs) + gain_trim_db
    if raw_g <= -0.55:
        zones.append(Zone(
            sample=sample, key=(key, key), vel=vel,
            gain_db=max(-48.0, raw_g), pan=p, tune_cents=tune_cents,
            attack=attack, decay=decay, sustain_db=sustain_db, release=100.0,
            cutoff_hz=cutoff_hz, q_db=q_db, vel_to_cutoff_cents=vel_to_cutoff_cents,
            excl=excl, reverb=reverb, scale_tuning=0, one_shot=True,
        ))
        return

    # Bypass FluidSynth -3.01 dB center pan law via dual hard-panned zones referencing same Sample
    theta = (max(-1.0, min(1.0, p)) + 1.0) * (math.pi * 0.25)
    gL = min(-0.55, max(-48.0, raw_g + 20.0 * math.log10(max(0.03, math.cos(theta)))))
    gR = min(-0.55, max(-48.0, raw_g + 20.0 * math.log10(max(0.03, math.sin(theta)))))
    for side_pan, side_g in ((-1.0, gL), (1.0, gR)):
        zones.append(Zone(
            sample=sample, key=(key, key), vel=vel,
            gain_db=side_g, pan=side_pan, tune_cents=tune_cents,
            attack=attack, decay=decay, sustain_db=sustain_db, release=100.0,
            cutoff_hz=cutoff_hz, q_db=q_db, vel_to_cutoff_cents=vel_to_cutoff_cents,
            excl=excl, reverb=reverb, scale_tuning=0, one_shot=True,
        ))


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
    reverb: float = 0.08,
    gain_trim_db: float = 0.0,
    decay: float = 0.0,
    sustain_db: float = 0.0,
    attack: float = 0.001,
) -> Zone:
    """Construct a calibrated one-shot drum Zone."""
    gain_db = _gain_for_target_lufs(sample.data, sample.rate, target_lufs) + gain_trim_db
    gain_db = min(-0.25, max(-48.0, gain_db))
    return Zone(
        sample=sample,
        key=(key, key),
        vel=vel,
        gain_db=gain_db,
        pan=PAN_MAP.get(key, 0.0) if pan is None else pan,
        tune_cents=tune_cents,
        attack=attack,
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


def _make_stereo_drum_zones(
    sample_L: Sample,
    sample_R: Sample,
    key: int,
    target_lufs: float,
    *,
    vel: tuple[int, int] = (0, 127),
    pan_L: float = -0.55,
    pan_R: float = 0.55,
    tune_cents: float = 0.0,
    cutoff_hz: float | None = None,
    vel_to_cutoff_cents: float = -1400.0,
    excl: int = 0,
    reverb: float = 0.10,
    gain_trim_db: float = 0.0,
) -> list[Zone]:
    """Create a calibrated stereo L/R zone pair (each side -3 dB so stereo energy matches target)."""
    # Measure combined stereo loudness over 0.5 s for exact calibration
    sr = sample_L.rate
    n_half = int(round(0.5 * sr))
    buf = np.zeros((n_half, 2), dtype=np.float64)
    c = min(len(sample_L.data), len(sample_R.data), n_half)
    buf[:c, 0] = sample_L.data[:c]
    buf[:c, 1] = sample_R.data[:c]
    raw_lufs = dsp.k_weighted_loudness(buf, sr=sr)
    # Two uncorrelated panned mono zones in FluidSynth sum in power matching ITU-R stereo LUFS
    gain_db = float(target_lufs) - (raw_lufs + SYNTH_V90_OFFSET_DB) + 0.35 + gain_trim_db
    gain_db = min(-0.55, max(-48.0, gain_db))
    out = []
    for smp, p in ((sample_L, pan_L), (sample_R, pan_R)):
        out.append(Zone(
            sample=smp,
            key=(key, key),
            vel=vel,
            gain_db=gain_db,
            pan=p,
            tune_cents=tune_cents,
            attack=0.001,
            release=100.0,
            cutoff_hz=cutoff_hz,
            vel_to_cutoff_cents=vel_to_cutoff_cents,
            excl=excl,
            reverb=reverb,
            scale_tuning=0,
            one_shot=True,
        ))
    return out


def _fast_modal_additive(
    freqs: np.ndarray,
    amps: np.ndarray,
    t60s: np.ndarray,
    attacks_s: np.ndarray,
    phases: np.ndarray,
    n: int,
    sr: int,
) -> np.ndarray:
    """Fast banded additive synthesis evaluating each partial only over its active decay."""
    nyq = 0.445 * sr
    keep = (freqs > 0.0) & (freqs < nyq) & (np.abs(amps) > 0.0) & (t60s > 0.0)
    if not np.any(keep):
        return np.zeros(n, dtype=np.float64)
    f = freqs[keep]
    a = amps[keep]
    d = t60s[keep]
    atk = attacks_s[keep]
    ph = phases[keep]

    order = np.argsort(d)
    f, a, d, atk, ph = f[order], a[order], d[order], atk[order], ph[order]

    out = np.zeros(n, dtype=np.float64)
    t_full = np.arange(n, dtype=np.float64) / sr
    ln1000 = dsp.LN1000
    block = 32

    for i0 in range(0, len(f), block):
        i1 = min(len(f), i0 + block)
        max_dur = float(np.max(d[i0:i1]) * 1.30 + np.max(atk[i0:i1]))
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


# ── 3D Acoustic Studio Room, Overhead & Sympathetic Bleed Engine ─────────────

@dataclass(frozen=True)
class RoomConfig:
    """Acoustic specification of a virtual drum tracking room."""
    name: str
    dims: tuple[float, float, float]       # (Lx, Ly, Lz) metres
    wall_refl: float = 0.72                # side/front/back wall reflection coeff
    floor_refl: float = 0.78               # hardwood floor reflection coeff
    ceil_refl: float = 0.58                # treated studio ceiling coeff
    rt60_lo: float = 0.65                  # < 250 Hz decay (s)
    rt60_mid: float = 0.55                 # 250 - 2500 Hz decay (s)
    rt60_hi: float = 0.34                  # > 2500 Hz decay (s)
    er_gain: float = 0.55                  # early reflection energy weight
    tail_gain: float = 0.45                # diffuse tail energy weight
    room_hp_hz: float = 48.0               # room mic sub rolloff
    room_lp_hz: float = 9500.0             # room air damping
    oh_delay_ms: float = 3.8               # overhead mic acoustic arrival delay
    oh_bright_db: float = 1.8              # overhead condenser air lift
    bleed_gain: float = 1.0                # kit sympathetic bleed multiplier
    seed: int = 7000


ROOM_STANDARD = RoomConfig(
    name="std_wood", dims=(6.4, 5.2, 3.3),
    wall_refl=0.73, floor_refl=0.79, ceil_refl=0.58,
    rt60_lo=0.68, rt60_mid=0.56, rt60_hi=0.35,
    er_gain=0.58, tail_gain=0.48, room_lp_hz=9200.0,
    oh_delay_ms=3.6, oh_bright_db=1.6, bleed_gain=1.0, seed=7100,
)
ROOM_ROCK = RoomConfig(
    name="rock_live", dims=(9.2, 7.4, 4.4),
    wall_refl=0.81, floor_refl=0.84, ceil_refl=0.68,
    rt60_lo=1.02, rt60_mid=0.88, rt60_hi=0.52,
    er_gain=0.62, tail_gain=0.62, room_lp_hz=8800.0,
    oh_delay_ms=4.4, oh_bright_db=2.2, bleed_gain=1.25, seed=7200,
)
ROOM_JAZZ = RoomConfig(
    name="jazz_club", dims=(7.0, 5.8, 3.5),
    wall_refl=0.74, floor_refl=0.80, ceil_refl=0.60,
    rt60_lo=0.72, rt60_mid=0.62, rt60_hi=0.38,
    er_gain=0.56, tail_gain=0.50, room_lp_hz=8200.0,
    oh_delay_ms=4.2, oh_bright_db=0.8, bleed_gain=1.15, seed=7300,
)
ROOM_BRUSH = RoomConfig(
    name="brush_warm", dims=(5.2, 4.4, 3.0),
    wall_refl=0.69, floor_refl=0.76, ceil_refl=0.55,
    rt60_lo=0.56, rt60_mid=0.48, rt60_hi=0.32,
    er_gain=0.55, tail_gain=0.42, room_lp_hz=8600.0,
    oh_delay_ms=3.2, oh_bright_db=1.0, bleed_gain=0.90, seed=7400,
)
ROOM_ELEC = RoomConfig(
    name="elec_tight", dims=(4.2, 3.6, 2.7),
    wall_refl=0.54, floor_refl=0.62, ceil_refl=0.45,
    rt60_lo=0.28, rt60_mid=0.26, rt60_hi=0.20,
    er_gain=0.50, tail_gain=0.32, room_lp_hz=11500.0,
    oh_delay_ms=1.8, oh_bright_db=1.5, bleed_gain=0.15, seed=7500,
)

_ROOM_IR_CACHE: dict[tuple, tuple[np.ndarray, np.ndarray]] = {}


def _build_room_irs(
    cfg: RoomConfig,
    sr: int,
    pos_key: str,
) -> tuple[np.ndarray, np.ndarray]:
    """Build deterministic stereo (L, R) room IRs: 3D image-source ER + 3-band diffuse tail."""
    ckey = (cfg.name, sr, pos_key)
    if ckey in _ROOM_IR_CACHE:
        return _ROOM_IR_CACHE[ckey]

    Lx, Ly, Lz = cfg.dims
    dx, dy, dz = KIT_POS.get(pos_key, (0.0, 0.0, 0.0))
    sx = np.clip(Lx * 0.5 + dx, 0.4, Lx - 0.4)
    sy = np.clip(1.45 + dy, 0.4, Ly - 0.5)
    sz = np.clip(0.95 + dz, 0.25, Lz - 0.4)

    # Spaced stereo room mic pair ~2.3m in front of kit
    mic_y = min(Ly - 0.55, sy + 2.35)
    mic_z = min(Lz - 0.45, 1.65)
    mics = [
        (max(0.4, Lx * 0.5 - 0.48), mic_y, mic_z),
        (min(Lx - 0.4, Lx * 0.5 + 0.48), mic_y, mic_z),
    ]

    max_rt = max(cfg.rt60_lo, cfg.rt60_mid, cfg.rt60_hi)
    ir_s = min(1.45, max(0.45, max_rt * 1.15))
    n_ir = int(round(ir_s * sr))
    c_sound = 343.0

    irs: list[np.ndarray] = []
    pos_hash = sum((i + 1) * ord(c) for i, c in enumerate(pos_key))
    for ch, (mx, my, mz) in enumerate(mics):
        g = _rng(cfg.seed + pos_hash + ch * 131)
        d0 = math.sqrt((sx - mx) ** 2 + (sy - my) ** 2 + (sz - mz) ** 2)
        er1 = np.zeros(n_ir, dtype=np.float64)
        er2 = np.zeros(n_ir, dtype=np.float64)

        # 3D image-source early reflections up to 3rd order
        for nx in range(-2, 3):
            ix = (nx * Lx + sx) if (nx % 2 == 0) else ((nx + 1) * Lx - sx)
            for ny in range(-2, 3):
                iy = (ny * Ly + sy) if (ny % 2 == 0) else ((ny + 1) * Ly - sy)
                for nz in range(-2, 3):
                    order = abs(nx) + abs(ny) + abs(nz)
                    if order == 0 or order > 3:
                        continue
                    iz = (nz * Lz + sz) if (nz % 2 == 0) else ((nz + 1) * Lz - sz)
                    dist = math.sqrt((ix - mx) ** 2 + (iy - my) ** 2 + (iz - mz) ** 2)
                    dt = (dist - d0) / c_sound
                    if dt <= 0.0025 or dt >= 0.075:
                        continue
                    idx = int(round(dt * sr))
                    if idx >= n_ir:
                        continue
                    n_wall = abs(nx) + abs(ny)
                    n_fl = (abs(nz) + (1 if nz < 0 else 0)) // 2
                    n_cl = abs(nz) - n_fl
                    amp = (cfg.wall_refl ** n_wall) * (cfg.floor_refl ** n_fl) * (cfg.ceil_refl ** n_cl)
                    amp *= (1.0 / max(1.2, dist)) * (1.0 if ((order + ch) % 2 == 0) else -1.0)
                    amp *= g.uniform(0.85, 1.15)
                    if order == 1:
                        er1[idx] += amp
                    else:
                        er2[idx] += amp

        # Wall absorption: 2nd/3rd-order reflections are noticeably warmer
        er1 = dsp.lowpass(er1, min(0.42 * sr, cfg.room_lp_hz * 1.15), sr=sr, order=1)
        er2 = dsp.lowpass(er2, min(0.40 * sr, cfg.room_lp_hz * 0.58), sr=sr, order=2)
        er = er1 + 0.85 * er2
        er_rms = math.sqrt(float(np.sum(er * er))) + 1e-12
        er = er / er_rms

        # Multi-band stereo-decorrelated diffuse tail (smooth raised-cosine onset at 10-28 ms)
        t = np.arange(n_ir, dtype=np.float64) / sr
        onset = np.clip((t - 0.008) / 0.022, 0.0, 1.0)
        onset = 0.5 * (1.0 - np.cos(math.pi * onset))

        w_lo = dsp.band_noise(n_ir, cfg.room_hp_hz, 270.0, sr=sr, rng=g, slope_db_oct=-1.0)
        w_md = dsp.band_noise(n_ir, 250.0, 2600.0, sr=sr, rng=g, slope_db_oct=-1.5)
        w_hi = dsp.band_noise(n_ir, 2400.0, min(0.43 * sr, cfg.room_lp_hz), sr=sr, rng=g, slope_db_oct=-2.5)

        e_lo = dsp.exp_decay(n_ir, cfg.rt60_lo, sr=sr)
        e_md = dsp.exp_decay(n_ir, cfg.rt60_mid, sr=sr)
        e_hi = dsp.exp_decay(n_ir, cfg.rt60_hi, sr=sr)

        tail = onset * (0.95 * w_lo * e_lo + 1.00 * w_md * e_md + 0.62 * w_hi * e_hi)
        # Subtle wood-room warmth & anti-ringing contour
        tail = dsp.biquad(tail, "peak", 210.0, sr=sr, q=0.9, gain_db=2.0)
        tail = dsp.biquad(tail, "peak", 1150.0, sr=sr, q=1.0, gain_db=-1.5)
        tail = dsp.fade_out(tail, 65.0, sr=sr, curve="cos")
        tail_rms = math.sqrt(float(np.sum(tail * tail))) + 1e-12
        tail = tail / tail_rms

        ir = cfg.er_gain * er + cfg.tail_gain * tail
        ir = dsp.highpass(ir, cfg.room_hp_hz, sr=sr, order=2)
        ir = dsp.lowpass(ir, min(0.43 * sr, cfg.room_lp_hz), sr=sr, order=2)
        ir /= (math.sqrt(float(np.sum(ir * ir))) + 1e-12)
        irs.append(ir)

    res = (irs[0], irs[1])
    _ROOM_IR_CACHE[ckey] = res
    return res


def _kit_sympathetic_bleed(
    dry: np.ndarray,
    sr: int,
    kind: str,
    bleed_gain: float,
    seed: int,
) -> np.ndarray:
    """Subtle acoustic whole-kit sympathetic resonance bleed (snare wire hum, shell air, stand floor)."""
    if bleed_gain <= 0.0 or len(dry) < 64:
        return np.zeros_like(dry)
    g = _rng(seed)
    n = len(dry)
    pk = float(np.max(np.abs(dry))) + 1e-12

    if kind == "kick":
        # Kick acoustic blast subtly rattles nearby snare wires + low floor-tom cavity
        delay = min(n - 1, int(round(0.0032 * sr)))
        wire_nz = dsp.band_noise(n, 750.0, min(0.42 * sr, 9200.0), sr=sr, rng=g, slope_db_oct=-2.2)
        wire_env = dsp.exp_env(n, 0.003, 0.24, sr=sr)
        wire_bleed = wire_nz * wire_env
        if delay > 0:
            wire_bleed = np.concatenate([np.zeros(delay), wire_bleed[:-delay]])
        # Subtle resonant shell/floor-tom sympathetic low-mid glow
        tom_bleed = dsp.additive([112.0, 174.0], [0.65, 0.35], [0.34, 0.24], n, sr=sr, attack_s=0.006)
        bleed = 0.022 * wire_bleed + 0.018 * tom_bleed
    elif kind == "snare":
        # Snare blast excites subtle kick-head & rack-tom sympathetic body + room floor
        low_sym = dsp.additive([68.0, 118.0, 152.0], [0.45, 0.65, 0.45], [0.42, 0.38, 0.32], n, sr=sr, attack_s=0.005)
        bleed = 0.026 * low_sym
    elif kind == "hat":
        # Hi-hat close/overhead mic picks up woody stand/shell air & subtle snare-side body
        air_lo = dsp.band_noise(n, 160.0, 750.0, sr=sr, rng=g, slope_db_oct=-1.5) * dsp.exp_env(n, 0.0012, 0.14, sr=sr)
        bleed = 0.032 * air_lo
    elif kind == "cymbal":
        # Overhead mics on crash/ride capture warm acoustic kit/room low-mid bed
        bed = dsp.band_noise(n, 140.0, 580.0, sr=sr, rng=g, slope_db_oct=-1.8) * dsp.exp_env(n, 0.004, 0.45, sr=sr)
        bleed = 0.024 * bed
    else:
        return np.zeros_like(dry)

    return bleed * (pk * bleed_gain)


def _apply_studio_space(
    dry: np.ndarray,
    sr: int,
    cfg: RoomConfig,
    pos_key: str,
    *,
    room_mix: float = 0.34,
    oh_mix: float = 0.24,
    tail_extra_s: float = 0.38,
    room_hp_hz: float | None = None,
    bleed_kind: str = "",
    bleed_scale: float = 1.0,
    seed: int = 1,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Mix dry close mic + overhead mic + 3D studio room + sympathetic kit bleed.

    Returns (mono_mix, pure_room_L, pure_room_R) of extended un-truncated length.
    """
    n_ext = len(dry) + int(round(max(0.0, tail_extra_s) * sr))
    sig = np.zeros(n_ext, dtype=np.float64)
    sig[: len(dry)] = dry

    # Overhead mic signal: realistic 3-4 ms acoustic travel delay + natural condenser sheen
    oh = np.zeros(n_ext, dtype=np.float64)
    if oh_mix > 0.0:
        d_oh = min(n_ext - 1, max(1, int(round(cfg.oh_delay_ms * 1e-3 * sr))))
        oh_src = dsp.biquad(dry, "highshelf", 3800.0, sr=sr, gain_db=cfg.oh_bright_db)
        oh_src = dsp.highpass(oh_src, max(75.0, room_hp_hz or 75.0), sr=sr, order=1)
        copy_n = min(len(oh_src), n_ext - d_oh)
        if copy_n > 0:
            oh[d_oh: d_oh + copy_n] = oh_src[:copy_n]

    ir_L, ir_R = _build_room_irs(cfg, sr, pos_key)
    room_send = dsp.highpass(sig, room_hp_hz, sr=sr, order=2) if room_hp_hz else sig
    room_L = signal.fftconvolve(room_send, ir_L, mode="full")[:n_ext]
    room_R = signal.fftconvolve(room_send, ir_R, mode="full")[:n_ext]

    # Calibrate room wet level relative to dry RMS over first 0.25s so room_mix is intuitive
    n_ref = min(len(dry), int(round(0.25 * sr)))
    dry_rms = dsp.rms(dry[:n_ref]) + 1e-12
    rm_rms = 0.5 * (dsp.rms(room_L[:n_ref]) + dsp.rms(room_R[:n_ref])) + 1e-12
    rm_scale = (dry_rms / rm_rms) * float(room_mix)
    room_L *= rm_scale
    room_R *= rm_scale

    bleed = _kit_sympathetic_bleed(sig, sr, bleed_kind, cfg.bleed_gain * bleed_scale, seed + 503)

    room_mono = 0.5 * (room_L + room_R)
    mono_mix = sig + oh_mix * oh + room_mono + bleed
    return mono_mix, room_L, room_R


def _make_shared_stereo_room(
    proto_dry: np.ndarray,
    sr: int,
    cfg: RoomConfig,
    pos_key: str,
    name_prefix: str,
    root_key: int,
    tail_extra_s: float = 0.42,
    room_hp_hz: float = 175.0,
    out_sr: int = 32000,
) -> tuple[Sample, Sample]:
    """Render a shared pure stereo studio room L/R sample pair for layering across velocity layers."""
    n_ext = len(proto_dry) + int(round(tail_extra_s * sr))
    sig = np.zeros(n_ext, dtype=np.float64)
    sig[: len(proto_dry)] = dsp.highpass(proto_dry, room_hp_hz, sr=sr, order=2)
    ir_L, ir_R = _build_room_irs(cfg, sr, pos_key)
    rL = signal.fftconvolve(sig, ir_L, mode="full")[:n_ext]
    rR = signal.fftconvolve(sig, ir_R, mode="full")[:n_ext]
    # Keep studio room open and crisp (avoid booming 150 Hz low-end overhang in 700-1500 ms)
    rL = dsp.biquad(rL, "highshelf", 3200.0, sr=sr, gain_db=2.0)
    rR = dsp.biquad(rR, "highshelf", 3200.0, sr=sr, gain_db=2.0)
    m = max(float(np.max(np.abs(rL))), float(np.max(np.abs(rR)))) + 1e-12
    rL = dsp.soft_clip(rL / m, drive=1.25, asym=0.02, oversample=2)
    rR = dsp.soft_clip(rR / m, drive=1.25, asym=0.02, oversample=2)
    if out_sr != sr:
        rL = dsp.resample(rL, sr, out_sr)
        rR = dsp.resample(rR, sr, out_sr)
    rL, rR = _finish_stereo_pair(rL, rR, sr=out_sr, fade_out_ms=65.0, peak=0.86, trim=False)
    return Sample(f"{name_prefix}_L", rL, out_sr, root_key), Sample(f"{name_prefix}_R", rR, out_sr, root_key)


# ── Physical Acoustic Drum Synthesizers (v2) ─────────────────────────────────

def synth_kick_v2(
    *,
    sr: int = 32000,
    dur_s: float = 0.52,
    tail_extra_s: float = 0.34,
    f0: float = 52.0,
    f_start: float = 148.0,
    tau_fast_ms: float = 5.5,
    tau_slow_ms: float = 28.0,
    punch_t60: float = 0.16,
    sub_ratio: float = 0.88,
    sub_t60: float = 0.44,
    sub_level: float = 0.58,
    cavity_hz: float = 98.0,
    cavity_level: float = 0.36,
    cavity_t60: float = 0.14,
    beater_level: float = 0.42,
    beater_dark: float = 0.0,
    beater_ms: float = 5.5,
    box_cut_db: float = -7.5,
    room_cfg: RoomConfig = ROOM_STANDARD,
    room_mix: float = 0.30,
    oh_mix: float = 0.18,
    bleed_scale: float = 1.0,
    drive: float = 1.75,
    seed: int = 1,
) -> np.ndarray:
    """Physical acoustic kick: 2-stage sub pitch drop + resonant front head + Helmholtz shell
    cavity + organic broadband felt/leather beater (zero sine clicks!) + studio room & bleed."""
    g = _rng(seed)
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / sr

    # 1. Two-stage batter-head pitch drop: rapid initial impact drop + smooth tension relaxation
    f_mid = f0 + 0.34 * (f_start - f0)
    inst_hz = (
        f0
        + (f_start - f_mid) * np.exp(-t / max(1e-3, tau_fast_ms * 1e-3))
        + (f_mid - f0) * np.exp(-t / max(1e-3, tau_slow_ms * 1e-3))
    )
    phase = 2.0 * math.pi * np.cumsum(inst_hz) / sr

    # Fundamental batter punch + tightly damped upper membrane modes (no hollow cardboard!)
    env_p = dsp.exp_env(n, attack_s=0.0018, decay_s=punch_t60, sr=sr)
    env_m2 = dsp.exp_env(n, attack_s=0.0010, decay_s=min(0.055, punch_t60 * 0.28), sr=sr)
    env_m3 = dsp.exp_env(n, attack_s=0.0008, decay_s=min(0.032, punch_t60 * 0.16), sr=sr)
    batter = (
        env_p * np.sin(phase)
        + 0.22 * env_m2 * np.sin(1.593 * phase + 0.35)
        + 0.10 * env_m3 * np.sin(2.136 * phase + 0.90)
    )

    # 2. Resonant front head sub bloom (44-56 Hz weight that you feel in the chest!)
    f_sub = max(36.0, f0 * sub_ratio)
    sub_phase = 2.0 * math.pi * (f_sub * t + 0.08 * np.exp(-t / 0.025))
    sub_env = dsp.exp_env(n, attack_s=0.0075, decay_s=sub_t60, sr=sr)
    front_head = sub_level * sub_env * np.sin(sub_phase + 0.15)

    # 3. Shell air-column / Helmholtz port warmth (fills 75-180 Hz cleanly)
    cav_env = dsp.exp_env(n, attack_s=0.0035, decay_s=cavity_t60, sr=sr)
    cav_sig = (
        np.sin(2.0 * math.pi * cavity_hz * t + 0.4)
        + 0.35 * dsp.band_noise(n, max(45.0, cavity_hz * 0.65), cavity_hz * 1.9, sr=sr, rng=g)
    ) * cav_env
    cavity = cavity_level * cav_sig

    # 4. Organic felt/wood beater on Mylar skin (pure shaped broadband impact — NO sine clicks!)
    # Layer A: warm leather/skin impact thump (110-480 Hz, 12-18 ms)
    skin_thump = dsp.band_noise(n, 110.0, 480.0, sr=sr, rng=g, slope_db_oct=-2.5)
    skin_thump *= dsp.exp_env(n, 0.0005, 0.016, sr=sr)
    # Layer B: felt/wood beater transient (900-4800 Hz, 3-7 ms)
    hi_cut = max(1400.0, 5200.0 * (1.0 - 0.55 * beater_dark))
    beater_snap = dsp.band_noise(n, 850.0, min(0.42 * sr, hi_cut), sr=sr, rng=g, slope_db_oct=-2.2 - 2.0 * beater_dark)
    beater_snap = dsp.biquad(beater_snap, "peak", 2100.0 * (1.0 - 0.3 * beater_dark), sr=sr, q=1.1, gain_db=2.8)
    beater_snap *= dsp.exp_env(n, 0.0003, beater_ms * 2.6e-3, sr=sr)
    # Layer C: realistic mic skin-air sheen (4.5-11.5 kHz, subtle 3 ms crisp air)
    air_hi = dsp.band_noise(n, 4200.0, min(0.43 * sr, 11500.0), sr=sr, rng=g, slope_db_oct=-2.0)
    air_hi *= dsp.exp_env(n, 0.0002, 0.0055, sr=sr) * (0.28 * (1.0 - 0.7 * beater_dark))

    beater = beater_level * (0.55 * skin_thump + 0.85 * beater_snap + air_hi)

    dry = batter + front_head + cavity + beater

    # Studio kick close-mic contour: authoritative sub (<63 Hz), warm low chest, clean mids
    dry = dsp.highpass(dry, 28.0, sr=sr, order=2)
    dry = dsp.biquad(dry, "lowshelf", 68.0, sr=sr, gain_db=4.4)
    dry = dsp.biquad(dry, "peak", 165.0, sr=sr, q=0.95, gain_db=-2.8)
    if box_cut_db != 0.0:
        dry = dsp.biquad(dry, "peak", 360.0, sr=sr, q=1.0, gain_db=box_cut_db)
        dry = dsp.biquad(dry, "peak", 680.0, sr=sr, q=1.0, gain_db=box_cut_db * 0.45)

    mono, _, _ = _apply_studio_space(
        dry, sr, room_cfg, "kick",
        room_mix=room_mix, oh_mix=oh_mix, tail_extra_s=tail_extra_s,
        room_hp_hz=120.0, bleed_kind="kick", bleed_scale=bleed_scale * 0.65, seed=seed,
    )
    return _finish_drum(mono, sr=sr, fade_out_ms=38.0, drive=drive, asym=0.04, peak=0.90)


def synth_snare_v2(
    *,
    sr: int = 44100,
    dur_s: float = 0.66,
    tail_extra_s: float = 0.36,
    f0: float = 186.0,
    pitch_drop: float = 0.16,
    pitch_tau_ms: float = 9.0,
    head_t60: float = 0.27,
    body_gain: float = 1.22,
    ring_level: float = 0.24,
    ring_t60: float = 0.48,
    wire_level: float = 0.68,
    wire_t60: float = 0.34,
    wire_tail_t60: float = 0.62,
    wire_bright_db: float = 1.0,
    wire_chatter: float = 0.65,
    stick_level: float = 0.48,
    rim_level: float = 0.0,
    rim_hz: float = 760.0,
    off_center: float = 0.0,
    room_cfg: RoomConfig = ROOM_STANDARD,
    room_mix: float = 0.42,
    oh_mix: float = 0.28,
    drive: float = 1.65,
    seed: int = 10,
) -> tuple[np.ndarray, np.ndarray]:
    """Physical two-head acoustic snare with bottom-head-excited comb/chatter snare wires,
    natural wood/metal shell ring, hickory stick crack, optional steel hoop rimshot, and studio room.

    Returns (finished_mono_sample, dry_signal_for_shared_room).
    """
    g = _rng(seed)
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / sr

    # 1. Coupled batter head + tighter resonant bottom head + shell cavity + shell ring
    pitch_env = 1.0 + pitch_drop * np.exp(-t / max(1e-3, pitch_tau_ms * 1e-3))

    freqs_top, amps_top, decs_top, ph_top = [], [], [], []
    # Off-center strokes excite asymmetric modes (1,1), (2,1) more relative to fundamental (0,1)
    top_amps = [
        1.00 - 0.22 * off_center,
        0.52 + 0.25 * off_center,
        0.34 + 0.18 * off_center,
        0.24,
        0.17 + 0.10 * off_center,
        0.12,
        0.08,
        0.055,
        0.04,
        0.03,
    ]
    for i, (r, a) in enumerate(zip(MEMBRANE_RATIOS, top_amps)):
        fm = f0 * r * (1.0 + g.uniform(-0.008, 0.008))
        dm = head_t60 / (1.0 + 0.45 * i)
        freqs_top.append(fm); amps_top.append(a); decs_top.append(dm); ph_top.append(g.uniform(0, 2 * math.pi))

    # Wood/brass shell ring modes (give authentic acoustic snare sustain in 250-700 ms)
    if ring_level > 0.0:
        for mult, a_r, d_mult in ((1.62, 0.90, 1.05), (2.18, 0.72, 0.95), (2.82, 0.42, 0.78), (3.65, 0.20, 0.55)):
            freqs_top.append(f0 * mult * (1.0 + g.uniform(-0.01, 0.01)))
            amps_top.append(ring_level * a_r)
            decs_top.append(ring_t60 * d_mult)
            ph_top.append(g.uniform(0, 2 * math.pi))

    top_head = dsp.additive(freqs_top, amps_top, decs_top, n, sr=sr, phases=ph_top, attack_s=0.0005, pitch_env=pitch_env)

    # Bottom snare-side resonant head (tuned ~22% higher than batter, delayed 1.2 ms by shell air column)
    f_bot = f0 * 1.22
    bot_f = [f_bot * r for r in MEMBRANE_RATIOS[:6]]
    bot_a = [0.95, 0.58, 0.36, 0.22, 0.14, 0.08]
    bot_d = [head_t60 * 1.35 / (1.0 + 0.38 * i) for i in range(6)]
    bot_ph = g.uniform(0, 2 * math.pi, 6)
    bot_head = dsp.additive(bot_f, bot_a, bot_d, n, sr=sr, phases=bot_ph, attack_s=0.0014, pitch_env=1.0 + 0.55 * (pitch_env - 1.0))
    d_air = int(round(0.0012 * sr))
    if 0 < d_air < n:
        bot_head = np.concatenate([np.zeros(d_air), bot_head[:-d_air]])

    # Shell air chest thump + explosive initial batter-head displacement slap (0-16 ms high-crest punch!)
    # Real studio snares have a 2-stage membrane decay: intense fast 1 ms head displacement slap
    # (~18 dB acoustic crest!) riding on top of the 140 ms resonant head + bottom-head-excited wires.
    slap_pitch = 1.0 + (0.34 + 0.45 * pitch_drop) * np.exp(-t / 0.0045)
    head_slap = dsp.additive(
        [f0 * 0.96, f0 * 1.54, f0 * 2.08],
        [1.00, 0.40, 0.16],
        [0.022, 0.015, 0.010],
        n, sr=sr, phases=[0.0, 0.5, 1.2], attack_s=0.00025, pitch_env=slap_pitch,
    )
    chest = dsp.band_noise(n, 130.0, 440.0, sr=sr, rng=g, slope_db_oct=-1.6) * dsp.exp_env(n, 0.00025, 0.016, sr=sr)
    head_punch = dsp.peak_normalize(0.88 * dsp.peak_normalize(head_slap, 1.0) + 0.36 * dsp.peak_normalize(chest, 1.0), 1.0)
    head_mix = dsp.peak_normalize(top_head + 0.42 * bot_head + 0.35 * chest, 1.0)

    # 2. Physically bottom-head-excited snare wires (comb/spring chatter, NOT static white noise!)
    # Instantaneous bottom-head motion kicks the 20 coiled steel wires against the snare-side Mylar
    bot_norm = bot_head / (float(np.max(np.abs(bot_head))) + 1e-12)
    bot_env_fast = dsp.lowpass(np.abs(bot_norm), 240.0, sr=sr, order=2)
    bot_env_fast /= (float(np.max(bot_env_fast)) + 1e-12)
    # Rectified contact pulses: head peaks drive wire bounce modulation at the drum's own pitch!
    contact_drive = np.maximum(0.0, np.abs(bot_norm) - 0.06) ** 1.15
    contact_drive = dsp.lowpass(contact_drive, 650.0, sr=sr, order=2)
    contact_drive /= (float(np.max(contact_drive)) + 1e-12)

    # Generate high-rate stochastic coiled-wire micro-bounces + metallic friction
    raw_lo = dsp.band_noise(n, 380.0, 1450.0, sr=sr, rng=g, slope_db_oct=-1.0)
    raw_md = dsp.band_noise(n, 1400.0, 4800.0, sr=sr, rng=g, slope_db_oct=-0.5)
    raw_hi = dsp.band_noise(n, 4200.0, 15500.0, sr=sr, rng=g, slope_db_oct=-1.1)

    # Subtle coiled-wire comb structure (2 short physical spring delays -> organic helical texture, not static noise)
    def _wire_comb(sig: np.ndarray, delay_ms: float, fb: float) -> np.ndarray:
        k = max(2, int(round(delay_ms * 1e-3 * sr)))
        b = np.array([1.0], dtype=np.float64)
        a = np.zeros(k + 1, dtype=np.float64)
        a[0] = 1.0
        a[k] = -fb
        return signal.lfilter(b, a, sig)

    comb_wire = (
        0.55 * _wire_comb(raw_md, 0.43, 0.24)
        + 0.45 * _wire_comb(raw_md, 0.69, -0.22)
    )
    # Subtle resonant wire-strand modes spanning 2.2-10.5 kHz (14 coiled steel spring peaks)
    w_exc = (raw_md * 0.5 + raw_hi * 0.5) * dsp.exp_env(n, 0.0008, wire_t60 * 0.75, sr=sr)
    w_modes = np.geomspace(2100.0, 10800.0, 14) * g.uniform(0.95, 1.05, 14)
    w_t60s = np.linspace(0.028, 0.014, 14)
    w_gains = g.uniform(0.6, 1.2, 14)
    wire_res = dsp.modal_bank(w_exc, w_modes, w_t60s, w_gains, sr=sr)
    wire_res /= (dsp.rms(wire_res) + 1e-12)

    # Dynamic coupling envelope: physical 1.8-2.8 ms wire bloom right behind batter impact -> natural tail
    env_crack = dsp.exp_env(n, 0.0018, 0.044, sr=sr)
    env_main = 0.78 * dsp.exp_env(n, 0.0024, wire_t60, sr=sr) + 0.22 * dsp.exp_env(n, 0.006, wire_tail_t60, sr=sr)
    env_air = 0.72 * dsp.exp_env(n, 0.0028, wire_t60 * 0.90, sr=sr) + 0.28 * dsp.exp_env(n, 0.008, wire_tail_t60 * 0.95, sr=sr)

    # Head-to-wire physical chatter modulation (stronger on low-mid buzz, smooth silky air on top)
    chatter_mod = (1.0 - 0.44 * wire_chatter) + (0.44 * wire_chatter) * (0.55 * np.sqrt(bot_env_fast) + 0.45 * contact_drive)
    wires = (
        0.78 * raw_lo * env_main * chatter_mod
        + 0.96 * comb_wire * (0.52 * env_crack + 0.72 * env_main) * chatter_mod
        + 0.34 * wire_res * chatter_mod
        + 0.78 * raw_hi * env_air * (0.68 + 0.32 * np.sqrt(bot_env_fast))
    )
    # Gentle wire glue + smooth studio mic air ceiling (12.8 kHz: open silky air without tweeter harshness)
    wires = dsp.soft_clip(wires / (float(np.max(np.abs(wires))) + 1e-12), drive=1.18, asym=0.05, oversample=4)
    wires = dsp.lowpass(wires, 12800.0, sr=sr, order=2)
    if wire_bright_db != 0.0:
        wires = dsp.biquad(wires, "highshelf", 3400.0, sr=sr, gain_db=wire_bright_db)
    d_wire = int(round(0.0018 * sr))
    if 0 < d_wire < n:
        wires = np.concatenate([np.zeros(d_wire), wires[:-d_wire]])
    wires = dsp.peak_normalize(wires, 1.0)

    # 3. Hickory stick-on-coated-head impact + optional steel hoop rimshot (warm woody crack, NOT tweeter spike!)
    wood_f = [680.0, 1240.0, 2280.0, 3480.0]
    wood_modes = dsp.additive(wood_f, [0.88, 0.72, 0.48, 0.24], [0.009, 0.007, 0.005, 0.0035], n, sr=sr, attack_s=0.00022)
    stick_nz = dsp.band_noise(n, 480.0, 5600.0, sr=sr, rng=g, slope_db_oct=-2.2) * dsp.exp_env(n, 0.00022, 0.0095, sr=sr)
    stick = stick_level * dsp.peak_normalize(0.50 * dsp.peak_normalize(wood_modes, 1.0) + 0.85 * stick_nz, 1.0)

    if rim_level > 0.0:
        rim_f = [rim_hz, rim_hz * 1.56, rim_hz * 2.24, rim_hz * 3.12, rim_hz * 4.18]
        rim_a = [1.0, 0.72, 0.48, 0.28, 0.16]
        rim_d = [0.056, 0.040, 0.028, 0.018, 0.012]
        rim_sig = dsp.additive(rim_f, rim_a, rim_d, n, sr=sr, phases=g.uniform(0, 2 * math.pi, 5), attack_s=0.0002)
        stick += rim_level * dsp.peak_normalize(rim_sig, 1.0)

    # RMS-balanced close mix + tight 1 ms batter-head punch (authentic studio snare snap + ~1150 Hz balance!)
    n_chk = min(n, int(round(0.20 * sr)))
    h_n = head_mix / (dsp.rms(head_mix[:n_chk]) + 1e-12)
    w_n = wires / (dsp.rms(wires[:n_chk]) + 1e-12)
    body_and_wires = body_gain * h_n + wire_level * w_n
    body_and_wires = dsp.peak_normalize(body_and_wires, 0.80)
    dry = body_and_wires + 0.24 * head_punch + 0.48 * stick

    # Studio snare EQ: tight woody 190-480 Hz punch, balanced mid-crack, silky open air
    dry = dsp.highpass(dry, 102.0, sr=sr, order=2)
    dry = dsp.biquad(dry, "peak", f0 * 1.05, sr=sr, q=1.2, gain_db=0.6)
    dry = dsp.biquad(dry, "peak", f0 * 1.75, sr=sr, q=0.9, gain_db=1.4)
    dry = dsp.biquad(dry, "peak", 1380.0, sr=sr, q=0.95, gain_db=-1.4)
    dry = dsp.biquad(dry, "highshelf", 4400.0, sr=sr, gain_db=1.2)

    mono, _, _ = _apply_studio_space(
        dry, sr, room_cfg, "snare",
        room_mix=room_mix, oh_mix=oh_mix, tail_extra_s=tail_extra_s,
        room_hp_hz=210.0, bleed_kind="snare", bleed_scale=0.35, seed=seed,
    )
    return _finish_drum(mono, sr=sr, fade_out_ms=48.0, drive=min(1.16, drive), asym=0.03, peak=0.90), dry


def _studio_snare(room: RoomConfig, force: float, seed: int, *, rim: bool = False) -> tuple[np.ndarray, np.ndarray]:
    """Standard kit only. A stick strike starts the head before the wires lift."""
    sr = 44100
    n = int(0.63 * sr)
    t = np.arange(n) / sr
    g = _rng(seed)
    f0 = (213 if rim else 183) + 6 * force

    # The fundamental and first asymmetric mode carry the initial punch.
    # Split the upper modes slightly to simulate uneven lug tension.
    pitch = 1 + (0.065 + 0.11 * force) * np.exp(-t / 0.012)
    top = dsp.additive(
        f0 * MEMBRANE_RATIOS * g.uniform(.992, 1.008, 10),
        [1, .77, .42, .29, .32, .22, .15, .11, .09, .07],
        [.205, .18, .135, .111, .082, .074, .071, .062, .053, .05],
        n, sr=sr, phases=g.uniform(-.65, .65, 10), pitch_env=pitch, attack_s=.00045,
    )
    bottom = dsp.additive(
        f0 * np.array([1.24, 1.63, 2.04, 2.49, 3.18, 4.54]),
        [.48, .38, .27, .18, .11, .09], [.24, .32, .21, .18, .13, .09],
        n, sr=sr, phases=g.uniform(0, 2 * math.pi, 6), attack_s=.003,
    )
    head = top + bottom
    stick = dsp.band_noise(n, 520, 4600, sr=sr, rng=g, slope_db_oct=-4)
    stick *= dsp.exp_env(n, .0006, .055, sr=sr)
    head += (.29 + .23 * force + .21 * rim) * stick

    # Stagger the contacts. The low rasp follows head displacement, while
    # individual springs keep bouncing after the head has mostly stopped.
    displacement = dsp.lowpass(np.abs(bottom), 340, sr=sr, order=2)
    wire = np.zeros(n)
    for low, high, delay, rise, decay, level in (
        (440, 1550, .001, .005, .28, .65),
        (1450, 4900, .002, .007, .39, .76),
        (3900, 12300, .003, .009, .46, .34 + .19 * force),
    ):
        hits = dsp.band_noise(n, low, high, sr=sr, rng=g, slope_db_oct=-1.3)
        u = np.maximum(t - delay, 0)
        pressure = np.interp(t, np.linspace(0, t[-1], 106), g.uniform(.74, 1.24, 106))
        env = (1 - np.exp(-u / rise)) * np.exp(-6.91 * u / decay)
        wire += level * hits * env * (pressure + .48 * displacement)
    # Balance by energy over a common window, independent of a single peak.
    wire *= dsp.rms(head) / dsp.rms(wire)
    dry = head + (.46 + .17 * force + .15 * rim) * wire
    dry = dsp.highpass(dry, 115, sr=sr, order=2)
    dry = dsp.biquad(dry, "peak", 665, sr=sr, q=1.25, gain_db=3.1)
    mono, _, _ = _apply_studio_space(
        dry, sr, room, "snare", room_mix=.34, oh_mix=.17, tail_extra_s=.16,
        room_hp_hz=205, bleed_kind="snare", bleed_scale=.35, seed=seed,
    )
    return _finish_drum(mono, sr, drive=1.18, peak=.90), dry


def synth_brush_snare_v2(
    *,
    sr: int = 44100,
    mode: str = "slap",
    f0: float = 202.0,
    room_cfg: RoomConfig = ROOM_BRUSH,
    seed: int = 400,
) -> np.ndarray:
    """Physical wire-brush snare: spring-steel bristle friction grains on coated Mylar head +
    subtle snare-wire sympathy + coated drumhead body + intimate jazz room."""
    g = _rng(seed)

    if mode in ("sweep", "glide"):
        # Slow glide or shorter, more accented circular sweep
        dur_s = 0.84 if mode == "glide" else 0.72
        n = int(round(dur_s * sr))
        t = np.arange(n, dtype=np.float64) / sr

        # Smooth wrist-stir velocity contour (soft entry -> full circular arc -> gentle glide out)
        rise = 0.5 * (1.0 - np.cos(math.pi * np.minimum(1.0, t / 0.105)))
        phase = 2 * math.pi * t / dur_s
        arc_mod = .75 + .25 * np.sin(phase * 1.8 - .6)
        lift = np.clip((dur_s - t) / .21, 0, 1)
        env = rise * arc_mod * lift * np.exp(-t / .66)

        # Micro-bristle friction grain stream (hundreds of tiny wire-on-coating clicks)
        n_grains = int(dur_s * 2000)
        g_idx = np.clip((g.uniform(0.0, dur_s - 0.004, n_grains) * sr).astype(int), 0, n - 40)
        g_exc = np.zeros(n, dtype=np.float64)
        gw = np.hanning(32)
        for idx in g_idx:
            w = env[idx] * g.uniform(0.4, 1.4)
            g_exc[idx:idx + 32] += w * g.standard_normal(32) * gw
        # Bristle friction modes (silky steel wire on coated Mylar — no vocal 1.8 kHz formant!)
        b_modes = [2450.0, 3850.0, 5400.0, 7400.0, 9800.0, 12800.0]
        grains = dsp.modal_bank(g_exc, b_modes, [0.011, 0.010, 0.009, 0.008, 0.007, 0.006],
                                [0.48, 0.78, 0.96, 1.00, 0.84, 0.58], sr=sr)
        grains /= (dsp.rms(grains) + 1e-12)

        # Dual crossfaded texture bands simulating hand position moving across head radius
        tex_a = dsp.band_noise(n, 1600.0, 6800.0, sr=sr, rng=g, slope_db_oct=-0.6)
        tex_b = dsp.band_noise(n, 3400.0, 13800.0, sr=sr, rng=g, slope_db_oct=-1.4)
        sweep_pan = 0.5 + 0.5 * np.sin(2.0 * math.pi * 2.1 * t)
        friction = (0.65 + 0.35 * sweep_pan) * tex_a + (0.60 + 0.40 * (1.0 - sweep_pan)) * tex_b

        # Subtle coated-head membrane hum + silky wire-brush swish
        tap = dsp.band_noise(n, 1200.0, 6800.0, sr=sr, rng=g) * dsp.exp_env(n, 0.005, 0.032, sr=sr)
        head = dsp.additive([f0, f0 * 1.59, f0 * 2.14], [0.75, 0.36, 0.16], [0.18, 0.12, 0.07], n, sr=sr, attack_s=0.008)
        # Continuous pressure on the skin excites its low modes as the fan
        # travels. Avoid applying the wrist contour twice to the grains.
        skin = dsp.modal_bank(g_exc, f0 * MEMBRANE_RATIOS[:6],
                              [.10, .08, .065, .05, .046, .04],
                              [.37, .62, .66, .50, .41, .34], sr=sr)
        skin *= dsp.rms(env) / dsp.rms(skin)
        dry = .18 * head + .14 * tap + .48 * skin + .66 * env * friction + .052 * grains
        dry = dsp.highpass(dry, 130.0, sr=sr, order=2)
        dry = dsp.biquad(dry, "peak", 1850.0, sr=sr, q=1.0, gain_db=-2.8)
        dry = dsp.biquad(dry, "highshelf", 4200.0, sr=sr, gain_db=-1.5)
        mono, _, _ = _apply_studio_space(
            dry, sr, room_cfg, "snare", room_mix=0.30, oh_mix=0.28,
            tail_extra_s=0.28, room_hp_hz=260.0, bleed_kind="snare", bleed_scale=0.35, seed=seed,
        )
        return _finish_drum(mono, sr=sr, fade_out_ms=55.0, drive=1.10, peak=0.88, pre_ms=0.35)

    # 'tap' (soft), 'slap' (medium), or 'accent' (strong fanned brush snap)
    is_tap = (mode == "tap")
    is_acc = (mode == "accent")
    dur_s = 0.44 if is_tap else (0.62 if is_acc else 0.54)
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / sr

    p_drop = 0.05 if is_tap else (0.14 if is_acc else 0.09)
    pitch_env = 1.0 + p_drop * np.exp(-t / 0.013)
    head = dsp.additive(
        [f0, f0 * 1.593, f0 * 2.136, f0 * 2.653, f0 * 3.155],
        [1.00, 0.52, 0.30, 0.18, 0.10],
        [0.22 if is_tap else 0.32, 0.15, 0.10, 0.07, 0.05],
        n, sr=sr, phases=g.uniform(0, 2 * math.pi, 5), attack_s=0.0018 if is_acc else 0.0026,
        pitch_env=pitch_env,
    )
    head = dsp.peak_normalize(head, 1.0)

    # Fanned spring-steel bristles slapping coated Mylar (micro-staggered bristle fan ~3-6 ms!)
    n_fan = 90 if is_tap else 160
    fan_exc = np.zeros(n, dtype=np.float64)
    fan_t = g.exponential(0.0055 if is_acc else 0.0085, n_fan)
    fan_t = fan_t[fan_t < dur_s - 0.01]
    gw = np.hanning(24)
    for ft in fan_t:
        idx = int(ft * sr)
        if idx + 24 < n:
            fan_exc[idx:idx + 24] += g.uniform(0.5, 1.3) * g.standard_normal(24) * gw
    bristle_fan = dsp.modal_bank(
        fan_exc,
        [1150.0, 2100.0, 3450.0, 5200.0, 7600.0, 10800.0],
        [0.018, 0.015, 0.013, 0.011, 0.009, 0.008],
        [0.55, 0.88, 1.00, 0.90, 0.70, 0.48],
        sr=sr,
    )
    # Couple the same bristle contacts into a coated head. Match the energy
    # of the short fan to its tail instead of normalizing it over silence.
    skin = dsp.modal_bank(fan_exc, f0 * MEMBRANE_RATIOS[:6],
                          [.19, .22, .15, .12, .10, .09],
                          [.55, .82, .48, .42, .32, .29], sr=sr)
    head += .84 * skin * dsp.rms(head) / dsp.rms(skin)

    # Coupled soft bottom-snare wire rustle + airy bristle tail
    w_lo = dsp.band_noise(n, 1100.0, 4200.0, sr=sr, rng=g, slope_db_oct=-0.8)
    w_hi = dsp.band_noise(n, 3600.0, 13800.0, sr=sr, rng=g, slope_db_oct=-1.4)
    dec = 0.16 if is_tap else (0.34 if is_acc else 0.26)
    bristle_tail = (0.64 * w_lo + 0.88 * w_hi) * dsp.exp_env(n, 0.0020, dec, sr=sr)
    bristle_fan *= dsp.rms(bristle_tail) / dsp.rms(bristle_fan)
    bristle = .48 * bristle_fan + bristle_tail

    # RMS-balanced mix: crisp airy wire-bristle slap with subtle warm coated-head cushion (NOT boomy!)
    n_chk = min(n, int(round(0.18 * sr)))
    h_n = head / (dsp.rms(head[:n_chk]) + 1e-12)
    b_n = bristle / (dsp.rms(bristle[:n_chk]) + 1e-12)
    h_wt = 0.74 if is_tap else (1.04 if is_acc else 0.91)
    b_wt = 1.48 if is_tap else (1.72 if is_acc else 1.58)
    dry = dsp.peak_normalize(h_wt * h_n + b_wt * b_n, 0.90)
    dry = dsp.highpass(dry, 115.0, sr=sr, order=2)
    dry = dsp.biquad(dry, "peak", 1550.0, sr=sr, q=0.9, gain_db=-1.8)
    dry = dsp.biquad(dry, "highshelf", 3400.0, sr=sr, gain_db=-0.8)
    mono, _, _ = _apply_studio_space(
        dry, sr, room_cfg, "snare", room_mix=0.32, oh_mix=0.28,
        tail_extra_s=0.30, room_hp_hz=230.0, bleed_kind="snare", bleed_scale=0.35, seed=seed,
    )
    return _finish_drum(mono, sr=sr, fade_out_ms=36.0, drive=1.18 if is_acc else 1.12, peak=0.88, pre_ms=0.22)


def synth_sidestick_v2(
    *,
    sr: int = 44100,
    dur_s: float = 0.18,
    tail_extra_s: float = 0.09,
    base_hz: float = 510.0,
    bright_db: float = 2.8,
    room_cfg: RoomConfig = ROOM_STANDARD,
    room_mix: float = 0.15,
    seed: int = 37,
) -> np.ndarray:
    """Acoustic cross-stick: crisp hickory shaft on steel hoop + subtle palm body + tight studio room."""
    g = _rng(seed)
    n = int(round(dur_s * sr))

    ratios = np.array([1.00, 1.82, 2.86, 3.68, 4.55, 5.90, 7.80, 10.2])
    amps = np.array([0.28, 0.58, 1.00, 0.94, 0.88, 0.68, 0.46, 0.28])
    t60s = np.array([0.044, 0.038, 0.032, 0.026, 0.020, 0.016, 0.012, 0.009])
    freqs = base_hz * ratios * (1.0 + g.uniform(-0.02, 0.02, len(ratios)))
    wood = dsp.additive(freqs, amps, t60s, n, sr=sr, phases=g.uniform(0, 2 * math.pi, len(ratios)), attack_s=0.00018)

    palm = dsp.additive([165.0, 260.0], [0.60, 0.38], [0.046, 0.030], n, sr=sr, attack_s=0.0004)
    click = dsp.band_noise(n, 1600.0, 14500.0, sr=sr, rng=g, slope_db_oct=-0.6) * dsp.exp_env(n, 0.00015, 0.009, sr=sr)

    dry = 0.88 * dsp.peak_normalize(wood, 1.0) + 0.09 * dsp.peak_normalize(palm, 1.0) + 0.62 * click
    if bright_db != 0.0:
        dry = dsp.biquad(dry, "highshelf", 2400.0, sr=sr, gain_db=bright_db)
    dry = dsp.highpass(dry, 130.0, sr=sr, order=2)

    mono, _, _ = _apply_studio_space(
        dry, sr, room_cfg, "snare", room_mix=room_mix, oh_mix=0.18,
        tail_extra_s=tail_extra_s, room_hp_hz=320.0, bleed_kind="", seed=seed,
    )
    return _finish_drum(mono, sr=sr, fade_out_ms=20.0, drive=2.35, peak=0.92)


def synth_tom_v2(
    *,
    sr: int = 32000,
    dur_s: float = 1.48,
    tail_extra_s: float = 0.28,
    f0: float = 115.0,
    pitch_drop: float = 0.11,
    pitch_tau_ms: float = 14.0,
    t60: float = 1.55,
    stick_level: float = 0.68,
    pos_key: str = "tom_m",
    room_cfg: RoomConfig = ROOM_STANDARD,
    room_mix: float = 0.26,
    oh_mix: float = 0.24,
    drive: float = 1.15,
    seed: int = 45,
) -> tuple[np.ndarray, np.ndarray]:
    """Acoustic two-head tom with warm coated-head stick slap (round, not clicky!), resonant
    bottom-head beating, upper head overtones, subtle snare-wire sympathy, and studio room."""
    g = _rng(seed)
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / sr

    pitch_env = 1.0 + pitch_drop * np.exp(-t / max(1e-3, pitch_tau_ms * 1e-3))

    freqs, amps, decays, phases = [], [], [], []
    mode_amps = [1.00, 0.54, 0.36, 0.26, 0.20, 0.14, 0.10, 0.075, 0.055, 0.04]
    mode_d_sc = [1.00, 0.52, 0.36, 0.28, 0.22, 0.17, 0.14, 0.11, 0.09, 0.07]
    for i, (r, a, ds) in enumerate(zip(MEMBRANE_RATIOS, mode_amps, mode_d_sc)):
        fm = f0 * r * (1.0 + g.uniform(-0.006, 0.006))
        dm = t60 * ds
        freqs.append(fm); amps.append(a); decays.append(dm); phases.append(g.uniform(0, 2 * math.pi))
        if i < 3:
            freqs.append(fm * (1.015 + 0.007 * i))
            amps.append(a * 0.48)
            decays.append(dm * 1.18)
            phases.append(g.uniform(0, 2 * math.pi))

    body = dsp.additive(freqs, amps, decays, n, sr=sr, phases=phases, attack_s=0.0007, pitch_env=pitch_env)
    body = dsp.peak_normalize(body, 0.78)

    # Round coated-head stick slap (warm wood-on-Mylar up to 6.5 kHz, NOT harsh clicky!)
    skin = dsp.band_noise(n, max(150.0, f0 * 1.4), min(3800.0, f0 * 20.0), sr=sr, rng=g, slope_db_oct=-2.1)
    skin *= dsp.exp_env(n, 0.0003, 0.026, sr=sr)
    crack = dsp.band_noise(n, 900.0, 6800.0, sr=sr, rng=g, slope_db_oct=-2.4)
    crack *= dsp.exp_env(n, 0.00025, 0.011, sr=sr)
    wood_tip = dsp.additive([f0 * 4.6, f0 * 7.4], [0.55, 0.32], [0.014, 0.008], n, sr=sr, attack_s=0.00025)
    wire_sym = dsp.band_noise(n, 620.0, 5600.0, sr=sr, rng=g, slope_db_oct=-2.2) * dsp.exp_env(n, 0.005, 0.32, sr=sr)

    dry = body + stick_level * dsp.peak_normalize(0.72 * skin + 0.58 * crack + 0.36 * dsp.peak_normalize(wood_tip, 1.0), 1.0) + 0.055 * wire_sym
    dry = dsp.highpass(dry, max(30.0, f0 * 0.50), sr=sr, order=2)
    dry = dsp.biquad(dry, "peak", f0 * 2.5, sr=sr, q=1.0, gain_db=-2.0)

    mono, _, _ = _apply_studio_space(
        dry, sr, room_cfg, pos_key,
        room_mix=room_mix, oh_mix=oh_mix, tail_extra_s=tail_extra_s,
        room_hp_hz=150.0, bleed_kind="", seed=seed,
    )
    return _finish_drum(mono, sr=sr, fade_out_ms=52.0, drive=drive, asym=0.04, peak=0.88), dry


# ── Full-Bandwidth B20 Bronze Cymbal & Hi-Hat Engine (v2) ────────────────────

def _bronze_plate_v2(
    *,
    sr: int,
    dur_s: float,
    tail_extra_s: float = 0.25,
    n_low: int = 28,
    n_mid: int = 220,
    n_hi: int = 260,
    f_low_range: tuple[float, float] = (240.0, 900.0),
    f_mid_range: tuple[float, float] = (900.0, 4800.0),
    f_hi_range: tuple[float, float] = (4800.0, 16800.0),
    low_level: float = 0.45,
    mid_level: float = 0.65,
    hi_level: float = 0.85,
    t60_low: float = 2.6,
    t60_mid: float = 2.1,
    t60_hi: float = 1.45,
    bloom_ms: float = 24.0,
    cascade_drive: float = 3.2,
    cascade_mix: float = 0.72,
    cascade_hp_hz: float = 3200.0,
    air_mix: float = 0.18,
    wobble_depth: float = 0.14,
    bell_modes: Sequence[tuple[float, float, float]] = (),
    wash_norm_peak: float = 0.56,
    wood_stick_level: float = 0.0,
    wood_stick_hz: float = 2600.0,
    wood_stick_t60: float = 0.028,
    wood_body_mix: float = 0.28,
    edge_bash_level: float = 0.0,
    brush_attack_ms: float = 0.0,
    pos_key: str = "crash1",
    room_cfg: RoomConfig = ROOM_STANDARD,
    room_mix: float = 0.26,
    room_hp_hz: float | None = 190.0,
    oh_mix: float = 0.30,
    bleed_kind: str = "cymbal",
    bleed_scale: float = 1.0,
    stereo: bool = False,
    seed: int = 500,
) -> np.ndarray | tuple[np.ndarray, np.ndarray]:
    """Full-bandwidth B20 cast bronze cymbal plate model:
    - 3 acoustic modal regions (warm 200-900 Hz bronze body, mid mesh, high sparkle cloud)
    - Time-varying nonlinear wave-turbulence energy transfer (sizzle grows organically and cools smoothly)
    - Physical cymbal wobble/spin modulation
    - Integrated hickory wood-on-bronze impact (wood body + local bronze flex cluster)
    - Studio overhead + 3D room ambience (optional true stereo overhead pair).
    """
    g = _rng(seed)
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / sr
    nyq = 0.442 * sr

    def _region_modes(
        n_m: int, f_lo: float, f_hi: float, t60_start: float, t60_end: float,
        beat_lo: float, beat_hi: float, atk_lo_ms: float, atk_hi_ms: float,
        tilt: float = 0.0,
    ) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
        hi = min(f_hi, nyq)
        lo = min(f_lo, hi * 0.8)
        n_b = max(4, int(n_m * 0.65))
        n_d = max(0, n_m - n_b)
        u = np.linspace(0.0, 1.0, n_b)
        # Hybrid log/linear distribution (real plate Weyl density + rich low-mid resolution)
        fb = lo * np.power(hi / max(lo, 1.0), u ** 0.85)
        fb *= np.exp(g.uniform(-0.022, 0.022, n_b))
        if n_d > 0:
            pk = g.choice(n_b, size=n_d, replace=(n_d > n_b))
            fd = np.clip(fb[pk] + g.uniform(beat_lo, beat_hi, n_d) * g.choice([-1.0, 1.0], n_d), lo, nyq)
            fr = np.concatenate([fb, fd])
        else:
            fr = fb
        fr = np.clip(fr, lo, nyq)
        un = np.log(fr / max(lo, 1.0)) / max(1e-6, math.log(hi / max(lo, 1.0)))
        am = np.power(np.maximum(fr / math.sqrt(lo * hi), 0.15), tilt)
        am *= g.lognormal(0.0, 0.42, len(fr))
        t60 = t60_start * np.power(max(0.05, t60_end / max(t60_start, 1e-4)), un)
        t60 *= g.uniform(0.74, 1.30, len(fr))
        atk = (atk_lo_ms + (atk_hi_ms - atk_lo_ms) * un) * 1e-3
        if brush_attack_ms > 0.0:
            atk = np.maximum(atk, brush_attack_ms * 1e-3)
        atk *= g.uniform(0.65, 1.35, len(fr))
        ph = g.uniform(0.0, 2.0 * math.pi, len(fr))
        return fr, am, t60, atk, ph

    fL, aL, dL, kL, pL = _region_modes(
        n_low, f_low_range[0], f_low_range[1], t60_low, t60_mid, 1.2, 6.5, 0.6, 4.0, tilt=0.10,
    )
    fM, aM, dM, kM, pM = _region_modes(
        n_mid, f_mid_range[0], f_mid_range[1], t60_mid * 1.05, t60_hi * 1.15, 3.0, 22.0,
        1.2, max(3.0, bloom_ms * 0.55), tilt=0.05,
    )
    fH, aH, dH, kH, pH = _region_modes(
        n_hi, f_hi_range[0], f_hi_range[1], t60_hi * 1.05, t60_hi * 0.72, 7.0, 42.0,
        max(1.5, bloom_ms * 0.35), max(3.5, bloom_ms * 1.15), tilt=-0.12,
    )

    # Normalise each region independently so low/mid/hi tonal balance is rock-solid
    sig_low = _fast_modal_additive(fL, aL, dL, kL, pL, n, sr)
    sig_mid = _fast_modal_additive(fM, aM, dM, kM, pM, n, sr)
    sig_hi = _fast_modal_additive(fH, aH, dH, kH, pH, n, sr)

    # Optional structural dome / bell modes
    sig_bell = np.zeros(n, dtype=np.float64)
    if bell_modes:
        bf = np.array([m[0] for m in bell_modes], dtype=np.float64)
        ba = np.array([m[1] for m in bell_modes], dtype=np.float64)
        bd = np.array([m[2] for m in bell_modes], dtype=np.float64)
        bk = np.full(len(bf), max(0.0004, brush_attack_ms * 0.4e-3), dtype=np.float64)
        bp = g.uniform(0.0, 2.0 * math.pi, len(bf))
        sig_bell = _fast_modal_additive(bf, ba, bd, bk, bp, n, sr)
        sig_bell /= (dsp.rms(sig_bell) + 1e-12)

    sig_low /= (dsp.rms(sig_low) + 1e-12)
    sig_mid /= (dsp.rms(sig_mid) + 1e-12)
    sig_hi /= (dsp.rms(sig_hi) + 1e-12)

    # Gentle anti-gong dip in 1.0-1.6 kHz on mid plate (keeps bronze silky, never clangy)
    sig_mid = dsp.biquad(sig_mid, "peak", 1320.0, sr=sr, q=0.9, gain_db=-2.8)

    def _assemble_channel(ch_idx: int) -> np.ndarray:
        gc = _rng(seed + 1009 * ch_idx)
        if ch_idx == 0:
            sL, sM, sH, sB = sig_low, sig_mid, sig_hi, sig_bell
        else:
            # Independent right-overhead phase/micro-detune view of the same bronze plate
            pL2 = pL + gc.uniform(-math.pi, math.pi, len(pL))
            pM2 = pM + gc.uniform(-math.pi, math.pi, len(pM))
            pH2 = pH + gc.uniform(-math.pi, math.pi, len(pH))
            sL = _fast_modal_additive(fL, aL, dL, kL, pL2, n, sr)
            sM = _fast_modal_additive(fM, aM, dM, kM, pM2, n, sr)
            sH = _fast_modal_additive(fH, aH, dH, kH, pH2, n, sr)
            sL /= (dsp.rms(sL) + 1e-12)
            sM = dsp.biquad(sM / (dsp.rms(sM) + 1e-12), "peak", 1320.0, sr=sr, q=0.9, gain_db=-2.8)
            sH /= (dsp.rms(sH) + 1e-12)
            sB = sig_bell

        plate_lm = low_level * sL + mid_level * sM
        y_ch = plate_lm + hi_level * sH + (0.55 * sB if bell_modes else 0.0)

        # Time-varying nonlinear wave-turbulence energy transfer cascade!
        # Drive follows actual plate vibration energy -> sizzle blooms on strike & cools naturally on tail!
        if cascade_mix > 0.0:
            # Measure natural decaying plate envelope, delayed by bloom onset
            bloom_s = max(0.002, bloom_ms * 1e-3)
            bloom_rise = 0.5 * (1.0 - np.cos(math.pi * np.minimum(1.0, t / bloom_s)))
            # Normalise plate_lm to peak ~1 so nonlinear drive decays physically with plate amplitude!
            u_in = plate_lm / (float(np.max(np.abs(plate_lm))) + 1e-12)
            # Mix a subtle broadband seed into the nonlinear input so intermodulation fills every spectral micro-gap
            micro_seed = 0.14 * dsp.band_noise(n, 1600.0, 7200.0, sr=sr, rng=gc) * dsp.exp_env(n, 0.002, t60_mid, sr=sr)
            u_drv = (u_in + micro_seed) * bloom_rise * cascade_drive

            def _nl_cascade(u: np.ndarray) -> np.ndarray:
                # Asymmetric quadratic + cubic bronze bending turbulence (rich dense intermodulation)
                c = np.tanh(u)
                return 0.65 * (c * c * c) + 0.35 * (c * c) - 0.12 * c

            turb = dsp.oversample_shaper(u_drv, _nl_cascade, factor=4)
            turb = dsp.dc_block(turb, sr=sr, hz=40.0)
            turb = dsp.highpass(turb, min(cascade_hp_hz, nyq * 0.8), sr=sr, order=2)
            turb = dsp.lowpass(turb, min(17500.0, nyq), sr=sr, order=2)
            # Slow physical plate-spin / flexural wobble modulation (organic swirling shimmer!)
            if wobble_depth > 0.0:
                ph0 = gc.uniform(0.0, 2.0 * math.pi, 3)
                wob = (
                    0.45 * np.sin(2.0 * math.pi * 4.3 * t + ph0[0])
                    + 0.35 * np.sin(2.0 * math.pi * 9.7 * t + ph0[1])
                    + 0.20 * np.sin(2.0 * math.pi * 16.9 * t + ph0[2])
                )
                turb *= (1.0 + wobble_depth * wob)
            y_ch += cascade_mix * (turb / (dsp.rms(turb) + 1e-12))

        # Subtle upper-octave metallic air sparkle
        if air_mix > 0.0:
            air = dsp.band_noise(n, 5200.0, min(17200.0, nyq), sr=sr, rng=gc, slope_db_oct=-1.2)
            air_atk = max(0.0008, (brush_attack_ms if brush_attack_ms > 0.0 else bloom_ms * 0.35) * 1e-3)
            air *= dsp.exp_env(n, air_atk, t60_hi * 0.85, sr=sr)
            y_ch += air_mix * (air / (dsp.rms(air) + 1e-12))

        # Normalise bronze wash before adding immediate crisp stick/edge impact
        # Rides use wash_norm_peak ~ 0.24 so stick-tip ping gets genuine ~20 dB acoustic crest!
        y_ch = dsp.peak_normalize(y_ch, wash_norm_peak)

        # Integrated hickory wood-on-bronze stick impact (wood body + local bronze flex cluster!)
        if wood_stick_level > 0.0:
            # 1. Woody hickory stick-body thock (420-2000 Hz, 4-8 ms — subtle realistic wood, never clunky!)
            wf = np.array([560.0, 980.0, 1580.0, 2320.0]) * gc.uniform(0.95, 1.05, 4)
            wood_b = dsp.additive(wf, [0.55, 0.85, 0.72, 0.45], [0.009, 0.007, 0.0055, 0.004], n, sr=sr, attack_s=0.00018)
            wood_n = dsp.band_noise(n, 450.0, 2800.0, sr=sr, rng=gc, slope_db_oct=-1.2) * dsp.exp_env(n, 0.00018, 0.0065, sr=sr)
            # 2. Local bronze contact flex cluster (10 tightly clustered modes around wood_stick_hz, NOT a single sine!)
            cf = wood_stick_hz * np.array([0.70, 0.82, 0.92, 1.00, 1.08, 1.22, 1.40, 1.62, 1.90, 2.24])
            cf *= gc.uniform(0.97, 1.03, len(cf))
            ca = np.array([0.32, 0.55, 0.85, 1.00, 0.92, 0.76, 0.58, 0.42, 0.28, 0.18])
            cd = wood_stick_t60 * np.linspace(1.15, 0.45, len(cf))
            c_flex = _fast_modal_additive(cf, ca, cd, np.full(len(cf), 0.0002), gc.uniform(0, 2 * math.pi, len(cf)), n, sr)
            # 3. Crisp bright tip click (4.8-15.5 kHz, 2.5 ms)
            tip_c = dsp.band_noise(n, 4800.0, min(15500.0, nyq), sr=sr, rng=gc, slope_db_oct=-0.6) * dsp.exp_env(n, 0.00012, 0.0032, sr=sr)
            stick_tot = (
                wood_body_mix * dsp.peak_normalize(wood_b + 0.70 * wood_n, 1.0)
                + 0.78 * dsp.peak_normalize(c_flex, 1.0)
                + 0.68 * dsp.peak_normalize(tip_c, 1.0)
            )
            y_ch += wood_stick_level * dsp.peak_normalize(stick_tot, 1.0)

        # Immediate explosive crash/edge shoulder bash (prevents sluggish 'fshhh' attack!)
        if edge_bash_level > 0.0:
            b_lo = dsp.band_noise(n, 380.0, 2600.0, sr=sr, rng=gc, slope_db_oct=-1.2) * dsp.exp_env(n, 0.00025, 0.022, sr=sr)
            b_hi = dsp.band_noise(n, 2600.0, min(16200.0, nyq), sr=sr, rng=gc, slope_db_oct=-0.2) * dsp.exp_env(n, 0.00025, 0.038, sr=sr)
            y_ch += edge_bash_level * dsp.peak_normalize(0.32 * b_lo + 0.95 * b_hi, 1.0)

        return y_ch

    if not stereo:
        dry = _assemble_channel(0)
        mono, _, _ = _apply_studio_space(
            dry, sr, room_cfg, pos_key,
            room_mix=room_mix, oh_mix=oh_mix, tail_extra_s=tail_extra_s,
            room_hp_hz=room_hp_hz, bleed_kind=bleed_kind, bleed_scale=bleed_scale, seed=seed,
        )
        return mono

    # True stereo overhead pair: independent modal view + subtle 0.35 ms overhead ITD + stereo room L/R!
    dry_L = _assemble_channel(0)
    dry_R = _assemble_channel(1)
    n_ext = n + int(round(max(0.0, tail_extra_s) * sr))
    sig_L = np.zeros(n_ext, dtype=np.float64); sig_L[:n] = dry_L
    sig_R = np.zeros(n_ext, dtype=np.float64)
    itd = max(1, int(round(0.00035 * sr)))
    sig_R[itd: min(n_ext, itd + n)] = dry_R[: min(n, n_ext - itd)]

    ir_L, ir_R = _build_room_irs(room_cfg, sr, pos_key)
    rm_L = signal.fftconvolve(0.5 * (sig_L + sig_R), ir_L, mode="full")[:n_ext]
    rm_R = signal.fftconvolve(0.5 * (sig_L + sig_R), ir_R, mode="full")[:n_ext]
    n_ref = min(n, int(round(0.30 * sr)))
    d_rms = 0.5 * (dsp.rms(dry_L[:n_ref]) + dsp.rms(dry_R[:n_ref])) + 1e-12
    r_rms = 0.5 * (dsp.rms(rm_L[:n_ref]) + dsp.rms(rm_R[:n_ref])) + 1e-12
    sc = (d_rms / r_rms) * room_mix
    bleed = _kit_sympathetic_bleed(0.5 * (sig_L + sig_R), sr, bleed_kind, room_cfg.bleed_gain * bleed_scale, seed + 503)
    return sig_L + sc * rm_L + bleed, sig_R + sc * rm_R + bleed


def synth_hihat_v2(
    *,
    sr: int = 44100,
    kind: str = "closed",          # 'closed_tip' | 'closed' | 'closed_edge' | 'pedal' | 'open'
    dur_s: float = 0.24,
    tail_extra_s: float = 0.28,
    t60_lo: float = 0.085,
    t60_hi: float = 0.115,
    bright_db: float = 0.5,
    wood_level: float = 0.58,
    body_level: float = 0.42,
    brush: bool = False,
    electronic: bool = False,
    room_cfg: RoomConfig = ROOM_STANDARD,
    room_mix: float = 0.30,
    seed: int = 420,
) -> np.ndarray:
    """Full-bandwidth two-plate hi-hat (wood-on-bronze body + trapped-air pedal chick + room)
    or crisp 808/909 6-oscillator electronic hi-hat."""
    g = _rng(seed)

    if electronic:
        n = int(round(dur_s * sr))
        base_freqs = np.array([205.3, 304.4, 369.6, 522.7, 540.0, 800.0]) * (1.0 + g.uniform(-0.014, 0.014, 6))
        osc = []
        for f in base_freqs:
            hs = np.arange(1, 24, 2, dtype=np.float64)
            hf = f * hs
            ha = 1.0 / hs
            s = dsp.additive(hf, ha, np.zeros_like(hf), n, sr=sr, phases=g.uniform(0, 2 * math.pi, len(hf)), attack_s=0.0)
            osc.append(s)
        metal = (osc[0] * osc[3]) + (osc[1] * osc[4]) + (osc[2] * osc[5]) + 0.32 * sum(osc)
        metal = dsp.highpass(metal, 4800.0, sr=sr, order=3)
        metal = dsp.biquad(metal, "peak", 9000.0, sr=sr, q=1.0, gain_db=2.4)
        metal = dsp.biquad(metal, "highshelf", 11000.0, sr=sr, gain_db=-1.5)
        nz = dsp.band_noise(n, 5600.0, 15500.0, sr=sr, rng=g)
        atk = 0.006 if kind == "pedal" else 0.0003
        env = dsp.exp_env(n, atk, t60_hi, sr=sr)
        y = (0.76 * dsp.peak_normalize(metal, 1.0) + 0.38 * nz) * env
        # Subtle modern tight studio air
        y, _, _ = _apply_studio_space(y, sr, room_cfg, "hat", room_mix=0.12, oh_mix=0.08, tail_extra_s=0.14, seed=seed)
        return _finish_drum(y, sr=sr, fade_out_ms=18.0, drive=1.12, peak=0.88)

    if kind == "pedal":
        # Foot-closed hi-hat: crisp silvery two-plate kiss + subtle trapped-air 260-560 Hz "chup"!
        core = _bronze_plate_v2(
            sr=sr, dur_s=dur_s, tail_extra_s=min(0.16, tail_extra_s),
            n_low=18, n_mid=140, n_hi=240,
            f_low_range=(280.0, 820.0), f_mid_range=(950.0, 4800.0), f_hi_range=(4800.0, 17400.0),
            low_level=0.14 * body_level / 0.42, mid_level=0.22, hi_level=1.32,
            t60_low=t60_lo * 0.78, t60_mid=t60_lo * 0.88, t60_hi=t60_hi,
            bloom_ms=6.5, cascade_drive=3.0, cascade_mix=1.18, cascade_hp_hz=4800.0,
            air_mix=0.40, wobble_depth=0.05,
            wood_stick_level=0.0, edge_bash_level=0.18,
            brush_attack_ms=6.5 if brush else 0.0,
            pos_key="hat", room_cfg=room_cfg, room_mix=room_mix * 0.56, room_hp_hz=180.0, oh_mix=0.20,
            bleed_kind="hat", bleed_scale=0.42, seed=seed,
        )
        n_c = len(core)
        # Subtle trapped-air body burst (~-9 dB below top sizzle — juicy chick on 2 & 4!)
        air_cavity = dsp.additive(
            [295.0, 420.0, 565.0], [0.85, 1.00, 0.45], [0.056, 0.045, 0.030],
            n_c, sr=sr, phases=g.uniform(0, 2 * math.pi, 3), attack_s=0.0040,
        )
        puff = dsp.band_noise(n_c, 240.0, 1100.0, sr=sr, rng=g, slope_db_oct=-1.8) * dsp.exp_env(n_c, 0.0030, 0.042, sr=sr)
        pk_c = float(np.max(np.abs(core))) + 1e-12
        y = core + pk_c * (0.20 * dsp.peak_normalize(air_cavity, 1.0) + 0.14 * dsp.peak_normalize(puff, 1.0))
        y = dsp.highpass(y, 130.0, sr=sr, order=2)
        if bright_db != 0.0:
            y = dsp.biquad(y, "highshelf", 6500.0, sr=sr, gain_db=bright_db + 1.4)
        return _finish_drum(y, sr=sr, fade_out_ms=22.0, drive=1.08, peak=0.88)

    if kind == "open":
        # Loose kissing two-plate silvery bronze wash (subtle 280-1000 Hz body, open 4.5-17 kHz top!)
        core = _bronze_plate_v2(
            sr=sr, dur_s=dur_s, tail_extra_s=min(0.20, tail_extra_s),
            n_low=22, n_mid=180, n_hi=280,
            f_low_range=(300.0, 950.0), f_mid_range=(950.0, 5000.0), f_hi_range=(5000.0, 17400.0),
            low_level=0.075 * body_level / 0.42, mid_level=0.22, hi_level=1.35,
            t60_low=t60_lo * 0.85, t60_mid=t60_lo * 0.95, t60_hi=t60_hi,
            bloom_ms=15.0, cascade_drive=3.4, cascade_mix=1.25, cascade_hp_hz=4800.0,
            air_mix=0.40, wobble_depth=0.14,
            wash_norm_peak=0.52,
            wood_stick_level=0.0 if brush else wood_level * 0.62,
            wood_stick_hz=3500.0, wood_stick_t60=0.014, wood_body_mix=0.18,
            edge_bash_level=0.0 if brush else 0.28,
            brush_attack_ms=8.5 if brush else 0.0,
            pos_key="hat", room_cfg=room_cfg, room_mix=room_mix * 0.55, room_hp_hz=320.0, oh_mix=0.22,
            bleed_kind="hat", bleed_scale=0.18, seed=seed,
        )
        n_c = len(core)
        t_c = np.arange(n_c, dtype=np.float64) / sr
        rattle = 1.0 + (0.10 * np.sin(2.0 * math.pi * 24.5 * t_c + 0.3) + 0.06 * np.sin(2.0 * math.pi * 41.3 * t_c + 1.4)) * np.exp(-t_c / 0.65)
        y = core * rattle
        y = dsp.highpass(y, 240.0, sr=sr, order=2)
        if bright_db != 0.0:
            y = dsp.biquad(y, "highshelf", 6500.0, sr=sr, gain_db=bright_db + 1.5)
        return _finish_drum(y, sr=sr, fade_out_ms=42.0, drive=1.08, peak=0.88)

    # Closed hi-hat: silvery B20 shimmer (>4k dominant) + balanced room/wood body through 80-220 ms
    is_tip = (kind == "closed_tip")
    is_edge = (kind == "closed_edge")
    core = _bronze_plate_v2(
        sr=sr, dur_s=dur_s, tail_extra_s=min(0.095, tail_extra_s),
        n_low=20, n_mid=150, n_hi=250,
        f_low_range=(265.0, 920.0), f_mid_range=(920.0, 4800.0), f_hi_range=(4800.0, 17400.0),
        low_level=(0.105 if is_tip else (0.155 if is_edge else 0.125)) * body_level / 0.42,
        mid_level=0.20 if is_tip else (0.29 if is_edge else 0.24),
        hi_level=1.42,
        t60_low=t60_lo * 0.80, t60_mid=t60_lo * 0.90, t60_hi=t60_hi,
        bloom_ms=1.6 if is_tip else (4.2 if is_edge else 2.4),
        cascade_drive=2.7 if is_tip else (3.3 if is_edge else 3.0),
        cascade_mix=1.12 if is_tip else (1.35 if is_edge else 1.24),
        cascade_hp_hz=4800.0,
        air_mix=0.48, wobble_depth=0.05,
        wash_norm_peak=0.50,
        wood_stick_level=0.0 if brush else (wood_level * (0.55 if is_tip else (0.85 if is_edge else 0.68))),
        wood_stick_hz=4100.0 if is_tip else (3100.0 if is_edge else 3600.0),
        wood_stick_t60=0.009 if is_tip else (0.015 if is_edge else 0.012),
        wood_body_mix=0.19 if is_tip else (0.29 if is_edge else 0.23),
        edge_bash_level=0.0 if brush else (0.08 if is_tip else (0.28 if is_edge else 0.16)),
        brush_attack_ms=5.0 if brush else 0.0,
        pos_key="hat", room_cfg=room_cfg, room_mix=room_mix * 0.40, room_hp_hz=185.0, oh_mix=0.20,
        bleed_kind="hat", bleed_scale=0.28, seed=seed,
    )
    y = dsp.highpass(core, 155.0, sr=sr, order=2)
    y = dsp.biquad(y, "highshelf", 6500.0, sr=sr, gain_db=bright_db + 2.8)
    return _finish_drum(y, sr=sr, fade_out_ms=26.0, drive=1.06, peak=0.88)


def synth_ride_v2(
    *,
    sr: int = 44100,
    dur_s: float = 3.1,
    tail_extra_s: float = 0.26,
    bell_mode: bool = False,
    dark: bool = False,
    brush: bool = False,
    ping_hz: float = 3250.0,
    ping_level: float = 0.92,
    low_body: float = 0.72,
    wash_t60_lo: float = 3.3,
    wash_t60_hi: float = 1.95,
    room_cfg: RoomConfig = ROOM_STANDARD,
    room_mix: float = 0.18,
    stereo: bool = False,
    seed: int = 510,
) -> np.ndarray | tuple[np.ndarray, np.ndarray]:
    """20"-22" B20 cast bronze ride: crisp high-crest wooden stick-tip 'tink' floating over
    warm smooth 270-500 Hz bronze hum and silky swirling upper shimmer (zero hollow 500-1k gong!)."""
    if bell_mode:
        # Singing cast-bronze dome bell modes (focused 1.1-4.5 kHz clarity + warm bow cushion)
        bf = 660.0 if dark else 760.0
        bell_modes = [
            (bf * 0.54, 0.35, wash_t60_lo * 0.92),
            (bf * 1.48, 0.85, wash_t60_lo * 0.86),
            (bf * 2.18, 1.25, wash_t60_lo * 0.82),
            (bf * 2.94, 1.45, wash_t60_hi * 0.95),
            (bf * 3.82, 1.15, wash_t60_hi * 0.82),
            (bf * 4.75, 0.78, wash_t60_hi * 0.68),
        ]
        res = _bronze_plate_v2(
            sr=sr, dur_s=dur_s, tail_extra_s=tail_extra_s,
            n_low=24, n_mid=180, n_hi=220,
            f_low_range=(260.0, 560.0), f_mid_range=(950.0, 4800.0), f_hi_range=(4800.0, 14800.0 if dark else 16600.0),
            low_level=0.36 * low_body, mid_level=0.52, hi_level=0.58 if dark else 0.78,
            t60_low=wash_t60_lo, t60_mid=wash_t60_lo * 0.78, t60_hi=wash_t60_hi,
            bloom_ms=10.0, cascade_drive=2.1, cascade_mix=0.40, cascade_hp_hz=3600.0,
            air_mix=0.14, wobble_depth=0.10,
            bell_modes=bell_modes,
            wash_norm_peak=0.25,
            wood_stick_level=0.24 if brush else ping_level * 1.08,
            wood_stick_hz=ping_hz * 0.92, wood_stick_t60=0.040, wood_body_mix=0.20,
            edge_bash_level=0.0 if brush else 0.10,
            brush_attack_ms=5.0 if brush else 0.0,
            pos_key="ride", room_cfg=room_cfg, room_mix=room_mix, room_hp_hz=220.0, oh_mix=0.26,
            bleed_kind="cymbal", bleed_scale=0.35, stereo=stereo, seed=seed,
        )
    else:
        # Bow ride: smooth dense 260-520 Hz dark-bronze cushion + warm 700-3500 Hz shimmering wash
        # + meaty wood-on-bronze stick-tip 'tah/tink' (T20 ~ 0.30-0.36 s, T40 ~ 1.8 s)!
        res = _bronze_plate_v2(
            sr=sr, dur_s=dur_s, tail_extra_s=tail_extra_s,
            n_low=40, n_mid=220, n_hi=260,
            f_low_range=(250.0 if dark else 275.0, 540.0),
            f_mid_range=(680.0, 4400.0),
            f_hi_range=(4400.0, 14800.0 if dark else 16200.0),
            low_level=low_body, mid_level=0.58, hi_level=0.74 if dark else 0.88,
            t60_low=wash_t60_lo, t60_mid=wash_t60_lo * 0.90, t60_hi=wash_t60_hi * 1.05,
            bloom_ms=18.0 if dark else 15.0, cascade_drive=2.3, cascade_mix=0.52 if dark else 0.62,
            cascade_hp_hz=3400.0 if dark else 3800.0,
            air_mix=0.20 if brush else 0.16, wobble_depth=0.14,
            wash_norm_peak=0.20 if not brush else 0.40,
            wood_stick_level=0.26 if brush else ping_level,
            wood_stick_hz=ping_hz, wood_stick_t60=0.025 if dark else 0.028, wood_body_mix=0.34,
            edge_bash_level=0.0 if brush else 0.08,
            brush_attack_ms=7.0 if brush else 0.0,
            pos_key="ride", room_cfg=room_cfg, room_mix=room_mix, room_hp_hz=220.0, oh_mix=0.26,
            bleed_kind="cymbal", bleed_scale=0.30, stereo=stereo, seed=seed,
        )

    def _tone_ride(x: np.ndarray) -> np.ndarray:
        y = dsp.highpass(x, 185.0, sr=sr, order=2)
        y = dsp.biquad(y, "peak", 355.0 if dark else 390.0, sr=sr, q=0.95, gain_db=1.8 if not bell_mode else 0.5)
        y = dsp.biquad(y, "peak", 740.0, sr=sr, q=0.9, gain_db=-1.8)
        if dark:
            y = dsp.biquad(y, "highshelf", 5200.0, sr=sr, gain_db=-2.0)
        else:
            y = dsp.biquad(y, "highshelf", 5400.0, sr=sr, gain_db=-1.6 if not bell_mode else -2.0)
        return y

    if stereo:
        yL, yR = _tone_ride(res[0]), _tone_ride(res[1])
        return _finish_stereo_pair(yL, yR, sr=sr, fade_out_ms=130.0, drive=1.04, peak=0.88)
    return _finish_drum(_tone_ride(res), sr=sr, fade_out_ms=130.0, drive=1.04, peak=0.88)


def synth_crash_v2(
    *,
    sr: int = 44100,
    dur_s: float = 3.4,
    tail_extra_s: float = 0.30,
    kind: str = "crash1",          # 'crash1' | 'crash2' | 'splash' | 'china'
    dark: bool = False,
    brush: bool = False,
    room_cfg: RoomConfig = ROOM_STANDARD,
    room_mix: float = 0.22,
    stereo: bool = False,
    seed: int = 490,
) -> np.ndarray | tuple[np.ndarray, np.ndarray]:
    """Full-bandwidth B20 crash / splash / china with explosive bronze impact,
    organic nonlinear turbulence bloom, controlled low-mid warmth, and silky long decay."""
    if kind == "splash":
        res = _bronze_plate_v2(
            sr=sr, dur_s=dur_s, tail_extra_s=0.20,
            n_low=18, n_mid=160, n_hi=260,
            f_low_range=(450.0, 1300.0), f_mid_range=(1300.0, 5400.0), f_hi_range=(5400.0, 17400.0),
            low_level=0.08, mid_level=0.26, hi_level=1.35,
            t60_low=1.35, t60_mid=1.20, t60_hi=0.98,
            bloom_ms=20.0, cascade_drive=3.4, cascade_mix=1.18, cascade_hp_hz=4500.0,
            air_mix=0.35, wobble_depth=0.14,
            wood_stick_level=0.0 if brush else 0.18, wood_stick_hz=3800.0, wood_stick_t60=0.012, wood_body_mix=0.15,
            edge_bash_level=0.0 if brush else 0.30,
            brush_attack_ms=10.0 if brush else 0.0,
            pos_key="crash2", room_cfg=room_cfg, room_mix=room_mix * 0.75, room_hp_hz=320.0, oh_mix=0.24,
            bleed_kind="cymbal", bleed_scale=0.18, stereo=stereo, seed=seed,
        )
        def _tone(x):
            y = dsp.highpass(x, 340.0, sr=sr, order=2)
            return dsp.biquad(y, "highshelf", 6200.0, sr=sr, gain_db=2.2 if not dark else -1.8)

    elif kind == "china":
        trash_modes = [
            (620.0, 0.75, 1.85), (960.0, 1.10, 1.65),
            (1520.0, 1.30, 1.48), (2350.0, 1.25, 1.28), (3450.0, 1.00, 1.05),
        ]
        res = _bronze_plate_v2(
            sr=sr, dur_s=dur_s, tail_extra_s=0.24,
            n_low=22, n_mid=210, n_hi=240,
            f_low_range=(320.0, 920.0), f_mid_range=(920.0, 4800.0), f_hi_range=(4800.0, 15200.0),
            low_level=0.14, mid_level=0.68, hi_level=0.95,
            t60_low=2.15, t60_mid=1.75, t60_hi=1.30,
            bloom_ms=14.0, cascade_drive=4.0, cascade_mix=0.98, cascade_hp_hz=2400.0,
            air_mix=0.24, wobble_depth=0.18,
            bell_modes=trash_modes,
            wood_stick_level=0.08 if brush else 0.24, wood_stick_hz=2600.0, wood_stick_t60=0.020, wood_body_mix=0.18,
            edge_bash_level=0.0 if brush else 0.44,
            brush_attack_ms=9.0 if brush else 0.0,
            pos_key="crash2", room_cfg=room_cfg, room_mix=room_mix, room_hp_hz=260.0, oh_mix=0.26,
            bleed_kind="cymbal", bleed_scale=0.25, stereo=stereo, seed=seed,
        )
        def _tone(x):
            y = dsp.highpass(x, 260.0, sr=sr, order=2)
            y = dsp.biquad(y, "peak", 1850.0, sr=sr, q=1.0, gain_db=2.2)
            return dsp.biquad(y, "highshelf", 5400.0, sr=sr, gain_db=-1.6)

    else:
        is_c2 = (kind == "crash2")
        res = _bronze_plate_v2(
            sr=sr, dur_s=dur_s, tail_extra_s=tail_extra_s,
            n_low=28, n_mid=220, n_hi=290,
            f_low_range=(230.0 if (is_c2 or dark) else 265.0, 900.0),
            f_mid_range=(900.0, 4800.0),
            f_hi_range=(4800.0, 15000.0 if dark else 17400.0),
            low_level=0.22 if (is_c2 or dark) else 0.17,
            mid_level=0.38, hi_level=1.05 if dark else 1.32,
            t60_low=3.6 if is_c2 else 3.2,
            t60_mid=3.2 if is_c2 else 2.85,
            t60_hi=2.65 if is_c2 else 2.35,
            bloom_ms=42.0 if is_c2 else 36.0,
            cascade_drive=3.5, cascade_mix=1.18, cascade_hp_hz=3200.0,
            air_mix=0.32, wobble_depth=0.16,
            wood_stick_level=0.0 if brush else 0.18, wood_stick_hz=2900.0, wood_stick_t60=0.018, wood_body_mix=0.16,
            edge_bash_level=0.0 if brush else 0.36,
            brush_attack_ms=14.0 if brush else 0.0,
            pos_key="crash2" if is_c2 else "crash1",
            room_cfg=room_cfg, room_mix=room_mix, room_hp_hz=240.0, oh_mix=0.30,
            bleed_kind="cymbal", bleed_scale=0.22, stereo=stereo, seed=seed,
        )
        def _tone(x):
            y = dsp.highpass(x, 225.0, sr=sr, order=2)
            y = dsp.biquad(y, "peak", 2900.0, sr=sr, q=0.75, gain_db=1.8)
            if dark:
                y = dsp.biquad(y, "highshelf", 5600.0, sr=sr, gain_db=-2.8)
            else:
                y = dsp.biquad(y, "highshelf", 6200.0, sr=sr, gain_db=2.2)
            return y

    if stereo:
        yL, yR = _tone(res[0]), _tone(res[1])
        return _finish_stereo_pair(yL, yR, sr=sr, fade_out_ms=180.0, drive=1.06, peak=0.88)
    return _finish_drum(_tone(res), sr=sr, fade_out_ms=180.0, drive=1.06, peak=0.88)


# ── Shared Kit Wiring Helpers ────────────────────────────────────────────────

def _add_tom_zones(
    zones: list[Zone],
    tom_samples: tuple[Sample, Sample, Sample],
    lufs_targets: dict[int, float],
    *,
    room_pair: tuple[Sample, Sample] | None = None,
    room_db: float = -10.5,
    reverb: float = 0.12,
    vel_cut: float = -1700.0,
) -> None:
    """Map 3 tom samples across 6 GM tom keys + optional shared stereo tom room layer."""
    s_fl, s_mid, s_hi = tom_samples
    mapping = [
        (41, s_fl,  -220.0, 9000.0,  -250.0),   # Low floor tom
        (43, s_fl,  +140.0, 10200.0, -100.0),   # High floor tom
        (45, s_mid, -190.0, 11000.0,   0.0),    # Low tom
        (47, s_mid, +160.0, 11800.0, +150.0),   # Low-mid tom
        (48, s_hi,  -170.0, 12800.0, +250.0),   # High-mid tom
        (50, s_hi,  +210.0, 13800.0, +380.0),   # High tom
    ]
    for k, smp, cents, fc, rm_cents in mapping:
        _add_drum_zone(
            zones, smp, k, lufs_targets[k],
            tune_cents=cents, cutoff_hz=fc, vel_to_cutoff_cents=vel_cut, reverb=reverb,
        )
        if room_pair is not None:
            rL, rR = room_pair
            zones.extend(_make_stereo_drum_zones(
                rL, rR, k, lufs_targets[k] + room_db,
                pan_L=-0.82, pan_R=0.82, tune_cents=rm_cents,
                cutoff_hz=7200.0, vel_to_cutoff_cents=-1600.0, reverb=reverb + 0.04,
            ))


def _add_cymbal_zones(
    zones: list[Zone],
    *,
    s_hat_cl: Sequence[tuple[Sample, tuple[int, int], float, float]],  # (sample, vel, lufs_off, cutoff)
    s_hat_ped: Sample,
    s_hat_op_lo: Sample,
    s_hat_op_hi: Sample,
    s_ride: Sequence[tuple[Sample, tuple[int, int], float, float]],    # (sample, vel, lufs_off, cutoff)
    s_ride_bell: Sample,
    s_ride2: Sample,
    s_crash1: Sample | tuple[Sample, Sample],
    s_crash2: Sample,
    s_splash: Sample,
    s_china: Sample,
    lufs: dict[int, float],
    reverb_hat: float = 0.08,
    reverb_cym: float = 0.14,
) -> None:
    """Wire multi-velocity hats (excl=1), rides, stereo/mono crashes, splash, and china."""
    for smp, vr, loff, fc in s_hat_cl:
        _add_drum_zone(
            zones, smp, 42, lufs[42] + loff, vel=vr,
            cutoff_hz=fc, vel_to_cutoff_cents=-1100.0, excl=1, reverb=reverb_hat,
        )
    _add_drum_zone(
        zones, s_hat_ped, 44, lufs[44],
        cutoff_hz=15500.0, vel_to_cutoff_cents=-1200.0, excl=1, reverb=reverb_hat,
    )
    _add_drum_zone(
        zones, s_hat_op_lo, 46, lufs[46] - 0.6, vel=(0, 84),
        cutoff_hz=14800.0, vel_to_cutoff_cents=-1300.0, excl=1, reverb=reverb_hat + 0.03,
    )
    _add_drum_zone(
        zones, s_hat_op_hi, 46, lufs[46], vel=(85, 127),
        cutoff_hz=17500.0, vel_to_cutoff_cents=-800.0, excl=1, reverb=reverb_hat + 0.04,
    )
    for smp, vr, loff, fc in s_ride:
        _add_drum_zone(
            zones, smp, 51, lufs[51] + loff, vel=vr,
            cutoff_hz=fc, vel_to_cutoff_cents=-1000.0, reverb=reverb_cym,
        )
    _add_drum_zone(
        zones, s_ride_bell, 53, lufs[53],
        cutoff_hz=16000.0, vel_to_cutoff_cents=-1000.0, reverb=reverb_cym,
    )
    _add_drum_zone(
        zones, s_ride2, 59, lufs[59],
        cutoff_hz=15500.0, vel_to_cutoff_cents=-1100.0, reverb=reverb_cym,
    )
    if isinstance(s_crash1, tuple):
        zones.extend(_make_stereo_drum_zones(
            s_crash1[0], s_crash1[1], 49, lufs[49],
            pan_L=-0.32, pan_R=0.72, cutoff_hz=17500.0,
            vel_to_cutoff_cents=-1200.0, reverb=reverb_cym + 0.04,
        ))
    else:
        _add_drum_zone(
            zones, s_crash1, 49, lufs[49],
            cutoff_hz=17500.0, vel_to_cutoff_cents=-1200.0, reverb=reverb_cym + 0.04,
        )
    _add_drum_zone(
        zones, s_crash2, 57, lufs[57],
        cutoff_hz=16200.0, vel_to_cutoff_cents=-1200.0, reverb=reverb_cym + 0.04,
    )
    _add_drum_zone(
        zones, s_splash, 55, lufs[55],
        cutoff_hz=17500.0, vel_to_cutoff_cents=-1000.0, reverb=reverb_cym,
    )
    _add_drum_zone(
        zones, s_china, 52, lufs[52],
        cutoff_hz=15500.0, vel_to_cutoff_cents=-1200.0, reverb=reverb_cym + 0.02,
    )


# ── Kit 128:0 — Standard Kit (Flagship Studio Kit, 800 KB budget) ────────────

def build_standard_kit() -> Patch:
    """Studio pop/rock/blues/country/latin acoustic maple kit in a real wooden tracking room."""
    zones: list[Zone] = []
    rm = ROOM_STANDARD

    # ── Kicks: 3 velocity layers on k36 + deep resonant acoustic k35 + soft feathered k33 ──
    s_k1_lo = Sample("st_k1_lo", synth_kick_v2(
        sr=32000, dur_s=0.44, tail_extra_s=0.22, f0=53.0, f_start=118.0,
        tau_fast_ms=6.0, tau_slow_ms=26.0, punch_t60=0.095, sub_ratio=0.86, sub_t60=0.27, sub_level=0.30,
        cavity_hz=94.0, cavity_level=0.26, cavity_t60=0.070, beater_level=0.38, beater_dark=0.48, beater_ms=6.5,
        box_cut_db=-3.0, room_cfg=rm, room_mix=0.20, oh_mix=0.14, drive=1.12, seed=101,
    ), 32000, 36)
    s_k1_md = Sample("st_k1_md", synth_kick_v2(
        sr=32000, dur_s=0.46, tail_extra_s=0.22, f0=52.0, f_start=138.0,
        tau_fast_ms=5.0, tau_slow_ms=23.0, punch_t60=0.090, sub_ratio=0.86, sub_t60=0.26, sub_level=0.32,
        cavity_hz=96.0, cavity_level=0.28, cavity_t60=0.068, beater_level=0.56, beater_dark=0.18, beater_ms=5.2,
        box_cut_db=-3.4, room_cfg=rm, room_mix=0.22, oh_mix=0.16, drive=1.18, seed=102,
    ), 32000, 36)
    s_k1_hi = Sample("st_k1_hi", synth_kick_v2(
        sr=32000, dur_s=0.48, tail_extra_s=0.24, f0=51.0, f_start=158.0,
        tau_fast_ms=4.5, tau_slow_ms=21.0, punch_t60=0.088, sub_ratio=0.85, sub_t60=0.28, sub_level=0.34,
        cavity_hz=98.0, cavity_level=0.30, cavity_t60=0.068, beater_level=0.72, beater_dark=0.04, beater_ms=4.6,
        box_cut_db=-3.8, room_cfg=rm, room_mix=0.25, oh_mix=0.20, drive=1.24, seed=103,
    ), 32000, 36)
    s_k2 = Sample("st_k2", synth_kick_v2(
        sr=32000, dur_s=0.48, tail_extra_s=0.24, f0=49.0, f_start=132.0,
        tau_fast_ms=5.4, tau_slow_ms=25.0, punch_t60=0.100, sub_ratio=0.87, sub_t60=0.29, sub_level=0.34,
        cavity_hz=90.0, cavity_level=0.28, cavity_t60=0.075, beater_level=0.48, beater_dark=0.26, beater_ms=5.8,
        box_cut_db=-3.2, room_cfg=rm, room_mix=0.23, oh_mix=0.16, drive=1.16, seed=104,
    ), 32000, 35)

    _add_drum_zone(zones, s_k1_lo, 36, STD_LUFS[36] - 0.3, vel=(0, 64), cutoff_hz=7600.0, vel_to_cutoff_cents=-1600.0, reverb=0.06)
    _add_drum_zone(zones, s_k1_md, 36, STD_LUFS[36] + 0.3, vel=(65, 102), cutoff_hz=11500.0, vel_to_cutoff_cents=-1200.0, reverb=0.07)
    _add_drum_zone(zones, s_k1_hi, 36, STD_LUFS[36] + 0.8, vel=(103, 127), cutoff_hz=14500.0, vel_to_cutoff_cents=-800.0, reverb=0.08)
    _add_drum_zone(zones, s_k2, 35, STD_LUFS[35], cutoff_hz=11000.0, vel_to_cutoff_cents=-1600.0, reverb=0.07)
    _add_drum_zone(zones, s_k1_lo, 33, STD_LUFS[33], tune_cents=-25.0, cutoff_hz=7200.0, vel_to_cutoff_cents=-1600.0, reverb=0.06)

    # ── Side stick (37) & Rim (34) ──
    s_ss = Sample("st_sidestk", synth_sidestick_v2(sr=44100, base_hz=510.0, bright_db=2.8, room_cfg=rm, seed=107), 44100, 37)
    _add_drum_zone(zones, s_ss, 37, STD_LUFS[37], cutoff_hz=15500.0, vel_to_cutoff_cents=-1300.0, reverb=0.08, gain_trim_db=3.6)
    _add_drum_zone(zones, s_ss, 34, STD_LUFS[34], tune_cents=115.0, cutoff_hz=16000.0, vel_to_cutoff_cents=-1100.0, reverb=0.08, gain_trim_db=3.2)

    # Closer velocity spacing around ordinary backbeats (MIDI 79–105).
    sn1_v1, _ = _studio_snare(rm, 0.18, 111)
    sn1_v2, _ = _studio_snare(rm, 0.44, 112)
    sn1_v3, sn_dry_proto = _studio_snare(rm, 0.72, 113)
    sn1_v4, _ = _studio_snare(rm, 0.98, 114)
    sn2_lo, _ = _studio_snare(rm, 0.52, 115, rim=True)
    sn2_hi, _ = _studio_snare(rm, 0.91, 116, rim=True)
    s_sn_v1 = Sample("st_sn1_v1", sn1_v1, 44100, 38)
    s_sn_v2 = Sample("st_sn1_v2", sn1_v2, 44100, 38)
    s_sn_light = Sample("st_sn_light", _studio_snare(rm, .60, 117)[0], 44100, 38)
    s_sn_hard = Sample("st_sn_hard", _studio_snare(rm, .84, 118)[0], 44100, 38)
    s_sn_v3 = Sample("st_sn1_v3", sn1_v3, 44100, 38)
    s_sn_v4 = Sample("st_sn1_v4", sn1_v4, 44100, 38)
    s_sn2_lo = Sample("st_sn2_lo", sn2_lo, 44100, 40)
    s_sn2_hi = Sample("st_sn2_hi", sn2_hi, 44100, 40)
    sn_rmL, sn_rmR = _make_shared_stereo_room(sn_dry_proto, 44100, rm, "snare", "st_snrm", 38, tail_extra_s=0.20, room_hp_hz=280.0)

    # All strikes share a stereo room return.
    for smp, vr, loff, fc, vcut, rm_off in (
        (s_sn_v1, (0, 48),   -0.6, 9200.0,  -1100.0, -11.5),
        (s_sn_v2, (49, 78),  -0.4, 12400.0,  -900.0, -10.5),
        (s_sn_light, (79, 87), -0.5, 14800.0, -730.0, -10.1),
        (s_sn_v3,    (88, 97), -0.5, 16800.0, -600.0,  -9.8),
        (s_sn_hard, (98, 105), -0.4, 17800.0, -550.0,  -9.5),
        (s_sn_v4, (106, 127), 0.0, 18500.0,  -450.0,  -9.0),
    ):
        _add_drum_zone(zones, smp, 38, STD_LUFS[38] + loff, vel=vr, cutoff_hz=fc, vel_to_cutoff_cents=vcut, reverb=0.08)
        zones.extend(_make_stereo_drum_zones(
            sn_rmL, sn_rmR, 38, STD_LUFS[38] + rm_off, vel=vr,
            pan_L=-0.85, pan_R=0.85, cutoff_hz=10500.0, vel_to_cutoff_cents=-1000.0, reverb=0.12,
        ))
    _add_drum_zone(zones, s_sn_v2, 31, STD_LUFS[31], cutoff_hz=15000.0, vel_to_cutoff_cents=-900.0, reverb=0.08)
    _add_drum_zone(zones, s_sn2_lo, 40, STD_LUFS[40] - 0.5, vel=(0, 84), cutoff_hz=16000.0, vel_to_cutoff_cents=-900.0, reverb=0.08)
    _add_drum_zone(zones, s_sn2_hi, 40, STD_LUFS[40] - 0.3, vel=(85, 127), cutoff_hz=18500.0, vel_to_cutoff_cents=-650.0, reverb=0.10)
    zones.extend(_make_stereo_drum_zones(
        sn_rmL, sn_rmR, 40, STD_LUFS[40] - 9.8, pan_L=-0.85, pan_R=0.85,
        tune_cents=120.0, cutoff_hz=11500.0, vel_to_cutoff_cents=-1000.0, reverb=0.12,
    ))

    # ── Acoustic Maple Toms (3 drums -> 6 wide-panned keys, round woody coated slap!) ──
    t_fl, _ = synth_tom_v2(sr=32000, dur_s=1.55, f0=71.0, t60=1.80, pitch_drop=0.10, stick_level=0.65, pos_key="tom_l", room_cfg=rm, seed=121)
    t_md, _ = synth_tom_v2(sr=32000, dur_s=1.42, f0=125.0, t60=1.68, pitch_drop=0.10, stick_level=0.70, pos_key="tom_m", room_cfg=rm, seed=122)
    t_hi, _ = synth_tom_v2(sr=32000, dur_s=1.15, f0=193.0, t60=1.18, pitch_drop=0.09, stick_level=0.72, pos_key="tom_h", room_cfg=rm, seed=123)
    s_tfl = Sample("st_tom_fl", t_fl, 32000, 42)
    s_tmd = Sample("st_tom_md", t_md, 32000, 46)
    s_thi = Sample("st_tom_hi", t_hi, 32000, 49)
    _add_tom_zones(zones, (s_tfl, s_tmd, s_thi), STD_LUFS, room_pair=None, reverb=0.12)

    # ── Full-Bandwidth B20 Bronze Hi-Hats (3 vel closed, pedal, 2 vel open) ──
    s_hh_v1 = Sample("st_hhc_v1", synth_hihat_v2(
        sr=44100, kind="closed_tip", dur_s=0.24, tail_extra_s=0.09, t60_lo=0.135, t60_hi=0.175,
        bright_db=0.8, wood_level=0.58, room_cfg=rm, room_mix=0.25, seed=131,
    ), 44100, 42)
    s_hh_v2 = Sample("st_hhc_v2", synth_hihat_v2(
        sr=44100, kind="closed", dur_s=0.26, tail_extra_s=0.095, t60_lo=0.155, t60_hi=0.200,
        bright_db=2.0, wood_level=0.68, room_cfg=rm, room_mix=0.27, seed=132,
    ), 44100, 42)
    s_hh_v3 = Sample("st_hhc_v3", synth_hihat_v2(
        sr=44100, kind="closed_edge", dur_s=0.28, tail_extra_s=0.10, t60_lo=0.175, t60_hi=0.225,
        bright_db=2.6, wood_level=0.76, room_cfg=rm, room_mix=0.29, seed=133,
    ), 44100, 42)
    s_hped = Sample("st_hh_ped", synth_hihat_v2(
        sr=44100, kind="pedal", dur_s=0.27, tail_extra_s=0.14, t60_lo=0.150, t60_hi=0.190,
        bright_db=1.6, room_cfg=rm, room_mix=0.28, seed=134,
    ), 44100, 44)
    s_hop1 = Sample("st_hho_lo", synth_hihat_v2(
        sr=44100, kind="open", dur_s=1.48, tail_extra_s=0.18, t60_lo=1.55, t60_hi=1.35,
        bright_db=1.4, wood_level=0.52, room_cfg=rm, room_mix=0.28, seed=135,
    ), 44100, 46)
    s_hop2 = Sample("st_hho_hi", synth_hihat_v2(
        sr=44100, kind="open", dur_s=1.62, tail_extra_s=0.20, t60_lo=1.72, t60_hi=1.52,
        bright_db=2.8, wood_level=0.64, room_cfg=rm, room_mix=0.30, seed=136,
    ), 44100, 46)

    # ── Full-Bandwidth B20 Rides (3 vel layers Ride 1 + Bell + Ride 2) ──
    s_rd_v1 = Sample("st_rd1_v1", synth_ride_v2(
        sr=44100, dur_s=2.7, ping_hz=2580.0, ping_level=0.80, low_body=0.78,
        wash_t60_lo=3.2, wash_t60_hi=2.10, room_cfg=rm, seed=141,
    ), 44100, 51)
    s_rd_v2 = Sample("st_rd1_v2", synth_ride_v2(
        sr=44100, dur_s=3.0, ping_hz=2760.0, ping_level=0.96, low_body=0.76,
        wash_t60_lo=3.6, wash_t60_hi=2.30, room_cfg=rm, seed=142,
    ), 44100, 51)
    s_rd_v3 = Sample("st_rd1_v3", synth_ride_v2(
        sr=44100, dur_s=3.2, ping_hz=2940.0, ping_level=1.08, low_body=0.74,
        wash_t60_lo=3.9, wash_t60_hi=2.50, room_cfg=rm, seed=143,
    ), 44100, 51)
    s_rdb = Sample("st_rdbell", synth_ride_v2(
        sr=44100, dur_s=2.8, bell_mode=True, ping_hz=2850.0, ping_level=1.02, low_body=0.62,
        wash_t60_lo=3.4, wash_t60_hi=2.20, room_cfg=rm, seed=144,
    ), 44100, 53)
    s_rde = Sample("st_ride2", synth_ride_v2(
        sr=44100, dur_s=3.2, dark=False, ping_hz=2640.0, ping_level=0.82, low_body=0.84,
        wash_t60_lo=4.0, wash_t60_hi=2.55, room_cfg=rm, seed=145,
    ), 44100, 59)

    # ── Crashes (True Stereo Overhead Crash 1!), Splash, China ──
    cr1_L, cr1_R = synth_crash_v2(sr=44100, dur_s=3.1, kind="crash1", room_cfg=rm, stereo=True, seed=151)
    s_cr1_L = Sample("st_cr1_L", cr1_L, 44100, 49)
    s_cr1_R = Sample("st_cr1_R", cr1_R, 44100, 49)
    s_cr2 = Sample("st_crash2", synth_crash_v2(sr=44100, dur_s=3.3, kind="crash2", room_cfg=rm, seed=152), 44100, 57)
    s_spl = Sample("st_splash", synth_crash_v2(sr=44100, dur_s=1.45, kind="splash", room_cfg=rm, seed=153), 44100, 55)
    s_chn = Sample("st_china", synth_crash_v2(sr=32000, dur_s=2.15, kind="china", room_cfg=rm, seed=154), 32000, 52)

    lufs_std = dict(STD_LUFS)
    lufs_std[42] += 1.0
    lufs_std[44] += 1.0
    lufs_std[46] += 0.6
    lufs_std[51] += 0.6
    _add_cymbal_zones(
        zones,
        s_hat_cl=[
            (s_hh_v1, (0, 62),  -0.7, 14800.0),
            (s_hh_v2, (63, 98),  0.0, 17200.0),
            (s_hh_v3, (99, 127), 0.4, 18500.0),
        ],
        s_hat_ped=s_hped,
        s_hat_op_lo=s_hop1, s_hat_op_hi=s_hop2,
        s_ride=[
            (s_rd_v1, (0, 64),  -0.5, 14200.0),
            (s_rd_v2, (65, 98),  0.0, 16800.0),
            (s_rd_v3, (99, 127), 0.4, 18500.0),
        ],
        s_ride_bell=s_rdb, s_ride2=s_rde,
        s_crash1=(s_cr1_L, s_cr1_R), s_crash2=s_cr2, s_splash=s_spl, s_china=s_chn,
        lufs=lufs_std,
    )

    zones.extend(_load_percussion_zones())
    return Patch(bank=128, program=0, name="Standard Kit", zones=zones, quality=3.2, gain_db=0.0)


# ── Kit 128:32 — Jazz Kit (Priority #2, 520 KB budget) ───────────────────────

def build_jazz_kit() -> Patch:
    """Open 18" bop kick, high-tuned singing jazz snare, dark dry complex K-ride, OH-led room."""
    zones: list[Zone] = []
    rm = ROOM_JAZZ
    lufs = dict(STD_LUFS)
    lufs[36] -= 0.8; lufs[35] -= 0.8; lufs[33] -= 1.0
    lufs[51] += 2.6; lufs[59] += 2.2; lufs[53] += 1.4
    lufs[42] -= 0.2; lufs[44] += 0.8; lufs[46] -= 0.4

    # Open 18" bop kick: higher singing pitch (69-74 Hz), open front head, soft wool felt beater
    s_k1_lo = Sample("jz_k1_lo", synth_kick_v2(
        sr=32000, dur_s=0.52, tail_extra_s=0.26, f0=73.0, f_start=106.0,
        tau_fast_ms=8.0, tau_slow_ms=30.0, punch_t60=0.20, sub_ratio=0.92, sub_t60=0.38, sub_level=0.34,
        cavity_hz=124.0, cavity_level=0.28, cavity_t60=0.11, beater_level=0.24, beater_dark=0.78, beater_ms=11.0,
        box_cut_db=-1.8, room_cfg=rm, room_mix=0.32, oh_mix=0.30, drive=1.12, seed=301,
    ), 32000, 36)
    s_k1_hi = Sample("jz_k1_hi", synth_kick_v2(
        sr=32000, dur_s=0.54, tail_extra_s=0.28, f0=70.0, f_start=118.0,
        tau_fast_ms=6.8, tau_slow_ms=26.0, punch_t60=0.19, sub_ratio=0.91, sub_t60=0.40, sub_level=0.38,
        cavity_hz=120.0, cavity_level=0.30, cavity_t60=0.11, beater_level=0.36, beater_dark=0.55, beater_ms=8.5,
        box_cut_db=-2.2, room_cfg=rm, room_mix=0.36, oh_mix=0.34, drive=1.18, seed=302,
    ), 32000, 36)
    _add_drum_zone(zones, s_k1_lo, 36, lufs[36] - 0.5, vel=(0, 78), cutoff_hz=6400.0, vel_to_cutoff_cents=-1600.0, reverb=0.10)
    _add_drum_zone(zones, s_k1_hi, 36, lufs[36], vel=(79, 127), cutoff_hz=8600.0, vel_to_cutoff_cents=-1300.0, reverb=0.12)
    _add_drum_zone(zones, s_k1_lo, 35, lufs[35], tune_cents=-80.0, cutoff_hz=5600.0, vel_to_cutoff_cents=-1600.0, reverb=0.10)
    _add_drum_zone(zones, s_k1_lo, 33, lufs[33], tune_cents=-25.0, cutoff_hz=4800.0, vel_to_cutoff_cents=-1800.0, reverb=0.09)

    s_ss = Sample("jz_sidestk", synth_sidestick_v2(sr=32000, base_hz=500.0, bright_db=1.2, room_cfg=rm, room_mix=0.22, seed=303), 32000, 37)
    _add_drum_zone(zones, s_ss, 37, lufs[37], cutoff_hz=12500.0, vel_to_cutoff_cents=-1400.0, reverb=0.12, gain_trim_db=1.6)
    _add_drum_zone(zones, s_ss, 34, lufs[34], tune_cents=110.0, cutoff_hz=13500.0, vel_to_cutoff_cents=-1300.0, reverb=0.12, gain_trim_db=1.4)

    # High-tuned ringing jazz snare (3 vel layers + shared stereo jazz room — crisp articulate comping!)
    sn_lo, _ = synth_snare_v2(
        sr=44100, dur_s=0.54, tail_extra_s=0.22, f0=228.0, pitch_drop=0.06, head_t60=0.175,
        body_gain=0.62, ring_level=0.30, ring_t60=0.44, wire_level=1.18, wire_t60=0.28, wire_tail_t60=0.50,
        wire_bright_db=-0.6, wire_chatter=0.65, stick_level=0.34, off_center=0.42,
        room_cfg=rm, room_mix=0.28, oh_mix=0.30, drive=1.12, seed=311,
    )
    sn_md, sn_proto = synth_snare_v2(
        sr=44100, dur_s=0.60, tail_extra_s=0.24, f0=224.0, pitch_drop=0.11, head_t60=0.195,
        body_gain=0.58, ring_level=0.36, ring_t60=0.48, wire_level=1.34, wire_t60=0.32, wire_tail_t60=0.54,
        wire_bright_db=0.6, wire_chatter=0.72, stick_level=0.44, rim_level=0.12, rim_hz=920.0, off_center=0.22,
        room_cfg=rm, room_mix=0.32, oh_mix=0.34, drive=1.18, seed=312,
    )
    sn_hi, _ = synth_snare_v2(
        sr=44100, dur_s=0.64, tail_extra_s=0.26, f0=220.0, pitch_drop=0.17, head_t60=0.210,
        body_gain=0.52, ring_level=0.42, ring_t60=0.52, wire_level=1.48, wire_t60=0.36, wire_tail_t60=0.60,
        wire_bright_db=1.6, wire_chatter=0.76, stick_level=0.54, rim_level=0.28, rim_hz=910.0, off_center=0.10,
        room_cfg=rm, room_mix=0.34, oh_mix=0.36, drive=1.24, seed=313,
    )
    s_sn_lo = Sample("jz_sn_lo", sn_lo, 44100, 38)
    s_sn_md = Sample("jz_sn_md", sn_md, 44100, 38)
    s_sn_hi = Sample("jz_sn_hi", sn_hi, 44100, 38)
    jz_rmL, jz_rmR = _make_shared_stereo_room(sn_proto, 44100, rm, "snare", "jz_snrm", 38, tail_extra_s=0.28, room_hp_hz=230.0)

    for smp, vr, loff, fc, rm_off in (
        (s_sn_lo, (0, 62),   -0.6, 12800.0, -10.2),
        (s_sn_md, (63, 99),  -0.4, 15200.0, -9.4),
        (s_sn_hi, (100, 127), 0.1, 17500.0, -8.8),
    ):
        _add_drum_zone(zones, smp, 38, lufs[38] + loff, vel=vr, cutoff_hz=fc, vel_to_cutoff_cents=-800.0, reverb=0.12)
        zones.extend(_make_stereo_drum_zones(
            jz_rmL, jz_rmR, 38, lufs[38] + rm_off, vel=vr,
            pan_L=-0.82, pan_R=0.82, cutoff_hz=9200.0, vel_to_cutoff_cents=-1100.0, reverb=0.16,
        ))
    _add_drum_zone(zones, s_sn_lo, 31, lufs[31], cutoff_hz=12000.0, vel_to_cutoff_cents=-1000.0, reverb=0.11)
    _add_drum_zone(zones, s_sn_hi, 40, lufs[40], tune_cents=85.0, cutoff_hz=16000.0, vel_to_cutoff_cents=-1000.0, reverb=0.12)

    # High-tuned singing bebop toms
    t_fl, _ = synth_tom_v2(sr=32000, dur_s=1.25, f0=102.0, t60=1.22, pitch_drop=0.08, stick_level=0.58, pos_key="tom_l", room_cfg=rm, room_mix=0.34, oh_mix=0.34, drive=1.12, seed=321)
    t_md, _ = synth_tom_v2(sr=32000, dur_s=1.12, f0=154.0, t60=1.08, pitch_drop=0.08, stick_level=0.60, pos_key="tom_m", room_cfg=rm, room_mix=0.34, oh_mix=0.34, drive=1.12, seed=322)
    t_hi, _ = synth_tom_v2(sr=32000, dur_s=0.95, f0=228.0, t60=0.88, pitch_drop=0.07, stick_level=0.58, pos_key="tom_h", room_cfg=rm, room_mix=0.34, oh_mix=0.34, drive=1.12, seed=323)
    _add_tom_zones(zones, (Sample("jz_tom_fl", t_fl, 32000, 42), Sample("jz_tom_md", t_md, 32000, 46), Sample("jz_tom_hi", t_hi, 32000, 49)), lufs, reverb=0.14)

    # Warm buttery jazz hats + signature dark dry complex hand-hammered K-style ride (3 vel layers!)
    s_hh1 = Sample("jz_hhc_lo", synth_hihat_v2(sr=44100, kind="closed_tip", dur_s=0.22, tail_extra_s=0.07, t60_lo=0.105, t60_hi=0.135, bright_db=-1.6, wood_level=0.56, room_cfg=rm, room_mix=0.26, seed=331), 44100, 42)
    s_hh2 = Sample("jz_hhc_hi", synth_hihat_v2(sr=44100, kind="closed", dur_s=0.25, tail_extra_s=0.08, t60_lo=0.125, t60_hi=0.160, bright_db=-0.2, wood_level=0.66, room_cfg=rm, room_mix=0.28, seed=332), 44100, 42)
    s_hped = Sample("jz_hh_ped", synth_hihat_v2(sr=44100, kind="pedal", dur_s=0.25, tail_extra_s=0.10, t60_lo=0.120, t60_hi=0.155, bright_db=-0.6, room_cfg=rm, room_mix=0.30, seed=333), 44100, 44)
    s_hop1 = Sample("jz_hho_lo", synth_hihat_v2(sr=44100, kind="open", dur_s=1.10, tail_extra_s=0.16, t60_lo=0.92, t60_hi=0.76, bright_db=-1.6, wood_level=0.45, room_cfg=rm, room_mix=0.30, seed=334), 44100, 46)
    s_hop2 = Sample("jz_hho_hi", synth_hihat_v2(sr=44100, kind="open", dur_s=1.35, tail_extra_s=0.18, t60_lo=1.22, t60_hi=0.98, bright_db=0.0, wood_level=0.55, room_cfg=rm, room_mix=0.32, seed=335), 44100, 46)

    # Dark complex K-style jazz ride: earthy woody stick-tip 'spang-a-lang' over smoky dark bronze wash!
    s_rd1 = Sample("jz_rd_v1", synth_ride_v2(sr=44100, dur_s=2.3, dark=True, ping_hz=2480.0, ping_level=1.02, low_body=0.82, wash_t60_lo=2.4, wash_t60_hi=1.35, room_cfg=rm, room_mix=0.22, seed=341), 44100, 51)
    s_rd2 = Sample("jz_rd_v2", synth_ride_v2(sr=44100, dur_s=2.6, dark=True, ping_hz=2660.0, ping_level=1.14, low_body=0.80, wash_t60_lo=2.8, wash_t60_hi=1.55, room_cfg=rm, room_mix=0.24, seed=342), 44100, 51)
    s_rd3 = Sample("jz_rd_v3", synth_ride_v2(sr=44100, dur_s=2.8, dark=True, ping_hz=2840.0, ping_level=1.24, low_body=0.78, wash_t60_lo=3.1, wash_t60_hi=1.75, room_cfg=rm, room_mix=0.26, seed=343), 44100, 51)
    s_rdb = Sample("jz_rdbell", synth_ride_v2(sr=44100, dur_s=2.3, bell_mode=True, dark=True, ping_hz=2620.0, ping_level=1.06, low_body=0.68, wash_t60_lo=2.5, wash_t60_hi=1.45, room_cfg=rm, room_mix=0.22, seed=344), 44100, 53)
    s_rde = Sample("jz_ride2", synth_ride_v2(sr=44100, dur_s=2.7, dark=True, ping_hz=2380.0, ping_level=0.86, low_body=0.88, wash_t60_lo=3.2, wash_t60_hi=1.80, room_cfg=rm, room_mix=0.24, seed=345), 44100, 59)

    s_cr1 = Sample("jz_crash1", synth_crash_v2(sr=44100, dur_s=2.8, kind="crash1", dark=True, room_cfg=rm, room_mix=0.24, seed=351), 44100, 49)
    s_spl = Sample("jz_splash", synth_crash_v2(sr=32000, dur_s=1.20, kind="splash", dark=True, room_cfg=rm, seed=353), 32000, 55)
    s_chn = Sample("jz_china", synth_crash_v2(sr=32000, dur_s=1.80, kind="china", dark=True, room_cfg=rm, seed=354), 32000, 52)

    _add_cymbal_zones(
        zones,
        s_hat_cl=[(s_hh1, (0, 82), -0.6, 13400.0), (s_hh2, (83, 127), 0.0, 15800.0)],
        s_hat_ped=s_hped, s_hat_op_lo=s_hop1, s_hat_op_hi=s_hop2,
        s_ride=[
            (s_rd1, (0, 64), -0.5, 12400.0),
            (s_rd2, (65, 98), 0.0, 14800.0),
            (s_rd3, (99, 127), 0.4, 16600.0),
        ],
        s_ride_bell=s_rdb, s_ride2=s_rde,
        s_crash1=s_cr1, s_crash2=s_cr1, s_splash=s_spl, s_china=s_chn,
        lufs=lufs, reverb_hat=0.10, reverb_cym=0.18,
    )
    for z in zones:
        if z.key == (57, 57):
            z.tune_cents = -230.0
            z.cutoff_hz = 12000.0

    zones.extend(_load_percussion_zones())
    return Patch(bank=128, program=32, name="Jazz Kit", zones=zones, quality=2.9, gain_db=0.0)


# ── Kit 128:40 — Brush Kit (Priority #3, 520 KB budget) ──────────────────────

def build_brush_kit() -> Patch:
    """Intimate jazz brush kit: circular coated-head brush sweeps, 3-vel brush slaps, feathered kick."""
    zones: list[Zone] = []
    rm = ROOM_BRUSH
    lufs = dict(STD_LUFS)
    lufs[36] -= 1.8; lufs[35] -= 1.6; lufs[33] -= 1.6
    lufs[38] -= 1.2; lufs[40] -= 0.4
    lufs[42] -= 0.2; lufs[44] += 0.6; lufs[46] -= 0.6
    lufs[51] += 2.0; lufs[59] += 1.6

    s_k1 = Sample("br_kick1", synth_kick_v2(
        sr=32000, dur_s=0.48, tail_extra_s=0.24, f0=64.0, f_start=96.0,
        tau_fast_ms=9.0, tau_slow_ms=30.0, punch_t60=0.16, sub_ratio=0.90, sub_t60=0.34, sub_level=0.34,
        cavity_hz=110.0, cavity_level=0.24, cavity_t60=0.09, beater_level=0.18, beater_dark=0.85, beater_ms=13.0,
        box_cut_db=-2.2, room_cfg=rm, room_mix=0.28, oh_mix=0.26, drive=1.10, seed=401,
    ), 32000, 36)
    _add_drum_zone(zones, s_k1, 36, lufs[36], cutoff_hz=4600.0, vel_to_cutoff_cents=-1600.0, reverb=0.10)
    _add_drum_zone(zones, s_k1, 35, lufs[35], tune_cents=-75.0, cutoff_hz=3800.0, vel_to_cutoff_cents=-1600.0, reverb=0.10)
    _add_drum_zone(zones, s_k1, 33, lufs[33], tune_cents=-20.0, cutoff_hz=3200.0, vel_to_cutoff_cents=-1800.0, reverb=0.09)

    s_ss = Sample("br_sidestk", synth_sidestick_v2(sr=32000, base_hz=480.0, bright_db=0.8, room_cfg=rm, room_mix=0.22, seed=403), 32000, 37)
    _add_drum_zone(zones, s_ss, 37, lufs[37], cutoff_hz=11500.0, vel_to_cutoff_cents=-1400.0, reverb=0.12, gain_trim_db=1.6)
    _add_drum_zone(zones, s_ss, 34, lufs[34], tune_cents=100.0, cutoff_hz=12500.0, vel_to_cutoff_cents=-1300.0, reverb=0.12, gain_trim_db=1.4)

    # Brushed snare: 3 vel layers on 38 (tap / slap / accent) + lush circular stir sweep on 40!
    s_bs_v1 = Sample("br_tap", synth_brush_snare_v2(sr=44100, mode="tap", f0=204.0, room_cfg=rm, seed=411), 44100, 38)
    s_bs_v2 = Sample("br_slap", synth_brush_snare_v2(sr=44100, mode="slap", f0=200.0, room_cfg=rm, seed=412), 44100, 38)
    s_bs_v3 = Sample("br_acc", synth_brush_snare_v2(sr=44100, mode="accent", f0=196.0, room_cfg=rm, seed=413), 44100, 38)
    s_bs_gl = Sample("br_glide", synth_brush_snare_v2(mode="glide", f0=204.0, room_cfg=rm, seed=415), 44100, 40)
    s_bs_sw = Sample("br_sweep", synth_brush_snare_v2(sr=44100, mode="sweep", f0=200.0, room_cfg=rm, seed=414), 44100, 40)

    _add_drum_zone(zones, s_bs_v1, 38, lufs[38] - 1.2, vel=(0, 58), cutoff_hz=11200.0, vel_to_cutoff_cents=-1100.0, reverb=0.12)
    _add_drum_zone(zones, s_bs_v2, 38, lufs[38], vel=(59, 98), cutoff_hz=14200.0, vel_to_cutoff_cents=-900.0, reverb=0.14)
    _add_drum_zone(zones, s_bs_v3, 38, lufs[38] + 0.5, vel=(99, 127), cutoff_hz=16000.0, vel_to_cutoff_cents=-750.0, reverb=0.15)
    _add_drum_zone(zones, s_bs_gl, 40, lufs[40], vel=(0, 79), cutoff_hz=11200.0, vel_to_cutoff_cents=-1050.0, reverb=0.14)
    _add_drum_zone(zones, s_bs_sw, 40, lufs[40], vel=(80, 127), cutoff_hz=14000.0, vel_to_cutoff_cents=-1000.0, reverb=0.14)
    _add_drum_zone(zones, s_bs_v1, 31, lufs[31], cutoff_hz=10200.0, vel_to_cutoff_cents=-1300.0, reverb=0.12)

    # Warm brushed toms (softer coated impact)
    t_fl, _ = synth_tom_v2(sr=32000, dur_s=1.08, f0=96.0, t60=0.95, pitch_drop=0.08, stick_level=0.32, pos_key="tom_l", room_cfg=rm, room_mix=0.30, drive=1.10, seed=421)
    t_md, _ = synth_tom_v2(sr=32000, dur_s=0.96, f0=146.0, t60=0.82, pitch_drop=0.08, stick_level=0.32, pos_key="tom_m", room_cfg=rm, room_mix=0.30, drive=1.10, seed=422)
    t_hi, _ = synth_tom_v2(sr=32000, dur_s=0.84, f0=214.0, t60=0.68, pitch_drop=0.07, stick_level=0.30, pos_key="tom_h", room_cfg=rm, room_mix=0.30, drive=1.10, seed=423)
    _add_tom_zones(zones, (Sample("br_tom_fl", t_fl, 32000, 42), Sample("br_tom_md", t_md, 32000, 46), Sample("br_tom_hi", t_hi, 32000, 49)), lufs, reverb=0.12)

    # Wire-brushed hi-hats & cymbals (airy delicate bronze shimmer)
    s_hh1 = Sample("br_hhc_lo", synth_hihat_v2(sr=44100, kind="closed_tip", dur_s=0.22, tail_extra_s=0.07, t60_lo=0.105, t60_hi=0.135, bright_db=-1.2, brush=True, room_cfg=rm, room_mix=0.26, seed=431), 44100, 42)
    s_hh2 = Sample("br_hhc_hi", synth_hihat_v2(sr=44100, kind="closed", dur_s=0.25, tail_extra_s=0.08, t60_lo=0.120, t60_hi=0.155, bright_db=0.4, brush=True, room_cfg=rm, room_mix=0.28, seed=432), 44100, 42)
    s_hped = Sample("br_hh_ped", synth_hihat_v2(sr=44100, kind="pedal", dur_s=0.24, tail_extra_s=0.09, t60_lo=0.115, t60_hi=0.150, bright_db=-0.4, brush=True, room_cfg=rm, room_mix=0.28, seed=433), 44100, 44)
    s_hop1 = Sample("br_hho_lo", synth_hihat_v2(sr=44100, kind="open", dur_s=1.05, tail_extra_s=0.15, t60_lo=0.82, t60_hi=0.68, bright_db=-1.2, brush=True, room_cfg=rm, room_mix=0.28, seed=434), 44100, 46)
    s_hop2 = Sample("br_hho_hi", synth_hihat_v2(sr=44100, kind="open", dur_s=1.28, tail_extra_s=0.17, t60_lo=1.15, t60_hi=0.92, bright_db=0.4, brush=True, room_cfg=rm, room_mix=0.30, seed=435), 44100, 46)

    s_rd1 = Sample("br_rd_lo", synth_ride_v2(sr=44100, dur_s=2.1, dark=True, brush=True, ping_hz=2750.0, ping_level=0.44, low_body=0.76, wash_t60_lo=2.1, wash_t60_hi=1.25, room_cfg=rm, seed=441), 44100, 51)
    s_rd2 = Sample("br_rd_hi", synth_ride_v2(sr=44100, dur_s=2.3, dark=True, brush=True, ping_hz=2950.0, ping_level=0.56, low_body=0.76, wash_t60_lo=2.4, wash_t60_hi=1.40, room_cfg=rm, seed=442), 44100, 51)
    s_rdb = Sample("br_rdbell", synth_ride_v2(sr=44100, dur_s=1.9, bell_mode=True, dark=True, brush=True, ping_hz=2800.0, ping_level=0.54, low_body=0.66, wash_t60_lo=2.0, wash_t60_hi=1.20, room_cfg=rm, seed=443), 44100, 53)

    s_cr1 = Sample("br_crash1", synth_crash_v2(sr=44100, dur_s=2.4, kind="crash1", dark=True, brush=True, room_cfg=rm, seed=451), 44100, 49)
    s_spl = Sample("br_splash", synth_crash_v2(sr=32000, dur_s=1.10, kind="splash", dark=True, brush=True, room_cfg=rm, seed=453), 32000, 55)
    s_chn = Sample("br_china", synth_crash_v2(sr=32000, dur_s=1.60, kind="china", dark=True, brush=True, room_cfg=rm, seed=454), 32000, 52)

    _add_cymbal_zones(
        zones,
        s_hat_cl=[(s_hh1, (0, 82), -0.6, 13200.0), (s_hh2, (83, 127), 0.0, 15200.0)],
        s_hat_ped=s_hped, s_hat_op_lo=s_hop1, s_hat_op_hi=s_hop2,
        s_ride=[(s_rd1, (0, 82), -0.5, 12600.0), (s_rd2, (83, 127), 0.0, 14800.0)],
        s_ride_bell=s_rdb, s_ride2=s_rd2,
        s_crash1=s_cr1, s_crash2=s_cr1, s_splash=s_spl, s_china=s_chn,
        lufs=lufs, reverb_hat=0.10, reverb_cym=0.16,
    )
    for z in zones:
        if z.key == (57, 57):
            z.tune_cents = -210.0
            z.cutoff_hz = 11500.0
        elif z.key == (59, 59):
            z.tune_cents = -140.0

    zones.extend(_load_percussion_zones())
    return Patch(bank=128, program=40, name="Brush Kit", zones=zones, quality=2.9, gain_db=0.0)


# ── Kit 128:16 — Power / Rock Kit (Priority #4, 520 KB budget) ───────────────

def build_power_kit() -> Patch:
    """Big rock live-room kit: massive 24" kick, fat deep-room snare, booming toms, bright crashes."""
    zones: list[Zone] = []
    rm = ROOM_ROCK
    lufs = dict(STD_LUFS)
    lufs[36] += 0.8; lufs[35] += 0.8; lufs[38] += 0.8; lufs[40] += 0.8
    lufs[42] += 1.0; lufs[44] += 1.0; lufs[46] += 0.8; lufs[51] += 0.6
    for tk in (41, 43, 45, 47, 48, 50):
        lufs[tk] += 0.6

    # Massive 24" rock kick (2 vel layers): deep 46 Hz chest slam + punchy beater + live room!
    s_k1_lo = Sample("pw_k1_lo", synth_kick_v2(
        sr=32000, dur_s=0.48, tail_extra_s=0.32, f0=47.0, f_start=146.0,
        tau_fast_ms=4.8, tau_slow_ms=23.0, punch_t60=0.110, sub_ratio=0.87, sub_t60=0.34, sub_level=0.40,
        cavity_hz=86.0, cavity_level=0.32, cavity_t60=0.075, beater_level=0.58, beater_dark=0.12, beater_ms=4.8,
        box_cut_db=-4.2, room_cfg=rm, room_mix=0.34, oh_mix=0.22, drive=1.22, seed=201,
    ), 32000, 36)
    s_k1_hi = Sample("pw_k1_hi", synth_kick_v2(
        sr=32000, dur_s=0.52, tail_extra_s=0.36, f0=46.0, f_start=172.0,
        tau_fast_ms=4.2, tau_slow_ms=21.0, punch_t60=0.115, sub_ratio=0.86, sub_t60=0.33, sub_level=0.40,
        cavity_hz=84.0, cavity_level=0.34, cavity_t60=0.075, beater_level=0.90, beater_dark=0.0, beater_ms=4.2,
        box_cut_db=-4.6, room_cfg=rm, room_mix=0.40, oh_mix=0.26, drive=1.26, seed=202,
    ), 32000, 36)
    _add_drum_zone(zones, s_k1_lo, 36, lufs[36] - 0.5, vel=(0, 84), cutoff_hz=11000.0, vel_to_cutoff_cents=-1600.0, reverb=0.10)
    _add_drum_zone(zones, s_k1_hi, 36, lufs[36], vel=(85, 127), cutoff_hz=15000.0, vel_to_cutoff_cents=-1000.0, reverb=0.12)
    _add_drum_zone(zones, s_k1_lo, 35, lufs[35], tune_cents=-70.0, cutoff_hz=9600.0, vel_to_cutoff_cents=-1800.0, reverb=0.10)
    _add_drum_zone(zones, s_k1_lo, 33, lufs[33], tune_cents=-25.0, cutoff_hz=6800.0, vel_to_cutoff_cents=-1800.0, reverb=0.09)

    s_ss = Sample("pw_sidestk", synth_sidestick_v2(sr=32000, base_hz=485.0, bright_db=2.2, room_cfg=rm, room_mix=0.28, seed=203), 32000, 37)
    _add_drum_zone(zones, s_ss, 37, lufs[37], cutoff_hz=14000.0, vel_to_cutoff_cents=-1400.0, reverb=0.14, gain_trim_db=1.6)
    _add_drum_zone(zones, s_ss, 34, lufs[34], tune_cents=100.0, cutoff_hz=15000.0, vel_to_cutoff_cents=-1200.0, reverb=0.14, gain_trim_db=1.4)

    # Fat deep-shell rock snare (3 vel layers + HUGE compressed stereo live room!)
    sn_lo, _ = synth_snare_v2(
        sr=44100, dur_s=0.58, tail_extra_s=0.38, f0=166.0, pitch_drop=0.09, head_t60=0.155,
        body_gain=0.62, ring_level=0.18, ring_t60=0.38, wire_level=1.28, wire_t60=0.34, wire_tail_t60=0.66,
        wire_bright_db=0.4, wire_chatter=0.68, stick_level=0.42, rim_level=0.06, off_center=0.25,
        room_cfg=rm, room_mix=0.38, oh_mix=0.28, drive=1.22, seed=211,
    )
    sn_md, sn_proto = synth_snare_v2(
        sr=44100, dur_s=0.64, tail_extra_s=0.44, f0=162.0, pitch_drop=0.16, head_t60=0.165,
        body_gain=0.58, ring_level=0.22, ring_t60=0.42, wire_level=1.46, wire_t60=0.40, wire_tail_t60=0.74,
        wire_bright_db=1.2, wire_chatter=0.75, stick_level=0.52, rim_level=0.16, rim_hz=750.0,
        room_cfg=rm, room_mix=0.44, oh_mix=0.32, drive=1.26, seed=212,
    )
    sn_hi, _ = synth_snare_v2(
        sr=44100, dur_s=0.68, tail_extra_s=0.48, f0=159.0, pitch_drop=0.22, head_t60=0.175,
        body_gain=0.52, ring_level=0.26, ring_t60=0.46, wire_level=1.60, wire_t60=0.44, wire_tail_t60=0.80,
        wire_bright_db=2.0, wire_chatter=0.80, stick_level=0.62, rim_level=0.34, rim_hz=740.0,
        room_cfg=rm, room_mix=0.50, oh_mix=0.36, drive=1.34, seed=213,
    )
    s_sn_lo = Sample("pw_sn_lo", sn_lo, 44100, 38)
    s_sn_md = Sample("pw_sn_md", sn_md, 44100, 38)
    s_sn_hi = Sample("pw_sn_hi", sn_hi, 44100, 38)
    pw_rmL, pw_rmR = _make_shared_stereo_room(sn_proto, 44100, rm, "snare", "pw_snrm", 38, tail_extra_s=0.52, room_hp_hz=200.0)

    for smp, vr, loff, fc, rm_off in (
        (s_sn_lo, (0, 62),   -0.6, 13500.0, -9.2),
        (s_sn_md, (63, 99),  -0.4, 16500.0, -8.2),
        (s_sn_hi, (100, 127), 0.1, 18500.0, -7.4),
    ):
        _add_drum_zone(zones, smp, 38, lufs[38] + loff, vel=vr, cutoff_hz=fc, vel_to_cutoff_cents=-800.0, reverb=0.16)
        zones.extend(_make_stereo_drum_zones(
            pw_rmL, pw_rmR, 38, lufs[38] + rm_off, vel=vr,
            pan_L=-0.88, pan_R=0.88, cutoff_hz=10500.0, vel_to_cutoff_cents=-1000.0, reverb=0.22,
        ))
    _add_drum_zone(zones, s_sn_lo, 31, lufs[31], cutoff_hz=12400.0, vel_to_cutoff_cents=-1000.0, reverb=0.15)
    _add_drum_zone(zones, s_sn_hi, 40, lufs[40], tune_cents=125.0, cutoff_hz=17800.0, vel_to_cutoff_cents=-900.0, reverb=0.18)
    zones.extend(_make_stereo_drum_zones(pw_rmL, pw_rmR, 40, lufs[40] - 8.2, pan_L=-0.88, pan_R=0.88, cutoff_hz=11000.0, reverb=0.22))

    # Deep booming rock toms with big live room
    t_fl, _ = synth_tom_v2(sr=32000, dur_s=1.55, tail_extra_s=0.45, f0=66.0, t60=1.80, pitch_drop=0.13, stick_level=0.78, pos_key="tom_l", room_cfg=rm, room_mix=0.40, oh_mix=0.32, drive=1.24, seed=221)
    t_md, _ = synth_tom_v2(sr=32000, dur_s=1.40, tail_extra_s=0.42, f0=110.0, t60=1.58, pitch_drop=0.12, stick_level=0.78, pos_key="tom_m", room_cfg=rm, room_mix=0.38, oh_mix=0.30, drive=1.22, seed=222)
    t_hi, _ = synth_tom_v2(sr=32000, dur_s=1.18, tail_extra_s=0.38, f0=174.0, t60=1.25, pitch_drop=0.11, stick_level=0.76, pos_key="tom_h", room_cfg=rm, room_mix=0.36, oh_mix=0.28, drive=1.20, seed=223)
    _add_tom_zones(zones, (Sample("pw_tom_fl", t_fl, 32000, 42), Sample("pw_tom_md", t_md, 32000, 46), Sample("pw_tom_hi", t_hi, 32000, 49)), lufs, reverb=0.18)

    # Heavy brilliant rock hats & explosive bright rock crashes
    s_hh1 = Sample("pw_hhc_lo", synth_hihat_v2(sr=44100, kind="closed", dur_s=0.26, tail_extra_s=0.09, t60_lo=0.130, t60_hi=0.175, bright_db=1.8, wood_level=0.68, room_cfg=rm, room_mix=0.30, seed=231), 44100, 42)
    s_hh2 = Sample("pw_hhc_hi", synth_hihat_v2(sr=44100, kind="closed_edge", dur_s=0.30, tail_extra_s=0.10, t60_lo=0.155, t60_hi=0.210, bright_db=3.2, wood_level=0.78, room_cfg=rm, room_mix=0.34, seed=232), 44100, 42)
    s_hped = Sample("pw_hh_ped", synth_hihat_v2(sr=44100, kind="pedal", dur_s=0.25, tail_extra_s=0.10, t60_lo=0.125, t60_hi=0.170, bright_db=1.8, room_cfg=rm, room_mix=0.30, seed=233), 44100, 44)
    s_hop1 = Sample("pw_hho_lo", synth_hihat_v2(sr=44100, kind="open", dur_s=1.42, tail_extra_s=0.20, t60_lo=1.45, t60_hi=1.25, bright_db=2.0, wood_level=0.58, room_cfg=rm, room_mix=0.32, seed=234), 44100, 46)
    s_hop2 = Sample("pw_hho_hi", synth_hihat_v2(sr=44100, kind="open", dur_s=1.65, tail_extra_s=0.22, t60_lo=1.72, t60_hi=1.48, bright_db=3.4, wood_level=0.68, room_cfg=rm, room_mix=0.34, seed=235), 44100, 46)

    s_rd1 = Sample("pw_rd_lo", synth_ride_v2(sr=44100, dur_s=2.4, ping_hz=3050.0, ping_level=0.92, low_body=0.72, wash_t60_lo=2.8, wash_t60_hi=1.95, room_cfg=rm, room_mix=0.24, seed=241), 44100, 51)
    s_rd2 = Sample("pw_rd_hi", synth_ride_v2(sr=44100, dur_s=2.6, ping_hz=3300.0, ping_level=1.08, low_body=0.70, wash_t60_lo=3.1, wash_t60_hi=2.15, room_cfg=rm, room_mix=0.26, seed=242), 44100, 51)
    s_rdb = Sample("pw_rdbell", synth_ride_v2(sr=44100, dur_s=2.4, bell_mode=True, ping_hz=3150.0, ping_level=1.10, low_body=0.60, wash_t60_lo=2.9, wash_t60_hi=2.00, room_cfg=rm, room_mix=0.26, seed=243), 44100, 53)

    s_cr1 = Sample("pw_crash1", synth_crash_v2(sr=44100, dur_s=3.2, kind="crash1", room_cfg=rm, room_mix=0.28, seed=251), 44100, 49)
    s_spl = Sample("pw_splash", synth_crash_v2(sr=32000, dur_s=1.30, kind="splash", room_cfg=rm, seed=253), 32000, 55)
    s_chn = Sample("pw_china", synth_crash_v2(sr=32000, dur_s=2.00, kind="china", room_cfg=rm, seed=254), 32000, 52)

    _add_cymbal_zones(
        zones,
        s_hat_cl=[(s_hh1, (0, 84), -0.5, 15800.0), (s_hh2, (85, 127), 0.2, 18500.0)],
        s_hat_ped=s_hped, s_hat_op_lo=s_hop1, s_hat_op_hi=s_hop2,
        s_ride=[(s_rd1, (0, 84), -0.5, 15200.0), (s_rd2, (85, 127), 0.0, 18000.0)],
        s_ride_bell=s_rdb, s_ride2=s_rd2,
        s_crash1=s_cr1, s_crash2=s_cr1, s_splash=s_spl, s_china=s_chn,
        lufs=lufs, reverb_hat=0.14, reverb_cym=0.22,
    )
    for z in zones:
        if z.key == (57, 57):
            z.tune_cents = -260.0
            z.cutoff_hz = 15200.0
        elif z.key == (59, 59):
            z.tune_cents = -170.0
            z.cutoff_hz = 14200.0

    zones.extend(_load_percussion_zones())
    return Patch(bank=128, program=16, name="Power Kit", zones=zones, quality=2.9, gain_db=0.0)


# ── Kit 128:24 — Electronic Kit (Clean Modern Pop / 808-909, 520 KB budget) ──

def _synth_elec_kick_v2(
    *, sr: int = 32000, dur_s: float = 0.56, f0: float = 46.0, f_start: float = 195.0,
    tau_ms: float = 11.5, body_t60: float = 0.40, click_lvl: float = 0.26,
    sub_drive: float = 1.45, seed: int = 501,
) -> np.ndarray:
    """Clean modern 808/909 hybrid electronic kick: deep phase-locked sub, crisp click, zero mud."""
    g = _rng(seed)
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / sr
    inst_hz = f0 + (f_start - f0) * np.exp(-t / max(1e-3, tau_ms * 1e-3))
    ph = 2.0 * math.pi * np.cumsum(inst_hz) / sr
    sub = np.sin(ph) * dsp.exp_env(n, 0.0008, body_t60, sr=sr)
    sub += 0.28 * np.sin(2.0 * ph + 0.2) * dsp.exp_env(n, 0.0006, body_t60 * 0.24, sr=sr)
    sub += 0.14 * np.sin(3.0 * ph + 0.5) * dsp.exp_env(n, 0.0004, 0.028, sr=sr)
    clk = dsp.band_noise(n, 1600.0, 9500.0, sr=sr, rng=g, slope_db_oct=-1.5) * dsp.exp_env(n, 0.0002, 0.006, sr=sr)
    punch_mid = dsp.band_noise(n, 220.0, 850.0, sr=sr, rng=g) * dsp.exp_env(n, 0.0003, 0.012, sr=sr)
    y = sub + click_lvl * (0.85 * clk + 0.52 * punch_mid)
    y = dsp.highpass(y, 27.0, sr=sr, order=2)
    y = dsp.biquad(y, "peak", 320.0, sr=sr, q=1.0, gain_db=-4.5)
    return _finish_drum(y, sr=sr, fade_out_ms=28.0, drive=sub_drive, asym=0.04, peak=0.90)


def _synth_elec_snare_v2(
    *, sr: int = 44100, dur_s: float = 0.44, f0: float = 192.0, snap_t60: float = 0.26,
    clap_layer: float = 0.0, room_mix: float = 0.16, seed: int = 511,
) -> tuple[np.ndarray, np.ndarray]:
    """Modern pop / 909 hybrid snare: dual bridged-T punch + crisp wide noise tail + optional clap."""
    g = _rng(seed)
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / sr
    p1 = 2.0 * math.pi * np.cumsum(f0 * (1.0 + 0.32 * np.exp(-t / 0.0085))) / sr
    p2 = 2.0 * math.pi * np.cumsum((f0 * 1.60) * (1.0 + 0.24 * np.exp(-t / 0.0075))) / sr
    body = 0.96 * np.sin(p1) * dsp.exp_env(n, 0.0004, 0.16, sr=sr) + 0.46 * np.sin(p2) * dsp.exp_env(n, 0.0004, 0.10, sr=sr)

    nz_lo = dsp.band_noise(n, 700.0, 3200.0, sr=sr, rng=g, slope_db_oct=-1.2)
    nz_hi = dsp.band_noise(n, 3000.0, 14000.0, sr=sr, rng=g, slope_db_oct=-1.1)
    snap_env = 0.80 * dsp.exp_env(n, 0.0005, snap_t60, sr=sr) + 0.20 * dsp.exp_env(n, 0.003, snap_t60 * 1.50, sr=sr)
    snappy = (0.62 * nz_lo + 0.72 * nz_hi) * snap_env

    dry = 1.05 * body + 0.74 * snappy
    if clap_layer > 0.0:
        cl = np.zeros(n, dtype=np.float64)
        cnz = dsp.band_noise(n, 850.0, 9200.0, sr=sr, rng=g, slope_db_oct=-1.5)
        cnz = dsp.biquad(cnz, "peak", 1350.0, sr=sr, q=1.5, gain_db=4.5)
        for ms in (0.0, 9.5, 19.5, 30.0):
            i0 = int(round(ms * 1e-3 * sr))
            rem = n - i0
            if rem > 16:
                cl[i0:] += cnz[:rem] * dsp.exp_env(rem, 0.0003, 0.018 if ms < 25.0 else 0.22, sr=sr)
        dry += clap_layer * dsp.peak_normalize(cl, 1.0)

    dry = dsp.highpass(dry, 82.0, sr=sr, order=2)
    dry = dsp.biquad(dry, "peak", 1380.0, sr=sr, q=0.9, gain_db=-2.2)
    dry = dsp.biquad(dry, "highshelf", 5500.0, sr=sr, gain_db=0.2)

    mono, _, _ = _apply_studio_space(dry, sr, ROOM_ELEC, "snare", room_mix=room_mix, oh_mix=0.12, tail_extra_s=0.18, room_hp_hz=220.0, seed=seed)
    return _finish_drum(mono, sr=sr, fade_out_ms=26.0, drive=1.45, peak=0.88), dry


def _synth_elec_tom_v2(*, sr: int = 32000, dur_s: float = 0.56, f0: float = 110.0, seed: int = 521) -> np.ndarray:
    """Clean punchy modern 808/909 analog electronic tom."""
    g = _rng(seed)
    n = int(round(dur_s * sr))
    t = np.arange(n, dtype=np.float64) / sr
    inst_hz = f0 * (1.0 + 0.42 * np.exp(-t / 0.019))
    ph = 2.0 * math.pi * np.cumsum(inst_hz) / sr
    body = np.sin(ph) * dsp.exp_env(n, 0.0005, 0.44, sr=sr)
    body += 0.20 * np.sin(2.0 * ph) * dsp.exp_env(n, 0.0005, 0.14, sr=sr)
    atk = dsp.band_noise(n, 750.0, 7200.0, sr=sr, rng=g, slope_db_oct=-1.8) * dsp.exp_env(n, 0.0002, 0.010, sr=sr)
    y = body + 0.30 * atk
    y, _, _ = _apply_studio_space(y, sr, ROOM_ELEC, "tom_m", room_mix=0.14, oh_mix=0.10, tail_extra_s=0.16, room_hp_hz=180.0, seed=seed)
    return _finish_drum(y, sr=sr, fade_out_ms=26.0, drive=1.35, peak=0.88)


def build_electronic_kit() -> Patch:
    """Clean modern pop / 808-909 electronic kit with tight studio polish (520 KB budget)."""
    zones: list[Zone] = []
    rm = ROOM_ELEC
    lufs = dict(STD_LUFS)
    lufs[36] += 0.6; lufs[35] += 0.5
    lufs[42] += 0.8; lufs[44] += 0.8

    # Punchy 909/pop kick (2 vel layers on 36) + deep sustained 808 sub kick (35)
    s_k1_lo = Sample("el_k1_lo", _synth_elec_kick_v2(sr=32000, dur_s=0.46, f0=48.0, f_start=175.0, body_t60=0.34, click_lvl=0.18, seed=501), 32000, 36)
    s_k1_hi = Sample("el_k1_hi", _synth_elec_kick_v2(sr=32000, dur_s=0.48, f0=47.0, f_start=215.0, body_t60=0.36, click_lvl=0.45, sub_drive=1.60, seed=502), 32000, 36)
    s_k2 = Sample("el_kick2", _synth_elec_kick_v2(sr=32000, dur_s=0.66, f0=42.0, f_start=135.0, tau_ms=14.0, body_t60=0.58, click_lvl=0.12, seed=503), 32000, 35)
    _add_drum_zone(zones, s_k1_lo, 36, lufs[36] - 0.5, vel=(0, 84), cutoff_hz=8500.0, vel_to_cutoff_cents=-1600.0, reverb=0.05)
    _add_drum_zone(zones, s_k1_hi, 36, lufs[36], vel=(85, 127), cutoff_hz=12500.0, vel_to_cutoff_cents=-1000.0, reverb=0.06)
    _add_drum_zone(zones, s_k2, 35, lufs[35], cutoff_hz=6800.0, vel_to_cutoff_cents=-1800.0, reverb=0.05)
    _add_drum_zone(zones, s_k1_lo, 33, lufs[33], tune_cents=-20.0, cutoff_hz=5400.0, vel_to_cutoff_cents=-1800.0, reverb=0.04)

    s_ss = Sample("el_rim", synth_sidestick_v2(sr=32000, dur_s=0.16, tail_extra_s=0.08, base_hz=520.0, bright_db=2.2, room_cfg=rm, room_mix=0.12, seed=504), 32000, 37)
    _add_drum_zone(zones, s_ss, 37, lufs[37], cutoff_hz=12500.0, vel_to_cutoff_cents=-1100.0, reverb=0.07, gain_trim_db=1.6)
    _add_drum_zone(zones, s_ss, 34, lufs[34], tune_cents=140.0, cutoff_hz=13800.0, vel_to_cutoff_cents=-1000.0, reverb=0.07, gain_trim_db=1.4)

    # Modern 909/pop snares (3 vel layers on 38 + wide clap-snare on 40 + tight stereo studio plate!)
    sn_lo, _ = _synth_elec_snare_v2(sr=44100, dur_s=0.34, f0=190.0, snap_t60=0.20, room_mix=0.12, seed=511)
    sn_md, sn_proto = _synth_elec_snare_v2(sr=44100, dur_s=0.40, f0=194.0, snap_t60=0.26, room_mix=0.16, seed=512)
    sn_hi, _ = _synth_elec_snare_v2(sr=44100, dur_s=0.44, f0=196.0, snap_t60=0.30, clap_layer=0.24, room_mix=0.20, seed=513)
    sn2, _ = _synth_elec_snare_v2(sr=44100, dur_s=0.46, f0=210.0, snap_t60=0.28, clap_layer=0.55, room_mix=0.22, seed=514)

    s_sn_lo = Sample("el_sn_lo", sn_lo, 44100, 38)
    s_sn_md = Sample("el_sn_md", sn_md, 44100, 38)
    s_sn_hi = Sample("el_sn_hi", sn_hi, 44100, 38)
    s_sn2 = Sample("el_sn2", sn2, 44100, 40)
    el_rmL, el_rmR = _make_shared_stereo_room(sn_proto, 44100, rm, "snare", "el_snrm", 38, tail_extra_s=0.24, room_hp_hz=260.0)

    for smp, vr, loff, fc, rm_off in (
        (s_sn_lo, (0, 62),   -0.2, 12500.0, -13.0),
        (s_sn_md, (63, 98),   0.4, 15500.0, -11.5),
        (s_sn_hi, (99, 127),  0.8, 18000.0, -10.5),
    ):
        _add_drum_zone(zones, smp, 38, lufs[38] + loff, vel=vr, cutoff_hz=fc, vel_to_cutoff_cents=-900.0, reverb=0.10)
        zones.extend(_make_stereo_drum_zones(el_rmL, el_rmR, 38, lufs[38] + rm_off, vel=vr, pan_L=-0.85, pan_R=0.85, cutoff_hz=12000.0, reverb=0.14))
    _add_drum_zone(zones, s_sn_lo, 31, lufs[31] + 0.6, cutoff_hz=10500.0, vel_to_cutoff_cents=-1200.0, reverb=0.09)
    _add_drum_zone(zones, s_sn2, 40, lufs[40] + 0.5, cutoff_hz=17000.0, vel_to_cutoff_cents=-1000.0, reverb=0.12)
    zones.extend(_make_stereo_drum_zones(el_rmL, el_rmR, 40, lufs[40] - 10.5, pan_L=-0.88, pan_R=0.88, cutoff_hz=13000.0, reverb=0.16))

    # Clean electronic toms (2 samples -> 6 keys)
    s_tlo = Sample("el_tom_lo", _synth_elec_tom_v2(sr=32000, dur_s=0.56, f0=94.0, seed=521), 32000, 43)
    s_thi = Sample("el_tom_hi", _synth_elec_tom_v2(sr=32000, dur_s=0.46, f0=176.0, seed=522), 32000, 48)
    for k, smp, cents, fc in (
        (41, s_tlo, -380.0, 6500.0), (43, s_tlo, -80.0, 7500.0), (45, s_tlo, +260.0, 8800.0),
        (47, s_thi, -320.0, 9600.0), (48, s_thi, -20.0, 10800.0), (50, s_thi, +320.0, 12500.0),
    ):
        _add_drum_zone(zones, smp, k, lufs[k], tune_cents=cents, cutoff_hz=fc, vel_to_cutoff_cents=-1400.0, reverb=0.10)

    # Crisp 808/909 metallic hats + modern polished cymbals
    s_hh1 = Sample("el_hhc_lo", synth_hihat_v2(sr=44100, kind="closed", dur_s=0.14, t60_hi=0.068, electronic=True, room_cfg=rm, seed=531), 44100, 42)
    s_hh2 = Sample("el_hhc_hi", synth_hihat_v2(sr=44100, kind="closed", dur_s=0.18, t60_hi=0.095, electronic=True, room_cfg=rm, seed=532), 44100, 42)
    s_hped = Sample("el_hh_ped", synth_hihat_v2(sr=44100, kind="pedal", dur_s=0.16, t60_hi=0.082, electronic=True, room_cfg=rm, seed=533), 44100, 44)
    s_hop1 = Sample("el_hho_lo", synth_hihat_v2(sr=44100, kind="open", dur_s=0.65, t60_hi=0.48, electronic=True, room_cfg=rm, seed=534), 44100, 46)
    s_hop2 = Sample("el_hho_hi", synth_hihat_v2(sr=44100, kind="open", dur_s=0.98, t60_hi=0.78, electronic=True, room_cfg=rm, seed=535), 44100, 46)

    s_rd1 = Sample("el_rd_lo", synth_ride_v2(sr=32000, dur_s=1.8, ping_hz=3350.0, ping_level=0.85, low_body=0.66, wash_t60_lo=1.75, wash_t60_hi=1.15, room_cfg=rm, room_mix=0.14, seed=541), 32000, 51)
    s_rd2 = Sample("el_rd_hi", synth_ride_v2(sr=32000, dur_s=2.0, ping_hz=3600.0, ping_level=1.00, low_body=0.64, wash_t60_lo=1.95, wash_t60_hi=1.30, room_cfg=rm, room_mix=0.16, seed=542), 32000, 51)
    s_rdb = Sample("el_rdbell", synth_ride_v2(sr=32000, dur_s=1.7, bell_mode=True, ping_hz=3300.0, ping_level=1.00, low_body=0.56, wash_t60_lo=1.65, wash_t60_hi=1.10, room_cfg=rm, room_mix=0.14, seed=543), 32000, 53)
    s_cr1 = Sample("el_crash1", synth_crash_v2(sr=32000, dur_s=2.2, kind="crash1", room_cfg=rm, room_mix=0.18, seed=551), 32000, 49)
    s_spl = Sample("el_splash", synth_crash_v2(sr=32000, dur_s=1.05, kind="splash", room_cfg=rm, room_mix=0.16, seed=553), 32000, 55)
    s_chn = Sample("el_china", synth_crash_v2(sr=32000, dur_s=1.5, kind="china", room_cfg=rm, room_mix=0.18, seed=554), 32000, 52)

    _add_cymbal_zones(
        zones,
        s_hat_cl=[(s_hh1, (0, 84), -0.5, 14500.0), (s_hh2, (85, 127), 0.2, 18000.0)],
        s_hat_ped=s_hped, s_hat_op_lo=s_hop1, s_hat_op_hi=s_hop2,
        s_ride=[(s_rd1, (0, 84), -0.4, 13800.0), (s_rd2, (85, 127), 0.2, 16500.0)],
        s_ride_bell=s_rdb, s_ride2=s_rd2,
        s_crash1=s_cr1, s_crash2=s_cr1, s_splash=s_spl, s_china=s_chn,
        lufs=lufs, reverb_hat=0.06, reverb_cym=0.12,
    )
    for z in zones:
        if z.key == (57, 57):
            z.tune_cents = -230.0
        elif z.key == (59, 59):
            z.tune_cents = -150.0

    zones.extend(_load_percussion_zones())
    return Patch(bank=128, program=24, name="Electronic Kit", zones=zones, quality=2.9, gain_db=0.0)


# ── Registry ─────────────────────────────────────────────────────────────────

INSTRUMENTS = {
    "128:0": Spec(
        build=build_standard_kit,
        name="Standard Kit",
        role="drums",
        method="3D studio room + OH/bleed, 2-stage sub kicks, staggered snare wires, nonlinear B20 bronze cymbals",
        budget_kb=800,
        replaces=["128:0"],
    ),
    "128:16": Spec(
        build=build_power_kit,
        name="Power Kit",
        role="drums",
        method="24\" sub kick, fat deep-shell snare + stereo live room, booming toms, bright B20 crashes",
        budget_kb=520,
        added=True,
    ),
    "128:24": Spec(
        build=build_electronic_kit,
        name="Electronic Kit",
        role="drums",
        method="clean modern 808/909 kicks & toms, bridged-T + clap snares, stereo studio polish, 6-osc metallic hats",
        budget_kb=520,
        added=True,
    ),
    "128:32": Spec(
        build=build_jazz_kit,
        name="Jazz Kit",
        role="drums",
        method="open 18\" bop kick, high-tuned ringing snare, dark complex K-ride, overhead-led jazz studio room",
        budget_kb=520,
        added=True,
    ),
    "128:40": Spec(
        build=build_brush_kit,
        name="Brush Kit",
        role="drums",
        method="coupled skin/bristle circular sweeps & 3-vel slaps, feathered kick, wire-brushed bronze cymbals",
        budget_kb=520,
        added=True,
    ),
}
