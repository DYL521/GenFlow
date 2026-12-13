"""The summary endpoint must serialize cell-type names emitted by R audits."""
import json
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api import results as results_api
from schemas.project import ProjectSummaryOut


@pytest.fixture(autouse=True)
def setup_db():
    """Contract-only tests deliberately require no MongoDB or live research data."""
    yield


@pytest.mark.parametrize("cell_types", [[], ["Hepatocyte", "T_cell", "LSEC"]])
def test_summary_response_accepts_annotation_audit_names(cell_types):
    app = FastAPI()

    @app.get("/summary", response_model=ProjectSummaryOut)
    def summary():
        return {
            "project_name": "Test study",
            "duration_human": "2min",
            "cellchat_skipped": False,
            "top_types": cell_types,
            "total_cells": 1234,
        }

    response = TestClient(app).get("/summary")
    assert response.status_code == 200
    assert response.json()["top_types"] == cell_types
    assert response.json()["total_cells"] == 1234


def test_summary_uses_override_cell_count_and_dedups_legacy_pathway_csvs(tmp_path, monkeypatch):
    pid = "6aa4042dbc2f1a152ad2d9d8"
    results_dir = tmp_path / "projects" / pid / "results"
    tables_dir = tmp_path / "projects" / pid / "tables"
    results_dir.mkdir(parents=True)
    tables_dir.mkdir(parents=True)

    (results_dir / "step_02_audit.json").write_text(json.dumps({
        "stats": {"cells_after": 87816, "retention_pct": 55.9},
    }))
    (results_dir / "step_06_audit.json").write_text(json.dumps({
        "stats": {"n_cell_types": 10, "top_types": ["Hepatocyte", "EC"]},
    }))
    (results_dir / "step_00_audit.json").write_text(json.dumps({
        "stats": {"n_cells_now": 85906, "n_cell_types": 9},
    }))
    (results_dir / "01_gene_harmonization.json").write_text(json.dumps({
        "harmonized": True, "n_symbols_remapped": 12,
    }))
    (results_dir / "02_qc_warnings.json").write_text(json.dumps({
        "low_gene_complexity": {
            "severity": "high",
            "title": "低基因复杂度离群样本",
            "samples": ["C70_TST"],
            "message": "样本 C70_TST 中位检测基因数低于 400",
        },
    }))
    (results_dir / "06_annotation_warnings.json").write_text(json.dumps({
        "unknown_clusters": {
            "severity": "medium",
            "message": "12% 细胞落在 Unknown",
        },
    }))
    # Write both suffixed and legacy unsuffixed GO CSVs — must count once, not twice.
    csv_body = "ID,Description\nGO:0001,Test term 1\nGO:0002,Test term 2\n"
    (tables_dir / "08_go_Macrophage_disease_vs_control.csv").write_text(csv_body)
    (tables_dir / "08_go_Macrophage.csv").write_text(csv_body)

    fake_proj = SimpleNamespace(
        id=pid,
        name="PSVD test",
        updated_at=datetime(2026, 12, 5, tzinfo=timezone.utc),
        annotation_confirmed=True,
        step_cache=[],
    )

    async def fake_owned(_pid, _user):
        return fake_proj

    monkeypatch.setattr(results_api, "get_owned_project", fake_owned)
    monkeypatch.setattr(results_api.settings, "local_storage_root", str(tmp_path))
    monkeypatch.setattr(results_api.settings, "oss_access_key_id", "")

    app = FastAPI()
    app.include_router(results_api.router, prefix="/api/projects")
    app.dependency_overrides[results_api.get_current_user] = lambda: SimpleNamespace(id="u1")

    res = TestClient(app).get(f"/api/projects/{pid}/summary")
    assert res.status_code == 200
    body = res.json()
    assert body["total_cells"] == 85906
    assert body["cell_types"] == 9
    assert body["go_terms"] == 2
    assert body["significant_pathways"] == 2
    assert body["gene_harmonization"]["n_symbols_remapped"] == 12
    assert [w["code"] for w in body["warnings"]] == ["low_gene_complexity", "unknown_clusters"]
    assert body["warnings"][0]["severity"] == "high"
    assert body["warnings"][0]["samples"] == ["C70_TST"]


def test_gene_query_supports_expression_matrix_and_marker_fallback(tmp_path):
    from api.results import _query_project_genes_sync

    # 1. Marker + DEG fallback when 06_gene_expression_summary.csv is absent
    tables = tmp_path / "tables"
    tables.mkdir()
    (tables / "06_all_markers_wilcox.csv").write_text(
        "p_val,avg_log2FC,pct.1,pct.2,p_val_adj,cluster,gene\n"
        "1e-20,2.45,0.88,0.05,1e-18,3,PECAM1\n",
        encoding="utf-8",
    )
    (tables / "08_deg_EC_disease_vs_control.csv").write_text(
        ",avg_log2FC,pct.1,pct.2,p_val_adj\n"
        "PECAM1,0.92,0.85,0.72,0.004\n",
        encoding="utf-8",
    )
    res = _query_project_genes_sync(tables, ["pecam1", "MISSING"])
    assert res["source"] == "marker_deg_index"
    assert res["matched"] == ["pecam1"]
    assert res["missing"] == ["MISSING"]
    assert len(res["records"]) == 2
    assert {r["scope"] for r in res["records"]} == {"cluster_marker", "deg"}

    # 2. Full expression_matrix mode when 06_gene_expression_summary.csv exists
    (tables / "06_gene_expression_summary.csv").write_text(
        "gene,cell_type,group,avg_expr,pct_expr\n"
        "PECAM1,EC,control,2.1,91.5\n"
        "PECAM1,EC,disease,2.5,94.0\n",
        encoding="utf-8",
    )
    res2 = _query_project_genes_sync(tables, ["PECAM1"])
    assert res2["source"] == "expression_matrix"
    assert res2["cell_types"] == ["EC"]
    assert res2["groups"] == ["control", "disease"]
    assert len(res2["records"]) == 2


@pytest.mark.parametrize(
    "raw,after_qc,reviewed,expected",
    [(None, None, None, None), (120, None, None, 120), (120, 0, None, 0),
     (120, 90, 0, 0), (120, 90, 80, 80)],
)
def test_report_cell_stages_preserve_missing_and_zero(tmp_path, monkeypatch, raw, after_qc, reviewed, expected):
    import asyncio

    pid = tmp_path.name
    base = tmp_path / "projects" / pid / "results"
    base.mkdir(parents=True)
    (base / "parse_stats.json").write_text(json.dumps({
        "total_cells": raw,
        "samples": {"a": {"group": "A", "cells": 0}, "b": {"group": "B"}, "c": {"group": "B", "cells": 12}},
    }))
    (base / "step_02_audit.json").write_text(json.dumps({"stats": {"cells_after": after_qc}}))
    (base / "step_00_audit.json").write_text(json.dumps({"stats": {"n_cells_now": reviewed}}))
    monkeypatch.setattr(results_api.settings, "local_storage_root", str(tmp_path))
    monkeypatch.setattr(results_api.settings, "oss_access_key_id", "")
    project = SimpleNamespace(id=pid, name="Fixture", updated_at=datetime.now(timezone.utc),
                              annotation_confirmed=True, step_cache=[])
    result = ProjectSummaryOut(**asyncio.run(results_api.build_project_summary(project)))
    assert (result.input_cells, result.qc_cells, result.reviewed_cells) == (raw, after_qc, reviewed)
    assert result.total_cells == expected
    assert result.cells_by_group == {"A": 0}
    project.annotation_confirmed = False
    unconfirmed = asyncio.run(results_api.build_project_summary(project))
    assert unconfirmed["reviewed_cells"] is None
    assert unconfirmed["total_cells"] == (after_qc if after_qc is not None else raw)


def test_confirmation_records_utc_time(monkeypatch):
    import asyncio
    from unittest.mock import AsyncMock

    from api import annotation

    project = SimpleNamespace(id="fixture", step_cache=[], save=AsyncMock())
    monkeypatch.setattr(annotation, "get_owned_project", AsyncMock(return_value=project))
    before = datetime.now(timezone.utc)
    asyncio.run(annotation.confirm_annotation("fixture", None, None))
    project.save.assert_awaited_once()
    assert before <= project.annotation_confirmed_at <= datetime.now(timezone.utc)
    assert project.annotation_confirmed
