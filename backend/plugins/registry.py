"""Plugin discovery and manifest validation registry (v2.0.0)."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Dict, List

from plugins.sdk import StepPluginManifest

MANIFESTS_DIR = Path(__file__).resolve().parent / "manifests"


def load_step_plugins(manifests_dir: Path = MANIFESTS_DIR) -> Dict[str, StepPluginManifest]:
    if not manifests_dir.exists():
        return {}
    loaded: Dict[str, StepPluginManifest] = {}
    for fp in sorted(manifests_dir.glob("*.json")):
        raw = json.loads(fp.read_text(encoding="utf-8"))
        manifest = StepPluginManifest.model_validate(raw)
        loaded[manifest.id] = manifest
    return loaded


def list_step_plugins(manifests_dir: Path = MANIFESTS_DIR) -> List[dict]:
    return [m.model_dump() for m in load_step_plugins(manifests_dir).values()]
