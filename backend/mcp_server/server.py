"""GenFlow MCP Server (Model Context Protocol JSON-RPC 2.0 over stdio, v2.0.0).

Exposes read-only, audit-grounded tools so external AI coding & research agents
(Claude Desktop, Cursor, Antigravity) can inspect GenFlow projects safely without
bypassing statistical pipelines or fabricating numbers.

Run:
    LOCAL_STORAGE_ROOT=/path/to/data/analysis python -m mcp_server.server
"""
from __future__ import annotations

import csv
import io
import json
import os
import sys
from pathlib import Path
from typing import Any, Dict, List

from services.grounded_copilot import (
    build_annotation_suggestions,
    build_grounded_results_summary,
)
from services.storage import LocalStorage, StorageBackend, get_storage

SERVER_INFO = {"name": "genflow-mcp-server", "version": "2.0.0"}
PROTOCOL_VERSION = "2024-11-05"

TOOLS_SPEC: List[dict] = [
    {
        "name": "genflow_list_projects",
        "description": "List GenFlow analysis project IDs available in the configured storage backend.",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "genflow_get_project_audit",
        "description": "Read all step_XX_audit.json files and *_warnings.json guardrails for a project.",
        "inputSchema": {
            "type": "object",
            "properties": {"project_id": {"type": "string"}},
            "required": ["project_id"],
        },
    },
    {
        "name": "genflow_query_gene_expression",
        "description": "Query per-cell-type and per-group gene expression from 06_gene_expression_summary.csv.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string"},
                "genes": {"type": "array", "items": {"type": "string"}},
            },
            "required": ["project_id", "genes"],
        },
    },
    {
        "name": "genflow_get_deg_table",
        "description": "List or filter Step 8 differential expression tables (08_deg_*.csv) by FDR/log2FC.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project_id": {"type": "string"},
                "filename": {"type": "string", "description": "Optional specific 08_deg_*.csv filename"},
                "max_fdr": {"type": "number", "default": 0.05},
                "limit": {"type": "integer", "default": 50},
            },
            "required": ["project_id"],
        },
    },
    {
        "name": "genflow_get_annotation_suggestions",
        "description": "Return evidence-backed Step 6 cluster annotation suggestions combining markers and SingleR.",
        "inputSchema": {
            "type": "object",
            "properties": {"project_id": {"type": "string"}},
            "required": ["project_id"],
        },
    },
    {
        "name": "genflow_get_grounded_results",
        "description": "Return audit-grounded bilingual Results draft strictly backed by pipeline JSONs and CSVs.",
        "inputSchema": {
            "type": "object",
            "properties": {"project_id": {"type": "string"}},
            "required": ["project_id"],
        },
    },
]


def _resolve_storage(storage: StorageBackend | None = None) -> StorageBackend:
    if storage is not None:
        return storage
    root = os.environ.get("LOCAL_STORAGE_ROOT")
    if root:
        return LocalStorage(root)
    return get_storage()


def execute_tool(name: str, arguments: Dict[str, Any], storage: StorageBackend | None = None) -> dict:
    st = _resolve_storage(storage)
    if name == "genflow_list_projects":
        objs = st.list_objects("projects/")
        pids = sorted({Path(o.key).parts[1] for o in objs if len(Path(o.key).parts) >= 2})
        return {"projects": pids, "count": len(pids)}

    pid = str(arguments.get("project_id") or "").strip()
    if not pid or "/" in pid or ".." in pid:
        raise ValueError("Invalid project_id")

    if name == "genflow_get_project_audit":
        audits: Dict[str, Any] = {}
        for step in range(1, 13):
            key = f"projects/{pid}/results/step_{step:02d}_audit.json"
            if st.exists(key):
                audits[f"step_{step:02d}"] = json.loads(st.read_text(key))
        warnings: Dict[str, Any] = {}
        for wf in ("02_qc_warnings.json", "05_clustering_warnings.json", "06_annotation_warnings.json"):
            key = f"projects/{pid}/results/{wf}"
            if st.exists(key):
                warnings[wf] = json.loads(st.read_text(key))
        return {"project_id": pid, "audits": audits, "warnings": warnings}

    if name == "genflow_query_gene_expression":
        genes_upper = {str(g).strip().upper() for g in (arguments.get("genes") or []) if str(g).strip()}
        key = f"projects/{pid}/tables/06_gene_expression_summary.csv"
        if not st.exists(key):
            return {"project_id": pid, "matches": [], "note": "06_gene_expression_summary.csv not found"}
        matches = []
        for row in csv.DictReader(io.StringIO(st.read_text(key))):
            if str(row.get("gene", "")).upper() in genes_upper:
                matches.append(row)
        return {"project_id": pid, "matches": matches[:500]}

    if name == "genflow_get_deg_table":
        deg_files = sorted(
            Path(o.key).name
            for o in st.list_objects(f"projects/{pid}/tables/")
            if Path(o.key).name.startswith("08_deg_") and o.key.endswith(".csv")
        )
        fname = arguments.get("filename")
        if not fname:
            return {"project_id": pid, "available_deg_tables": deg_files}
        if fname not in deg_files:
            raise ValueError(f"DEG table not found: {fname}")
        max_fdr = float(arguments.get("max_fdr", 0.05))
        limit = max(1, min(200, int(arguments.get("limit", 50))))
        rows = []
        for row in csv.DictReader(io.StringIO(st.read_text(f"projects/{pid}/tables/{fname}"))):
            fdr_raw = row.get("p_val_adj") or row.get("FDR") or row.get("padj")
            try:
                if fdr_raw is not None and fdr_raw != "" and float(fdr_raw) > max_fdr:
                    continue
            except ValueError:
                pass
            rows.append(row)
            if len(rows) >= limit:
                break
        return {"project_id": pid, "filename": fname, "rows": rows}

    if name == "genflow_get_annotation_suggestions":
        return build_annotation_suggestions(st, pid)

    if name == "genflow_get_grounded_results":
        return build_grounded_results_summary(st, pid)

    raise ValueError(f"Unknown tool: {name}")


def handle_rpc_request(req: dict, storage: StorageBackend | None = None) -> dict:
    req_id = req.get("id")
    method = req.get("method")
    params = req.get("params") or {}
    try:
        if method == "initialize":
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "protocolVersion": PROTOCOL_VERSION,
                    "capabilities": {"tools": {}},
                    "serverInfo": SERVER_INFO,
                },
            }
        if method == "tools/list":
            return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS_SPEC}}
        if method == "tools/call":
            result = execute_tool(
                str(params.get("name") or ""),
                params.get("arguments") or {},
                storage=storage,
            )
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(result, ensure_ascii=False, indent=2)}],
                    "isError": False,
                },
            }
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "error": {"code": -32601, "message": f"Method not found: {method}"},
        }
    except Exception as exc:
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "error": {"code": -32000, "message": str(exc)},
        }


def main() -> None:
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = json.loads(line)
        if req.get("id") is None and req.get("method", "").startswith("notifications/"):
            continue
        resp = handle_rpc_request(req)
        sys.stdout.write(json.dumps(resp, ensure_ascii=False) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
