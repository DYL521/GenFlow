import json

import httpx
import pytest

from config import settings
from services.report_assistant import Question, answer
from services.storage import LocalStorage


@pytest.fixture(autouse=True)
def setup_db():
    """All evidence is stored in the temporary directory."""


@pytest.mark.asyncio
async def test_question_only_and_read_only_tools(tmp_path, monkeypatch):
    storage = LocalStorage(tmp_path)
    storage.put_bytes("projects/private/results/06_cluster_summary.json",
                      b'[{"cluster_id":0,"suggested_type":"private-label"}]')
    monkeypatch.setattr(settings, "copilot_enabled", True)
    monkeypatch.setattr(settings, "openai_api_key", "test")
    calls = []

    async def send(self, request, **kwargs):
        calls.append(json.loads(request.content))
        return httpx.Response(200, request=request, json={
            "status": "completed",
            "output": [{"type": "function_call", "name": "annotation", "arguments": "{}"}],
        })

    monkeypatch.setattr(httpx.AsyncClient, "send", send)
    question = Question(question="注释复核")
    local = await answer(question, storage, "private")
    assert not calls and local["mode"] == "local"
    question.allow_remote = True
    remote = await answer(question, storage, "private")
    assert remote["mode"] == "openai"
    assert remote["text"] == local["text"]
    assert "Cluster 0" in remote["text"] and "private-label" in remote["text"]
    assert remote["evidence_files"] == ["results/06_cluster_summary.json"]
    assert len(calls) == 1 and calls[0]["store"] is False
    assert calls[0]["input"] == question.question and "private" not in json.dumps(calls)


@pytest.mark.asyncio
async def test_invalid_tool_falls_back(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "copilot_enabled", True)
    monkeypatch.setattr(settings, "openai_api_key", "test")

    async def send(self, request, **kwargs):
        return httpx.Response(200, request=request, json={
            "status": "completed",
            "output": [{"type": "function_call", "name": "delete", "arguments": "{}"}],
        })

    monkeypatch.setattr(httpx.AsyncClient, "send", send)
    result = await answer(Question(question="报告摘要", allow_remote=True), LocalStorage(tmp_path), "p")
    assert result["mode"] == "fallback" and result["tool"] == "summary"
    assert not result["text"] and not result["evidence_files"]


@pytest.mark.asyncio
async def test_missing_statistics_are_not_zero(tmp_path):
    storage = LocalStorage(tmp_path)
    storage.put_bytes("projects/p/results/step_02_audit.json", b'{"stats":{"cells_after":42}}')
    storage.put_bytes("projects/p/tables/06_proportion_test.csv", b"cell_type,FDR\nA,NA\nB,-1\n")
    result = await answer(Question(question="QC", language="en"), storage, "p")
    assert "42" in result["text"]
    assert "0 initial droplets" not in result["text"]
    assert "lack valid FDR" in result["text"]
    assert "found no" not in result["text"]


@pytest.mark.asyncio
async def test_run_changed_during_read(monkeypatch, tmp_path):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from fastapi import HTTPException

    from api import results

    projects = [SimpleNamespace(current_run_id=run, step_cache=[]) for run in ("first", "next")]
    monkeypatch.setattr(results, "get_owned_project", AsyncMock(side_effect=projects))
    monkeypatch.setattr(results, "active_run", AsyncMock(return_value=None))
    monkeypatch.setattr(results, "get_storage", lambda: LocalStorage(tmp_path))
    with pytest.raises(HTTPException) as error:
        await results.ask_copilot("p", Question(question="报告摘要"), object())
    assert error.value.status_code == 409


@pytest.mark.parametrize("original,updated", [(None, b"new"), (b"old", None), (b"old", b"new")])
def test_snapshot_detects_file_changes(tmp_path, original, updated):
    from services.evidence_snapshot import EvidenceChanged, EvidenceSnapshot

    storage = LocalStorage(tmp_path)
    key = "projects/p/results/audit.json"
    snapshot = EvidenceSnapshot(storage)
    if original is None:
        with pytest.raises(FileNotFoundError):
            snapshot.read_text(key)
    else:
        storage.put_bytes(key, original)
        assert snapshot.read_text(key) == "old"
    if updated is None:
        (tmp_path / key).unlink()
    else:
        storage.put_bytes(key, updated)
    if original:
        assert snapshot.read_text(key) == "old"
    with pytest.raises(EvidenceChanged):
        snapshot.verify()


@pytest.mark.asyncio
async def test_storage_outage_is_not_missing_evidence(tmp_path, monkeypatch):
    from services.evidence_snapshot import EvidenceUnavailable

    def unavailable(key):
        raise TimeoutError

    storage = LocalStorage(tmp_path)
    monkeypatch.setattr(storage, "read_bytes", unavailable)
    with pytest.raises(EvidenceUnavailable):
        await answer(Question(question="summary"), storage, "p")
