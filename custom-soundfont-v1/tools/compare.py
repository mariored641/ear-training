#!/usr/bin/env python3
"""Compare OURS vs REF SoundFont presets (dry renders through tools/render.mjs).

Usage (from custom-soundfont-v1/):
    python tools/compare.py 0:33
    python tools/compare.py 0:33,0:34 --vels 50,90,120
    python tools/compare.py 0:33 --ref 0:34 --ours ref
    python tools/compare.py 128:0 --keys 36,38,42,46,51
    python tools/compare.py 0:33 --json
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
import subprocess
import os
import sys
import tempfile

import numpy as np
from scipy import signal
import soundfile as sf

CSF_ROOT = Path(__file__).resolve().parent.parent
REPO_ROOT = (CSF_ROOT / os.environ.get('CSF_REPO_ROOT', '..')).resolve()
if str(CSF_ROOT) not in sys.path:
    sys.path.insert(0, str(CSF_ROOT))

from generator.dsp import k_weighted_loudness, lin_to_db, measure_f0_cents, midi_to_hz, rms  # noqa: E402

OURS_MANIFEST = CSF_ROOT / "packs" / "manifest.json"
REF_MANIFEST = REPO_ROOT / "public" / "soundfonts" / "packs-v1" / "manifest.json"
USAGE_PATH = CSF_ROOT / "docs" / "usage.json"
RENDER_MJS = CSF_ROOT / "tools" / "render.mjs"

BAND_EDGES = [0.0, 62.5, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 22050.0]
BAND_LABELS = ["<63", "63-125", "125-250", "250-500", "500-1k", "1k-2k", "2k-4k", ">4k"]

GM_DRUM_SHORT = {
    35: "Kick2", 36: "Kick1", 37: "SideStk", 38: "Snare1", 39: "Clap", 40: "Snare2",
    41: "LoFlTom", 42: "ClHat", 43: "HiFlTom", 44: "PedHat", 45: "LoTom", 46: "OpHat",
    47: "LMidTom", 48: "HMidTom", 49: "Crash1", 50: "HiTom", 51: "Ride1", 52: "China",
    53: "RideBel", 54: "Tamb", 55: "Splash", 56: "Cowbell", 57: "Crash2", 59: "Ride2",
    60: "HiBongo", 61: "LoBongo", 62: "MtConga", 63: "OpConga", 64: "LoConga",
    69: "Cabasa", 70: "Maracas", 73: "ShGuiro", 75: "Claves", 80: "MtTri", 81: "OpTri",
    82: "Shaker",
}


def _load_json(path: Path) -> dict | None:
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None


def _has_preset(manifest: dict | None, preset: str, is_ours: bool = False) -> bool:
    if not manifest or not isinstance(manifest.get("packs"), dict):
        return False
    packs = manifest["packs"]
    if preset in packs:
        return True
    if is_ours and preset.startswith("1:"):
        return ("0:" + preset.split(":", 1)[1]) in packs
    return False


def _default_keys(preset: str, usage: dict | None) -> list[int]:
    bank, prog = (int(x) for x in preset.split(":", 1))
    if bank == 128:
        if usage and usage.get("drumKeys"):
            # Pick top 20 standard GM drum keys (35..82) by hit count, sorted by key
            items = [
                (int(k), int(v.get("hits", 0)))
                for k, v in usage["drumKeys"].items()
                if 35 <= int(k) <= 82
            ]
            items.sort(key=lambda kv: -kv[1])
            chosen = sorted(k for k, _ in items[:20])
            if chosen:
                return chosen
        return [36, 37, 38, 40, 42, 44, 46, 45, 47, 48, 49, 51, 53, 54, 57, 62, 63, 64, 70]

    # Melodic presets: pull p5..p95 from docs/usage.json
    u = None
    if usage and usage.get("presets"):
        u = usage["presets"].get(preset) or usage["presets"].get(f"0:{prog}")
    if u and u.get("p5") is not None and u.get("p95") is not None:
        lo = int(u["p5"])
        mid = int(u.get("p50", (lo + int(u["p95"])) // 2))
        hi = int(u["p95"])
        lo = max(21, min(108, lo))
        hi = max(lo, min(108, hi))
        mid = max(lo, min(hi, mid))
        pts = sorted({lo, (lo + mid) // 2, mid, (mid + hi) // 2, hi})
        return pts

    # Fallback by GM program family
    if 32 <= prog <= 39:
        return [28, 33, 38, 43, 48]  # bass
    if 24 <= prog <= 31:
        return [45, 52, 60, 67, 74]  # guitar
    return [43, 52, 60, 69, 79]      # piano / keys / pad


def analyze_render(wav_path: Path, key: int, is_drum: bool, hold_s: float) -> dict:
    """Extract perceptual, spectral, temporal, pitch, loop, and stereo metrics from a dry WAV."""
    audio, sr = sf.read(str(wav_path), dtype="float64", always_2d=True)
    if audio.shape[1] == 1:
        audio = np.repeat(audio, 2, axis=1)
    L, R = audio[:, 0], audio[:, 1]
    mono = 0.5 * (L + R)

    # 1. K-weighted loudness of first 0.5 s
    n_half = min(len(audio), int(round(0.5 * sr)))
    lufs_05 = k_weighted_loudness(audio[:n_half], sr=sr)

    # 2. Peak (dBFS)
    peak_lin = float(np.max(np.abs(audio))) if audio.size else 0.0
    peak_db = float(lin_to_db(peak_lin))

    # 3 & 4. Spectral centroid & 8 octave-band energies (over active first 0.5 s)
    seg_l = L[:n_half]
    seg_r = R[:n_half]
    win = np.hanning(len(seg_l)) if len(seg_l) > 8 else np.ones(len(seg_l))
    nfft = 1 << int(math.ceil(math.log2(max(2048, len(seg_l)))))
    P = 0.5 * (np.abs(np.fft.rfft(seg_l * win, n=nfft)) ** 2 + np.abs(np.fft.rfft(seg_r * win, n=nfft)) ** 2)
    freqs = np.fft.rfftfreq(nfft, 1.0 / sr)
    total_e = float(np.sum(P[1:]))
    if total_e > 1e-20:
        centroid_hz = float(np.sum(freqs[1:] * P[1:]) / total_e)
        bands_db = []
        for i in range(8):
            lo_f, hi_f = BAND_EDGES[i], BAND_EDGES[i + 1]
            mask = (freqs >= lo_f) & (freqs < hi_f) if i < 7 else (freqs >= lo_f)
            if i == 0:
                mask = mask & (freqs > 0.0)
            be = float(np.sum(P[mask]))
            bands_db.append(round(10.0 * math.log10(max(be / total_e, 1e-6)), 1))
    else:
        centroid_hz = 0.0
        bands_db = [-60.0] * 8

    # 5. Time to -20 dB and -40 dB (RMS envelope in 10 ms window, 5 ms hop)
    n_eval = len(audio) if is_drum else min(len(audio), int(round(hold_s * sr)))
    win_n = max(16, int(round(0.010 * sr)))
    hop_n = max(8, int(round(0.005 * sr)))
    power_sum = 0.5 * (L[:n_eval] ** 2 + R[:n_eval] ** 2)
    if len(power_sum) >= win_n:
        cs = np.concatenate(([0.0], np.cumsum(power_sum)))
        starts = np.arange(0, len(power_sum) - win_n + 1, hop_n)
        env_rms = np.sqrt(np.maximum(1e-24, (cs[starts + win_n] - cs[starts]) / win_n))
        env_db = 20.0 * np.log10(env_rms)
        pk_idx = int(np.argmax(env_db))
        pk_env_db = float(env_db[pk_idx])
        pk_t = starts[pk_idx] / sr

        def _time_to_drop(drop_db: float) -> float | None:
            thresh = pk_env_db - drop_db
            after = env_db[pk_idx:]
            # Require 3 consecutive frames below threshold to ignore momentary beating dips
            below = after <= thresh
            if len(below) >= 3:
                run3 = below[:-2] & below[1:-1] & below[2:]
                hits = np.flatnonzero(run3)
            else:
                hits = np.flatnonzero(below)
            if hits.size == 0:
                return None
            return round(float(starts[pk_idx + int(hits[0])] / sr - pk_t), 3)

        t20 = _time_to_drop(20.0)
        t40 = _time_to_drop(40.0)
    else:
        t20 = None
        t40 = None

    # 6. Attack time (ms): time from onset (-40 dB rel peak) to 90% (-1 dB) of initial peak
    atk_n = min(len(audio), int(round(0.5 * sr)))
    atk_pow = 0.5 * (L[:atk_n] ** 2 + R[:atk_n] ** 2)
    w_atk = max(8, int(round(0.002 * sr)))
    if len(atk_pow) >= w_atk and peak_lin > 1e-6:
        cs_a = np.concatenate(([0.0], np.cumsum(atk_pow)))
        sm = np.sqrt(np.maximum(1e-24, (cs_a[w_atk:] - cs_a[:-w_atk]) / w_atk))
        sm_pk = float(np.max(sm))
        if sm_pk > 1e-6:
            i_start = int(np.flatnonzero(sm >= sm_pk * 0.01)[0]) if np.any(sm >= sm_pk * 0.01) else 0
            i_end = int(np.flatnonzero(sm >= sm_pk * 0.90)[0]) if np.any(sm >= sm_pk * 0.90) else 0
            attack_ms = round(max(0.0, (i_end - i_start) * 1000.0 / sr), 1)
        else:
            attack_ms = 0.0
    else:
        attack_ms = 0.0

    # 7. f0 error in cents (melodic only)
    f0_cents = None
    if not is_drum and peak_lin > 1e-5:
        s0 = int(round(0.04 * sr))
        s1 = min(len(mono), int(round(min(0.65, hold_s) * sr)))
        if s1 - s0 > 1024:
            f0_cents = measure_f0_cents(mono[s0:s1], midi_to_hz(key), sr=sr)
            if f0_cents is not None:
                f0_cents = round(f0_cents, 2)

    # 8. Loop artefact score for sustained melodic notes (spike dB in 3rd-diff residual)
    loop_spike_db = None
    if not is_drum and hold_s >= 1.5 and len(mono) >= int(round((hold_s - 0.1) * sr)):
        b0 = int(round(0.55 * sr))
        b1 = int(round((hold_s - 0.10) * sr))
        body = mono[b0:b1]
        if len(body) > 2048 and rms(body) > 1e-5:
            # High-pass via 3rd difference highlights sample discontinuities/clicks
            d3 = np.diff(body, n=3)
            fw = max(16, int(round(0.002 * sr)))  # 2 ms frames
            n_fr = len(d3) // fw
            if n_fr >= 20:
                frames = d3[: n_fr * fw].reshape(n_fr, fw)
                fr_rms = np.sqrt(np.mean(frames * frames, axis=1))
                # A click is a frame that sticks out of BOTH neighbourhoods (80 ms before and
                # after). Natural decay, beating and per-cycle peaks of low notes score ~0.
                w = 40
                best = 0.0
                for i in range(w, n_fr - w):
                    nb = max(float(fr_rms[i - w : i - 2].max()), float(fr_rms[i + 3 : i + w].max()))
                    if nb > 1e-9 and fr_rms[i] > nb:
                        best = max(best, 20.0 * math.log10(fr_rms[i] / nb))
                loop_spike_db = round(best, 1)

    # 9. Stereo width: rms(Side) / (rms(Mid) + rms(Side)) over first 0.5 s
    mid = 0.5 * (L[:n_half] + R[:n_half])
    side = 0.5 * (L[:n_half] - R[:n_half])
    rm, rs = rms(mid), rms(side)
    stereo_width = round(rs / (rm + rs), 3) if (rm + rs) > 1e-12 else 0.0

    return {
        "lufs": round(lufs_05, 2),
        "peak_db": round(peak_db, 2),
        "centroid_hz": round(centroid_hz, 0),
        "bands_db": bands_db,
        "t20_s": t20,
        "t40_s": t40,
        "attack_ms": attack_ms,
        "f0_cents": f0_cents,
        "loop_spike_db": loop_spike_db,
        "stereo_width": stereo_width,
    }


def _fmt_t(v: float | None) -> str:
    if v is None:
        return "sust"
    return f"{v:.2f}"


def _compare_one(
    preset: str,
    ref_preset: str,
    ours_lib: str,
    ref_lib: str,
    keys: list[int],
    vels: list[int],
    has_ref: bool,
    tmp_dir: Path,
) -> dict:
    bank = int(preset.split(":", 1)[0])
    is_drum = bank == 128
    hold_s = 0.5 if is_drum else 2.2
    tail_s = 2.5 if is_drum else 0.6

    batch: list[dict] = []
    paths: dict[tuple[str, int, int], Path] = {}

    libs_to_run = [("ours", ours_lib, preset)]
    if has_ref:
        libs_to_run.append(("ref", ref_lib, ref_preset))

    for tag, lib_spec, pkey in libs_to_run:
        is_sf3_file = lib_spec.endswith(".sf3")
        for k in keys:
            for v in vels:
                out_wav = tmp_dir / f"{tag}_{pkey.replace(':', '_')}_k{k}_v{v}.wav"
                paths[(tag, k, v)] = out_wav
                item = {
                    "preset": pkey,
                    "job": {
                        "dry": True,
                        "tail": tail_s,
                        "events": [{"on": 0.0, "off": hold_s, "pitch": k, "vel": v}],
                    },
                    "out": str(out_wav),
                    "raw": True,
                }
                if is_sf3_file:
                    item["sf3"] = lib_spec
                else:
                    item["lib"] = lib_spec
                batch.append(item)

    batch_path = tmp_dir / f"batch_{preset.replace(':', '_')}.json"
    batch_path.write_text(json.dumps(batch), encoding="utf-8")

    res = subprocess.run(
        ["node", str(RENDER_MJS), "--batch", str(batch_path), "--raw"],
        capture_output=True,
        text=True,
        cwd=str(CSF_ROOT),
    )
    if res.returncode != 0:
        raise RuntimeError(f"render.mjs failed:\n{res.stderr}\n{res.stdout}")

    rows = []
    prev_lufs_ours: dict[int, float] = {}
    prev_lufs_ref: dict[int, float] = {}
    for k in keys:
        for v in vels:
            m_ours = analyze_render(paths[("ours", k, v)], k, is_drum, hold_s)
            step_ours = round(m_ours["lufs"] - prev_lufs_ours[v], 2) if v in prev_lufs_ours else None
            prev_lufs_ours[v] = m_ours["lufs"]
            m_ours["key_step_db"] = step_ours

            m_ref = None
            if has_ref:
                m_ref = analyze_render(paths[("ref", k, v)], k, is_drum, hold_s)
                step_ref = round(m_ref["lufs"] - prev_lufs_ref[v], 2) if v in prev_lufs_ref else None
                prev_lufs_ref[v] = m_ref["lufs"]
                m_ref["key_step_db"] = step_ref

            rows.append({"key": k, "vel": v, "ours": m_ours, "ref": m_ref})

    # Mean octave-band profile across all rendered rows
    ours_bands = [round(float(np.mean([r["ours"]["bands_db"][i] for r in rows])), 1) for i in range(8)]
    ref_bands = (
        [round(float(np.mean([r["ref"]["bands_db"][i] for r in rows])), 1) for i in range(8)]
        if has_ref else None
    )

    # Compute biggest deviations
    deviations: list[tuple[float, str]] = []
    for r in rows:
        k, v, mo, mr = r["key"], r["vel"], r["ours"], r["ref"]
        lbl = f"k{k}" + (f"({GM_DRUM_SHORT[k]})" if is_drum and k in GM_DRUM_SHORT else "") + f" v{v}"
        if mo["f0_cents"] is not None and abs(mo["f0_cents"]) > 2.0:
            deviations.append((abs(mo["f0_cents"]) * 2.0, f"{lbl}: pitch error {mo['f0_cents']:+.1f} cents (limit +-2c)"))
        if mo["loop_spike_db"] is not None and mo["loop_spike_db"] > 4.0:
            deviations.append((mo["loop_spike_db"], f"{lbl}: loop spike {mo['loop_spike_db']:.1f} dB"))
        if not is_drum and mo["key_step_db"] is not None and abs(mo["key_step_db"]) > 3.5:
            deviations.append((abs(mo["key_step_db"]) * 1.5, f"{lbl}: key loudness jump {mo['key_step_db']:+.1f} dB"))
        if mr is not None:
            dl = mo["lufs"] - mr["lufs"]
            if abs(dl) > 1.5:
                deviations.append((abs(dl) * 3.0, f"{lbl}: loudness {dl:+.1f} dB vs REF ({mo['lufs']:.1f} vs {mr['lufs']:.1f})"))
            if mr["centroid_hz"] > 50 and mo["centroid_hz"] > 50:
                ratio = mo["centroid_hz"] / mr["centroid_hz"]
                oct_err = abs(math.log2(max(1e-3, ratio)))
                if oct_err > 0.35:
                    deviations.append((oct_err * 8.0, f"{lbl}: centroid {mo['centroid_hz']:.0f} vs REF {mr['centroid_hz']:.0f} Hz ({ratio:.2f}x)"))
            if mo["t20_s"] is not None and mr["t20_s"] is not None and mr["t20_s"] > 0.05:
                tr = mo["t20_s"] / mr["t20_s"]
                if tr > 1.8 or tr < 0.55:
                    deviations.append((abs(math.log2(tr)) * 5.0, f"{lbl}: T20 {mo['t20_s']:.2f}s vs REF {mr['t20_s']:.2f}s"))

    if ref_bands is not None:
        band_diffs = [ours_bands[i] - ref_bands[i] for i in range(8)]
        worst_i = int(np.argmax(np.abs(band_diffs)))
        if abs(band_diffs[worst_i]) > 3.0:
            deviations.append((
                abs(band_diffs[worst_i]) * 1.2,
                f"Band {BAND_LABELS[worst_i]} Hz: {band_diffs[worst_i]:+.1f} dB vs REF ({ours_bands[worst_i]:.1f} vs {ref_bands[worst_i]:.1f})",
            ))

    deviations.sort(key=lambda x: -x[0])
    top_devs = [msg for _, msg in deviations[:6]]

    return {
        "preset": preset,
        "ref_preset": ref_preset if has_ref else None,
        "ours_lib": ours_lib,
        "ref_lib": ref_lib if has_ref else None,
        "is_drum": is_drum,
        "rows": rows,
        "bands_avg_db": {"labels": BAND_LABELS, "ours": ours_bands, "ref": ref_bands},
        "biggest_deviations": top_devs,
    }


def _print_report(rep: dict) -> None:
    preset = rep["preset"]
    ref_p = rep["ref_preset"]
    is_drum = rep["is_drum"]
    title = f"=== {preset} ({rep['ours_lib']})"
    if ref_p:
        title += f" vs REF {ref_p}"
    else:
        title += " [OURS only — not in REF]"
    title += " ==="
    print(title)

    if ref_p:
        hdr = (
            f"{'Key':<9} {'Vel':>3} | {'LUFS':>6} {'dB':>5} | {'Peak':>5} | "
            f"{'Cent':>5} {'d%':>5} | {'Atk':>5} | {'T20':>4} {'T40':>4} | "
            f"{'f0c':>5} | {'Step':>5} | {'Loop':>4} | {'Wid':>4}"
        )
    else:
        hdr = (
            f"{'Key':<9} {'Vel':>3} | {'LUFS':>6} | {'Peak':>5} | "
            f"{'Cent':>5} | {'Atk':>5} | {'T20':>4} {'T40':>4} | "
            f"{'f0c':>5} | {'Step':>5} | {'Loop':>4} | {'Wid':>4}"
        )
    print(hdr)
    print("-" * len(hdr))

    for r in rep["rows"]:
        k, v, mo, mr = r["key"], r["vel"], r["ours"], r["ref"]
        klabel = f"{k:3d} {GM_DRUM_SHORT.get(k, '')[:5]:<5}" if is_drum else f"{k:3d}      "
        f0_s = f"{mo['f0_cents']:+5.1f}" if mo["f0_cents"] is not None else "    -"
        st_s = f"{mo['key_step_db']:+5.1f}" if mo["key_step_db"] is not None else "    -"
        lp_s = f"{mo['loop_spike_db']:4.1f}" if mo["loop_spike_db"] is not None else "   -"
        atk_s = f"{mo['attack_ms']:4.0f}m"
        if mr is not None:
            dl = mo["lufs"] - mr["lufs"]
            dc = ((mo["centroid_hz"] / mr["centroid_hz"]) - 1.0) * 100.0 if mr["centroid_hz"] > 1 else 0.0
            print(
                f"{klabel} {v:3d} | {mo['lufs']:6.1f} {dl:+5.1f} | {mo['peak_db']:5.1f} | "
                f"{mo['centroid_hz']:5.0f} {dc:+4.0f}% | {atk_s:>5} | {_fmt_t(mo['t20_s']):>4} {_fmt_t(mo['t40_s']):>4} | "
                f"{f0_s} | {st_s} | {lp_s} | {mo['stereo_width']:4.2f}"
            )
        else:
            print(
                f"{klabel} {v:3d} | {mo['lufs']:6.1f} | {mo['peak_db']:5.1f} | "
                f"{mo['centroid_hz']:5.0f} | {atk_s:>5} | {_fmt_t(mo['t20_s']):>4} {_fmt_t(mo['t40_s']):>4} | "
                f"{f0_s} | {st_s} | {lp_s} | {mo['stereo_width']:4.2f}"
            )

    # 8-octave-band energy balance
    b = rep["bands_avg_db"]
    print("\n8-Octave Band Energy (dB rel total):")
    print("  Band  " + " ".join(f"{lb:>7}" for lb in b["labels"]))
    print("  OURS  " + " ".join(f"{x:7.1f}" for x in b["ours"]))
    if b["ref"] is not None:
        print("  REF   " + " ".join(f"{x:7.1f}" for x in b["ref"]))
        print("  DIFF  " + " ".join(f"{o - r:+7.1f}" for o, r in zip(b["ours"], b["ref"])))

    # Biggest deviations
    print("\nBiggest deviations:")
    if rep["biggest_deviations"]:
        for d in rep["biggest_deviations"]:
            print(f"  - {d}")
    else:
        print("  - None (within target tolerances)")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Compare OURS vs REF SoundFont presets.")
    parser.add_argument("presets", help="Comma-separated bank:program preset(s), e.g. 0:33 or 0:33,0:34")
    parser.add_argument("--ref", default=None, help="Compare against a different REF preset (e.g. 0:34)")
    parser.add_argument("--ours", default="ours", help="Source for left side: ours (default), ref, dir, or .sf3 path")
    parser.add_argument("--keys", default=None, help="Comma-separated MIDI keys to test")
    parser.add_argument("--vels", default=None, help="Comma-separated velocities (default 50,90,120; 90 for drums)")
    parser.add_argument("--json", action="store_true", dest="as_json", help="Emit full JSON metrics")
    args = parser.parse_args(argv)

    preset_list = [p.strip() for p in args.presets.split(",") if p.strip()]
    usage = _load_json(USAGE_PATH)
    ref_manifest = _load_json(REF_MANIFEST)

    reports = []
    with tempfile.TemporaryDirectory(prefix="csf_cmp_") as td:
        tmp_dir = Path(td)
        for preset in preset_list:
            bank = int(preset.split(":", 1)[0])
            is_drum = bank == 128
            keys = [int(k) for k in args.keys.split(",") if k.strip()] if args.keys else _default_keys(preset, usage)
            if args.vels:
                vels = [int(v) for v in args.vels.split(",") if v.strip()]
            else:
                vels = [90] if is_drum else [50, 90, 120]

            ref_preset = args.ref if args.ref else preset
            has_ref = _has_preset(ref_manifest, ref_preset, is_ours=False)
            rep = _compare_one(
                preset=preset,
                ref_preset=ref_preset,
                ours_lib=args.ours,
                ref_lib="ref",
                keys=keys,
                vels=vels,
                has_ref=has_ref,
                tmp_dir=tmp_dir,
            )
            reports.append(rep)

    if args.as_json:
        print(json.dumps(reports[0] if len(reports) == 1 else reports, indent=2))
    else:
        for i, rep in enumerate(reports):
            if i > 0:
                print()
            _print_report(rep)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
