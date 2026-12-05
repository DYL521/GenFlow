"""Cell annotation review: confirm / overrides, warnings, cluster summary, marker library."""
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import List, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Response
from fastapi import Path as PathParam

from api.project_common import active_run, get_owned_project
from config import settings
from models.project import (
    Project,
)
from models.user import User
from schemas.project import (
    AnnotationClustersOut,
    AnnotationConfirmOut,
    AnnotationWarningsOut,
    ConfirmAnnotationIn,
    MarkersIn,
    MarkersOut,
    MarkersResetOut,
)
from services.jwt_service import get_current_user

router = APIRouter()


@router.post(
    "/{project_id}/annotation/confirm",
    summary="确认自动注释结果",
    response_description="确认结果及覆盖操作数量",
    response_model=AnnotationConfirmOut,
)
async def confirm_annotation(
    project_id: str = PathParam(description="项目 ID"),
    body: Optional[ConfirmAnnotationIn] = Body(default=None, description="注释覆盖操作，可选"),
    user: User = Depends(get_current_user),
):
    """User signed off on auto-annotation — flip the gate so pipeline_flow
    proceeds past step 7 on the next run. Idempotent.

    `body.overrides` carries the AnnotationReview edits (rename / merge / drop)
    that step `06b_apply_overrides.R` will apply to 06_annotated.rds before
    Step 7 runs.
    """
    proj = await get_owned_project(project_id, user)
    proj.annotation_confirmed = True
    proj.annotation_overrides = body.overrides if body and body.overrides else []

    # Confirming annotation finalizes the cell-type labels that every downstream
    # step (7=CellChat, 8=DEG, 9-11=subtypes, 12=report) consumes. Any of those
    # that already ran did so on the *previous* labels, so mark them stale.
    # Otherwise the follow-up run's skip logic (status=="done" and not stale)
    # skips them with skipped_reason="already_done" — silently serving results
    # computed on the old annotation, which appears on the pipeline track as a
    # step being skipped while its parallel siblings re-run. Pending steps (the
    # first-ever confirm) are untouched, so this only forces re-runs after a
    # genuine re-annotation.
    for c in proj.step_cache or []:
        if c.step >= 7 and c.status == "done":
            c.status = "stale"
            c.stale = True

    proj.updated_at = datetime.now(timezone.utc)
    await proj.save()
    return {
        "id": str(proj.id),
        "annotation_confirmed": True,
        "n_overrides": len(proj.annotation_overrides),
    }


@router.get(
    "/{project_id}/annotation/warnings",
    summary="获取注释审核警告",
    response_description="Step-6 自检警告信息",
    response_model=AnnotationWarningsOut,
)
async def get_annotation_warnings(
    response: Response,
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    """Surface step-6 sanity-check warnings (FACS purity, Unknown%) for the
    AnnotationReview banner. Empty {} when no warnings emitted."""
    await get_owned_project(project_id, user)
    response.headers["Cache-Control"] = "private, no-store"
    if not (settings.local_storage_root and not settings.oss_access_key_id):
        return {}
    sr = Path(settings.local_storage_root).resolve()
    fp = (sr / "projects" / project_id / "results" / "06_annotation_warnings.json").resolve()
    if not fp.is_relative_to(sr) or not fp.exists():
        return {}
    try:
        return json.loads(fp.read_text(encoding="utf-8"))
    except Exception:
        return {}


@router.get(
    "/{project_id}/annotation/clusters",
    summary="获取每簇注释摘要",
    response_description="用于注释审核页面的簇注释数据",
    response_model=AnnotationClustersOut,
)
async def get_annotation_clusters(
    response: Response,
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    """Serve per-cluster annotation summary written by step 6 (06_cluster_summary.json).

    Powers the AnnotationReview UI — frontend uses this to show real
    suggested labels + confidence + top markers instead of mock fixtures.
    Returns 404 if step 6 hasn't produced the file yet.
    """
    await get_owned_project(project_id, user)
    response.headers["Cache-Control"] = "private, no-store"
    if not (settings.local_storage_root and not settings.oss_access_key_id):
        raise HTTPException(501, "OSS cluster summary serving not implemented")
    sr = Path(settings.local_storage_root).resolve()
    fp = (sr / "projects" / project_id / "results" / "06_cluster_summary.json").resolve()
    if not fp.is_relative_to(sr):
        raise HTTPException(403, "Access denied")
    if not fp.exists():
        raise HTTPException(404, "Cluster summary not generated yet — run step 6 first")
    try:
        clusters = json.loads(fp.read_text(encoding="utf-8"))
    except Exception as e:
        raise HTTPException(500, f"Failed to parse cluster summary: {e}") from e
    return {"project_id": project_id, "clusters": clusters}


# ── Cell-type marker library (step 6 config) ──────────────────────────────────

_GENE_RE = re.compile(r'^[A-Za-z0-9][\w.\-]*$')


def _clean_markers(raw: dict) -> dict[str, List[str]]:
    """Normalise a user-supplied marker library: trim names/genes, drop empty
    cell types and blank/duplicate genes (order-preserving). Raises 422 when the
    result would be empty or a gene symbol is malformed."""
    cleaned: dict[str, List[str]] = {}
    for ct, genes in raw.items():
        name = (ct or "").strip()
        if not name:
            continue
        if not isinstance(genes, list):
            raise HTTPException(422, f"细胞类型 '{name}' 的基因必须是列表")
        seen: set[str] = set()
        gl: List[str] = []
        for g in genes:
            gs = str(g).strip()
            if not gs or gs in seen:
                continue
            if not _GENE_RE.match(gs):
                raise HTTPException(422, f"'{name}' 含非法基因符号: {gs}")
            seen.add(gs)
            gl.append(gs)
        if gl:
            cleaned[name] = gl
    if not cleaned:
        raise HTTPException(422, "至少需要一个包含基因的细胞类型")
    return cleaned


def _mark_step6_stale(proj: Project) -> None:
    """A marker-library change invalidates a prior annotation run — flag step 6
    stale so the UI prompts a re-run instead of silently serving old labels."""
    for c in proj.step_cache or []:
        if c.step == 6 and c.status == "done":
            c.status = "stale"
            c.stale = True


@router.get(
    "/{project_id}/annotation/markers",
    summary="获取当前 marker 库",
    response_description="生效的 marker 库、是否自定义、内置默认库",
    response_model=MarkersOut,
)
async def get_annotation_markers(
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    """Return the effective step-6 marker library for this project plus the
    builtin default (so the editor can offer a Reset)."""
    proj = await get_owned_project(project_id, user)
    return {
        "project_id": project_id,
        "markers": proj.get_celltype_markers(),
        "is_custom": proj.has_custom_markers(),
        "default": proj.get_preset()["markers"],
    }


@router.put(
    "/{project_id}/annotation/markers",
    summary="更新自定义 marker 库",
    response_description="保存后的自定义 marker 库",
    response_model=MarkersOut,
)
async def update_annotation_markers(
    project_id: str = PathParam(description="项目 ID"),
    body: MarkersIn = Body(description="细胞类型到 marker 基因列表的映射"),
    user: User = Depends(get_current_user),
):
    """Persist a custom marker library on step_params.6.custom_markers. Rejected
    while the pipeline is running (step 6 might be reading the old set)."""
    proj = await get_owned_project(project_id, user)
    if await active_run(project_id):
        raise HTTPException(400, "分析正在运行中，请等待完成后再修改 marker 库")
    cleaned = _clean_markers(body.markers)
    proj.step_params.setdefault("6", {})
    proj.step_params["6"]["custom_markers"] = cleaned
    proj.step_params["6"]["marker_source"] = "custom"
    _mark_step6_stale(proj)
    proj.updated_at = datetime.now(timezone.utc)
    await proj.save()
    return {"markers": cleaned, "is_custom": True, "n_types": len(cleaned)}


@router.delete(
    "/{project_id}/annotation/markers",
    summary="重置为内置 marker 库",
    response_description="恢复后的内置默认 marker 库",
    response_model=MarkersResetOut,
)
async def reset_annotation_markers(
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    """Drop the custom marker library and revert to the builtin default."""
    proj = await get_owned_project(project_id, user)
    if await active_run(project_id):
        raise HTTPException(400, "分析正在运行中，请等待完成后再修改 marker 库")
    if "6" in proj.step_params:
        proj.step_params["6"].pop("custom_markers", None)
        proj.step_params["6"]["marker_source"] = "builtin"
        _mark_step6_stale(proj)
        proj.updated_at = datetime.now(timezone.utc)
        await proj.save()
    return {"markers": proj.get_celltype_markers(), "is_custom": False}
