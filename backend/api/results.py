"""Analysis results: HTML/PDF report, result bundles, summary, figures, tables, asset listing."""
import asyncio
import copy
import csv
import hashlib
import io
import json
import re
import zipfile
from collections import OrderedDict
from datetime import datetime, timezone
from html import escape
from pathlib import Path
from typing import List, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Response
from fastapi import Path as PathParam
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse

from api.project_common import active_run, aware_iso, get_owned_project
from config import settings
from models.project import STEP_DEFINITIONS, Project
from models.user import User
from schemas.project import (
    AssetsOut,
    ProjectSummaryOut,
    ResultZipIn,
    TablePreviewOut,
)
from services.evidence_snapshot import EvidenceChanged, EvidenceUnavailable
from services.jwt_service import get_current_user
from services.report_assistant import Question, answer
from services.report_params import read_report_params
from services.report_snapshot import safe_archive_file, write_snapshot_tables
from services.storage import (
    StorageBackend,
    StorageNotConfiguredError,
    get_storage,
    serve_storage_file,
)

_SAFE_FILENAME = re.compile(r'^[\w\-]+(\.[\w]+)?$')
_LINK_TAG_RE = re.compile(r'<link\b[^>]*>', re.IGNORECASE)
router = APIRouter()


# ── Report endpoints ─────────────────────────────────────────────────────────

@router.get(
    "/{project_id}/report",
    summary="查看 HTML 报告",
    response_description="渲染后的 HTML 报告",
    response_class=HTMLResponse,
)
async def get_report(
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    proj = await get_owned_project(project_id, user)
    if not proj.result_url:
        raise HTTPException(400, "Report not ready")
    try:
        storage = get_storage()
    except (StorageNotConfiguredError, NotImplementedError) as exc:
        raise HTTPException(503, str(exc)) from None
    key = f"projects/{project_id}/report/index.html"
    try:
        content = await asyncio.to_thread(storage.read_text, key)
    except FileNotFoundError:
        raise HTTPException(404, "Report file not found") from None
    except PermissionError:
        raise HTTPException(403, "Access denied") from None
    return HTMLResponse(content=content, headers={"Cache-Control": "private, no-store"})


@router.get(
    "/{project_id}/report.pdf",
    summary="下载 PDF 报告",
    response_description="PDF 文件",
    response_class=FileResponse,
)
async def get_report_pdf(
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    proj = await get_owned_project(project_id, user)
    if not proj.result_url:
        raise HTTPException(400, "Report not ready")
    try:
        storage = get_storage()
    except (StorageNotConfiguredError, NotImplementedError) as exc:
        raise HTTPException(503, str(exc)) from None
    key = f"projects/{project_id}/report/report.pdf"
    fname = f"GenFlow_report_{project_id[:8]}.pdf"
    return await serve_storage_file(storage, key, filename=fname, media_type="application/pdf")


def _zip_report_dir(report_dir: Path) -> io.BytesIO:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for f in report_dir.rglob("*"):
            if safe_archive_file(f, report_dir):
                zf.write(f, f.relative_to(report_dir))
    buf.seek(0)
    return buf


def _zip_remote_prefix(storage: StorageBackend, prefix: str) -> io.BytesIO:
    buf = io.BytesIO()
    objs = storage.list_objects(prefix)
    if not objs:
        raise FileNotFoundError(prefix)
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for obj in objs:
            rel = obj.key[len(prefix) :].lstrip("/")
            if not rel:
                continue
            zf.writestr(rel, storage.read_bytes(obj.key))
    buf.seek(0)
    return buf


@router.get(
    "/{project_id}/report.zip",
    summary="下载报告 zip 包",
    response_description="包含完整报告目录的 zip 文件",
    response_class=StreamingResponse,
)
async def get_report_zip(
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    """Return the whole rendered report directory as a zip archive."""
    proj = await get_owned_project(project_id, user)
    if not proj.result_url:
        raise HTTPException(400, "Report not ready")
    try:
        storage = get_storage()
    except (StorageNotConfiguredError, NotImplementedError) as exc:
        raise HTTPException(503, str(exc)) from None

    prefix = f"projects/{project_id}/report"
    local_dir = storage.resolve_local_path(prefix)
    if local_dir is not None:
        if not local_dir.exists():
            raise HTTPException(404, "Report directory not found")
        buf = await asyncio.to_thread(_zip_report_dir, local_dir)
    else:
        try:
            buf = await asyncio.to_thread(_zip_remote_prefix, storage, f"{prefix}/")
        except FileNotFoundError:
            raise HTTPException(404, "Report directory not found") from None

    fname = f"GenFlow_report_{project_id[:8]}.zip"
    return StreamingResponse(
        buf,
        media_type="application/zip",
        headers={"Content-Disposition": f"attachment; filename={fname}", "Cache-Control": "private, no-store"},
    )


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


def _package_result_zip(
    base: Path,
    project_id: str,
    project_updated_at: str,
    step_cache_json: list,
    extra_manifest: Optional[dict],
) -> io.BytesIO:
    buf = io.BytesIO()
    include_dirs = ("figures", "tables", "results")
    checksums: dict[str, str] = {}
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for dirname in include_dirs:
            root = (base / dirname).resolve()
            if not root.exists() or not root.is_relative_to(base):
                continue
            for f in sorted(root.rglob("*")):
                if not safe_archive_file(f, base):
                    continue
                if dirname == "results" and f.suffix.lower() not in {".json", ".csv"}:
                    continue
                rel = f.relative_to(base).as_posix()
                data = f.read_bytes()
                checksums[rel] = hashlib.sha256(data).hexdigest()
                zf.writestr(rel, data)
        manifest_extra = dict(extra_manifest or {})
        html = manifest_extra.pop("report_html", None)
        methods_md = manifest_extra.pop("materials_methods", None)
        if isinstance(methods_md, str) and methods_md.strip():
            m_bytes = methods_md.encode("utf-8")
            checksums["materials-and-methods.md"] = hashlib.sha256(m_bytes).hexdigest()
            zf.writestr("materials-and-methods.md", m_bytes)
        zf.writestr("manifest.json", json.dumps({
            "manifest_version": 2,
            "project_id": project_id,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "project_updated_at": project_updated_at,
            "step_cache": step_cache_json,
            "contents": ["figures", "tables", "results/*.json", "results/*.csv", "table-pages"],
            "checksums_sha256": checksums,
            **manifest_extra,
        }, ensure_ascii=False, indent=2))
        if isinstance(html, str) and html.strip():
            html = write_snapshot_tables(zf, _inline_report_css(html))
            zf.writestr("result-report.html", html)
    buf.seek(0)
    return buf


def _package_remote_result_zip(
    storage: StorageBackend,
    project_id: str,
    project_updated_at: str,
    step_cache_json: list,
    extra_manifest: Optional[dict] = None,
) -> io.BytesIO:
    buf = io.BytesIO()
    prefix = f"projects/{project_id}/"
    manifest_extra = dict(extra_manifest or {})
    html = manifest_extra.pop("report_html", None)
    methods_md = manifest_extra.pop("materials_methods", None)
    checksums: dict[str, str] = {}
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for folder in ("figures", "tables"):
            for obj in storage.list_objects(f"{prefix}{folder}/"):
                rel = obj.key[len(prefix) :]
                data = storage.read_bytes(obj.key)
                checksums[rel] = hashlib.sha256(data).hexdigest()
                zf.writestr(rel, data)
        for obj in storage.list_objects(f"{prefix}results/"):
            if obj.key.endswith((".json", ".csv")):
                rel = obj.key[len(prefix) :]
                data = storage.read_bytes(obj.key)
                checksums[rel] = hashlib.sha256(data).hexdigest()
                zf.writestr(rel, data)
        if isinstance(methods_md, str) and methods_md.strip():
            m_bytes = methods_md.encode("utf-8")
            checksums["materials-and-methods.md"] = hashlib.sha256(m_bytes).hexdigest()
            zf.writestr("materials-and-methods.md", m_bytes)
        zf.writestr("manifest.json", json.dumps({
            "manifest_version": 2,
            "project_id": project_id,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "project_updated_at": project_updated_at,
            "step_cache": step_cache_json,
            "contents": ["figures", "tables", "results/*.json", "results/*.csv", "table-pages"],
            "checksums_sha256": checksums,
            **manifest_extra,
        }, ensure_ascii=False, indent=2))
        if isinstance(html, str) and html.strip():
            html = write_snapshot_tables(zf, _inline_report_css(html))
            zf.writestr("result-report.html", html)
    buf.seek(0)
    return buf


_SUMMARY_CACHE_MAX = 64
_SUMMARY_CACHE: "OrderedDict[tuple[str, str], dict]" = OrderedDict()


def _project_cache_signature(proj, base: Optional[Path] = None) -> str:
    """Stable signature for summary and result.zip caching; invalidates whenever
    project metadata, step cache, or on-disk result files change."""
    parts = [
        str(getattr(proj, "name", "")),
        aware_iso(getattr(proj, "updated_at", None)) or "",
        str(bool(getattr(proj, "annotation_confirmed", False))),
        str(getattr(proj, "tissue_preset", "")),
    ]
    for c in getattr(proj, "step_cache", None) or []:
        parts.append(
            f"{getattr(c, 'step', '')}:{getattr(c, 'status', '')}:{bool(getattr(c, 'stale', False))}:"
            f"{getattr(c, 'last_run_id', '') or ''}:"
            f"{aware_iso(getattr(c, 'last_finished_at', None)) or ''}"
        )
    if base is not None and base.exists():
        latest_mtime_ns = 0
        file_count = 0
        for sub in ("results", "tables", "figures"):
            d = base / sub
            if not d.exists():
                continue
            try:
                for fp in d.iterdir():
                    if fp.is_file():
                        file_count += 1
                        mt = fp.stat().st_mtime_ns
                        if mt > latest_mtime_ns:
                            latest_mtime_ns = mt
            except OSError:
                pass
        parts.append(f"fs:{file_count}:{latest_mtime_ns}")
    return hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()[:24]


def _get_cached_summary(project_id: str, sig: str) -> Optional[dict]:
    key = (project_id, sig)
    hit = _SUMMARY_CACHE.get(key)
    if hit is None:
        return None
    _SUMMARY_CACHE.move_to_end(key)
    return copy.deepcopy(hit)


def _set_cached_summary(project_id: str, sig: str, payload: dict) -> None:
    key = (project_id, sig)
    _SUMMARY_CACHE[key] = copy.deepcopy(payload)
    _SUMMARY_CACHE.move_to_end(key)
    while len(_SUMMARY_CACHE) > _SUMMARY_CACHE_MAX:
        _SUMMARY_CACHE.popitem(last=False)


def _clear_summary_cache() -> None:
    _SUMMARY_CACHE.clear()


def _validate_asset_name(filename: str, allowed_exts: tuple[str, ...]) -> str:
    """Validate a single-segment figure/table filename against allowed extensions."""
    if not filename or "/" in filename or "\\" in filename or ".." in filename:
        raise HTTPException(400, "非法文件名")
    if not any(filename.lower().endswith(ext) for ext in allowed_exts):
        raise HTTPException(400, f"不支持的文件类型（允许：{', '.join(allowed_exts)}）")
    return filename


async def _build_result_zip_for_project(proj: Project, extra_manifest: Optional[dict] = None):
    project_id = str(proj.id)
    if await active_run(project_id):
        raise HTTPException(409, "Analysis is running; export after it finishes")
    try:
        storage = get_storage()
    except (StorageNotConfiguredError, NotImplementedError) as exc:
        raise HTTPException(503, str(exc)) from None

    fname = f"GenFlow_result_{project_id[:8]}.zip"
    headers = {"Content-Disposition": f"attachment; filename={fname}", "Cache-Control": "private, no-store"}

    base = storage.resolve_local_path(f"projects/{project_id}")
    if base is not None:
        if not base.exists():
            raise HTTPException(404, "Project files not found")
        if not extra_manifest:
            sig = _project_cache_signature(proj, base)
            cache_dir = base / ".cache"
            cached_zip = cache_dir / f"result_{sig}.zip"
            if cached_zip.exists() and cached_zip.is_file():
                return FileResponse(path=str(cached_zip), media_type="application/zip", filename=fname, headers={"Cache-Control": "private, no-store"})
            buf = await asyncio.to_thread(
                _package_result_zip,
                base,
                project_id,
                proj.updated_at.isoformat(),
                [c.model_dump(mode="json") for c in proj.step_cache],
                None,
            )
            try:
                cache_dir.mkdir(parents=True, exist_ok=True)
                for old in cache_dir.glob("result_*.zip"):
                    if old != cached_zip:
                        old.unlink(missing_ok=True)
                tmp_zip = cache_dir / f"result_{sig}.zip.tmp"
                tmp_zip.write_bytes(buf.getvalue())
                tmp_zip.replace(cached_zip)
                return FileResponse(path=str(cached_zip), media_type="application/zip", filename=fname, headers={"Cache-Control": "private, no-store"})
            except OSError:
                buf.seek(0)
                return StreamingResponse(buf, media_type="application/zip", headers=headers)
        buf = await asyncio.to_thread(
            _package_result_zip,
            base,
            project_id,
            proj.updated_at.isoformat(),
            [c.model_dump(mode="json") for c in proj.step_cache],
            extra_manifest,
        )
    else:
        buf = await asyncio.to_thread(
            _package_remote_result_zip,
            storage,
            project_id,
            proj.updated_at.isoformat(),
            [c.model_dump(mode="json") for c in proj.step_cache],
            extra_manifest,
        )
    return StreamingResponse(
        buf,
        media_type="application/zip",
        headers=headers,
    )


async def _build_result_zip(project_id: str, user: User, extra_manifest: Optional[dict] = None):
    proj = await get_owned_project(project_id, user)
    return await _build_result_zip_for_project(proj, extra_manifest=extra_manifest)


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
        "materials_methods": body.materials_methods,
    })


@router.get(
    "/{project_id}/summary",
    summary="获取项目结果摘要",
    response_description="项目 headline 指标汇总",
    response_model=ProjectSummaryOut,
)
async def get_project_summary(
    response: Response,
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    """Aggregate the few headline numbers the Result page needs (cells, clusters,
    cell types, retention, duration) from on-disk audit JSONs so the page
    doesn't have to keep using mock fixtures. Returns null fields when a
    step hasn't run yet — frontend should fall back to its placeholders."""
    proj = await get_owned_project(project_id, user)
    response.headers["Cache-Control"] = "private, no-store"
    return await build_project_summary(proj)


async def build_project_summary(proj: Project) -> dict:
    """Compute (or return cached) headline summary & audit payload for `proj`."""
    project_id = str(proj.id)
    if not (settings.local_storage_root and not settings.oss_access_key_id):
        return {}
    import json as _json
    sr = Path(settings.local_storage_root).resolve()
    proj_base = sr / "projects" / project_id
    cache_sig = _project_cache_signature(proj, proj_base)
    cached_summary = _get_cached_summary(project_id, cache_sig)
    if cached_summary is not None:
        return cached_summary
    base = proj_base / "results"

    def _read(p: Path):
        try:
            return _json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            return None

    parse = _read(base / "parse_stats.json") or {}
    qc = _read(base / "step_02_audit.json") or {}
    ann = _read(base / "step_06_audit.json") or {}
    override = (_read(base / "step_00_audit.json") or {}) if getattr(proj, "annotation_confirmed", False) else {}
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

    def _dedup_csvs(prefix: str) -> list[Path]:
        if not tables.exists():
            return []
        files = list(tables.glob(f"{prefix}*.csv"))
        suffixed = [f for f in files if "_vs_" in f.stem]
        return suffixed if suffixed else files

    total_degs = sum(_count_csv_rows(f.name) for f in _dedup_csvs("08_deg_"))
    go_terms = sum(_count_csv_rows(f.name) for f in _dedup_csvs("08_go_"))
    kegg_terms = sum(_count_csv_rows(f.name) for f in _dedup_csvs("08_kegg_"))
    significant_pathways = go_terms + kegg_terms

    # CellChat LR pair count — Step 7 dumps `07_cellchat_lr_pairs.csv` on success.
    # If CellChat was skipped (`07_cellchat_skipped.json` exists) report 0.
    lr_pairs = _count_csv_rows("07_cellchat_lr_pairs.csv")
    cellchat_skipped = (base / "07_cellchat_skipped.json").exists()
    samples_by_group = {}
    cells_by_group = {}
    incomplete_groups = set()
    for sample in (parse.get("samples") or {}).values():
        group = sample.get("group") or "Unknown"
        samples_by_group[group] = samples_by_group.get(group, 0) + 1
        if sample.get("cells") in (None, ""):
            incomplete_groups.add(group)
        else:
            cells_by_group[group] = cells_by_group.get(group, 0) + int(sample["cells"])
    for group in incomplete_groups:
        cells_by_group.pop(group, None)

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

    resolved_params = read_report_params(base)
    gene_harmonization = _read(base / "01_gene_harmonization.json")

    warnings_list: list[dict] = []
    severity_rank = {"high": 0, "medium": 1, "info": 2}
    for step_num, fname in (
        (1, "01_parse_warnings.json"),
        (2, "02_qc_warnings.json"),
        (5, "05_clustering_warnings.json"),
        (6, "06_annotation_warnings.json"),
        (8, "08_deg_warnings.json"),
    ):
        raw_w = _read(base / fname)
        if isinstance(raw_w, dict):
            for code, entry in raw_w.items():
                if not isinstance(entry, dict) or not entry.get("message"):
                    continue
                sev = str(entry.get("severity") or "medium").lower()
                if sev not in severity_rank:
                    sev = "medium"
                samples_raw = entry.get("samples") or []
                warnings_list.append({
                    "code": str(code),
                    "step": step_num,
                    "severity": sev,
                    "title": str(entry.get("title") or code),
                    "message": str(entry["message"]),
                    "samples": [str(s) for s in samples_raw] if isinstance(samples_raw, list) else [],
                })
    warnings_list.sort(key=lambda w: (severity_rank.get(w["severity"], 9), w["step"], w["code"]))

    override_stats = override.get("stats", {})
    input_cells = parse.get("total_cells")
    qc_cells = qc.get("stats", {}).get("cells_after")
    reviewed_cells = override_stats.get("n_cells_now")
    payload = {
        "project_name": proj.name,
        "updated_at": aware_iso(proj.updated_at),
        "input_cells": input_cells,
        "qc_cells": qc_cells,
        "reviewed_cells": reviewed_cells,
        "total_cells": next((n for n in (reviewed_cells, qc_cells, input_cells) if n is not None), None),
        "samples": parse.get("n_samples"),
        "samples_by_group": samples_by_group,
        "cells_by_group": cells_by_group,
        "retained_pct": qc.get("stats", {}).get("retention_pct"),
        "clusters": clu.get("stats", {}).get("n_clusters"),
        "cell_types": override_stats.get("n_cell_types") or ann.get("stats", {}).get("n_cell_types"),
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
        "warnings": warnings_list,
        "gene_harmonization": gene_harmonization if isinstance(gene_harmonization, dict) else None,
    }
    _set_cached_summary(project_id, cache_sig, payload)
    return payload


@router.get(
    "/{project_id}/figures/{filename}",
    summary="下载图片文件",
    response_description="PNG 等图片文件",
    response_class=FileResponse,
)
async def get_figure(
    project_id: str = PathParam(description="项目 ID"),
    filename: str = PathParam(description="图片文件名"),
    user: User = Depends(get_current_user),
):
    await get_owned_project(project_id, user)
    if not _SAFE_FILENAME.match(filename):
        raise HTTPException(400, "Invalid filename")
    try:
        storage = get_storage()
    except (StorageNotConfiguredError, NotImplementedError) as exc:
        raise HTTPException(503, str(exc)) from None
    key = f"projects/{project_id}/figures/{filename}"
    try:
        return await serve_storage_file(storage, key, filename=filename, inline=True)
    except PermissionError:
        raise HTTPException(403, "Access denied") from None


def _read_csv_preview_from_text(text: str, limit: int, offset: int, q: str) -> tuple[list[str], list[dict], int, int]:
    reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    columns = reader.fieldnames or []
    rows: list[dict] = []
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
    return columns, rows, total_rows, filtered_rows


def _read_csv_preview(fp: Path, limit: int, offset: int, q: str) -> tuple[list[str], list[dict], int, int]:
    with fp.open("r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        columns = reader.fieldnames or []
        rows: list[dict] = []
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
    return columns, rows, total_rows, filtered_rows


@router.get(
    "/{project_id}/tables/{filename}",
    summary="预览或下载 CSV 表格",
    response_description="CSV 文件的 JSON 预览或原始文件下载",
    response_model=TablePreviewOut,
)
async def get_project_table(
    response: Response,
    project_id: str = PathParam(description="项目 ID"),
    filename: str = PathParam(description="CSV 文件名"),
    limit: int = Query(default=80, description="每页行数，范围 1-300"),
    offset: int = Query(default=0, description="分页偏移量"),
    q: str = Query(default="", description="行内搜索关键字"),
    download: bool = Query(default=False, description="是否直接下载完整原始 CSV 文件"),
    user: User = Depends(get_current_user),
):
    """Serve generated CSV outputs as a small JSON preview (or full download) for the Result page."""
    await get_owned_project(project_id, user)
    response.headers["Cache-Control"] = "private, no-store"
    if not _SAFE_FILENAME.match(filename) or not filename.endswith(".csv"):
        raise HTTPException(400, "Invalid filename")
    try:
        storage = get_storage()
    except (StorageNotConfiguredError, NotImplementedError) as exc:
        raise HTTPException(503, str(exc)) from None

    limit = max(1, min(limit, 300))
    offset = max(0, offset)
    key = f"projects/{project_id}/tables/{filename}"

    if download:
        try:
            return await serve_storage_file(storage, key, filename=filename, media_type="text/csv; charset=utf-8")
        except PermissionError:
            raise HTTPException(403, "Access denied") from None

    local_fp = storage.resolve_local_path(key)
    if local_fp is not None:
        if not local_fp.exists():
            raise HTTPException(404, "Table not found")
        columns, rows, total_rows, filtered_rows = await asyncio.to_thread(
            _read_csv_preview, local_fp, limit, offset, q,
        )
    else:
        try:
            text = await asyncio.to_thread(storage.read_text, key)
        except FileNotFoundError:
            raise HTTPException(404, "Table not found") from None
        except PermissionError:
            raise HTTPException(403, "Access denied") from None
        columns, rows, total_rows, filtered_rows = await asyncio.to_thread(
            _read_csv_preview_from_text, text, limit, offset, q,
        )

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
    response: Response,
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    """List generated figures and CSV tables for the unified Result page."""
    await get_owned_project(project_id, user)
    response.headers["Cache-Control"] = "private, no-store"
    try:
        storage = get_storage()
    except (StorageNotConfiguredError, NotImplementedError) as exc:
        raise HTTPException(503, str(exc)) from None

    def _list_assets() -> dict:
        figs = sorted(
            Path(o.key).name
            for o in storage.list_objects(f"projects/{project_id}/figures/")
            if o.key.endswith(".png")
        )
        tabs = sorted(
            Path(o.key).name
            for o in storage.list_objects(f"projects/{project_id}/tables/")
            if o.key.endswith(".csv")
        )
        has_h5ad = storage.exists(f"projects/{project_id}/results/06_annotated.h5ad")
        return {"figures": figs, "tables": tabs, "has_h5ad": has_h5ad}

    return await asyncio.to_thread(_list_assets)


@router.get(
    "/{project_id}/export/h5ad",
    summary="下载标准化 .h5ad (AnnData) 文件",
    response_description="含原始 counts、归一化层、UMAP 与审核后注释元数据的 .h5ad 文件",
)
async def export_project_h5ad(
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    proj = await get_owned_project(project_id, user)
    try:
        storage = get_storage()
    except (StorageNotConfiguredError, NotImplementedError) as exc:
        raise HTTPException(503, str(exc)) from None

    key = f"projects/{project_id}/results/06_annotated.h5ad"
    if not await asyncio.to_thread(storage.exists, key):
        raise HTTPException(404, "尚未生成 .h5ad 导出文件，请开启 Step 6 的 export_h5ad 并重跑注释步骤")
    safe_name = re.sub(r"[^A-Za-z0-9._-]+", "_", proj.name or project_id).strip("_") or project_id
    return await serve_storage_file(
        storage,
        key,
        filename=f"{safe_name}_annotated.h5ad",
        media_type="application/octet-stream",
        inline=False,
    )


def _point_in_polygon(px: float, py: float, poly: List[List[float]]) -> bool:
    inside = False
    n = len(poly)
    if n < 3:
        return False
    j = n - 1
    for i in range(n):
        xi, yi = poly[i][0], poly[i][1]
        xj, yj = poly[j][0], poly[j][1]
        intersect = ((yi > py) != (yj > py)) and (
            px < (xj - xi) * (py - yi) / ((yj - yi) or 1e-12) + xi
        )
        if intersect:
            inside = not inside
        j = i
    return inside


def _load_umap_coords_sync(storage: StorageBackend, project_id: str) -> dict:
    key = f"projects/{project_id}/tables/06_umap_coords.csv"
    raw = storage.read_text(key)
    reader = csv.DictReader(io.StringIO(raw))
    x_list: List[float] = []
    y_list: List[float] = []
    barcodes: List[str] = []
    ct_map: dict[str, int] = {}
    grp_map: dict[str, int] = {}
    smp_map: dict[str, int] = {}
    ct_idx: List[int] = []
    grp_idx: List[int] = []
    smp_idx: List[int] = []

    def _intern(m: dict[str, int], val: str) -> int:
        if val not in m:
            m[val] = len(m)
        return m[val]

    for row in reader:
        try:
            xv = float(row.get("umap_1", ""))
            yv = float(row.get("umap_2", ""))
        except (ValueError, TypeError):
            continue
        x_list.append(xv)
        y_list.append(yv)
        barcodes.append(str(row.get("barcode") or ""))
        ct_idx.append(_intern(ct_map, str(row.get("cell_type") or "Unknown")))
        grp_idx.append(_intern(grp_map, str(row.get("group") or "")))
        smp_idx.append(_intern(smp_map, str(row.get("sample") or "")))

    return {
        "n_cells": len(x_list),
        "x": x_list,
        "y": y_list,
        "barcodes": barcodes,
        "cell_types": list(ct_map.keys()),
        "ct_idx": ct_idx,
        "groups": list(grp_map.keys()),
        "grp_idx": grp_idx,
        "samples": list(smp_map.keys()),
        "smp_idx": smp_idx,
    }


@router.get(
    "/{project_id}/umap-coords",
    summary="获取交互式 UMAP 压缩坐标索引",
)
async def get_umap_coords(
    response: Response,
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    await get_owned_project(project_id, user)
    response.headers["Cache-Control"] = "private, no-store"
    try:
        storage = get_storage()
    except (StorageNotConfiguredError, NotImplementedError) as exc:
        raise HTTPException(503, str(exc)) from None
    try:
        return await asyncio.to_thread(_load_umap_coords_sync, storage, project_id)
    except FileNotFoundError:
        raise HTTPException(404, "尚未生成交互式 UMAP 坐标索引 (06_umap_coords.csv)") from None


@router.post(
    "/{project_id}/umap-lasso-summary",
    summary="统计套索 (Lasso) 框选细胞群的组成",
)
async def summarize_umap_lasso(
    project_id: str = PathParam(description="项目 ID"),
    body: dict = Body(description="包含 polygon ([[x,y], ...]) 或 barcodes 列表"),
    user: User = Depends(get_current_user),
):
    await get_owned_project(project_id, user)
    try:
        storage = get_storage()
    except (StorageNotConfiguredError, NotImplementedError) as exc:
        raise HTTPException(503, str(exc)) from None
    try:
        coords = await asyncio.to_thread(_load_umap_coords_sync, storage, project_id)
    except FileNotFoundError:
        raise HTTPException(404, "尚未生成交互式 UMAP 坐标索引") from None

    poly = body.get("polygon")
    bc_filter = set(body.get("barcodes") or [])
    ct_counts: dict[str, int] = {}
    grp_counts: dict[str, int] = {}
    selected_barcodes: List[str] = []

    for i in range(coords["n_cells"]):
        matched = False
        if isinstance(poly, list) and len(poly) >= 3:
            matched = _point_in_polygon(coords["x"][i], coords["y"][i], poly)
        elif bc_filter:
            matched = coords["barcodes"][i] in bc_filter
        if matched:
            selected_barcodes.append(coords["barcodes"][i])
            ct = coords["cell_types"][coords["ct_idx"][i]]
            grp = coords["groups"][coords["grp_idx"][i]]
            ct_counts[ct] = ct_counts.get(ct, 0) + 1
            if grp:
                grp_counts[grp] = grp_counts.get(grp, 0) + 1

    total = len(selected_barcodes)
    return {
        "selected_cells": total,
        "total_cells": coords["n_cells"],
        "pct_of_total": round(100 * total / coords["n_cells"], 2) if coords["n_cells"] else 0.0,
        "by_cell_type": sorted(
            [{"label": k, "count": v, "pct": round(100 * v / total, 1) if total else 0.0} for k, v in ct_counts.items()],
            key=lambda x: -x["count"],
        ),
        "by_group": sorted(
            [{"label": k, "count": v, "pct": round(100 * v / total, 1) if total else 0.0} for k, v in grp_counts.items()],
            key=lambda x: -x["count"],
        ),
        "barcodes": selected_barcodes[:5000],
    }


@router.get(
    "/{project_id}/grounded-summary",
    summary="生成严格基于审计证据的双语 Results 解读草稿",
    response_description="附带数据文件溯源的双语结果解读草稿，零统计编造",
)
async def get_grounded_summary(
    project_id: str = PathParam(description="项目 ID"),
    user: User = Depends(get_current_user),
):
    proj = await get_owned_project(project_id, user)
    try:
        storage = get_storage()
    except (StorageNotConfiguredError, NotImplementedError) as exc:
        raise HTTPException(503, str(exc)) from None
    from services.grounded_copilot import build_grounded_results_summary
    return await asyncio.to_thread(build_grounded_results_summary, storage, project_id, proj.name)


@router.post("/{project_id}/copilot", summary="按问题查询本项目的只读证据")
async def ask_copilot(project_id: str, request: Question, user: User = Depends(get_current_user)):
    project = await get_owned_project(project_id, user)
    if await active_run(project_id) or any(step.stale for step in project.step_cache or []):
        raise HTTPException(409, "Project results are updating or stale")
    revision = _project_cache_signature(project)
    try:
        storage = get_storage()
    except (StorageNotConfiguredError, NotImplementedError) as exc:
        raise HTTPException(503, str(exc)) from None
    try:
        result = await answer(request, storage, project_id)
    except EvidenceUnavailable as exc:
        raise HTTPException(503, "Unable to verify report evidence") from exc
    except EvidenceChanged as exc:
        raise HTTPException(409, "Report evidence changed during the request") from exc
    latest = await get_owned_project(project_id, user)
    if (latest.current_run_id != project.current_run_id
            or _project_cache_signature(latest) != revision or await active_run(project_id)):
        raise HTTPException(409, "Project results changed during the request")
    return {**result, "run_id": str(project.current_run_id) if project.current_run_id else None,
            "revision": revision}


def _parse_float(val: object) -> Optional[float]:
    if val is None or val == "":
        return None
    try:
        return float(val)
    except (ValueError, TypeError):
        return None


def _query_project_genes_sync(tables_dir: Path, gene_list: List[str]) -> dict:
    upper_map = {g.upper(): g for g in gene_list}
    expr_fp = tables_dir / "06_gene_expression_summary.csv"
    if expr_fp.exists():
        records = []
        matched_set: set[str] = set()
        cell_types: set[str] = set()
        groups: set[str] = set()
        with expr_fp.open("r", encoding="utf-8", errors="replace", newline="") as f:
            reader = csv.DictReader(f)
            for row in reader:
                g_raw = (row.get("gene") or "").strip()
                if g_raw.upper() not in upper_map:
                    continue
                matched_set.add(g_raw.upper())
                ct = (row.get("cell_type") or "").strip()
                grp = (row.get("group") or "").strip()
                cell_types.add(ct)
                groups.add(grp)
                records.append({
                    "gene": g_raw,
                    "cell_type": ct,
                    "group": grp,
                    "avg_expr": _parse_float(row.get("avg_expr")),
                    "pct_expr": _parse_float(row.get("pct_expr")),
                })
        return {
            "source": "expression_matrix",
            "requested": gene_list,
            "matched": [g for g in gene_list if g.upper() in matched_set],
            "missing": [g for g in gene_list if g.upper() not in matched_set],
            "cell_types": sorted(cell_types),
            "groups": sorted(groups),
            "records": records,
        }

    # Fallback for completed runs that predate 06_gene_expression_summary.csv:
    # aggregate real marker (06_all_markers_wilcox.csv) and DEG (08_deg_*.csv) rows.
    records = []
    matched_set = set()
    markers_fp = tables_dir / "06_all_markers_wilcox.csv"
    if markers_fp.exists():
        with markers_fp.open("r", encoding="utf-8", errors="replace", newline="") as f:
            reader = csv.DictReader(f)
            for row in reader:
                g_raw = (row.get("gene") or "").strip()
                if g_raw.upper() not in upper_map:
                    continue
                matched_set.add(g_raw.upper())
                records.append({
                    "gene": g_raw,
                    "scope": "cluster_marker",
                    "label": f"Cluster {row.get('cluster', '?')}",
                    "avg_log2FC": _parse_float(row.get("avg_log2FC")),
                    "pct_1": _parse_float(row.get("pct.1")),
                    "pct_2": _parse_float(row.get("pct.2")),
                    "p_val_adj": _parse_float(row.get("p_val_adj")),
                })
    for deg_fp in sorted(tables_dir.glob("08_deg_*.csv")):
        label = deg_fp.stem.replace("08_deg_", "").replace("_vs_", " vs ").replace("_", " ")
        with deg_fp.open("r", encoding="utf-8", errors="replace", newline="") as f:
            reader = csv.DictReader(f)
            for row in reader:
                g_raw = (row.get("gene") or row.get("") or "").strip()
                if g_raw.upper() not in upper_map:
                    continue
                matched_set.add(g_raw.upper())
                records.append({
                    "gene": g_raw,
                    "scope": "deg",
                    "label": label,
                    "avg_log2FC": _parse_float(row.get("avg_log2FC")),
                    "pct_1": _parse_float(row.get("pct.1")),
                    "pct_2": _parse_float(row.get("pct.2")),
                    "p_val_adj": _parse_float(row.get("p_val_adj")),
                })
    return {
        "source": "marker_deg_index",
        "requested": gene_list,
        "matched": [g for g in gene_list if g.upper() in matched_set],
        "missing": [g for g in gene_list if g.upper() not in matched_set],
        "cell_types": [],
        "groups": [],
        "records": records,
    }


@router.get(
    "/{project_id}/genes/query",
    summary="在线查询指定基因的表达与差异统计",
    response_description="基因在各细胞类型/聚类中的真实表达或差异统计",
)
async def query_project_genes(
    response: Response,
    project_id: str = PathParam(description="项目 ID"),
    genes: str = Query(default="", description="逗号或空格分隔的基因符号（最多 10 个）"),
    user: User = Depends(get_current_user),
):
    await get_owned_project(project_id, user)
    response.headers["Cache-Control"] = "private, no-store"
    try:
        storage = get_storage()
    except (StorageNotConfiguredError, NotImplementedError) as exc:
        raise HTTPException(503, str(exc)) from None

    raw_tokens = [tok.strip() for tok in genes.replace(",", " ").split() if tok.strip()]
    seen: set[str] = set()
    gene_list: List[str] = []
    for tok in raw_tokens:
        if tok.upper() not in seen:
            seen.add(tok.upper())
            gene_list.append(tok)
        if len(gene_list) >= 10:
            break
    if not gene_list:
        raise HTTPException(400, "Provide at least one gene symbol")

    local_tables = storage.resolve_local_path(f"projects/{project_id}/tables")
    if local_tables is not None:
        if not local_tables.exists():
            return {
                "source": "unavailable",
                "requested": gene_list,
                "matched": [],
                "missing": gene_list,
                "cell_types": [],
                "groups": [],
                "records": [],
            }
        return await asyncio.to_thread(_query_project_genes_sync, local_tables, gene_list)

    def _query_remote() -> dict:
        upper_map = {g.upper(): g for g in gene_list}
        prefix = f"projects/{project_id}/tables/"
        expr_key = f"{prefix}06_gene_expression_summary.csv"
        if storage.exists(expr_key):
            records = []
            matched_set: set[str] = set()
            cell_types: set[str] = set()
            groups: set[str] = set()
            reader = csv.DictReader(io.StringIO(storage.read_text(expr_key)))
            for row in reader:
                g_raw = (row.get("gene") or "").strip()
                if g_raw.upper() not in upper_map:
                    continue
                matched_set.add(g_raw.upper())
                ct = (row.get("cell_type") or "").strip()
                grp = (row.get("group") or "").strip()
                cell_types.add(ct)
                groups.add(grp)
                records.append({
                    "gene": g_raw,
                    "cell_type": ct,
                    "group": grp,
                    "avg_expr": _parse_float(row.get("avg_expr")),
                    "pct_expr": _parse_float(row.get("pct_expr")),
                })
            return {
                "source": "expression_matrix",
                "requested": gene_list,
                "matched": [g for g in gene_list if g.upper() in matched_set],
                "missing": [g for g in gene_list if g.upper() not in matched_set],
                "cell_types": sorted(cell_types),
                "groups": sorted(groups),
                "records": records,
            }
        records = []
        matched_set = set()
        markers_key = f"{prefix}06_all_markers_wilcox.csv"
        if storage.exists(markers_key):
            for row in csv.DictReader(io.StringIO(storage.read_text(markers_key))):
                g_raw = (row.get("gene") or "").strip()
                if g_raw.upper() not in upper_map:
                    continue
                matched_set.add(g_raw.upper())
                records.append({
                    "gene": g_raw,
                    "scope": "cluster_marker",
                    "label": f"Cluster {row.get('cluster', '?')}",
                    "avg_log2FC": _parse_float(row.get("avg_log2FC")),
                    "pct_1": _parse_float(row.get("pct.1")),
                    "pct_2": _parse_float(row.get("pct.2")),
                    "p_val_adj": _parse_float(row.get("p_val_adj")),
                })
        for obj in storage.list_objects(f"{prefix}08_deg_"):
            if not obj.key.endswith(".csv"):
                continue
            label = Path(obj.key).stem.replace("08_deg_", "").replace("_vs_", " vs ").replace("_", " ")
            for row in csv.DictReader(io.StringIO(storage.read_text(obj.key))):
                g_raw = (row.get("gene") or row.get("") or "").strip()
                if g_raw.upper() not in upper_map:
                    continue
                matched_set.add(g_raw.upper())
                records.append({
                    "gene": g_raw,
                    "scope": "deg",
                    "label": label,
                    "avg_log2FC": _parse_float(row.get("avg_log2FC")),
                    "pct_1": _parse_float(row.get("pct.1")),
                    "pct_2": _parse_float(row.get("pct.2")),
                    "p_val_adj": _parse_float(row.get("p_val_adj")),
                })
        return {
            "source": "marker_deg_index",
            "requested": gene_list,
            "matched": [g for g in gene_list if g.upper() in matched_set],
            "missing": [g for g in gene_list if g.upper() not in matched_set],
            "cell_types": [],
            "groups": [],
            "records": records,
        }

    return await asyncio.to_thread(_query_remote)
