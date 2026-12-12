"""Unit tests for v1.4 -> v2.0 features: UMAP lasso, Step Plugin SDK, grounded Copilot, and MCP Server."""
from __future__ import annotations

import json

from mcp_server.server import handle_rpc_request
from plugins.registry import list_step_plugins, load_step_plugins

from api.results import _load_umap_coords_sync, _point_in_polygon
from services.grounded_copilot import (
    build_annotation_suggestions,
    build_grounded_results_summary,
)
from services.storage import LocalStorage


def test_umap_coords_and_lasso_polygon(tmp_path):
    st = LocalStorage(tmp_path)
    st.put_bytes(
        "projects/p1/tables/06_umap_coords.csv",
        (
            "barcode,umap_1,umap_2,cell_type,group,sample,cluster\n"
            "c1,1.0,1.0,EC,Control,S1,0\n"
            "c2,1.5,1.2,EC,Disease,S2,0\n"
            "c3,9.0,9.0,T_cell,Disease,S2,1\n"
        ).encode("utf-8"),
    )
    coords = _load_umap_coords_sync(st, "p1")
    assert coords["n_cells"] == 3
    assert set(coords["cell_types"]) == {"EC", "T_cell"}

    square = [[0.0, 0.0], [3.0, 0.0], [3.0, 3.0], [0.0, 3.0]]
    hits = [coords["barcodes"][i] for i in range(coords["n_cells"]) if _point_in_polygon(coords["x"][i], coords["y"][i], square)]
    assert hits == ["c1", "c2"]


def test_step_plugin_sdk_registry():
    plugins = load_step_plugins()
    assert "copykat-cnv" in plugins
    p = plugins["copykat-cnv"]
    assert p.runtime == "r"
    assert p.after_step == 6
    listed = list_step_plugins()
    assert any(item["id"] == "copykat-cnv" for item in listed)


def test_grounded_copilot_and_mcp_server(tmp_path):
    st = LocalStorage(tmp_path)
    st.put_bytes(
        "projects/p1/results/step_02_audit.json",
        json.dumps({"stats": {"cells_before": 10000, "cells_after": 8200, "retention_pct": 82.0}}).encode(),
    )
    st.put_bytes(
        "projects/p1/results/step_05_audit.json",
        json.dumps({"stats": {"n_clusters": 12}}).encode(),
    )
    st.put_bytes(
        "projects/p1/results/step_06_audit.json",
        json.dumps({"stats": {"n_cell_types": 6, "top_types": ["EC", "T_cell"], "milo_used": True, "milo_n_nhoods": 80, "milo_n_sig": 7}}).encode(),
    )
    st.put_bytes(
        "projects/p1/results/06_cluster_summary.json",
        json.dumps([
            {"cluster_id": "0", "cell_count": 1200, "suggested_type": "EC", "confidence": 0.91, "top_markers": ["PECAM1", "VWF"], "singler_label": "Endothelial_cells", "consensus_status": "agree"},
            {"cluster_id": "1", "cell_count": 300, "suggested_type": "Unknown", "confidence": 0.2, "top_markers": ["CD3D"], "singler_label": "T_cells", "consensus_status": "conflict"},
        ]).encode(),
    )
    st.put_bytes(
        "projects/p1/tables/06_gene_expression_summary.csv",
        b"gene,cell_type,group,avg_expr,pct_expr\nPECAM1,EC,Control,2.4,85.0\n",
    )

    sugg = build_annotation_suggestions(st, "p1")
    assert sugg["total_clusters"] == 2
    assert sugg["needs_review_count"] == 1
    assert sugg["suggestions"][1]["recommended_label"] == "T_cells"

    grounded = build_grounded_results_summary(st, "p1", "Liver Cohort")
    assert grounded["grounded"] is True
    assert "8,200" in grounded["draft"]["en"]
    assert "miloR" in grounded["draft"]["en"]
    assert "results/step_06_audit.json" in grounded["evidence_files"]

    # MCP JSON-RPC protocol test
    init_resp = handle_rpc_request({"jsonrpc": "2.0", "id": 1, "method": "initialize"}, storage=st)
    assert init_resp["result"]["serverInfo"]["name"] == "genflow-mcp-server"

    list_resp = handle_rpc_request({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}, storage=st)
    tool_names = {t["name"] for t in list_resp["result"]["tools"]}
    assert {"genflow_list_projects", "genflow_query_gene_expression", "genflow_get_grounded_results"} <= tool_names

    call_resp = handle_rpc_request(
        {
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {"name": "genflow_query_gene_expression", "arguments": {"project_id": "p1", "genes": ["pecam1"]}},
        },
        storage=st,
    )
    payload = json.loads(call_resp["result"]["content"][0]["text"])
    assert len(payload["matches"]) == 1
    assert payload["matches"][0]["cell_type"] == "EC"
