"""Contract tests for the single-source-of-truth step parameter catalog."""
import json
import re
from pathlib import Path

import pytest

from models.project import (
    BACKEND_ONLY_PARAMS,
    LEGACY_DEFAULT_OVERRIDES,
    PARAM_DEFAULTS_VERSION,
    STEP_DEFAULT_PARAMS,
    Project,
)
from scripts.export_step_catalog import (
    FRONTEND_OUT,
    REPORT_OUT,
    build_catalog,
    build_report_defaults,
)

REPO = Path(__file__).resolve().parents[2]


@pytest.fixture(autouse=True)
def setup_db():
    """Catalog tests never connect to MongoDB."""
    yield


def _make_project(**kwargs) -> Project:
    base = {
        "name": "CatalogCheck",
        "tissue_preset": "liver",
        "param_defaults_version": PARAM_DEFAULTS_VERSION,
        "step_params": {},
    }
    base.update(kwargs)
    return Project.model_construct(**base)


def test_legacy_projects_keep_v1_defaults_while_new_projects_use_v2():
    legacy = _make_project(param_defaults_version=1)
    current = _make_project(param_defaults_version=2)

    for step_num, overrides in LEGACY_DEFAULT_OVERRIDES.items():
        legacy_params = legacy.get_default_step_params(step_num)
        current_params = current.get_default_step_params(step_num)
        for key, old_val in overrides.items():
            assert legacy_params[key] == old_val
            assert current_params[key] == STEP_DEFAULT_PARAMS[step_num][key]
            assert current_params[key] != old_val


def test_tissue_preset_and_user_overrides_layer_cleanly():
    pbmc = _make_project(tissue_preset="pbmc", step_params={"9": {"enabled": True}})
    assert pbmc.get_default_step_params(9)["enabled"] is False
    assert pbmc.get_step_params(9)["enabled"] is True
    assert pbmc.get_step_params(10)["enabled"] is False
    assert "CD14_Monocyte" in pbmc.get_step_params(8)["deg_cell_types"]


def test_generated_catalog_files_are_up_to_date():
    assert json.loads(FRONTEND_OUT.read_text(encoding="utf-8")) == build_catalog()
    assert json.loads(REPORT_OUT.read_text(encoding="utf-8")) == build_report_defaults()


def test_frontend_param_map_covers_all_non_backend_only_defaults():
    ts = (REPO / "frontend" / "lib" / "step-catalog.ts").read_text(encoding="utf-8")
    mapped: dict[int, set[str]] = {}
    for m in re.finditer(r"step(\d+):\s*\{([^}]*)\}", ts):
        step_num = int(m.group(1))
        keys = set(re.findall(r":\s*'([^']+)'", m.group(2)))
        mapped[step_num] = keys

    for step_num, defaults in STEP_DEFAULT_PARAMS.items():
        step_mapped = mapped.get(step_num, set())
        backend_only = set(BACKEND_ONLY_PARAMS.get(step_num, {}).keys())
        # Every frontend-mapped backend key must exist in STEP_DEFAULT_PARAMS.
        assert step_mapped <= set(defaults.keys()), f"Step {step_num} PARAM_MAP has unknown keys: {step_mapped - set(defaults.keys())}"
        # Every STEP_DEFAULT_PARAMS key must be either mapped in UI or documented as backend-only.
        uncovered = set(defaults.keys()) - step_mapped - backend_only
        assert not uncovered, f"Step {step_num} defaults neither mapped nor backend_only: {uncovered}"
