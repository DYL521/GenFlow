"""Unit tests for smart step stale propagation and result summary caching."""
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from api.results import (
    _clear_summary_cache,
    _get_cached_summary,
    _project_cache_signature,
    _set_cached_summary,
)
from api.runs import get_downstream_steps


@pytest.fixture(autouse=True)
def setup_db():
    # Pure unit tests — no MongoDB required.
    yield


def test_smart_stale_downstream_steps():
    # Steps 1-6 form a linear backbone; rerunning any invalidates all later steps.
    assert get_downstream_steps(1) == list(range(2, 13))
    assert get_downstream_steps(6) == [7, 8, 9, 10, 11, 12]
    # Steps 7-11 are mutually independent post-annotation branches -> only Step 12 depends on them.
    for branch_step in (7, 8, 9, 10, 11):
        assert get_downstream_steps(branch_step) == [12]
    # Step 12 has no downstream steps.
    assert get_downstream_steps(12) == []


def test_summary_cache_invalidates_on_state_or_file_change(tmp_path):
    _clear_summary_cache()
    proj_dir = tmp_path / "projects" / "p1"
    (proj_dir / "results").mkdir(parents=True)
    audit = proj_dir / "results" / "step_06_audit.json"
    audit.write_text('{"stats":{"n_cell_types":5}}', encoding="utf-8")

    proj = SimpleNamespace(
        name="Demo",
        updated_at=datetime(2026, 12, 6, 10, 0, tzinfo=timezone.utc),
        annotation_confirmed=False,
        tissue_preset="liver",
        step_cache=[
            SimpleNamespace(step=6, status="done", stale=False, last_run_id="r1", last_finished_at=None),
        ],
    )

    sig1 = _project_cache_signature(proj, proj_dir)
    _set_cached_summary("p1", sig1, {"total_cells": 1000})
    assert _get_cached_summary("p1", sig1) == {"total_cells": 1000}

    # Changing project metadata changes signature -> cache miss
    proj.annotation_confirmed = True
    sig2 = _project_cache_signature(proj, proj_dir)
    assert sig2 != sig1
    assert _get_cached_summary("p1", sig2) is None

    # Adding a new result file changes signature -> cache miss
    (proj_dir / "results" / "step_08_audit.json").write_text("{}", encoding="utf-8")
    sig3 = _project_cache_signature(proj, proj_dir)
    assert sig3 != sig2
