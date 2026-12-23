#!/usr/bin/env python3
"""Build SF3 instrument packs, validate each one, and atomically merge packs/manifest.json.

Usage (from custom-soundfont-v1/):
    python generator/build.py                       # build all discovered instruments
    python generator/build.py --only 0:33,0:34      # build specific presets (or families)
    python generator/build.py --list                # list discovered instruments
"""

from __future__ import annotations

import argparse
import hashlib
from contextlib import contextmanager
import json
import os
from pathlib import Path
import sys
import time
import traceback

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from generator.instruments import Spec, discover_instruments  # noqa: E402
from generator.sf3 import Patch, validate_sf3, write_sf3  # noqa: E402

PACKS_DIR = ROOT / "packs"
MANIFEST_PATH = PACKS_DIR / "manifest.json"
LOCK_PATH = PACKS_DIR / ".manifest.lock"
LIBRARY_BUDGET_KB = 10_240.0  # 10 MB total library budget


def retained_entries():
    """Reviewed recordings are masters. Never silently replace them with legacy synthesis."""
    masters = json.loads((ROOT / "generator" / "masters.json").read_text(encoding="utf-8"))
    for key, entry in masters.items():
        bank, program = _parse_key(key)
        filename = f"{bank:03d}-{program:03d}.sf3"
        path = PACKS_DIR / filename
        if entry["file"] != filename or not path.is_file():
            raise ValueError(f"Missing master {key}: restore {filename} before building")
        data = path.read_bytes()
        if len(data) != entry["bytes"] or hashlib.sha256(data).hexdigest() != entry["sha256"]:
            raise ValueError(f"Changed master {key}: review {filename} before updating masters.json")
        errors = validate_sf3(path)
        if errors:
            raise ValueError(f"Invalid master {key}: {errors}")
    return masters


def _preset_sort_key(key: str) -> tuple[int, int]:
    parts = key.split(":", 1)
    try:
        return (int(parts[0]), int(parts[1]))
    except Exception:
        return (9999, 9999)


@contextmanager
def _file_lock(lock_path: Path, timeout_s: float = 30.0):
    """Cross-platform advisory file lock for concurrent build.py runs."""
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    fd = os.open(str(lock_path), os.O_CREAT | os.O_RDWR)
    locked = False
    deadline = time.monotonic() + timeout_s
    try:
        if os.name == "nt":
            import msvcrt

            # Ensure at least 1 byte exists to lock on Windows
            os.lseek(fd, 0, os.SEEK_SET)
            if os.fstat(fd).st_size == 0:
                os.write(fd, b"0")
            while True:
                try:
                    os.lseek(fd, 0, os.SEEK_SET)
                    msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
                    locked = True
                    break
                except OSError:
                    if time.monotonic() >= deadline:
                        raise TimeoutError(f"Timed out waiting for lock {lock_path}")
                    time.sleep(0.025)
        else:
            import fcntl

            while True:
                try:
                    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    locked = True
                    break
                except OSError:
                    if time.monotonic() >= deadline:
                        raise TimeoutError(f"Timed out waiting for lock {lock_path}")
                    time.sleep(0.025)
        yield
    finally:
        if locked:
            try:
                if os.name == "nt":
                    import msvcrt

                    os.lseek(fd, 0, os.SEEK_SET)
                    msvcrt.locking(fd, msvcrt.LK_UNLCK, 1)
                else:
                    import fcntl

                    fcntl.flock(fd, fcntl.LOCK_UN)
            except OSError:
                pass
        os.close(fd)


def merge_manifest(new_entries: dict[str, dict]) -> dict:
    """Atomically read, merge, and write packs/manifest.json under an exclusive lock."""
    with _file_lock(LOCK_PATH):
        if MANIFEST_PATH.exists():
            try:
                manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
                if not isinstance(manifest, dict) or not isinstance(manifest.get("packs"), dict):
                    manifest = {"version": "custom-soundfont-v1", "source": "custom-soundfont-v1", "packs": {}}
            except Exception:
                manifest = {"version": "custom-soundfont-v1", "source": "custom-soundfont-v1", "packs": {}}
        else:
            manifest = {"version": "custom-soundfont-v1", "source": "custom-soundfont-v1", "packs": {}}

        manifest.setdefault("version", "custom-soundfont-v1")
        manifest.setdefault("source", "custom-soundfont-v1")
        packs = manifest["packs"]
        packs.update(new_entries)
        manifest["packs"] = {k: packs[k] for k in sorted(packs.keys(), key=_preset_sort_key)}

        payload = json.dumps(manifest, indent=2) + "\n"
        tmp = MANIFEST_PATH.with_name(f"manifest.json.{os.getpid()}.tmp")
        tmp.write_text(payload, encoding="utf-8")
        os.replace(tmp, MANIFEST_PATH)
        return manifest


def _parse_key(key: str) -> tuple[int, int]:
    parts = key.split(":")
    if len(parts) != 2:
        raise ValueError(f"Invalid preset key {key!r}, expected 'bank:program'")
    return int(parts[0]), int(parts[1])


def _print_table(rows: list[dict], manifest: dict | None) -> None:
    print()
    hdr = f"{'Preset':<8} {'Name':<22} {'Family':<10} {'Smp':>4} {'Size KB':>9} {'Budget':>8} {'Status':<8} {'Time':>7}"
    print(hdr)
    print("-" * len(hdr))
    run_bytes = 0
    for r in rows:
        kb = r["bytes"] / 1024.0
        run_bytes += r["bytes"]
        bkb = r["budget_kb"]
        if not r["ok"]:
            status = "FAIL"
        elif kb > bkb:
            status = "OVER"
        elif r.get("master"):
            status = "KEPT"
        else:
            status = "OK"
        print(
            f"{r['key']:<8} {r['name'][:22]:<22} {r['family'][:10]:<10} "
            f"{r['samples']:>4d} {kb:>9.1f} {bkb:>8.0f} {status:<8} {r['ms']:>6.0f}ms"
        )
    print("-" * len(hdr))
    print(f"Ready {sum(1 for r in rows if r['ok'])}/{len(rows)} packs: {run_bytes / 1024.0:.1f} KB")
    if manifest and manifest.get("packs"):
        tot_bytes = sum(int(e.get("bytes", 0)) for e in manifest["packs"].values())
        tot_kb = tot_bytes / 1024.0
        pct = 100.0 * tot_kb / LIBRARY_BUDGET_KB
        print(
            f"Manifest total ({len(manifest['packs'])} packs): "
            f"{tot_kb:.1f} KB / {LIBRARY_BUDGET_KB:.0f} KB ({pct:.1f}%)"
        )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build custom-soundfont-v1 SF3 packs.")
    parser.add_argument(
        "--only",
        type=str,
        default=None,
        help="Comma-separated list of bank:program keys (or family module names) to build.",
    )
    parser.add_argument("--list", action="store_true", help="List discovered instruments and exit.")
    args = parser.parse_args(argv)

    registry, import_errors = discover_instruments()
    masters = retained_entries()
    has_errors = bool(import_errors)
    for err in import_errors:
        print(f"[ERROR] {err}", file=sys.stderr)

    if args.list:
        for k in sorted(registry.keys(), key=_preset_sort_key):
            fam, spec = registry[k]
            if k in masters:
                print(f"{k:<8} {masters[k]['name']:<24} family={fam:<12} master: {masters[k]['method']}")
                continue
            print(f"{k:<8} {spec.name:<24} family={fam:<12} budget={spec.budget_kb:.0f}KB  {spec.method}")
        return 1 if has_errors else 0

    if args.only:
        tokens = [t.strip() for t in args.only.split(",") if t.strip()]
        selected: list[str] = []
        for tok in tokens:
            if ":" in tok:
                if tok in registry:
                    if tok not in selected:
                        selected.append(tok)
                else:
                    print(f"[ERROR] Preset {tok!r} not found in generator/instruments/", file=sys.stderr)
                    has_errors = True
            else:
                matches = [k for k, (fam, _) in registry.items() if fam == tok]
                if not matches:
                    print(f"[ERROR] Family {tok!r} not found in generator/instruments/", file=sys.stderr)
                    has_errors = True
                for k in sorted(matches, key=_preset_sort_key):
                    if k not in selected:
                        selected.append(k)
    else:
        selected = sorted(registry.keys(), key=_preset_sort_key)

    if not selected:
        if not has_errors:
            print("No instruments discovered in generator/instruments/.")
        return 1 if has_errors else 0

    PACKS_DIR.mkdir(parents=True, exist_ok=True)
    built_entries: dict[str, dict] = {}
    rows: list[dict] = []

    for key in selected:
        fam, spec = registry[key]
        if key in masters:
            entry = masters[key]
            rows.append({"key": key, "name": entry["name"], "family": fam,
                         "samples": entry["samples"], "bytes": entry["bytes"],
                         "budget_kb": entry["budget_kb"], "ok": True, "ms": 0, "master": True})
            continue
        t0 = time.perf_counter()
        try:
            bank, prog = _parse_key(key)
            patch = spec.build()
            if not isinstance(patch, Patch):
                raise TypeError(f"{key} build() returned {type(patch).__name__}, expected Patch")
            if patch.bank != bank or patch.program != prog:
                raise ValueError(
                    f"Spec key {key} mismatches Patch bank:program {patch.bank}:{patch.program}"
                )
            filename = f"{bank:03d}-{prog:03d}.sf3"
            out_path = PACKS_DIR / filename
            stats = write_sf3(patch, out_path)
            val_errs = validate_sf3(out_path)
            if val_errs:
                raise RuntimeError("Validation failed:\n  - " + "\n  - ".join(val_errs))

            entry = {
                "file": filename,
                "name": spec.name or patch.name,
                "bytes": int(stats["bytes"]),
                "quality": patch.quality,
                "family": fam,
                "method": spec.method,
                "samples": int(stats["samples"]),
                "budget_kb": spec.budget_kb,
                "replaces": list(spec.replaces),
                "added": bool(spec.added),
            }
            if spec.role:
                entry["role"] = spec.role
            built_entries[key] = entry
            ms = (time.perf_counter() - t0) * 1000.0
            rows.append({
                "key": key,
                "name": entry["name"],
                "family": fam,
                "samples": entry["samples"],
                "bytes": entry["bytes"],
                "budget_kb": spec.budget_kb,
                "ok": True,
                "ms": ms,
            })
        except Exception as exc:
            has_errors = True
            ms = (time.perf_counter() - t0) * 1000.0
            print(f"[ERROR] Failed to build {key} ({spec.name}): {exc}", file=sys.stderr)
            traceback.print_exc(file=sys.stderr)
            rows.append({
                "key": key,
                "name": spec.name,
                "family": fam,
                "samples": 0,
                "bytes": 0,
                "budget_kb": spec.budget_kb,
                "ok": False,
                "ms": ms,
            })

    manifest = merge_manifest({**built_entries, **masters})
    _print_table(rows, manifest)
    return 1 if has_errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
