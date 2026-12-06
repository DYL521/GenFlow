"""Read parameter evidence from the same audit files as report statistics."""
import json
from pathlib import Path

from models.project import STEP_DEFINITIONS

# R audit names that differ from the public step parameter keys.
AUDIT_ALIASES = {
    2: {"mt_pct": "max_mt_pct", "hb_pct": "max_percent_hb"},
    3: {"norm_method": "method", "n_hvg": "n_variable_features"},
}


def read_report_params(results_dir: Path) -> list[dict]:
    """Never infer historical values from mutable project config or defaults."""
    entries = []
    for num, name, _script in STEP_DEFINITIONS:
        params = {}
        try:
            audit = json.loads((results_dir / f"step_{num:02d}_audit.json").read_text(encoding="utf-8"))
            if isinstance(audit, dict) and audit.get("step") == num and isinstance(audit.get("params_used"), dict):
                params = dict(audit["params_used"])
        except (OSError, ValueError):
            pass
        for old, new in AUDIT_ALIASES.get(num, {}).items():
            if old in params and new not in params:
                params[new] = params.pop(old)
        entries.append({"step": num, "name": name, "params": params, "source": "audit" if params else "unavailable"})
    return entries
