"""Cell annotation review: confirm / overrides, warnings, cluster summary, marker library."""
import asyncio
import json
import re
from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Response
from fastapi import Path as PathParam

from api.project_common import active_run, get_owned_project
from models.project import (
    DEFAULT_SUBTYPE_CONFIGS,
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
from services.storage import StorageNotConfiguredError, get_storage, try_get_storage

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
    proj.annotation_confirmed_at = proj.updated_at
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
    storage = try_get_storage()
    if storage is None:
        return {}
    key = f"projects/{project_id}/results/06_annotation_warnings.json"
    try:
        raw = await asyncio.to_thread(storage.read_text, key)
        return json.loads(raw)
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
    try:
        storage = get_storage()
    except (StorageNotConfiguredError, NotImplementedError) as exc:
        raise HTTPException(503, str(exc)) from None
    key = f"projects/{project_id}/results/06_cluster_summary.json"
    try:
        raw = await asyncio.to_thread(storage.read_text, key)
    except PermissionError:
        raise HTTPException(403, "Access denied") from None
    except FileNotFoundError:
        raise HTTPException(404, "Cluster summary not generated yet — run step 6 first") from None
    try:
        clusters = json.loads(raw)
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


def _mark_step_stale(proj: Project, step_num: int) -> None:
    for c in proj.step_cache or []:
        if c.step == step_num and c.status == "done":
            c.status = "stale"
            c.stale = True


def _validate_subtype_step(step_num: int) -> str:
    if step_num not in (9, 10, 11):
        raise HTTPException(400, "仅支持 Step 9 / 10 / 11 的亚群标记库配置")
    return str(step_num)


def _available_cell_types_for_project(project_id: str, proj: Project) -> list[str]:
    """Return annotated cell types from Step 6 output if available, else preset markers."""
    try:
        raw = get_storage().read_bytes(f"projects/{project_id}/results/06_cluster_summary.json")
        clusters = json.loads(raw.decode("utf-8"))
        seen: list[str] = []
        for item in clusters:
            ct = str(item.get("suggested_type") or "").strip()
            if ct and ct not in seen:
                seen.append(ct)
        if seen:
            return seen
    except Exception:
        pass
    return list(proj.get_celltype_markers().keys())


def _subtype_step_payload(proj: Project, step_num: int) -> dict:
    key = str(step_num)
    preset_slots = (proj.get_preset().get("subtype_configs") or {})
    base = preset_slots.get(key) or DEFAULT_SUBTYPE_CONFIGS[key]
    cfg = proj.get_subtype_config(step_num)
    default_modules = base.get("module_markers") or base.get("polarization_markers") or {}
    out = {
        "step": step_num,
        "label": cfg["label"],
        "slot_label": cfg.get("slot_label"),
        "markers": cfg["markers"],
        "default": base["markers"],
        "target_cell_types": cfg["target_cell_types"],
        "default_target_cell_types": base["target_cell_types"],
        "module_markers": cfg.get("module_markers") or {},
        "default_module_markers": default_modules,
        "is_custom": cfg["is_custom"],
    }
    if step_num == 11:
        out["polarization_markers"] = cfg.get("polarization_markers") or default_modules
        out["default_polarization_markers"] = base.get("polarization_markers") or default_modules
    return out


@router.get(
    "/{project_id}/annotation/subtype-markers",
    summary="获取亚群标记基因库 (Steps 9-11)",
    response_description="Step 9/10/11 的生效亚群标记库、通用功能模块与可选目标细胞类型",
)
async def get_subtype_markers(
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    proj = await get_owned_project(project_id, user)
    return {
        "project_id": project_id,
        "tissue_preset": proj.tissue_preset,
        "available_cell_types": _available_cell_types_for_project(project_id, proj),
        "steps": {str(s): _subtype_step_payload(proj, s) for s in (9, 10, 11)},
    }


@router.put(
    "/{project_id}/annotation/subtype-markers/{step_num}",
    summary="更新指定步骤的亚群标记基因库",
    response_description="保存后的亚群标记库配置",
)
async def update_subtype_markers(
    project_id: str = PathParam(description="项目 ID"),
    step_num: int = PathParam(description="亚群步骤编号 (9, 10, 11)"),
    body: dict = Body(description="包含 markers 及可选 target_cell_types / polarization_markers"),
    user: User = Depends(get_current_user),
):
    key = _validate_subtype_step(step_num)
    proj = await get_owned_project(project_id, user)
    if await active_run(project_id):
        raise HTTPException(400, "分析正在运行中，请等待完成后再修改亚群 marker 库")

    proj.step_params.setdefault(key, {})
    updated = False
    if "markers" in body and body["markers"] is not None:
        if not isinstance(body["markers"], dict):
            raise HTTPException(400, "markers 必须是亚群名称到基因列表的映射")
        proj.step_params[key]["subtype_markers"] = _clean_markers(body["markers"])
        updated = True
    if "target_cell_types" in body and body["target_cell_types"] is not None:
        if not isinstance(body["target_cell_types"], list):
            raise HTTPException(400, "target_cell_types 必须是字符串列表")
        cleaned_targets = [str(t).strip() for t in body["target_cell_types"] if str(t).strip()]
        if not cleaned_targets:
            raise HTTPException(400, "target_cell_types 至少需要一个目标细胞类型")
        proj.step_params[key]["target_cell_types"] = list(dict.fromkeys(cleaned_targets))
        updated = True
    if "slot_label" in body:
        val = body["slot_label"]
        if val is None or (isinstance(val, str) and not val.strip()):
            proj.step_params[key].pop("slot_label", None)
        elif isinstance(val, str):
            proj.step_params[key]["slot_label"] = val.strip()[:80]
        else:
            raise HTTPException(400, "slot_label 必须是字符串")
        updated = True
    if "module_markers" in body and body["module_markers"] is not None:
        if not isinstance(body["module_markers"], dict):
            raise HTTPException(400, "module_markers 必须是模块名称到基因列表的映射")
        cleaned_mod = _clean_markers(body["module_markers"]) if body["module_markers"] else {}
        proj.step_params[key]["module_markers"] = cleaned_mod
        if step_num == 11:
            proj.step_params[key]["polarization_markers"] = cleaned_mod
        updated = True
    if step_num == 11 and "polarization_markers" in body and body["polarization_markers"] is not None:
        if not isinstance(body["polarization_markers"], dict):
            raise HTTPException(400, "polarization_markers 必须是模块名称到基因列表的映射")
        cleaned_pol = _clean_markers(body["polarization_markers"])
        proj.step_params[key]["polarization_markers"] = cleaned_pol
        proj.step_params[key]["module_markers"] = cleaned_pol
        updated = True

    if not updated:
        raise HTTPException(400, "请至少提供 markers、target_cell_types、slot_label、module_markers 或 polarization_markers 中的一项")

    _mark_step_stale(proj, step_num)
    proj.updated_at = datetime.now(timezone.utc)
    await proj.save()
    return _subtype_step_payload(proj, step_num)


@router.delete(
    "/{project_id}/annotation/subtype-markers/{step_num}",
    summary="重置指定步骤的亚群标记基因库为默认",
    response_description="恢复后的默认亚群标记库配置",
)
async def reset_subtype_markers(
    project_id: str = PathParam(description="项目 ID"),
    step_num: int = PathParam(description="亚群步骤编号 (9, 10, 11)"),
    user: User = Depends(get_current_user),
):
    key = _validate_subtype_step(step_num)
    proj = await get_owned_project(project_id, user)
    if await active_run(project_id):
        raise HTTPException(400, "分析正在运行中，请等待完成后再修改亚群 marker 库")
    if key in proj.step_params:
        for field in ("subtype_markers", "target_cell_types", "slot_label", "module_markers", "polarization_markers"):
            proj.step_params[key].pop(field, None)
        _mark_step_stale(proj, step_num)
        proj.updated_at = datetime.now(timezone.utc)
        await proj.save()
    return _subtype_step_payload(proj, step_num)


@router.get(
    "/{project_id}/annotation/suggestions",
    summary="获取基于证据的 Step 6 注释 Copilot 建议",
    response_description="综合 Marker 打分与 SingleR 结果的带依据簇注释建议（人工审核仍保留最终决定权）",
)
async def get_annotation_suggestions(
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    await get_owned_project(project_id, user)
    from services.grounded_copilot import build_annotation_suggestions
    storage = get_storage()
    return await asyncio.to_thread(build_annotation_suggestions, storage, project_id)
