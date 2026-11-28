import json

import pytest

from services.report_params import read_report_params


@pytest.fixture(autouse=True)
def setup_db():
    """Audit tests never connect to or modify a research database."""
    yield


def test_report_uses_only_recorded_parameters(tmp_path):
    audit = {"step": 2, "params_used": {"min_genes": 321, "mt_pct": 17, "hb_pct": 0, "doublet_enable": False}}
    (tmp_path / "step_02_audit.json").write_text(json.dumps(audit))
    entries = read_report_params(tmp_path)
    qc = next(e for e in entries if e["step"] == 2)
    assert qc["source"] == "audit"
    assert qc["params"] == {"min_genes": 321, "max_mt_pct": 17, "max_percent_hb": 0, "doublet_enable": False}
    assert entries[0]["source"] == "unavailable"
    assert entries[0]["params"] == {}


@pytest.mark.parametrize("content", ["{broken", "[]", '{"step": 3, "params_used": {"min_genes": 999}}', '{"step": 2, "params_used": []}'])
def test_invalid_or_mismatched_audit_cannot_claim_run_parameters(tmp_path, content):
    (tmp_path / "step_02_audit.json").write_text(content)
    qc = read_report_params(tmp_path)[1]
    assert qc["source"] == "unavailable"
    assert qc["params"] == {}
