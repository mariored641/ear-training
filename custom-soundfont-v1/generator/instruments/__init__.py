"""Instrument family registry and Spec dataclass.

Each family module under generator/instruments/*.py exposes:
    INSTRUMENTS: dict[str, Spec]
keyed by "bank:program" (e.g. "0:33", "128:0").
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
import importlib
from pathlib import Path
import traceback
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from generator.sf3 import Patch


@dataclass
class Spec:
    build: Callable[[], "Patch"]
    name: str
    role: str = ""
    method: str = ""
    budget_kb: float = 500.0
    replaces: list[str] = field(default_factory=list)
    added: bool = False


def discover_instruments() -> tuple[dict[str, tuple[str, Spec]], list[str]]:
    """Tolerantly import every module in generator/instruments/.

    Returns:
        (registry, errors)
        registry maps "bank:program" -> (family_module_name, Spec).
        errors lists any module import or registration failures.
    """
    pkg_dir = Path(__file__).resolve().parent
    registry: dict[str, tuple[str, Spec]] = {}
    errors: list[str] = []

    for py_file in sorted(pkg_dir.glob("*.py")):
        if py_file.name.startswith("_"):
            continue
        mod_stem = py_file.stem
        mod_name = f"generator.instruments.{mod_stem}"
        try:
            mod = importlib.import_module(mod_name)
        except Exception as exc:
            tb = traceback.format_exc()
            errors.append(f"Failed to import {mod_name}: {exc}\n{tb}")
            continue

        inst_map = getattr(mod, "INSTRUMENTS", None)
        if inst_map is None:
            continue
        if not isinstance(inst_map, dict):
            errors.append(f"{mod_name}.INSTRUMENTS must be a dict, got {type(inst_map).__name__}")
            continue

        for key, spec in inst_map.items():
            if not isinstance(spec, Spec):
                errors.append(f"{mod_name}.INSTRUMENTS[{key!r}] is not a Spec instance")
                continue
            if key in registry:
                prev_fam = registry[key][0]
                errors.append(f"Duplicate preset {key!r} in {mod_stem} (already defined in {prev_fam})")
                continue
            registry[key] = (mod_stem, spec)

    return registry, errors
