import re
import io
import csv
import json
import zipfile
from datetime import datetime, timezone
from html import escape
from pathlib import Path
from fastapi import APIRouter, HTTPException, Depends, Query, Body
from fastapi import Path as PathParam
from fastapi.responses import HTMLResponse, FileResponse, StreamingResponse
from pydantic import BaseModel
from typing import List, Optional
from beanie import PydanticObjectId

from models.project import (
    Project, GroupingConfig, GroupDef, SampleMeta, StepCache, STEP_DEFINITIONS, TISSUE_PRESETS,
)
from models.run import PipelineRun
from models.user import User
from schemas.project import (
    GroupingConfigIn,
    ProjectIn,
    ProjectOut,
    GroupingOut,
    SampleDeleteOut,
    ConfirmAnnotationIn,
    AnnotationConfirmOut,
    MarkersIn,
    MarkersOut,
    MarkersResetOut,
    AnnotationWarningsOut,
    AnnotationClustersOut,
    TablePreviewOut,
    AssetsOut,
    ResultZipIn,
    ProjectSummaryOut,
)
from services.jwt_service import get_current_user
from config import settings
from services.report_snapshot import write_snapshot_tables, safe_archive_file

_SAFE_FILENAME = re.compile(r'^[\w\-]+(\.[\w]+)?$')
_LINK_TAG_RE = re.compile(r'<link\b[^>]*>', re.IGNORECASE)
router = APIRouter()


# ── Helpers ──────────────────────────────────────────────────────────────────

def _aware_iso(dt) -> Optional[str]:
    """ISO string with an explicit UTC offset. Mongo round-trips datetimes as
    tz-naive UTC; without re-attaching tzinfo the bare ISO (e.g.
    `2026-06-03T12:38:00`) gets parsed by the browser as *local* time, which on
    a UTC+8 machine inflates "elapsed since start" by 8h. Mirrors runs.py._aware."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat()


async def _get_proj(project_id: str, user: User) -> Project:
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj or proj.user_id != user.id:
        raise HTTPException(404, "Project not found")
    return proj


async def _active_run(project_id: str) -> Optional[PipelineRun]:
    return await PipelineRun.find_one({
        "project_id": PydanticObjectId(project_id),
        "status": "running",
    })


_UNSET = object()


async def _proj_out(proj: Project, active=_UNSET) -> dict:
    # `active` may be supplied by the caller (batched lookup) to avoid an
    # N+1 query when serializing a list; otherwise fetch it per-project.
    if active is _UNSET:
        active = await _active_run(str(proj.id))
    cache = proj.step_cache or []
    any_step_running = any(c.status == "running" for c in cache)

    pipeline_status = "running" if active else "idle"

    # Annotation gate: step 6 done + user hasn't confirmed → paused state.
    # Surfaced separately so the UI can show a "Review annotations" CTA
    # instead of an ambiguous "partial".
    step6 = next((c for c in cache if c.step == 6), None)
    awaiting_review = (
        proj.require_annotation_review
        and step6 is not None
        and step6.status == "done"
        and not proj.annotation_confirmed
        and not any_step_running
        and pipeline_status == "idle"
        and not all(c.status in ("done", "skipped") for c in cache)
    )

    if pipeline_status == "running" or any_step_running:
        display = "running"
    elif awaiting_review:
        display = "awaiting_review"
    elif all(c.status in ("done", "skipped") for c in cache) and cache:
        display = "completed"
    elif any(c.status == "failed" for c in cache):
        display = "failed"
    elif any(c.status == "stale" for c in cache):
        display = "stale"
    elif any(c.status == "done" for c in cache):
        display = "partial"
    else:
        display = "idle"

    return {
        "id": str(proj.id),
        "name": proj.name,
        "description": proj.description,
        "tissue_preset": proj.tissue_preset,
        "grouping": proj.grouping,
        "created_at": _aware_iso(proj.created_at),
        "updated_at": _aware_iso(proj.updated_at),
        "result_url": proj.result_url,
        "pipeline_status": pipeline_status,
        "display_status": display,
        "can_run": pipeline_status == "idle" and not any_step_running,
        "current_run_id": str(proj.current_run_id) if proj.current_run_id else None,
        "steps_done": sum(1 for c in cache if c.status == "done"),
        "steps_total": len(cache),
        "step_cache": [
            {
                **c.model_dump(),
                # Per-step resolved params (defaults + user overrides). Without
                # this the /new page can't restore a saved config on a device
                # that has no localStorage draft — fromBackendStepParams reads
                # step_cache[*].params, which the frontend type already expects.
                "params": proj.get_step_params(c.step),
                "last_started_at": _aware_iso(c.last_started_at),
                "last_finished_at": _aware_iso(c.last_finished_at),
            }
            for c in cache
        ],
        "annotation_confirmed": proj.annotation_confirmed,
        "awaiting_annotation_review": awaiting_review,
        # Wall-clock start of the currently active run (None when idle) so
        # the Progress page can show "elapsed since pipeline started"
        # instead of "elapsed since page mount" — fixes the timer reset
        # on every reload bug.
        "current_run_started_at": _aware_iso(active.started_at) if active else None,
    }


# ── CRUD ─────────────────────────────────────────────────────────────────────

@router.post(
    "",
    summary="创建项目",
    response_description="创建成功后的项目详情",
    response_model=ProjectOut,
)
async def create_project(
    body: ProjectIn,
    user: User = Depends(get_current_user),
):
    if body.tissue_preset not in TISSUE_PRESETS:
        raise HTTPException(400, f"未知的组织预设：{body.tissue_preset}（可选：{', '.join(TISSUE_PRESETS)}）")
    now = datetime.now(timezone.utc)
    proj = Project(
        user_id=user.id,
        name=body.name,
        description=body.description,
        tissue_preset=body.tissue_preset,
        created_at=now,
        updated_at=now,
    )
    proj.init_step_cache()
    await proj.insert()
    return await _proj_out(proj)


@router.get(
    "",
    summary="列出当前用户的所有项目",
    response_description="项目列表",
    response_model=List[ProjectOut],
)
async def list_projects(user: User = Depends(get_current_user)):
    projects = await Project.find(Project.user_id == user.id).to_list()
    # Batch the running-run lookup into one query instead of one per project
    # (was N+1 — bench polls this list every few seconds).
    active_by_pid: dict = {}
    if projects:
        running = await PipelineRun.find({
            "project_id": {"$in": [p.id for p in projects]},
            "status": "running",
        }).to_list()
        for r in running:
            active_by_pid.setdefault(r.project_id, r)
    return [await _proj_out(p, active=active_by_pid.get(p.id)) for p in projects]


@router.get(
    "/{project_id}",
    summary="获取项目详情",
    response_description="项目详情",
    response_model=ProjectOut,
)
async def get_project(
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    proj = await _get_proj(project_id, user)
    return await _proj_out(proj)


@router.delete(
    "/{project_id}",
    summary="删除项目",
    response_description="删除结果",
)
async def delete_project(
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    """Hard-delete a project: its runs, its local storage tree, and the document.

    Blocked while a run is active so we never yank storage out from under a
    running pipeline. Local storage for a project is fully contained under
    `<root>/projects/<id>/` (inputs + results), so one rmtree cleans everything;
    OSS objects are left untouched (no bulk-delete wired) — the DB record and
    local files are the parts that accumulate on the workbench.
    """
    import shutil
    proj = await _get_proj(project_id, user)
    if await _active_run(project_id):
        raise HTTPException(400, "分析正在运行中，请等待完成或终止后再删除项目")

    if settings.local_storage_root:
        sr = Path(settings.local_storage_root).resolve()
        target = (sr / "projects" / project_id).resolve()
        # Path-safety: never rmtree outside the storage root (mirrors the
        # figure/table serving guards elsewhere in this module).
        if str(target).startswith(str(sr) + "/") and target.exists():
            shutil.rmtree(str(target), ignore_errors=True)

    await PipelineRun.find(PipelineRun.project_id == PydanticObjectId(project_id)).delete()
    await proj.delete()
    return {"status": "deleted", "id": project_id}


# ── Per-page UI drafts (cross-device continuation of unsaved work) ─────────────

_DRAFT_KEYS = {"annotation", "markers", "report"}
_MAX_DRAFT_BYTES = 512 * 1024


def _check_draft_key(key: str) -> None:
    if key not in _DRAFT_KEYS:
        raise HTTPException(404, "Unknown draft key")


@router.get("/{project_id}/drafts/{key}", summary="读取页面草稿")
async def get_draft(
    project_id: str = PathParam(description="项目 ID"),
    key: str = PathParam(description="草稿键：annotation | markers"),
    user: User = Depends(get_current_user),
):
    _check_draft_key(key)
    proj = await _get_proj(project_id, user)
    return {"key": key, "data": (proj.drafts or {}).get(key)}


@router.put("/{project_id}/drafts/{key}", summary="保存页面草稿")
async def put_draft(
    project_id: str = PathParam(description="项目 ID"),
    key: str = PathParam(description="草稿键：annotation | markers"),
    body: dict = Body(description="草稿内容，形如 {\"data\": <json>}"),
    user: User = Depends(get_current_user),
):
    _check_draft_key(key)
    await _get_proj(project_id, user)
    data = body.get("data")
    if len(json.dumps(data).encode("utf-8")) > _MAX_DRAFT_BYTES:
        raise HTTPException(413, "Draft too large")
    # Targeted $set so a draft write never clobbers concurrent edits to other
    # fields (grouping/params) on the same project document.
    await Project.get_motor_collection().update_one(
        {"_id": PydanticObjectId(project_id)},
        {"$set": {f"drafts.{key}": data}},
    )
    return {"status": "ok"}


@router.delete("/{project_id}/drafts/{key}", summary="清除页面草稿")
async def delete_draft(
    project_id: str = PathParam(description="项目 ID"),
    key: str = PathParam(description="草稿键：annotation | markers"),
    user: User = Depends(get_current_user),
):
    _check_draft_key(key)
    await _get_proj(project_id, user)
    await Project.get_motor_collection().update_one(
        {"_id": PydanticObjectId(project_id)},
        {"$unset": {f"drafts.{key}": ""}},
    )
    return {"status": "ok"}


@router.patch(
    "/{project_id}/grouping",
    summary="更新样本分组配置",
    response_description="更新后的分组配置",
    response_model=GroupingOut,
)
async def update_grouping(
    project_id: str = PathParam(description="项目 ID"),
    body: GroupingConfigIn = Body(description="样本分组配置"),
    user: User = Depends(get_current_user),
):
    proj = await _get_proj(project_id, user)
    active = await _active_run(project_id)
    if active:
        raise HTTPException(400, "分析正在运行中，请等待完成后再修改分组配置")

    # Reject empty samples list when there are already-uploaded samples on the
    # project — caller almost certainly sent a wrong-shape payload (e.g.
    # `{"grouping": {...}}` instead of the inner object), and silently wiping
    # the metadata while leaving the files in place caused B-04 corruption.
    if (proj.grouping and proj.grouping.samples) and not body.samples:
        raise HTTPException(
            422,
            "Refusing to clear all samples — pass the full samples array to "
            "intentionally wipe (or DELETE individual samples first).",
        )

    # Preserve oss_prefix — frontend doesn't carry it
    existing_prefix: dict[str, str] = {}
    if proj.grouping and proj.grouping.samples:
        for s in proj.grouping.samples:
            if s.oss_prefix:
                existing_prefix[s.sample_id] = s.oss_prefix

    proj.grouping = GroupingConfig(
        groups=[GroupDef(**g.model_dump()) for g in body.groups],
        samples=[SampleMeta(**s.model_dump()) for s in body.samples],
        control_group=body.control_group,
        disease_group=body.disease_group,
    )
    for s in proj.grouping.samples:
        if not s.oss_prefix and s.sample_id in existing_prefix:
            s.oss_prefix = existing_prefix[s.sample_id]

    proj.updated_at = datetime.now(timezone.utc)
    await proj.save()
    return {"id": str(proj.id), "grouping": proj.grouping}


# ── Sample management ─────────────────────────────────────────────────────────

@router.delete(
    "/{project_id}/samples/{sample_id}",
    summary="删除样本及其上传文件",
    response_description="删除结果",
    response_model=SampleDeleteOut,
)
async def delete_sample(
    project_id: str = PathParam(description="项目 ID"),
    sample_id: str = PathParam(description="样本 ID"),
    reset_steps: bool = Query(default=False, description="删除后是否重置所有步骤状态"),
    user: User = Depends(get_current_user),
):
    import shutil
    proj = await _get_proj(project_id, user)
    active = await _active_run(project_id)
    if active:
        raise HTTPException(400, "分析正在运行中，请等待完成后再删除样本")
    if not proj.grouping:
        raise HTTPException(404, "Sample not found")

    sample = next((s for s in proj.grouping.samples if s.sample_id == sample_id), None)
    if not sample:
        raise HTTPException(404, "Sample not found")

    if settings.local_storage_root and sample.oss_prefix:
        p = Path(settings.local_storage_root) / sample.oss_prefix.rstrip('/')
        if p.exists():
            shutil.rmtree(str(p), ignore_errors=True)

    collection = Project.get_motor_collection()
    await collection.update_one(
        {"_id": PydanticObjectId(project_id)},
        {"$pull": {"grouping.samples": {"sample_id": sample_id}}},
    )

    if reset_steps:
        proj_after = await Project.get(PydanticObjectId(project_id))
        if proj_after:
            proj_after.init_step_cache()
            proj_after.current_run_id = None
            proj_after.updated_at = datetime.now(timezone.utc)
            await proj_after.save()

    return {"status": "deleted", "sample_id": sample_id}


# ── Report endpoints ─────────────────────────────────────────────────────────

@router.get(
    "/{project_id}/report",
    summary="查看 HTML 报告",
    response_description="渲染后的 HTML 报告",
    response_class=HTMLResponse,
)
async def get_report(project_id: str = PathParam(description="项目 ID")):
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj:
        raise HTTPException(404, "Project not found")
    if not proj.result_url:
        raise HTTPException(400, "Report not ready")
    if settings.local_storage_root and not settings.oss_access_key_id:
        report_path = (
            Path(settings.local_storage_root) / "projects" / project_id / "report" / "index.html"
        )
        if not report_path.exists():
            raise HTTPException(404, "Report file not found")
        return HTMLResponse(content=report_path.read_text(encoding="utf-8"))
    raise HTTPException(501, "OSS report serving not implemented")


@router.get(
    "/{project_id}/report.pdf",
    summary="下载 PDF 报告",
    response_description="PDF 文件",
    response_class=FileResponse,
)
async def get_report_pdf(project_id: str = PathParam(description="项目 ID")):
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj:
        raise HTTPException(404, "Project not found")
    if not proj.result_url:
        raise HTTPException(400, "Report not ready")
    if settings.local_storage_root and not settings.oss_access_key_id:
        pdf = Path(settings.local_storage_root) / "projects" / project_id / "report" / "report.pdf"
        if not pdf.exists():
            raise HTTPException(404, "PDF not found")
        fname = f"GenFlow_report_{project_id[:8]}.pdf"
        return FileResponse(str(pdf), media_type="application/pdf", filename=fname)
    raise HTTPException(501, "OSS PDF serving not implemented")


@router.get(
    "/{project_id}/report.zip",
    summary="下载报告 zip 包",
    response_description="包含完整报告目录的 zip 文件",
    response_class=StreamingResponse,
)
async def get_report_zip(project_id: str = PathParam(description="项目 ID")):
    """Return the whole rendered report directory as a zip archive."""
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj:
        raise HTTPException(404, "Project not found")
    if not proj.result_url:
        raise HTTPException(400, "Report not ready")
    if settings.local_storage_root and not settings.oss_access_key_id:
        report_dir = Path(settings.local_storage_root) / "projects" / project_id / "report"
        if not report_dir.exists():
            raise HTTPException(404, "Report directory not found")
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
            for f in report_dir.rglob("*"):
                if f.is_file():
                    zf.write(f, f.relative_to(report_dir))
        buf.seek(0)
        fname = f"GenFlow_report_{project_id[:8]}.zip"
        return StreamingResponse(
            buf,
            media_type="application/zip",
            headers={"Content-Disposition": f"attachment; filename={fname}"},
        )
    raise HTTPException(501, "OSS report zip serving not implemented")


def _inline_report_css(html: str) -> str:
    """Replace Next.js stylesheet links with inline <style> blocks.

    The exported result-report.html is meant to be viewed offline.  Browser-side
    fetch() cannot read http://localhost CSS when the file is opened from
    file://, so the backend resolves the /_next/static/css/*.css URLs against
    the local Next.js build directory and inlines the contents.
    """
    # Try project-root relative paths first (works regardless of CWD), then
    # common container layouts and finally the current working directory.
    project_root = Path(__file__).resolve().parents[2]
    candidates = [
        project_root / "frontend" / ".next" / "static" / "css",
        project_root / ".next" / "static" / "css",
    ]
    cwd = Path.cwd()
    for rel in ("frontend/.next", ".next", "app/frontend/.next", "app/.next"):
        candidates.append(cwd / rel / "static" / "css")
    for absolute in ("/app/frontend/.next/static/css", "/app/.next/static/css"):
        candidates.append(Path(absolute))

    _HREF_RE = re.compile(r'\bhref=["\']([^"\']+)["\']', re.IGNORECASE)
    _REL_RE = re.compile(r'\brel=["\']([^"\']+)["\']', re.IGNORECASE)

    def replace_link(match: re.Match) -> str:
        tag = match.group(0)
        rel_match = _REL_RE.search(tag)
        href_match = _HREF_RE.search(tag)
        if not rel_match or rel_match.group(1).lower() != "stylesheet" or not href_match:
            return tag
        href = href_match.group(1)
        if "/_next/static/css/" not in href:
            return tag
        filename = href.split("/_next/static/css/")[-1].split("?")[0]
        if not _SAFE_FILENAME.match(filename):
            return tag
        for directory in candidates:
            css_path = directory / filename
            if css_path.is_file():
                try:
                    css = css_path.read_text(encoding="utf-8")
                    return f"<style>/* {escape(href)} */\n{css}</style>"
                except Exception:
                    continue
        return tag

    return _LINK_TAG_RE.sub(replace_link, html)


async def _build_result_zip(project_id: str, user: User, extra_manifest: Optional[dict] = None):
    proj = await _get_proj(project_id, user)
    if await _active_run(project_id):
        raise HTTPException(409, "Analysis is running; export after it finishes")
    if not (settings.local_storage_root and not settings.oss_access_key_id):
        raise HTTPException(501, "OSS result zip serving not implemented")

    sr = Path(settings.local_storage_root).resolve()
    base = (sr / "projects" / project_id).resolve()
    if not base.is_relative_to(sr) or not base.exists():
        raise HTTPException(404, "Project files not found")

    buf = io.BytesIO()
    include_dirs = ("figures", "tables", "results")
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for dirname in include_dirs:
            root = (base / dirname).resolve()
            if not root.exists() or not str(root).startswith(str(base)):
                continue
            for f in root.rglob("*"):
                if not safe_archive_file(f, base):
                    continue
                if dirname == "results" and f.suffix.lower() not in {".json", ".csv"}:
                    continue
                zf.write(f, f.relative_to(base))
        manifest_extra = dict(extra_manifest or {})
        html = manifest_extra.pop("report_html", None)
        zf.writestr("manifest.json", json.dumps({
            "project_id": project_id,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "project_updated_at": proj.updated_at.isoformat(),
            "step_cache": [c.model_dump(mode="json") for c in proj.step_cache],
            "contents": ["figures", "tables", "results/*.json", "results/*.csv", "table-pages"],
            **manifest_extra,
        }, ensure_ascii=False, indent=2))
        if isinstance(html, str) and html.strip():
            html = write_snapshot_tables(zf, _inline_report_css(html))
            zf.writestr("result-report.html", html)
    buf.seek(0)
    fname = f"GenFlow_result_{project_id[:8]}.zip"
    return StreamingResponse(
        buf,
        media_type="application/zip",
        headers={"Content-Disposition": f"attachment; filename={fname}"},
    )


@router.get(
    "/{project_id}/result.zip",
    summary="下载结果资源 zip 包",
    response_description="包含图表、表格、结果文件的 zip",
    response_class=StreamingResponse,
)
async def get_result_zip(
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    """Package the assets that power the unified /result page."""
    return await _build_result_zip(project_id, user)


@router.post(
    "/{project_id}/result.zip",
    summary="下载带前端报告配置的结果资源 zip 包",
    response_description="包含前端报告配置的结果 zip",
    response_class=StreamingResponse,
)
async def post_result_zip(
    project_id: str = PathParam(description="项目 ID"),
    body: ResultZipIn = Body(description="报告配置与 HTML"),
    user: User = Depends(get_current_user),
):
    """Package result assets plus the current browser-side report settings."""
    return await _build_result_zip(project_id, user, {
        "report_title": body.report_title,
        "report_config": body.report_config,
        "report_html": body.report_html,
    })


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
    proj = await _get_proj(project_id, user)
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
    "/{project_id}/summary",
    summary="获取项目结果摘要",
    response_description="项目 headline 指标汇总",
    response_model=ProjectSummaryOut,
)
async def get_project_summary(
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    """Aggregate the few headline numbers the Result page needs (cells, clusters,
    cell types, retention, duration) from on-disk audit JSONs so the page
    doesn't have to keep using mock fixtures. Returns null fields when a
    step hasn't run yet — frontend should fall back to its placeholders."""
    proj = await _get_proj(project_id, user)
    if not (settings.local_storage_root and not settings.oss_access_key_id):
        return {}
    import json as _json
    sr = Path(settings.local_storage_root).resolve()
    base = sr / "projects" / project_id / "results"

    def _read(p: Path):
        try:
            return _json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            return None

    parse = _read(base / "parse_stats.json") or {}
    qc = _read(base / "step_02_audit.json") or {}
    ann = _read(base / "step_06_audit.json") or {}
    clu = _read(base / "step_05_audit.json") or {}
    enr = _read(base / "step_08_audit.json") or {}

    def _fmt_duration(s: float) -> str:
        if not s:
            return ""
        h = int(s // 3600)
        m = int((s % 3600) // 60)
        return f"{h}h {m}min" if h else f"{m}min"

    # Pipeline wall-clock = sum of all step durations we can find.
    duration_sec = 0.0
    step_timings = []
    for n in range(1, 13):
        a = _read(base / f"step_{n:02d}_audit.json") or {}
        d = a.get("duration_sec")
        if isinstance(d, (int, float)):
            seconds = float(d)
            duration_sec += seconds
            step_name = next((name for step, name, _script in STEP_DEFINITIONS if step == n), f"Step {n:02d}")
            step_timings.append({
                "step": n,
                "name": step_name,
                "duration_sec": round(seconds, 1),
                "duration_human": _fmt_duration(seconds),
            })

    # DEG / pathway / cell-comm counts — scan the step-8/11/7 CSV outputs.
    # Each CSV's row count (minus header) is the natural metric. Failures
    # (missing file / unreadable) just leave the key absent so the frontend
    # falls back to mock.
    tables = sr / "projects" / project_id / "tables"
    def _count_csv_rows(name: str) -> int:
        fp = tables / name
        if not fp.exists():
            return 0
        try:
            with fp.open("rb") as fh:
                # subtract 1 for header; some files end with newline (don't count)
                lines = sum(1 for _ in fh)
                return max(0, lines - 1)
        except Exception:
            return 0

    total_degs = sum(
        _count_csv_rows(f.name) for f in tables.glob("08_deg_*.csv")
    ) if tables.exists() else 0
    go_terms = sum(_count_csv_rows(f.name) for f in tables.glob("08_go_*.csv")) if tables.exists() else 0
    kegg_terms = sum(_count_csv_rows(f.name) for f in tables.glob("08_kegg_*.csv")) if tables.exists() else 0
    significant_pathways = go_terms + kegg_terms

    # CellChat LR pair count — Step 7 dumps `07_cellchat_lr_pairs.csv` on success.
    # If CellChat was skipped (`07_cellchat_skipped.json` exists) report 0.
    lr_pairs = _count_csv_rows("07_cellchat_lr_pairs.csv")
    cellchat_skipped = (base / "07_cellchat_skipped.json").exists()
    samples_by_group = {}
    cells_by_group = {}
    for sample in (parse.get("samples") or {}).values():
        group = sample.get("group") or "Unknown"
        samples_by_group[group] = samples_by_group.get(group, 0) + 1
        cells_by_group[group] = cells_by_group.get(group, 0) + int(sample.get("cells") or 0)

    artifacts = []
    for c in proj.step_cache or []:
        for out in c.outputs:
            artifacts.append({
                "step": c.step,
                "step_name": c.name,
                "key": out.key,
                "filename": out.filename,
                "size_bytes": out.size_bytes,
                "file_type": out.file_type,
            })

    # Per-step resolved params (defaults + user overrides) — the actual values a
    # run used, for the report to display instead of hardcoded method text. The
    # project-level organism lives on step 1 and drives species everywhere.
    resolved_params = [
        {
            "step": n,
            "name": next((name for step, name, _s in STEP_DEFINITIONS if step == n), f"Step {n:02d}"),
            "params": proj.get_step_params(n),
        }
        for n in range(1, 13)
    ]

    return {
        "project_name": proj.name,
        "updated_at": _aware_iso(proj.updated_at),
        "total_cells": qc.get("stats", {}).get("cells_after") or parse.get("total_cells"),
        "samples": parse.get("n_samples"),
        "samples_by_group": samples_by_group,
        "cells_by_group": cells_by_group,
        "retained_pct": qc.get("stats", {}).get("retention_pct"),
        "clusters": clu.get("stats", {}).get("n_clusters"),
        "cell_types": ann.get("stats", {}).get("n_cell_types"),
        "top_types": ann.get("stats", {}).get("top_types") or [],
        "duration_sec": round(duration_sec, 1) if duration_sec else None,
        "duration_human": _fmt_duration(duration_sec),
        "step_timings": step_timings,
        "deg_cell_types": enr.get("stats", {}).get("cell_types_analysed") or [],
        "total_degs": total_degs or None,
        "significant_pathways": significant_pathways or None,
        "go_terms": go_terms or None,
        "kegg_terms": kegg_terms or None,
        "lr_pairs": lr_pairs or None,
        "cellchat_skipped": cellchat_skipped,
        "artifacts": artifacts,
        "step_params": resolved_params,
    }


@router.get(
    "/{project_id}/annotation/warnings",
    summary="获取注释审核警告",
    response_description="Step-6 自检警告信息",
    response_model=AnnotationWarningsOut,
)
async def get_annotation_warnings(
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    """Surface step-6 sanity-check warnings (FACS purity, Unknown%) for the
    AnnotationReview banner. Empty {} when no warnings emitted."""
    await _get_proj(project_id, user)
    if not (settings.local_storage_root and not settings.oss_access_key_id):
        return {}
    import json as _json
    sr = Path(settings.local_storage_root).resolve()
    fp = (sr / "projects" / project_id / "results" / "06_annotation_warnings.json").resolve()
    if not str(fp).startswith(str(sr)) or not fp.exists():
        return {}
    try:
        return _json.loads(fp.read_text(encoding="utf-8"))
    except Exception:
        return {}


@router.get(
    "/{project_id}/annotation/clusters",
    summary="获取每簇注释摘要",
    response_description="用于注释审核页面的簇注释数据",
    response_model=AnnotationClustersOut,
)
async def get_annotation_clusters(
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    """Serve per-cluster annotation summary written by step 6 (06_cluster_summary.json).

    Powers the AnnotationReview UI — frontend uses this to show real
    suggested labels + confidence + top markers instead of mock fixtures.
    Returns 404 if step 6 hasn't produced the file yet.
    """
    await _get_proj(project_id, user)
    if not (settings.local_storage_root and not settings.oss_access_key_id):
        raise HTTPException(501, "OSS cluster summary serving not implemented")
    import json as _json
    sr = Path(settings.local_storage_root).resolve()
    fp = (sr / "projects" / project_id / "results" / "06_cluster_summary.json").resolve()
    if not str(fp).startswith(str(sr)):
        raise HTTPException(403, "Access denied")
    if not fp.exists():
        raise HTTPException(404, "Cluster summary not generated yet — run step 6 first")
    try:
        clusters = _json.loads(fp.read_text(encoding="utf-8"))
    except Exception as e:
        raise HTTPException(500, f"Failed to parse cluster summary: {e}")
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
    proj = await _get_proj(project_id, user)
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
    proj = await _get_proj(project_id, user)
    if await _active_run(project_id):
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
    proj = await _get_proj(project_id, user)
    if await _active_run(project_id):
        raise HTTPException(400, "分析正在运行中，请等待完成后再修改 marker 库")
    if "6" in proj.step_params:
        proj.step_params["6"].pop("custom_markers", None)
        proj.step_params["6"]["marker_source"] = "builtin"
        _mark_step6_stale(proj)
        proj.updated_at = datetime.now(timezone.utc)
        await proj.save()
    return {"markers": proj.get_celltype_markers(), "is_custom": False}


@router.get(
    "/{project_id}/figures/{filename}",
    summary="下载图片文件",
    response_description="PNG 等图片文件",
    response_class=FileResponse,
)
async def get_figure(
    project_id: str = PathParam(description="项目 ID"),
    filename: str = PathParam(description="图片文件名"),
):
    if not _SAFE_FILENAME.match(filename):
        raise HTTPException(400, "Invalid filename")
    proj = await Project.get(PydanticObjectId(project_id))
    if not proj:
        raise HTTPException(404, "Project not found")
    if settings.local_storage_root and not settings.oss_access_key_id:
        sr = Path(settings.local_storage_root).resolve()
        fig = (sr / "projects" / project_id / "figures" / filename).resolve()
        if not str(fig).startswith(str(sr)):
            raise HTTPException(403, "Access denied")
        if not fig.exists():
            raise HTTPException(404, "Figure not found")
        return FileResponse(str(fig))
    raise HTTPException(501, "OSS figure serving not implemented")


@router.get(
    "/{project_id}/tables/{filename}",
    summary="预览 CSV 表格",
    response_description="CSV 文件的 JSON 预览",
    response_model=TablePreviewOut,
)
async def get_project_table(
    project_id: str = PathParam(description="项目 ID"),
    filename: str = PathParam(description="CSV 文件名"),
    limit: int = Query(default=80, description="每页行数，范围 1-300"),
    offset: int = Query(default=0, description="分页偏移量"),
    q: str = Query(default="", description="行内搜索关键字"),
    user: User = Depends(get_current_user),
):
    """Serve generated CSV outputs as a small JSON preview for the Result page."""
    await _get_proj(project_id, user)
    if not _SAFE_FILENAME.match(filename) or not filename.endswith(".csv"):
        raise HTTPException(400, "Invalid filename")
    if not (settings.local_storage_root and not settings.oss_access_key_id):
        raise HTTPException(501, "OSS table serving not implemented")

    limit = max(1, min(limit, 300))
    offset = max(0, offset)
    sr = Path(settings.local_storage_root).resolve()
    fp = (sr / "projects" / project_id / "tables" / filename).resolve()
    if not str(fp).startswith(str(sr)):
        raise HTTPException(403, "Access denied")
    if not fp.exists():
        raise HTTPException(404, "Table not found")

    with fp.open("r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        columns = reader.fieldnames or []
        rows = []
        total_rows = 0
        filtered_rows = 0
        needle = q.strip().lower()
        for row in reader:
            total_rows += 1
            if needle and not any(needle in str(value).lower() for value in row.values()):
                continue
            if filtered_rows >= offset and len(rows) < limit:
                rows.append(row)
            filtered_rows += 1

    return {
        "filename": filename,
        "columns": columns,
        "rows": rows,
        "total_rows": total_rows,
        "filtered_rows": filtered_rows,
        "offset": offset,
        "limit": limit,
        "q": q,
    }


@router.get(
    "/{project_id}/assets",
    summary="列出结果资源文件",
    response_description="项目的图片与表格文件名列表",
    response_model=AssetsOut,
)
async def get_project_assets(
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    """List generated figures and CSV tables for the unified Result page."""
    await _get_proj(project_id, user)
    if not (settings.local_storage_root and not settings.oss_access_key_id):
        raise HTTPException(501, "OSS asset listing not implemented")

    sr = Path(settings.local_storage_root).resolve()
    base = (sr / "projects" / project_id).resolve()
    if not str(base).startswith(str(sr)):
        raise HTTPException(403, "Access denied")

    def _names(dirname: str, suffix: str) -> List[str]:
        root = (base / dirname).resolve()
        if not root.exists() or not str(root).startswith(str(base)):
            return []
        return sorted(f.name for f in root.iterdir() if f.is_file() and f.name.endswith(suffix))

    return {
        "figures": _names("figures", ".png"),
        "tables": _names("tables", ".csv"),
    }
