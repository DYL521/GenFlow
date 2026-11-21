"""The summary endpoint must serialize cell-type names emitted by R audits."""
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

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
