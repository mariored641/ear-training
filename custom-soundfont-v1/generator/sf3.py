"""SF3 (SoundFont 3.1 / Ogg Vorbis) data model, encoder, writer, and validator.

Implements the contract in custom-soundfont-v1/AGENTS.md.
Samples are encoded deterministically with ffmpeg (libvorbis, +bitexact) using a
content-hashed cache in .cache/ogg/ and a thread pool. Normalisation applied by
FluidSynth's libsndfile Ogg decoder (SFC_SET_SCALE_FLOAT_INT_READ) is measured
directly with soundfile (libsndfile) and compensated via initialAttenuation.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
import hashlib
import io
import json
import math
import os
from pathlib import Path
import dataclasses
import struct
import subprocess
import threading
import warnings

import numpy as np
import soundfile as sf

# ── Constants ────────────────────────────────────────────────────────────────

CACHE_DIR = Path(__file__).resolve().parent.parent / ".cache" / "ogg"

# SF2.01 generator IDs
GEN_START_OFFSET = 0
GEN_END_OFFSET = 1
GEN_START_LOOP_OFFSET = 2
GEN_END_LOOP_OFFSET = 3
GEN_START_COARSE = 4
GEN_VIB_LFO_TO_PITCH = 6
GEN_INITIAL_FILTER_FC = 8
GEN_INITIAL_FILTER_Q = 9
GEN_MOD_ENV_TO_PITCH = 7
GEN_MOD_ENV_TO_FILTER = 11
GEN_END_COARSE = 12
GEN_CHORUS_SEND = 15     # these two were swapped until 2026-12-23: every pack that asked for
GEN_REVERB_SEND = 16     # a room got a chorus instead (the wobble the owner heard on 0:26)
GEN_PAN = 17
GEN_DELAY_VIB_LFO = 23
GEN_FREQ_VIB_LFO = 24
GEN_ATTACK_MOD_ENV = 26
GEN_HOLD_MOD_ENV = 27
GEN_DECAY_MOD_ENV = 28
GEN_SUSTAIN_MOD_ENV = 29
GEN_RELEASE_MOD_ENV = 30
GEN_DELAY_VOL_ENV = 33
GEN_ATTACK_VOL_ENV = 34
GEN_HOLD_VOL_ENV = 35
GEN_DECAY_VOL_ENV = 36
GEN_SUSTAIN_VOL_ENV = 37
GEN_RELEASE_VOL_ENV = 38
GEN_KEYNUM_TO_VOL_ENV_DECAY = 40
GEN_INSTRUMENT = 41
GEN_KEY_RANGE = 43
GEN_VEL_RANGE = 44
GEN_INITIAL_ATTENUATION = 48
GEN_COARSE_TUNE = 51
GEN_FINE_TUNE = 52
GEN_START_LOOP_COARSE = 45
GEN_END_LOOP_COARSE = 50
GEN_SAMPLE_ID = 53
GEN_SAMPLE_MODES = 54
GEN_SCALE_TUNING = 56
GEN_EXCLUSIVE_CLASS = 57
GEN_OVERRIDING_ROOT_KEY = 58

# SF2 modulator enumerators
# Velocity (index=2), general controller (CC=0), negative direction (D=1: 127->0, 0->1),
# unipolar (P=0: 0..1), linear (Type=0) => 0x0102
MOD_SRC_VEL_NEG_LINEAR = 0x0102
MOD_SRC_NONE = 0x0000
MOD_SRC_VEL_CONCAVE = 0x0502             # default velocity -> attenuation curve
# FluidSynth default vel-to-filter uses src1=0x0102, src2=0x0000 (SF2.04) or 0x0D02 (SF2.01).
# We emit explicit modulators matching FluidSynth 2.4.x (verified via render.mjs).
MOD_SRC_VEL_SWITCH = 0x0D02
MOD_TRANS_LINEAR = 0

SAMPLE_TYPE_MONO = 0x0001
SAMPLE_TYPE_OGG = 0x0010
LINKED_TYPES = 0x0002 | 0x0004 | 0x0008

# FluidSynth multiplies stored initialAttenuation by 0.4 on SF2/SF3 load (fluid_defsfont.c)
EMU_ATTENUATION_FACTOR = 0.4
MAX_STORED_ATTEN_CB = 1440  # SF2 spec max for initialAttenuation generator
VALID_RATES = (22050, 32000, 44100)
F0_REF_HZ = 8.175798915643707  # 440 * 2**(-69/12)

REC_SIZES = {
    "phdr": 38, "pbag": 4, "pmod": 10, "pgen": 4,
    "inst": 22, "ibag": 4, "imod": 10, "igen": 4,
    "shdr": 46,
}


# ── Public Data Model ────────────────────────────────────────────────────────

@dataclass
class Sample:
    name: str                                # <= 20 ascii chars, unique in the patch
    data: np.ndarray                         # mono float64; any level, writer normalises & compensates
    rate: int                                # 22050 | 32000 | 44100
    root: int                                # MIDI key at which it plays untransposed
    cents: float = 0.0                       # fine tune correction, -50..50
    loop: tuple[int, int] | None = None      # [start, end) in frames
    quality: float | None = None             # vorbis -q:a for this sample (default: the patch's)


@dataclass
class Zone:
    sample: Sample
    key: tuple[int, int] = (0, 127)
    vel: tuple[int, int] = (0, 127)
    gain_db: float = 0.0                     # relative to sample's own level as given in `data`
    pan: float = 0.0                         # -1..1
    tune_cents: float = 0.0                  # extra detune (layers)
    attack: float = 0.001
    hold: float = 0.0
    decay: float = 0.0
    sustain_db: float = 0.0                  # <= 0
    release: float = 0.2                     # seconds; decay = time to fall 100 dB, as in SF2
    key_decay: float = 0.0                   # keynumToVolEnvDecay, timecents/key
    cutoff_hz: float | None = None
    q_db: float = 0.0
    vel_to_cutoff_cents: float = 0.0         # extra darkness at vel->1 (explicit modulator; <= 0 darkens)
    excl: int = 0                            # exclusive class (hi-hats, cuicas, guiro...)
    reverb: float = 0.0
    chorus: float = 0.0                      # sends 0..1
    vib_hz: float = 0.0
    vib_cents: float = 0.0
    vib_delay: float = 0.0
    scale_tuning: int = 100                  # 0 = same pitch on every key
    one_shot: bool = False                   # drums: ignore note-off
    start: int = 0                           # play only [start, end) of the sample: many hits can share one
    end: int | None = None                   # Ogg stream (each stream costs ~4 KB of codebook headers)
    delay: float = 0.0                       # seconds before the envelope starts
    vel_att_cb: float | None = None          # velocity -> level amount; None = the synth default 960 (gain = (v/127)^2)
    fenv_cents: float = 0.0                  # filter envelope depth (added to cutoff_hz while the envelope is at 1)
    fenv_attack: float = 0.001
    fenv_hold: float = 0.0
    fenv_decay: float = 0.0                  # time to fall all the way
    fenv_sustain: float = 1.0                # 0..1 of the depth
    glide_cents: float = 0.0                 # start this far from the pitch (-200 = a tone below) and slide onto it ...
    glide_time: float = 0.12                 # ... in this many seconds; uses the envelope of fenv, so one of the two
    root: int | None = None                  # these two override the sample's own values; merge_streams() sets them
    loop: tuple[int, int] | None = None      # [start, end) in frames of the sample


@dataclass
class Patch:
    bank: int
    program: int
    name: str
    zones: list[Zone]
    quality: float = 4.0                     # vorbis -q:a
    gain_db: float = 0.0                     # master trim, to match REF loudness
    merge: bool = True                       # all samples of one rate and quality share one Ogg stream


# ── Helpers ──────────────────────────────────────────────────────────────────

def _ascii20(text: str) -> bytes:
    raw = text.encode("ascii", errors="replace")[:20]
    return raw.ljust(20, b"\x00")


def _sec_to_tc(sec: float, lo: int = -12000, hi: int = 8000) -> int:
    if sec <= 0.0:
        return lo
    tc = round(1200.0 * math.log2(sec))
    return max(lo, min(hi, tc))


def _hz_to_cents(hz: float, lo: int = 1500, hi: int = 13500) -> int:
    if hz <= 0.0:
        return lo
    c = round(1200.0 * math.log2(hz / F0_REF_HZ))
    return max(lo, min(hi, c))


def _range_u16(lo: int, hi: int) -> int:
    lo_i = max(0, min(127, int(lo)))
    hi_i = max(0, min(127, int(hi)))
    if lo_i > hi_i:
        raise ValueError(f"Invalid range ({lo}, {hi}): lo > hi")
    return lo_i | (hi_i << 8)


def _gen_rec(oper: int, amount: int) -> bytes:
    return struct.pack("<Hh", oper, int(amount))


def _gen_rec_u16(oper: int, amount: int) -> bytes:
    return struct.pack("<HH", oper, int(amount) & 0xFFFF)


def _mod_rec(src: int, dest: int, amount: int, amt_src: int = 0, trans: int = 0) -> bytes:
    return struct.pack("<HHhHH", src, dest, int(amount), amt_src, trans)


def _chunk(cid: str, payload: bytes) -> bytes:
    pad = b"\x00" if (len(payload) & 1) else b""
    return cid.encode("ascii") + struct.pack("<I", len(payload)) + payload + pad


def _list_chunk(list_type: str, children: list[bytes]) -> bytes:
    return _chunk("LIST", list_type.encode("ascii") + b"".join(children))


def _ogg_granule_frames(ogg: bytes) -> int:
    idx = ogg.rfind(b"OggS")
    if idx < 0 or idx + 14 > len(ogg):
        raise ValueError("Invalid Ogg stream: missing OggS page header")
    return struct.unpack_from("<q", ogg, idx + 6)[0]


def _inspect_ogg(ogg: bytes) -> tuple[int, int, float]:
    """Decode Ogg Vorbis via libsndfile (same decoder as FluidSynth) -> (frames, sr, peak)."""
    granule = _ogg_granule_frames(ogg)
    audio, sr = sf.read(io.BytesIO(ogg), dtype="float32", always_2d=False)
    if audio.ndim != 1:
        raise ValueError(f"Expected mono Ogg sample, got shape {audio.shape}")
    frames = len(audio)
    if frames != granule:
        raise ValueError(f"Ogg decoded length {frames} != granule position {granule}")
    peak = float(np.max(np.abs(audio))) if frames > 0 else 0.0
    return frames, int(sr), peak


def _encode_vorbis_pcm(pcm_bytes: bytes, rate: int, quality: float) -> bytes:
    cmd = [
        "ffmpeg", "-hide_banner", "-loglevel", "error",
        "-f", "s16le", "-ar", str(rate), "-ac", "1", "-i", "pipe:0",
        "-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact",
        "-c:a", "libvorbis", "-q:a", f"{quality:g}",
        "-f", "ogg", "pipe:1",
    ]
    res = subprocess.run(cmd, input=pcm_bytes, capture_output=True)
    if res.returncode != 0:
        err = res.stderr.decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"ffmpeg libvorbis failed (code {res.returncode}): {err}")
    return res.stdout


def _encode_sample_cached(sample: Sample, quality: float, cache_dir: Path) -> dict:
    """Normalise, encode (with content-hash cache), and inspect one Sample."""
    data = np.asarray(sample.data, dtype=np.float64)
    if data.ndim != 1:
        raise ValueError(f"Sample '{sample.name}' data must be 1-D mono, got shape {data.shape}")
    n_frames = len(data)
    if n_frames == 0:
        raise ValueError(f"Sample '{sample.name}' is empty")
    if sample.rate not in VALID_RATES:
        raise ValueError(f"Sample '{sample.name}' rate {sample.rate} not in {VALID_RATES}")
    if not np.all(np.isfinite(data)):
        raise ValueError(f"Sample '{sample.name}' contains NaN or Inf")

    orig_peak = float(np.max(np.abs(data)))
    if orig_peak > 0.0:
        norm = data / orig_peak
    else:
        norm = np.zeros_like(data)

    pcm = np.clip(np.round(norm * 32767.0), -32768, 32767).astype("<i2")
    pcm_bytes = pcm.tobytes()

    h = hashlib.sha256()
    h.update(f"sf3ogg-v1|sr={sample.rate}|q={quality:.4f}|n={n_frames}|".encode("ascii"))
    h.update(pcm_bytes)
    key = h.hexdigest()

    ogg_path = cache_dir / f"{key}.ogg"
    meta_path = cache_dir / f"{key}.json"

    if ogg_path.exists() and meta_path.exists():
        try:
            ogg = ogg_path.read_bytes()
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            if meta.get("frames") == n_frames and meta.get("sr") == sample.rate:
                return {
                    "ogg": ogg,
                    "frames": n_frames,
                    "pcm_bytes": len(pcm_bytes),
                    "orig_peak": orig_peak,
                    "decoded_peak": float(meta["peak"]),
                }
        except Exception:
            pass  # fall through and re-encode

    ogg = _encode_vorbis_pcm(pcm_bytes, sample.rate, quality)
    frames, sr, dec_peak = _inspect_ogg(ogg)
    if frames != n_frames:
        raise RuntimeError(
            f"Ogg frame count mismatch for '{sample.name}': encoded {frames} vs source {n_frames}"
        )
    if sr != sample.rate:
        raise RuntimeError(f"Ogg sample rate mismatch for '{sample.name}': {sr} vs {sample.rate}")

    # Atomic cache write safe across concurrent processes & threads
    cache_dir.mkdir(parents=True, exist_ok=True)
    suffix = f".{os.getpid()}.{threading.get_ident()}.tmp"
    meta_bytes = json.dumps({"frames": frames, "sr": sr, "peak": dec_peak}).encode("utf-8")
    for target, payload in ((ogg_path, ogg), (meta_path, meta_bytes)):
        tmp = cache_dir / f"{target.name}{suffix}"
        try:
            tmp.write_bytes(payload)
            os.replace(tmp, target)
        except OSError:
            try:
                if tmp.exists():
                    tmp.unlink()
            except OSError:
                pass

    return {
        "ogg": ogg,
        "frames": frames,
        "pcm_bytes": len(pcm_bytes),
        "orig_peak": orig_peak,
        "decoded_peak": dec_peak,
    }


# ── SF3 Writer ───────────────────────────────────────────────────────────────

def _q(sample: Sample, patch: Patch) -> float:
    return patch.quality if sample.quality is None else sample.quality


def _common(per_zone: list[list[bytes]]) -> list[bytes]:
    """Records every zone shares: written once in a global zone (SF2 7.3). Order is kept."""
    shared = set(per_zone[0]).intersection(*map(set, per_zone[1:])) if len(per_zone) > 1 else set()
    keep_local = {GEN_KEY_RANGE, GEN_VEL_RANGE, GEN_SAMPLE_ID, GEN_SAMPLE_MODES}
    return [r for r in per_zone[0] if r in shared and struct.unpack_from("<H", r)[0] not in keep_local]


def merge_streams(patch: Patch, gap_s: float = 0.012) -> Patch:
    """One Ogg stream instead of one per sample. Every stream carries ~4 KB of codebooks, which was up to a quarter of a pack.

    Samples of the same rate and quality are peak-normalised, joined with short gaps and played through start, end and loop
    offsets. Root key and fine tuning move from the sample header to the zones. The sound does not change.
    """
    order: list[Sample] = []
    seen: set[int] = set()
    for z in patch.zones:
        if id(z.sample) not in seen:
            seen.add(id(z.sample))
            order.append(z.sample)
    groups: dict[tuple, list[Sample]] = {}
    for s in order:
        groups.setdefault((int(s.rate), _q(s, patch)), []).append(s)
    place: dict[int, tuple] = {}
    for n, ((rate, q), members) in enumerate(groups.items()):
        gap, parts, pos = np.zeros(int(gap_s * rate)), [], 0
        for s in members:
            peak = float(np.abs(s.data).max()) or 1.0
            place[id(s)] = (n, pos, 20.0 * math.log10(peak / 0.97))
            parts += [np.asarray(s.data, dtype=np.float64) / peak * 0.97, gap]
            pos += len(s.data) + len(gap)
        data = np.concatenate(parts)
        groups[(rate, q)] = Sample(f"stream{n}", data, rate, 60, loop=(8, len(data) - 8), quality=q)
    streams = list(groups.values())
    zones = []
    for z in patch.zones:
        s = z.sample
        n, at, g = place[id(s)]
        loop = z.loop or s.loop
        zones.append(dataclasses.replace(
            z, sample=streams[n], start=at + int(z.start), end=at + (len(s.data) if z.end is None else int(z.end)),
            gain_db=z.gain_db + g, tune_cents=z.tune_cents + round(s.cents), root=s.root if z.root is None else z.root,
            loop=(at + int(loop[0]), at + int(loop[1])) if loop is not None and not z.one_shot else None))
    return dataclasses.replace(patch, zones=zones, merge=False)


def write_sf3(patch: Patch, path: str | os.PathLike) -> dict:
    """Encode a Patch to a self-contained SF3.1 file and return build stats."""
    if patch.merge and patch.zones:
        joined = merge_streams(patch)
        stats = write_sf3(joined, path)
        return {**stats, "streams": stats["samples"], "samples": len({id(z.sample) for z in patch.zones})}
    if not patch.zones:
        raise ValueError(f"Patch '{patch.name}' has no zones")
    if not (0 <= patch.bank <= 128) or not (0 <= patch.program <= 127):
        raise ValueError(f"Invalid bank:program {patch.bank}:{patch.program}")

    # Deduplicate samples in deterministic first-seen order
    sample_order: list[Sample] = []
    sample_id_map: dict[int, int] = {}
    seen_names: dict[str, int] = {}
    for z in patch.zones:
        s = z.sample
        sid = id(s)
        if sid not in sample_id_map:
            if not s.name or len(s.name) > 20:
                raise ValueError(f"Sample name '{s.name}' must be 1..20 ASCII characters")
            try:
                s.name.encode("ascii")
            except UnicodeEncodeError as exc:
                raise ValueError(f"Sample name '{s.name}' must be ASCII") from exc
            if s.name in seen_names:
                raise ValueError(f"Duplicate sample name '{s.name}' in patch '{patch.name}'")
            idx = len(sample_order)
            sample_id_map[sid] = idx
            seen_names[s.name] = idx
            sample_order.append(s)

    # Encode all samples in a thread pool
    max_workers = min(len(sample_order), max(1, min(8, os.cpu_count() or 4)))
    if max_workers == 1:
        encoded = [_encode_sample_cached(sample_order[0], _q(sample_order[0], patch), CACHE_DIR)]
    else:
        with ThreadPoolExecutor(max_workers=max_workers) as pool:
            encoded = list(
                pool.map(lambda s: _encode_sample_cached(s, _q(s, patch), CACHE_DIR), sample_order)
            )

    # Compute per-zone attenuation (in actual dB before EMU 0.4 factor).
    # FluidSynth loads each Ogg via libsndfile with SFC_SET_SCALE_FLOAT_INT_READ:
    # decoded waveform is scaled by (32767 / 32768) / decoded_peak.
    # Because we normalised `data` by `orig_peak` before encoding, the net gain
    # FluidSynth applies to `sample.data` is:
    #   accidental_gain = (32767 / 32768) / (orig_peak * decoded_peak)
    # To reproduce `sample.data` at `zone.gain_db + patch.gain_db`:
    #   atten_db = 20 * log10(accidental_gain) - zone.gain_db - patch.gain_db
    zone_atten_db: list[float] = []
    zone_is_silent: list[bool] = []
    for z in patch.zones:
        enc = encoded[sample_id_map[id(z.sample)]]
        if enc["orig_peak"] <= 0.0 or enc["decoded_peak"] <= 0.0:
            zone_atten_db.append(144.0)
            zone_is_silent.append(True)
        else:
            accidental_gain = (32767.0 / 32768.0) / (enc["orig_peak"] * enc["decoded_peak"])
            atten_db = 20.0 * math.log10(accidental_gain) - float(z.gain_db) - float(patch.gain_db)
            zone_atten_db.append(atten_db)
            zone_is_silent.append(False)

    non_silent = [a for a, s in zip(zone_atten_db, zone_is_silent) if not s]
    min_atten_db = min(non_silent) if non_silent else 0.0
    if min_atten_db < 0.0:
        shift_db = -min_atten_db
        zone_atten_db = [a + shift_db for a in zone_atten_db]
        if shift_db > 0.05:
            warnings.warn(
                f"Patch '{patch.name}' ({patch.bank}:{patch.program}): "
                f"attenuation needed to go below 0 ({min_atten_db:.2f} dB); "
                f"shifted entire patch down by {shift_db:.2f} dB.",
                UserWarning,
                stacklevel=2,
            )

    # Build shdr + smpl payload
    ogg_chunks: list[bytes] = []
    shdr_recs: list[bytes] = []
    byte_pos = 0
    total_pcm_bytes = 0
    for s, enc in zip(sample_order, encoded):
        ogg = enc["ogg"]
        frames = enc["frames"]
        total_pcm_bytes += enc["pcm_bytes"]
        if s.loop is not None:
            loop_start, loop_end = int(s.loop[0]), int(s.loop[1])
            if not (0 <= loop_start < loop_end <= frames):
                raise ValueError(
                    f"Sample '{s.name}' loop ({loop_start}, {loop_end}) out of range [0, {frames}]"
                )
        else:
            loop_start, loop_end = 0, 0

        root = int(s.root)
        if not (0 <= root <= 127):
            raise ValueError(f"Sample '{s.name}' root {root} outside 0..127")
        cents = max(-50, min(50, int(round(s.cents))))

        shdr_recs.append(
            struct.pack(
                "<20sIIIIIBbHH",
                _ascii20(s.name),
                byte_pos,
                byte_pos + len(ogg),
                loop_start,
                loop_end,
                int(s.rate),
                root,
                cents,
                0,  # wSampleLink = 0 (no stereo links)
                SAMPLE_TYPE_MONO | SAMPLE_TYPE_OGG,
            )
        )
        ogg_chunks.append(ogg)
        byte_pos += len(ogg)

    # Terminal EOS sample header
    shdr_recs.append(struct.pack("<20sIIIIIBbHH", _ascii20("EOS"), 0, 0, 0, 0, 0, 0, 0, 0, 0))

    # Build single instrument with one zone per Zone
    ibag_pairs: list[tuple[int, int]] = []
    igen_recs: list[bytes] = []
    imod_recs: list[bytes] = []

    zone_gens: list[list[bytes]] = []
    zone_mods: list[list[bytes]] = []
    for z, atten_db in zip(patch.zones, zone_atten_db):
        s_idx = sample_id_map[id(z.sample)]
        igen_recs, imod_recs = [], []
        zone_gens.append(igen_recs)
        zone_mods.append(imod_recs)

        # SF2 generator order: keyRange first, velRange second, ..., sampleID last
        if z.key != (0, 127):
            igen_recs.append(_gen_rec_u16(GEN_KEY_RANGE, _range_u16(z.key[0], z.key[1])))
        if z.vel != (0, 127):
            igen_recs.append(_gen_rec_u16(GEN_VEL_RANGE, _range_u16(z.vel[0], z.vel[1])))

        # Filter & velocity-to-filter modulator
        # Note: in FluidSynth 2.4.x, default vel->filter modulator (SF2.01: src1=0x0102,
        # src2=0x0D02, amt=-2400; SF2.04: src1=0x0102, src2=0x0000, amt=-2400) may be active.
        # We explicitly override the velocity->filter modulator when vel_to_cutoff_cents != 0,
        # and also emit a 0-amount override if cutoff_hz is set with vel_to_cutoff_cents == 0
        # so velocity does not unexpectedly close an explicit static filter.
        if z.cutoff_hz is not None:
            igen_recs.append(_gen_rec(GEN_INITIAL_FILTER_FC, _hz_to_cents(z.cutoff_hz)))
        elif z.vel_to_cutoff_cents != 0.0:
            igen_recs.append(_gen_rec(GEN_INITIAL_FILTER_FC, 13500))

        if z.q_db != 0.0:
            q_cb = max(0, min(960, int(round(z.q_db * 10.0))))
            igen_recs.append(_gen_rec(GEN_INITIAL_FILTER_Q, q_cb))

        # Explicit velocity-to-cutoff modulator.
        # In FluidSynth 2.4.x (SF2.04), the default vel->filter modulator has
        # src1=0x0102 (vel neg linear), src2=0x0D02 (vel switch, SF2.01) / 0x0000.
        # Emitting src1=0x0102, src2=0x0000 sets our exact amount; we also zero
        # the SF2.01 src2=0x0D02 default modulator so only our exact amount applies.
        vel_mod_cents = int(round(z.vel_to_cutoff_cents))
        if vel_mod_cents != 0 or z.cutoff_hz is not None:
            # Zero out SF2.01 default modulator (if active in synth)
            imod_recs.append(
                _mod_rec(MOD_SRC_VEL_NEG_LINEAR, GEN_INITIAL_FILTER_FC, 0, MOD_SRC_VEL_SWITCH, MOD_TRANS_LINEAR)
            )
            # Set exact SF2.04 linear velocity->filter amount (also replaces SF2.04 default)
            amt = max(-12000, min(12000, vel_mod_cents))
            imod_recs.append(
                _mod_rec(MOD_SRC_VEL_NEG_LINEAR, GEN_INITIAL_FILTER_FC, amt, MOD_SRC_NONE, MOD_TRANS_LINEAR)
            )

        # Part of a shared stream
        frames = encoded[s_idx]["frames"]
        stop = frames if z.end is None else int(z.end)
        if not (0 <= z.start < stop <= frames):
            raise ValueError(f"Zone of '{z.sample.name}': cut [{z.start}, {stop}) outside [0, {frames}]")
        for offset, fine, coarse in ((int(z.start), GEN_START_OFFSET, GEN_START_COARSE),
                                     (stop - frames, GEN_END_OFFSET, GEN_END_COARSE)):
            if offset:
                hi, lo = divmod(abs(offset), 32768)
                sign = 1 if offset > 0 else -1
                if lo:
                    igen_recs.append(_gen_rec(fine, sign * lo))
                if hi:
                    igen_recs.append(_gen_rec(coarse, sign * hi))
        if z.loop is not None and not z.one_shot:
            base = z.sample.loop or (0, 0)
            if not (z.start <= z.loop[0] < z.loop[1] <= stop):
                raise ValueError(f"Zone of '{z.sample.name}': loop {z.loop} outside its cut [{z.start}, {stop})")
            for offset, fine, coarse in ((int(z.loop[0]) - base[0], GEN_START_LOOP_OFFSET, GEN_START_LOOP_COARSE),
                                         (int(z.loop[1]) - base[1], GEN_END_LOOP_OFFSET, GEN_END_LOOP_COARSE)):
                hi, lo = divmod(abs(offset), 32768)
                sign = 1 if offset > 0 else -1
                if lo:
                    igen_recs.append(_gen_rec(fine, sign * lo))
                if hi:
                    igen_recs.append(_gen_rec(coarse, sign * hi))

        if z.vel_att_cb is not None:
            imod_recs.append(_mod_rec(MOD_SRC_VEL_CONCAVE, GEN_INITIAL_ATTENUATION,
                                      max(0, min(1440, int(round(z.vel_att_cb))))))

        if z.glide_cents:
            if z.fenv_cents:
                raise ValueError(f"Zone of '{z.sample.name}': a glide and a filter envelope share one envelope")
            igen_recs.append(_gen_rec(GEN_MOD_ENV_TO_PITCH, int(round(-z.glide_cents))))
            igen_recs.append(_gen_rec(GEN_ATTACK_MOD_ENV, _sec_to_tc(z.glide_time)))
            igen_recs.append(_gen_rec(GEN_SUSTAIN_MOD_ENV, 0))
            igen_recs.append(_gen_rec(GEN_RELEASE_MOD_ENV, _sec_to_tc(20.0)))     # stay on the pitch while the note dies
        if z.fenv_cents:
            igen_recs.append(_gen_rec(GEN_MOD_ENV_TO_FILTER, max(-12000, min(12000, int(round(z.fenv_cents))))))
            igen_recs.append(_gen_rec(GEN_ATTACK_MOD_ENV, _sec_to_tc(z.fenv_attack)))
            if z.fenv_hold > 0.0:
                igen_recs.append(_gen_rec(GEN_HOLD_MOD_ENV, _sec_to_tc(z.fenv_hold, hi=5000)))
            if z.fenv_decay > 0.0:
                igen_recs.append(_gen_rec(GEN_DECAY_MOD_ENV, _sec_to_tc(z.fenv_decay)))
            igen_recs.append(_gen_rec(GEN_SUSTAIN_MOD_ENV, max(0, min(1000, int(round((1.0 - z.fenv_sustain) * 1000))))))
            igen_recs.append(_gen_rec(GEN_RELEASE_MOD_ENV, _sec_to_tc(max(z.release, 0.05))))

        # Effects sends
        if z.reverb > 0.0:
            igen_recs.append(_gen_rec(GEN_REVERB_SEND, max(0, min(1000, int(round(z.reverb * 1000.0))))))
        if z.chorus > 0.0:
            igen_recs.append(_gen_rec(GEN_CHORUS_SEND, max(0, min(1000, int(round(z.chorus * 1000.0))))))

        # Pan (-1..1 -> -500..500)
        if z.pan != 0.0:
            igen_recs.append(_gen_rec(GEN_PAN, max(-500, min(500, int(round(z.pan * 500.0))))))

        # Vibrato LFO
        if z.vib_cents != 0.0 and z.vib_hz > 0.0:
            if z.vib_delay > 0.0:
                igen_recs.append(_gen_rec(GEN_DELAY_VIB_LFO, _sec_to_tc(z.vib_delay, lo=-12000, hi=5000)))
            igen_recs.append(_gen_rec(GEN_FREQ_VIB_LFO, _hz_to_cents(z.vib_hz, lo=-16000, hi=4500)))
            igen_recs.append(_gen_rec(GEN_VIB_LFO_TO_PITCH, max(-12000, min(12000, int(round(z.vib_cents))))))

        # Volume envelope (DAHDSR)
        if z.delay > 0.0:
            igen_recs.append(_gen_rec(GEN_DELAY_VOL_ENV, _sec_to_tc(z.delay, hi=5000)))
        igen_recs.append(_gen_rec(GEN_ATTACK_VOL_ENV, _sec_to_tc(z.attack, lo=-12000, hi=8000)))
        if z.hold > 0.0:
            igen_recs.append(_gen_rec(GEN_HOLD_VOL_ENV, _sec_to_tc(z.hold, lo=-12000, hi=5000)))
        if z.decay > 0.0:
            igen_recs.append(_gen_rec(GEN_DECAY_VOL_ENV, _sec_to_tc(z.decay, lo=-12000, hi=8000)))
        if z.sustain_db < 0.0:
            sus_cb = max(0, min(1440, int(round(-z.sustain_db * 10.0))))
            igen_recs.append(_gen_rec(GEN_SUSTAIN_VOL_ENV, sus_cb))
        elif z.sustain_db > 0.0:
            raise ValueError(f"Zone sustain_db must be <= 0, got {z.sustain_db}")

        if z.one_shot:
            # Unlooped one-shot: long release ignores note-off while sample stops at end
            rel_tc = _sec_to_tc(max(z.release, 100.0), lo=-12000, hi=8000)
        else:
            rel_tc = _sec_to_tc(z.release, lo=-12000, hi=8000)
        igen_recs.append(_gen_rec(GEN_RELEASE_VOL_ENV, rel_tc))

        if z.key_decay != 0.0:
            igen_recs.append(
                _gen_rec(GEN_KEYNUM_TO_VOL_ENV_DECAY, max(-1200, min(1200, int(round(z.key_decay)))))
            )

        # Attenuation (compensated for FluidSynth's 0.4 import factor)
        stored_atten = int(round((atten_db * 10.0) / EMU_ATTENUATION_FACTOR))
        if stored_atten > MAX_STORED_ATTEN_CB:
            warnings.warn(
                f"Zone for '{z.sample.name}' attenuation {atten_db:.1f} dB exceeds SF2 max "
                f"({MAX_STORED_ATTEN_CB * EMU_ATTENUATION_FACTOR / 10.0:.1f} dB effective); clamping.",
                UserWarning,
                stacklevel=2,
            )
            stored_atten = MAX_STORED_ATTEN_CB
        stored_atten = max(0, stored_atten)
        if stored_atten > 0:
            igen_recs.append(_gen_rec(GEN_INITIAL_ATTENUATION, stored_atten))

        # Tuning
        if z.tune_cents + z.glide_cents != 0.0:
            total_c = int(round(z.tune_cents + z.glide_cents))
            coarse = int(math.trunc(total_c / 100.0))
            fine = total_c - coarse * 100
            if coarse != 0:
                igen_recs.append(_gen_rec(GEN_COARSE_TUNE, max(-120, min(120, coarse))))
            if fine != 0:
                igen_recs.append(_gen_rec(GEN_FINE_TUNE, max(-99, min(99, fine))))

        # Loop mode
        looped = z.loop is not None or (z.sample.loop is not None and z.root is None and z.end is None)
        if looped and not z.one_shot:
            igen_recs.append(_gen_rec(GEN_SAMPLE_MODES, 1))  # continuous loop; no loop is the default
        if z.root is not None and z.root != z.sample.root:
            igen_recs.append(_gen_rec(GEN_OVERRIDING_ROOT_KEY, int(z.root)))

        # Scale tuning & exclusive class
        if z.scale_tuning != 100:
            igen_recs.append(_gen_rec(GEN_SCALE_TUNING, max(0, min(1200, int(z.scale_tuning)))))
        if z.excl > 0:
            igen_recs.append(_gen_rec(GEN_EXCLUSIVE_CLASS, max(1, min(127, int(z.excl)))))

        # sampleID MUST be last generator in zone
        igen_recs.append(_gen_rec_u16(GEN_SAMPLE_ID, s_idx))

    # Global zone first (everything the zones share), then one bag per zone
    igen_recs, imod_recs = [], []
    shared_gens = _common(zone_gens)
    shared_mods = [m for m in zone_mods[0] if all(m in ms for ms in zone_mods)] if len(zone_mods) > 1 else []
    if shared_gens or shared_mods:
        ibag_pairs.append((0, 0))
        igen_recs += shared_gens
        imod_recs += shared_mods
    drop_g, drop_m = set(shared_gens), set(shared_mods)
    for gens, mods in zip(zone_gens, zone_mods):
        ibag_pairs.append((len(igen_recs), len(imod_recs)))
        igen_recs += [g for g in gens if g not in drop_g]
        imod_recs += [m for m in mods if m not in drop_m]

    # Terminal records for inst / ibag / imod / igen
    inst_recs = [
        struct.pack("<20sH", _ascii20(patch.name), 0),
        struct.pack("<20sH", _ascii20("EOI"), len(ibag_pairs)),
    ]
    ibag_pairs.append((len(igen_recs), len(imod_recs)))
    if len(igen_recs) > 65000 or len(ibag_pairs) > 65000:
        raise ValueError(f"Patch '{patch.name}': {len(patch.zones)} zones need {len(igen_recs)} generators, SF2 allows 65535")
    igen_recs.append(b"\x00" * 4)
    imod_recs.append(b"\x00" * 10)

    # Preset header -> single preset zone pointing to instrument 0
    phdr_recs = [
        struct.pack("<20sHHHIII", _ascii20(patch.name), int(patch.program), int(patch.bank), 0, 0, 0, 0),
        struct.pack("<20sHHHIII", _ascii20("EOP"), 0, 0, 1, 0, 0, 0),
    ]
    pbag_pairs = [(0, 0), (1, 0)]
    pgen_recs = [_gen_rec_u16(GEN_INSTRUMENT, 0), b"\x00" * 4]
    pmod_recs = [b"\x00" * 10]

    def _pack_bags(pairs: list[tuple[int, int]]) -> bytes:
        return b"".join(struct.pack("<HH", g, m) for g, m in pairs)

    # INFO chunks (even sizes required by FluidSynth)
    def _info_str(text: str) -> bytes:
        b = text.encode("ascii", errors="replace") + b"\x00"
        if len(b) & 1:
            b += b"\x00"
        return b

    info_chunks = [
        _chunk("ifil", struct.pack("<HH", 3, 1)),  # SF3.1
        _chunk("isng", _info_str("EMU8000")),
        _chunk("INAM", _info_str(f"{patch.name} (Custom SF3)")),
        _chunk("ISFT", _info_str("custom-soundfont-v1")),
    ]

    smpl_payload = b"".join(ogg_chunks)
    body = b"".join([
        b"sfbk",
        _list_chunk("INFO", info_chunks),
        _list_chunk("sdta", [_chunk("smpl", smpl_payload)]),
        _list_chunk("pdta", [
            _chunk("phdr", b"".join(phdr_recs)),
            _chunk("pbag", _pack_bags(pbag_pairs)),
            _chunk("pmod", b"".join(pmod_recs)),
            _chunk("pgen", b"".join(pgen_recs)),
            _chunk("inst", b"".join(inst_recs)),
            _chunk("ibag", _pack_bags(ibag_pairs)),
            _chunk("imod", b"".join(imod_recs)),
            _chunk("igen", b"".join(igen_recs)),
            _chunk("shdr", b"".join(shdr_recs)),
        ]),
    ])
    sf3_bytes = b"RIFF" + struct.pack("<I", len(body)) + body

    out_path = Path(path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = out_path.with_name(f"{out_path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    tmp_path.write_bytes(sf3_bytes)
    os.replace(tmp_path, out_path)

    return {
        "bytes": len(sf3_bytes),
        "samples": len(sample_order),
        "pcm_bytes": total_pcm_bytes,
    }


# ── SF3 Validator ────────────────────────────────────────────────────────────

def _read_chunks(buf: bytes, start: int, end: int, errs: list[str]) -> list[tuple[str, int, int]]:
    out = []
    off = start
    while off < end:
        if off + 8 > end:
            errs.append(f"Truncated chunk header at byte {off}")
            break
        cid = buf[off:off + 4].decode("latin1")
        size = struct.unpack_from("<I", buf, off + 4)[0]
        data_start = off + 8
        if data_start + size > end:
            errs.append(f"Chunk '{cid}' at {off} extends past parent end ({data_start + size} > {end})")
            break
        out.append((cid, data_start, size))
        off = data_start + size + (size & 1)
    return out


def validate_sf3(path: str | os.PathLike) -> list[str]:
    """Parse an SF3 file back and check structure, indices, loops, coverage, and Ogg decode.

    Returns a list of error strings ([] means OK).
    """
    errs: list[str] = []
    p = Path(path)
    if not p.exists():
        return [f"File does not exist: {p}"]
    buf = p.read_bytes()
    if len(buf) < 12:
        return ["File too small to be a RIFF container"]

    if buf[0:4] != b"RIFF":
        errs.append(f"Missing RIFF header (got {buf[0:4]!r})")
    riff_size = struct.unpack_from("<I", buf, 4)[0]
    if riff_size != len(buf) - 8:
        errs.append(f"RIFF size mismatch: header says {riff_size}, actual {len(buf) - 8}")
    if buf[8:12] != b"sfbk":
        errs.append(f"Form type is not 'sfbk' (got {buf[8:12]!r})")
    if errs:
        return errs

    lists: dict[str, dict[str, tuple[int, int]]] = {}
    for cid, dstart, size in _read_chunks(buf, 12, len(buf), errs):
        if cid != "LIST":
            errs.append(f"Unexpected top-level chunk '{cid}'")
            continue
        if size < 4:
            errs.append("Empty LIST chunk")
            continue
        ltype = buf[dstart:dstart + 4].decode("latin1")
        subs: dict[str, tuple[int, int]] = {}
        for scid, sdstart, ssize in _read_chunks(buf, dstart + 4, dstart + size, errs):
            subs[scid] = (sdstart, ssize)
        lists[ltype] = subs

    for req in ("INFO", "sdta", "pdta"):
        if req not in lists:
            errs.append(f"Missing required LIST '{req}'")
    if errs:
        return errs

    # INFO checks (even sub-chunk sizes + SF3.1 version)
    info = lists["INFO"]
    for scid, (sdstart, ssize) in info.items():
        if ssize & 1:
            errs.append(f"INFO sub-chunk '{scid}' has odd size {ssize} (FluidSynth requires even)")
    if "ifil" not in info:
        errs.append("Missing INFO/ifil chunk")
    else:
        sdstart, ssize = info["ifil"]
        if ssize != 4:
            errs.append(f"INFO/ifil size is {ssize}, expected 4")
        else:
            maj, mn = struct.unpack_from("<HH", buf, sdstart)
            if (maj, mn) != (3, 1):
                errs.append(f"INFO/ifil version is {maj}.{mn}, expected 3.1")
    for req_info in ("isng", "INAM"):
        if req_info not in info:
            errs.append(f"Missing INFO/{req_info} chunk")

    # sdta checks
    if "smpl" not in lists["sdta"]:
        errs.append("Missing sdta/smpl chunk")
        return errs
    smpl_off, smpl_size = lists["sdta"]["smpl"]

    # pdta chunk presence & record sizes
    pdta = lists["pdta"]
    recs: dict[str, list[bytes]] = {}
    for name, rsize in REC_SIZES.items():
        if name not in pdta:
            errs.append(f"Missing pdta/{name} chunk")
            continue
        off, size = pdta[name]
        if size % rsize != 0:
            errs.append(f"pdta/{name} size {size} not a multiple of record size {rsize}")
            continue
        n = size // rsize
        if n < 1:
            errs.append(f"pdta/{name} has 0 records (missing terminal record)")
            continue
        recs[name] = [buf[off + i * rsize: off + (i + 1) * rsize] for i in range(n)]
    if errs:
        return errs

    phdr = recs["phdr"]
    pbag = [struct.unpack("<HH", r) for r in recs["pbag"]]
    pmod = recs["pmod"]
    pgen = [struct.unpack("<Hh", r) for r in recs["pgen"]]
    inst = recs["inst"]
    ibag = [struct.unpack("<HH", r) for r in recs["ibag"]]
    imod = recs["imod"]
    igen = [struct.unpack("<Hh", r) for r in recs["igen"]]
    shdr = recs["shdr"]

    def _rec_name(b: bytes) -> str:
        return b[:20].split(b"\x00", 1)[0].decode("latin1")

    # Terminal records
    if _rec_name(phdr[-1]) != "EOP":
        errs.append(f"Last phdr name is '{_rec_name(phdr[-1])}', expected 'EOP'")
    if _rec_name(inst[-1]) != "EOI":
        errs.append(f"Last inst name is '{_rec_name(inst[-1])}', expected 'EOI'")
    if _rec_name(shdr[-1]) != "EOS":
        errs.append(f"Last shdr name is '{_rec_name(shdr[-1])}', expected 'EOS'")

    eop_bag = struct.unpack_from("<H", phdr[-1], 24)[0]
    if eop_bag != len(pbag) - 1:
        errs.append(f"EOP wPresetBagNdx={eop_bag} != len(pbag)-1 ({len(pbag) - 1})")
    eoi_bag = struct.unpack_from("<H", inst[-1], 20)[0]
    if eoi_bag != len(ibag) - 1:
        errs.append(f"EOI wInstBagNdx={eoi_bag} != len(ibag)-1 ({len(ibag) - 1})")
    if pbag[-1] != (len(pgen) - 1, len(pmod) - 1):
        errs.append(f"Terminal pbag {pbag[-1]} != ({len(pgen) - 1}, {len(pmod) - 1})")
    if ibag[-1] != (len(igen) - 1, len(imod) - 1):
        errs.append(f"Terminal ibag {ibag[-1]} != ({len(igen) - 1}, {len(imod) - 1})")

    # Index monotonicity
    def _check_monotonic(vals: list[int], max_val: int, label: str) -> None:
        for i in range(len(vals) - 1):
            if vals[i] > vals[i + 1]:
                errs.append(f"{label} not monotonic at index {i}: {vals[i]} > {vals[i + 1]}")
        if vals and vals[-1] > max_val:
            errs.append(f"{label} out of bounds: {vals[-1]} > {max_val}")

    phdr_bags = [struct.unpack_from("<H", r, 24)[0] for r in phdr]
    inst_bags = [struct.unpack_from("<H", r, 20)[0] for r in inst]
    _check_monotonic(phdr_bags, len(pbag) - 1, "phdr.wPresetBagNdx")
    _check_monotonic([g for g, _ in pbag], len(pgen) - 1, "pbag.wGenNdx")
    _check_monotonic([m for _, m in pbag], len(pmod) - 1, "pbag.wModNdx")
    _check_monotonic(inst_bags, len(ibag) - 1, "inst.wInstBagNdx")
    _check_monotonic([g for g, _ in ibag], len(igen) - 1, "ibag.wGenNdx")
    _check_monotonic([m for _, m in ibag], len(imod) - 1, "ibag.wModNdx")

    if errs:
        return errs

    n_samples = len(shdr) - 1
    n_insts = len(inst) - 1
    n_presets = len(phdr) - 1
    if n_presets < 1:
        errs.append("No presets in phdr")
    if n_insts < 1:
        errs.append("No instruments in inst")
    if n_samples < 1:
        errs.append("No samples in shdr")

    # Decode and verify every Ogg sample in shdr
    sample_info: list[dict] = []
    for si in range(n_samples):
        sname, start, end, lstart, lend, sr, root, cents, link, stype = struct.unpack(
            "<20sIIIIIBbHH", shdr[si]
        )
        name_str = sname.split(b"\x00", 1)[0].decode("latin1")
        if not (stype & SAMPLE_TYPE_OGG):
            errs.append(f"Sample {si} ('{name_str}') missing SF3 Ogg flag 0x10 (type=0x{stype:x})")
        if stype & LINKED_TYPES:
            errs.append(f"Sample {si} ('{name_str}') has stereo link flag 0x{stype:x} (forbidden)")
        if start >= end or end > smpl_size:
            errs.append(f"Sample {si} ('{name_str}') byte range [{start}, {end}) outside smpl ({smpl_size})")
            sample_info.append({"name": name_str, "frames": 0, "lstart": lstart, "lend": lend})
            continue
        ogg_bytes = buf[smpl_off + start: smpl_off + end]
        if ogg_bytes[:4] != b"OggS":
            errs.append(f"Sample {si} ('{name_str}') does not start with 'OggS'")
            sample_info.append({"name": name_str, "frames": 0, "lstart": lstart, "lend": lend})
            continue
        try:
            frames, dec_sr, _peak = _inspect_ogg(ogg_bytes)
            if frames <= 0:
                errs.append(f"Sample {si} ('{name_str}') decoded to 0 frames")
            if dec_sr != sr:
                errs.append(f"Sample {si} ('{name_str}') Ogg rate {dec_sr} != shdr rate {sr}")
        except Exception as exc:
            errs.append(f"Sample {si} ('{name_str}') Ogg decode failed: {exc}")
            frames = 0
        if root > 127:
            errs.append(f"Sample {si} ('{name_str}') root {root} > 127")
        if lstart > 0 or lend > 0:
            if not (0 <= lstart <= lend <= frames):
                errs.append(
                    f"Sample {si} ('{name_str}') loop [{lstart}, {lend}) outside [0, {frames}]"
                )
        sample_info.append({"name": name_str, "frames": frames, "lstart": lstart, "lend": lend})

    # Inspect instrument zones
    inst_zones: list[list[dict]] = []
    for ii in range(n_insts):
        b0 = struct.unpack_from("<H", inst[ii], 20)[0]
        b1 = struct.unpack_from("<H", inst[ii + 1], 20)[0]
        zones_here: list[dict] = []
        for bi in range(b0, b1):
            g0, g1 = ibag[bi][0], ibag[bi + 1][0]
            gens = igen[g0:g1]
            # Ordering checks
            opers = [op for op, _ in gens]
            if GEN_KEY_RANGE in opers and opers.index(GEN_KEY_RANGE) != 0:
                errs.append(f"inst {ii} zone {bi}: keyRange must be first generator")
            if GEN_VEL_RANGE in opers:
                vidx = opers.index(GEN_VEL_RANGE)
                expected = 1 if (opers and opers[0] == GEN_KEY_RANGE) else 0
                if vidx != expected:
                    errs.append(f"inst {ii} zone {bi}: velRange at {vidx}, expected {expected}")

            has_sid = GEN_SAMPLE_ID in opers
            if not has_sid:
                if bi != b0:
                    errs.append(f"inst {ii} zone {bi}: missing sampleID (only zone 0 may be global)")
                continue
            if opers[-1] != GEN_SAMPLE_ID:
                errs.append(f"inst {ii} zone {bi}: sampleID must be the last generator")

            gmap = dict(gens)
            sid = gmap[GEN_SAMPLE_ID] & 0xFFFF
            if sid >= n_samples:
                errs.append(f"inst {ii} zone {bi}: sampleID {sid} out of range (n={n_samples})")
                continue

            kr = gmap.get(GEN_KEY_RANGE, 0 | (127 << 8)) & 0xFFFF
            vr = gmap.get(GEN_VEL_RANGE, 0 | (127 << 8)) & 0xFFFF
            klo, khi = kr & 0xFF, (kr >> 8) & 0xFF
            vlo, vhi = vr & 0xFF, (vr >> 8) & 0xFF
            if klo > khi or khi > 127:
                errs.append(f"inst {ii} zone {bi}: invalid keyRange ({klo}, {khi})")
            if vlo > vhi or vhi > 127:
                errs.append(f"inst {ii} zone {bi}: invalid velRange ({vlo}, {vhi})")

            atten = gmap.get(GEN_INITIAL_ATTENUATION, 0)
            if atten < 0:
                errs.append(f"inst {ii} zone {bi}: negative initialAttenuation {atten}")

            smode = gmap.get(GEN_SAMPLE_MODES, 0)
            if smode in (1, 3):
                si_info = sample_info[sid]
                ls, le, fr = si_info["lstart"], si_info["lend"], si_info["frames"]
                if ls < 8:
                    errs.append(
                        f"inst {ii} zone {bi} sample '{si_info['name']}': loop start {ls} < 8 margin"
                    )
                if le > fr - 8:
                    errs.append(
                        f"inst {ii} zone {bi} sample '{si_info['name']}': loop end {le} > frames-8 ({fr - 8})"
                    )
                if le - ls < 32:
                    errs.append(
                        f"inst {ii} zone {bi} sample '{si_info['name']}': loop length {le - ls} < 32"
                    )

            zones_here.append({"key": (klo, khi), "vel": (vlo, vhi), "sid": sid})
        inst_zones.append(zones_here)

    # Check preset zones & key/velocity coverage gaps
    for pi in range(n_presets):
        pname, prog, bank, b0 = struct.unpack_from("<20sHHH", phdr[pi], 0)
        b1 = struct.unpack_from("<H", phdr[pi + 1], 24)[0]
        pname_str = pname.split(b"\x00", 1)[0].decode("latin1")
        cov_zones: list[tuple[int, int, int, int]] = []
        for bi in range(b0, b1):
            g0, g1 = pbag[bi][0], pbag[bi + 1][0]
            gens = pgen[g0:g1]
            opers = [op for op, _ in gens]
            if GEN_INSTRUMENT not in opers:
                if bi != b0:
                    errs.append(f"preset '{pname_str}' zone {bi}: missing instrument generator")
                continue
            if opers[-1] != GEN_INSTRUMENT:
                errs.append(f"preset '{pname_str}' zone {bi}: instrument generator must be last")
            gmap = dict(gens)
            ii = gmap[GEN_INSTRUMENT] & 0xFFFF
            if ii >= n_insts:
                errs.append(f"preset '{pname_str}' zone {bi}: instrument index {ii} out of range")
                continue
            pkr = gmap.get(GEN_KEY_RANGE, 0 | (127 << 8)) & 0xFFFF
            pvr = gmap.get(GEN_VEL_RANGE, 0 | (127 << 8)) & 0xFFFF
            pklo, pkhi = pkr & 0xFF, (pkr >> 8) & 0xFF
            pvlo, pvhi = pvr & 0xFF, (pvr >> 8) & 0xFF
            for iz in inst_zones[ii]:
                klo = max(pklo, iz["key"][0])
                khi = min(pkhi, iz["key"][1])
                vlo = max(pvlo, iz["vel"][0])
                vhi = min(pvhi, iz["vel"][1])
                if klo <= khi and vlo <= vhi:
                    cov_zones.append((klo, khi, vlo, vhi))

        if not cov_zones:
            errs.append(f"preset '{pname_str}' ({bank}:{prog}) has no active zones")
            continue

        grid = np.zeros((128, 128), dtype=bool)
        for klo, khi, vlo, vhi in cov_zones:
            grid[klo:khi + 1, vlo:vhi + 1] = True

        if bank == 128:
            # Drum kits have sparse keys; verify every defined key covers velocities 1..127
            active_keys = np.where(grid[:, 1:].any(axis=1))[0]
            for k in active_keys:
                missing_v = np.where(~grid[k, 1:])[0] + 1
                if len(missing_v) > 0:
                    errs.append(
                        f"preset '{pname_str}' ({bank}:{prog}) drum key {k} velocity gap: "
                        f"{int(missing_v[0])}..{int(missing_v[-1])} ({len(missing_v)} vels)"
                    )
                    break
        else:
            k_min = min(z[0] for z in cov_zones)
            k_max = max(z[1] for z in cov_zones)
            sub = grid[k_min:k_max + 1, 1:]
            if not sub.all():
                bad_k, bad_v = np.where(~sub)
                k0 = int(bad_k[0]) + k_min
                v0 = int(bad_v[0]) + 1
                errs.append(
                    f"preset '{pname_str}' ({bank}:{prog}) key/vel coverage gap inside "
                    f"[{k_min}..{k_max}]x[1..127]: first gap at key={k0}, vel={v0} "
                    f"({len(bad_k)} uncovered pairs)"
                )

    return errs
