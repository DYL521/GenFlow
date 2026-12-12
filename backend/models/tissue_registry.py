"""Declarative community tissue-preset registry loader (v1.2.0).

Each preset lives as a standalone JSON file under
`backend/config/tissue_presets/<preset_id>.json` so researchers and community
contributors can add new tissues via a single JSON PR without editing Python code.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Dict

PRESETS_DIR = Path(__file__).resolve().parent.parent / "config" / "tissue_presets"


def _validate_preset(data: dict, src: Path) -> dict:
    required = ("id", "label", "markers", "subtype_steps", "deg_cell_types")
    missing = [k for k in required if k not in data]
    if missing:
        raise ValueError(f"Tissue preset {src.name} missing required fields: {missing}")
    if not isinstance(data["markers"], dict) or len(data["markers"]) == 0:
        raise ValueError(f"Tissue preset {src.name} must define a non-empty 'markers' mapping")
    for ct, genes in data["markers"].items():
        if not isinstance(genes, list) or not all(isinstance(g, str) and g.strip() for g in genes):
            raise ValueError(f"Tissue preset {src.name}: invalid marker list for '{ct}'")
    return data


def load_tissue_presets(presets_dir: Path = PRESETS_DIR) -> Dict[str, dict]:
    """Load and validate all tissue presets, ordered by their `order` key."""
    if not presets_dir.exists():
        raise FileNotFoundError(f"Tissue presets directory not found: {presets_dir}")

    loaded = []
    for path in sorted(presets_dir.glob("*.json")):
        raw = json.loads(path.read_text(encoding="utf-8"))
        preset = _validate_preset(raw, path)
        loaded.append(preset)

    loaded.sort(key=lambda item: (int(item.get("order", 50)), item["id"]))
    return {item["id"]: item for item in loaded}


TISSUE_PRESETS: Dict[str, dict] = load_tissue_presets()


def get_tissue_preset(preset_id: str) -> dict:
    return TISSUE_PRESETS.get(preset_id) or TISSUE_PRESETS["liver"]


def get_preset_subtype_config(preset_id: str, step_num: int, fallback_configs: dict) -> dict:
    """Return the default subtype slot config for `(preset_id, step_num)`."""
    preset = get_tissue_preset(preset_id)
    key = str(step_num)
    preset_slots = preset.get("subtype_configs") or {}
    if key in preset_slots:
        return preset_slots[key]
    return fallback_configs.get(key) or {}
