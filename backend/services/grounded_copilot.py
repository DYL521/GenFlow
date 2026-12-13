"""Deterministic, evidence-grounded annotation Copilot & Results drafter (v2.0.0).

Strictly grounded in on-disk audit JSONs (`step_XX_audit.json`), warning JSONs
(`*_warnings.json`), and real CSV tables produced by the deterministic pipeline.
Never fabricates statistics or bypasses human annotation review.
"""
from __future__ import annotations

import csv
import io
import json
from typing import Dict, List, Optional, Protocol


class EvidenceReader(Protocol):
    def read_text(self, key: str) -> str: ...


def _read_json(storage: EvidenceReader, key: str) -> Optional[object]:
    try:
        return json.loads(storage.read_text(key))
    except Exception:
        return None


def _read_csv_rows(storage: EvidenceReader, key: str, max_rows: int = 2000) -> List[dict]:
    try:
        raw = storage.read_text(key)
    except Exception:
        return []
    out: List[dict] = []
    for i, row in enumerate(csv.DictReader(io.StringIO(raw))):
        if i >= max_rows:
            break
        out.append(row)
    return out


def build_annotation_suggestions(storage: EvidenceReader, project_id: str) -> dict:
    """Synthesize evidence-backed cluster annotation recommendations for Step 6 review."""
    clusters = _read_json(storage, f"projects/{project_id}/results/06_cluster_summary.json")
    if not isinstance(clusters, list):
        return {"project_id": project_id, "suggestions": [], "evidence_files": []}

    singler_rows = _read_csv_rows(storage, f"projects/{project_id}/tables/06_singler_scores.csv")
    singler_by_cl: Dict[str, dict] = {str(r.get("cluster", "")): r for r in singler_rows}

    evidence_files = ["results/06_cluster_summary.json"]
    if singler_rows:
        evidence_files.append("tables/06_singler_scores.csv")

    suggestions: List[dict] = []
    for cl in clusters:
        cid = str(cl["cluster_id"]) if cl.get("cluster_id") is not None else ""
        marker_lbl = str(cl.get("suggested_type") or "Unknown")
        conf = cl.get("confidence")
        top_markers = list(cl.get("top_markers") or [])[:5]
        sr = singler_by_cl.get(cid)
        sr_lbl = (sr.get("singler_label") if sr else cl.get("singler_label")) or None
        consensus = (sr.get("consensus_status") if sr else cl.get("consensus_status")) or None

        needs_review = (marker_lbl == "Unknown") or (consensus == "conflict") or (
            isinstance(conf, (int, float)) and conf < 0.5
        )
        recommended = marker_lbl
        rationale_zh = f"Marker 模块打分预测为 {marker_lbl}（Top markers: {', '.join(top_markers) or '无'}）"
        rationale_en = f"Marker module scoring predicts {marker_lbl} (top markers: {', '.join(top_markers) or 'none'})"

        if sr_lbl and consensus == "agree":
            rationale_zh += f"；SingleR 参考图谱一致支持 ({sr_lbl})。"
            rationale_en += f"; corroborated by SingleR reference atlas ({sr_lbl})."
        elif sr_lbl and consensus == "conflict":
            rationale_zh += f"；但 SingleR 预测为 {sr_lbl}，存在跨引擎冲突，建议结合 DotPlot 人工复核。"
            rationale_en += f"; however SingleR predicts {sr_lbl} (cross-engine conflict — verify via DotPlot)."
            if marker_lbl == "Unknown":
                recommended = sr_lbl
        elif marker_lbl == "Unknown" and sr_lbl:
            recommended = sr_lbl
            rationale_zh += f"；Marker 置信度不足，可参考 SingleR 初值 {sr_lbl}。"
            rationale_en += f"; low marker confidence — consider SingleR candidate {sr_lbl}."

        suggestions.append({
            "cluster_id": cid,
            "cell_count": cl.get("cell_count"),
            "marker_label": marker_lbl,
            "singler_label": sr_lbl,
            "consensus_status": consensus,
            "recommended_label": recommended,
            "needs_manual_review": needs_review,
            "top_markers": top_markers,
            "rationale": {"zh": rationale_zh, "en": rationale_en},
            "evidence_sources": evidence_files,
        })

    return {
        "project_id": project_id,
        "total_clusters": len(suggestions),
        "needs_review_count": sum(1 for s in suggestions if s["needs_manual_review"]),
        "evidence_files": evidence_files,
        "suggestions": suggestions,
    }


def build_grounded_results_summary(storage: EvidenceReader, project_id: str, project_name: str = "") -> dict:
    """Generate audit-grounded bilingual Results prose with explicit file citations."""
    prefix = f"projects/{project_id}"
    audits: Dict[str, dict] = {}
    evidence: List[str] = []
    for step in range(1, 13):
        key = f"{prefix}/results/step_{step:02d}_audit.json"
        doc = _read_json(storage, key)
        if isinstance(doc, dict):
            audits[f"{step:02d}"] = doc
            evidence.append(f"results/step_{step:02d}_audit.json")

    warnings: List[dict] = []
    for wname in ("02_qc_warnings.json", "05_clustering_warnings.json", "06_annotation_warnings.json"):
        wdoc = _read_json(storage, f"{prefix}/results/{wname}")
        if isinstance(wdoc, dict) and wdoc:
            evidence.append(f"results/{wname}")
            for code, item in wdoc.items():
                if isinstance(item, dict):
                    warnings.append({"file": wname, "code": code, **item})

    prop_rows = _read_csv_rows(storage, f"{prefix}/tables/06_proportion_test.csv")
    if prop_rows:
        evidence.append("tables/06_proportion_test.csv")
    milo_rows = _read_csv_rows(storage, f"{prefix}/tables/06_milo_da_results.csv")
    if milo_rows:
        evidence.append("tables/06_milo_da_results.csv")

    qc_stats = (audits.get("02") or {}).get("stats") or {}
    ann_stats = (audits.get("06") or {}).get("stats") or {}
    cl_stats = (audits.get("05") or {}).get("stats") or {}

    zh_blocks: List[str] = []
    en_blocks: List[str] = []

    before = qc_stats.get("cells_before")
    before_text = f"{before:,}" if isinstance(before, int) else "—"
    if qc_stats.get("cells_after") is not None:
        zh_blocks.append(
            f"质控与数据规模：质控后共保留 {int(qc_stats['cells_after']):,} 个高质量细胞"
            f"（保留率 {qc_stats.get('retention_pct', '—')}%，原始 {before_text} 个细胞）[依据: step_02_audit.json]。"
        )
        en_blocks.append(
            f"Quality control retained {int(qc_stats['cells_after']):,} high-quality cells "
            f"({qc_stats.get('retention_pct', '—')}% of {before_text} initial droplets) [source: step_02_audit.json]."
        )

    if ann_stats.get("n_cell_types") is not None:
        top_t = ", ".join(ann_stats.get("top_types") or [])
        n_cl = cl_stats.get("n_clusters")
        zh_blocks.append(
            f"图谱注释：在 {n_cl if n_cl is not None else '—'} 个细胞簇中共注释出 {ann_stats['n_cell_types']} 种主要细胞类型"
            f"（主要群体包括 {top_t or '—'}）[依据: step_05_audit.json, step_06_audit.json]。"
        )
        en_blocks.append(
            f"Atlas annotation resolved {ann_stats['n_cell_types']} major cell types across "
            f"{n_cl if n_cl is not None else '—'} clusters (predominant lineages: {top_t or '—'}) [source: step_05_audit.json, step_06_audit.json]."
        )

    valid_props = []
    sig_props = []
    for row in prop_rows:
        try:
            fdr = float(row.get("FDR", ""))
        except (ValueError, TypeError):
            continue
        if 0 <= fdr <= 1:
            valid_props.append(row)
            if fdr < 0.05:
                sig_props.append(row)
    if valid_props:
        if sig_props:
            names = ", ".join(str(r.get("cell_type") or r.get("BaselineProp.clusters") or "") for r in sig_props[:5])
            zh_blocks.append(f"细胞比例变化：propeller 供体级检验发现 {len(sig_props)} 种细胞类型在组间显著变化（FDR < 0.05：{names}）[依据: 06_proportion_test.csv]。")
            en_blocks.append(f"Compositional testing (propeller) identified {len(sig_props)} significantly shifted cell types (FDR < 0.05: {names}) [source: 06_proportion_test.csv].")
        else:
            zh_blocks.append("细胞比例变化：propeller 供体级检验未发现 FDR < 0.05 的显著比例差异 [依据: 06_proportion_test.csv]。")
            en_blocks.append("Compositional testing (propeller) found no cell-type proportion shifts at FDR < 0.05 [source: 06_proportion_test.csv].")

    if len(valid_props) < len(prop_rows):
        zh_blocks.append("部分比例检验缺少有效 FDR，仅汇总可核验的记录。")
        en_blocks.append("Some proportion tests lack valid FDR values. Only valid records are summarized.")

    if ann_stats.get("milo_used"):
        zh_blocks.append(
            f"无聚类偏差邻域丰度：miloR 在 {ann_stats.get('milo_n_nhoods', '—')} 个 kNN 邻域中检测到 "
            f"{ann_stats.get('milo_n_sig', '—')} 个显著差异丰度邻域 [依据: step_06_audit.json]。"
        )
        en_blocks.append(
            f"Cluster-free neighborhood testing (miloR) detected {ann_stats.get('milo_n_sig', '—')} differentially abundant "
            f"neighborhoods out of {ann_stats.get('milo_n_nhoods', '—')} tested [source: step_06_audit.json]."
        )

    if warnings:
        zh_blocks.append(f"质控与审稿预警：流水线共记录 {len(warnings)} 项科研质量提示，解读结论前请逐一核查。")
        en_blocks.append(f"Quality guardrails recorded {len(warnings)} notice(s); review each warning before biological interpretation.")

    return {
        "project_id": project_id,
        "project_name": project_name,
        "grounded": True,
        "evidence_files": sorted(set(evidence)),
        "warnings_count": len(warnings),
        "warnings": warnings,
        "draft": {
            "zh": "\n\n".join(zh_blocks),
            "en": "\n\n".join(en_blocks),
        },
    }
