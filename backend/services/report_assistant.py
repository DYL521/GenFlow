"""Select a read-only evidence view. Project data stays in local tools."""

import asyncio
import re
from typing import Literal

import httpx
from pydantic import BaseModel, ConfigDict, Field

from config import settings
from services.evidence_snapshot import EvidenceSnapshot
from services.grounded_copilot import build_annotation_suggestions, build_grounded_results_summary
from services.storage import StorageBackend


class Question(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    question: str = Field(min_length=1, max_length=500)
    allow_remote: bool = False
    language: Literal["zh", "en"] = "zh"


TOOLS = {
    "annotation": "Show cluster labels, marker and SingleR evidence for manual review.",
    "summary": "Show the audited project results and QC summary.",
    "unsupported": "Use for all other requests, including changes to a project.",
}


async def select_tool(question: str) -> str:
    payload = {
        "model": settings.copilot_model,
        "store": False,
        "input": question,
        "tool_choice": "required",
        "parallel_tool_calls": False,
        "tools": [
            {
                "type": "function",
                "name": name,
                "description": description,
                "strict": True,
                "parameters": {"type": "object", "properties": {}, "required": [], "additionalProperties": False},
            }
            for name, description in TOOLS.items()
        ],
    }
    async with httpx.AsyncClient(timeout=12, trust_env=False) as client:
        response = await client.post(
            "https://api.openai.com/v1/responses",
            json=payload,
            headers={"Authorization": f"Bearer {settings.openai_api_key}"},
        )
        response.raise_for_status()
        data = response.json()
    if not isinstance(data, dict) or data.get("status") != "completed" or not isinstance(data.get("output"), list):
        raise ValueError("Incomplete response")
    calls = [item for item in data["output"] if isinstance(item, dict) and item.get("type") == "function_call"]
    if len(calls) != 1 or calls[0].get("arguments", "").strip() != "{}" or calls[0].get("name") not in TOOLS:
        raise ValueError("Invalid tool selection")
    return calls[0]["name"]


async def answer(request: Question, storage: StorageBackend, project_id: str) -> dict:
    tool = "unsupported"
    if re.search(r"注释|复核|细胞类型|marker|singler|annotat|cluster", request.question, re.I):
        tool = "annotation"
    elif re.search(r"质控|报告|摘要|总结|结果|summary|report|results|\bqc\b", request.question, re.I):
        tool = "summary"
    mode = "local"
    if request.allow_remote:
        mode = "fallback"
        if settings.copilot_enabled and settings.openai_api_key and settings.copilot_model:
            try:
                tool = await asyncio.wait_for(select_tool(request.question), timeout=15)
                mode = "openai"
            except (httpx.HTTPError, TimeoutError, ValueError, TypeError, AttributeError):
                pass
    result = {
        "tool": tool,
        "mode": mode,
        "model": settings.copilot_model if mode == "openai" else None,
        "text": "",
        "evidence_files": [],
    }
    if tool == "unsupported":
        return result
    snapshot = EvidenceSnapshot(storage)
    if tool == "annotation":
        evidence = await asyncio.to_thread(build_annotation_suggestions, snapshot, project_id)
        result["text"] = "\n".join(
            f"Cluster {row['cluster_id']} · {row['rationale'][request.language]}" for row in evidence["suggestions"]
        )
    else:
        evidence = await asyncio.to_thread(build_grounded_results_summary, snapshot, project_id)
        result["text"] = evidence["draft"][request.language]
    result["evidence_sha256"] = await asyncio.to_thread(snapshot.verify)
    result["evidence_files"] = evidence["evidence_files"]
    return result
