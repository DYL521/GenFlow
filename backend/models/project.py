from __future__ import annotations
from datetime import datetime, timezone
from typing import Optional, List
from beanie import Document, PydanticObjectId
from pydantic import BaseModel, Field


# ── Shared sub-models ────────────────────────────────────────────────────────

class GroupDef(BaseModel):
    name: str
    color: str

class SampleMeta(BaseModel):
    sample_id: str
    name: str
    group: str
    oss_prefix: Optional[str] = None

class GroupingConfig(BaseModel):
    groups: List[GroupDef] = []
    samples: List[SampleMeta] = []
    control_group: Optional[str] = None
    disease_group: Optional[str] = None

class FileRef(BaseModel):
    key: str
    filename: str
    size_bytes: int = 0
    file_type: str   # rds | png | pdf | csv | html | log


# ── Step cache (denormalised snapshot for fast UI reads) ─────────────────────

class StepCache(BaseModel):
    """Mirrors the last-known state of each step; updated after every step transition."""
    step: int
    name: str
    status: str = "pending"   # pending|ready|running|done|failed|stale
    stale: bool = False
    run_count: int = 0
    outputs: List[FileRef] = []
    last_started_at: Optional[datetime] = None
    last_finished_at: Optional[datetime] = None
    last_run_id: Optional[str] = None   # str(ObjectId)
    error_message: str = ""
    log_key: str = ""

    @property
    def duration_seconds(self) -> Optional[float]:
        if self.last_started_at and self.last_finished_at:
            return (self.last_finished_at - self.last_started_at).total_seconds()
        return None


# ── Project (config + cache, no runtime state) ───────────────────────────────

class Project(Document):
    user_id: PydanticObjectId
    name: str
    description: str = ""
    grouping: Optional[GroupingConfig] = None

    # Per-step user-configured params: {"1": {...}, "2": {...}, ...}
    step_params: dict = {}

    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))

    # Denormalised step state for fast UI rendering
    step_cache: List[StepCache] = []

    # Points to the most recent PipelineRun (any status)
    current_run_id: Optional[PydanticObjectId] = None

    result_url: Optional[str] = None

    # Annotation review gate: pipeline_flow pauses after step 6 until the user
    # confirms (or overrides) the auto-annotation via AnnotationReview. Reset
    # to False whenever step 6 reruns so a re-annotated project re-enters the
    # review queue. Skipping the gate is opt-in via require_annotation_review.
    annotation_confirmed: bool = False
    require_annotation_review: bool = True

    # User edits captured at AnnotationReview time. Applied by
    # `06b_apply_overrides.R` before step 7 runs, so downstream subtype/DEG
    # analyses see the human-curated cell types, not the auto-annotated ones.
    # Shape: [{ "cluster_id": str, "action": "rename"|"merge"|"drop",
    #           "new_label": str?, "merge_into": str? }]
    annotation_overrides: List[dict] = []

    def init_step_cache(self):
        """Populate step_cache with all 12 steps in pending/ready state."""
        self.step_cache = [
            StepCache(step=num, name=name,
                      status="ready" if num == 1 else "pending")
            for num, name, _ in STEP_DEFINITIONS
        ]

    def get_step_params(self, step_num: int) -> dict:
        defaults = dict(STEP_DEFAULT_PARAMS.get(step_num, {}))
        defaults.update(self.step_params.get(str(step_num), {}))
        return defaults

    # ── Cell-type marker library (step 6) ────────────────────────────────────
    # The marker gene sets that drive auto-annotation live only in
    # r_scripts/06_annotation.R. We surface them here so the frontend can edit
    # them per-project; the resolved library is injected into step-6 params by
    # flows.pipeline._get_merged_params and consumed by 06_annotation.R.
    def has_custom_markers(self) -> bool:
        custom = (self.step_params.get("6") or {}).get("custom_markers")
        return bool(isinstance(custom, dict) and len(custom) > 0)

    def get_celltype_markers(self) -> dict:
        """Effective marker library: the user's edited set if present, else the
        builtin default (DEFAULT_CELLTYPE_MARKERS)."""
        custom = (self.step_params.get("6") or {}).get("custom_markers")
        if isinstance(custom, dict) and len(custom) > 0:
            return custom
        return {k: list(v) for k, v in DEFAULT_CELLTYPE_MARKERS.items()}

    class Settings:
        name = "projects"


# ── Pipeline step catalogue ──────────────────────────────────────────────────

STEP_DEFAULT_PARAMS: dict = {
    1:  {"min_cells": 3, "min_features": 200, "genome": "GRCh38"},
    2:  {"min_genes": 500, "max_genes": 6000, "max_mt_pct": 20, "max_percent_hb": 100,
        "decontx_enable": True, "doublet_enable": True},
    3:  {"method": "LogNormalize", "n_variable_features": 2000,
        "scale_factor": 10000, "regress_vars": ["percent.mt"],
        "cellcycle_score": True},  # LogNormalize is more memory-efficient for large cohorts
    4:  {"enable_harmony": True, "batch_key": "sample", "theta": 2, "max_iter": 20},
    5:  {"n_pcs": 30, "resolution": 0.5, "n_neighbors": 20, "cluster_algo": "Louvain"},
    6:  {"marker_source": "builtin", "min_pct": 0.25, "min_logfc": 0.25,
        "top_markers_per_cluster": 10, "confidence_min": 0.3, "proportion_test": True},
    7:  {"database": "human", "min_cells": 10, "compute_centrality": True,
        "db_subset": ["Secreted Signaling", "ECM-Receptor", "Cell-Cell Contact"]},
    8:  {"organism": "human", "deg_method": "pseudobulk", "deg_test": "wilcox",
        "pvalue_cutoff": 0.05, "qvalue_cutoff": 0.2,
        "p_adj_method": "BH", "top_terms": 20, "gsea_enable": True},
    9:  {"subtype_resolution": 0.3, "enabled": True},
    10: {"subtype_resolution": 0.3, "enabled": True},
    11: {"subtype_resolution": 0.3, "enabled": True, "polarization_score": True},
    12: {"title": ""},
}

STEP_PARAM_SCHEMA: dict = {
    1: [
        {"key": "min_cells",    "label": "最少细胞数",      "type": "int",    "desc": "基因至少在几个细胞中表达"},
        {"key": "min_features", "label": "最少基因数",      "type": "int",    "desc": "细胞至少检测到几个基因"},
        {"key": "genome",       "label": "参考基因组",      "type": "select", "options": ["GRCh38", "GRCm38"], "desc": "物种参考基因组版本"},
    ],
    2: [
        {"key": "min_genes",      "label": "最少基因数",           "type": "int",   "desc": "过滤低质量细胞"},
        {"key": "max_genes",      "label": "最多基因数",           "type": "int",   "desc": "过滤双联体"},
        {"key": "max_mt_pct",     "label": "线粒体比例上限 (%)",   "type": "float", "desc": "过滤死亡细胞"},
        {"key": "max_percent_hb", "label": "血红蛋白比例上限 (%)", "type": "float", "desc": "100=关闭；血液污染时下调"},
    ],
    3: [
        {"key": "method",               "label": "标准化方法", "type": "select", "options": ["LogNormalize", "SCTransform"], "desc": "SCTransform 适合多样本"},
        {"key": "n_variable_features",  "label": "高变基因数", "type": "int",    "desc": "用于降维的特征基因数"},
        {"key": "scale_factor",         "label": "缩放因子",   "type": "int",    "desc": "仅 LogNormalize 使用"},
        {"key": "regress_vars",         "label": "回归变量",   "type": "multi",  "options": ["percent.mt", "nCount_RNA", "S.Score", "G2M.Score"], "desc": "ScaleData/SCTransform 回归掉的变量"},
    ],
    4: [
        {"key": "enable_harmony", "label": "启用 Harmony", "type": "bool",  "desc": "多样本时建议开启"},
        {"key": "batch_key",      "label": "批次字段",     "type": "str",   "desc": "样本元数据中表示批次的列名"},
        {"key": "theta",          "label": "Theta 系数",   "type": "float", "desc": "越大批次矫正越激进"},
        {"key": "max_iter",       "label": "最大迭代次数", "type": "int",   "desc": "Harmony 最大迭代数"},
    ],
    5: [
        {"key": "n_pcs",        "label": "PCA 主成分数", "type": "int",    "desc": "建议 20-50"},
        {"key": "resolution",   "label": "聚类分辨率",   "type": "float",  "desc": "越大聚类数越多 (0.1-2.0)"},
        {"key": "n_neighbors",  "label": "近邻数",       "type": "int",    "desc": "UMAP 近邻数 (10-30)"},
        {"key": "cluster_algo", "label": "聚类算法",     "type": "select", "options": ["Louvain", "Leiden"], "desc": "Leiden 更稳定，需 leidenalg；缺失时回退 Louvain"},
    ],
    6: [
        {"key": "marker_source", "label": "标记基因库",     "type": "select", "options": ["builtin", "custom"], "desc": "builtin 为内置肝脏细胞库"},
        {"key": "min_pct",       "label": "最低表达比例",   "type": "float",  "desc": "marker 基因最低表达细胞比例"},
        {"key": "min_logfc",     "label": "Marker log2FC 阈值", "type": "float", "desc": "FindAllMarkers logfc.threshold"},
        {"key": "top_markers_per_cluster", "label": "每簇 top N marker", "type": "int", "desc": "dotplot 每簇展示的 marker 数"},
    ],
    7: [
        {"key": "database",  "label": "CellChat 数据库", "type": "select", "options": ["human", "mouse"], "desc": "对应物种的配受体数据库"},
        {"key": "db_subset", "label": "LR 数据库子集",   "type": "multi",  "options": ["Secreted Signaling", "ECM-Receptor", "Cell-Cell Contact"], "desc": "纤维化研究建议包含 ECM-Receptor"},
        {"key": "min_cells", "label": "最少细胞数",      "type": "int",    "desc": "细胞类型至少需要的细胞数"},
        {"key": "compute_centrality", "label": "计算信号中心度", "type": "bool", "desc": "netAnalysis_computeCentrality"},
    ],
    8: [
        {"key": "organism",       "label": "物种",       "type": "select", "options": ["human", "mouse"], "desc": "GO/KEGG 注释物种"},
        {"key": "deg_test",       "label": "差异检验方法", "type": "select", "options": ["wilcox", "MAST", "DESeq2", "t"], "desc": "MAST/DESeq2 需对应包；缺失时回退 wilcox"},
        {"key": "pvalue_cutoff",  "label": "P 值阈值",   "type": "float",  "desc": "富集显著性阈值"},
        {"key": "qvalue_cutoff",  "label": "Q 值阈值",   "type": "float",  "desc": "FDR 校正后阈值"},
        {"key": "p_adj_method",   "label": "多重检验校正", "type": "select", "options": ["BH", "bonferroni", "holm", "BY", "none"], "desc": "富集 p 值校正方法"},
        {"key": "top_terms",      "label": "展示 top N 富集项", "type": "int", "desc": "dotplot 展示的富集条目数"},
    ],
    9:  [{"key": "subtype_resolution", "label": "亚群分辨率", "type": "float", "desc": "EC 亚群聚类分辨率"},
        {"key": "enabled", "label": "运行此步骤", "type": "bool", "desc": "关闭则跳过 EC 亚群分析"}],
    10: [{"key": "subtype_resolution", "label": "亚群分辨率", "type": "float", "desc": "LSEC 亚群聚类分辨率"},
        {"key": "enabled", "label": "运行此步骤", "type": "bool", "desc": "关闭则跳过 LSEC 亚群分析"}],
    11: [{"key": "subtype_resolution", "label": "亚群分辨率", "type": "float", "desc": "Mac 亚群聚类分辨率"},
        {"key": "enabled", "label": "运行此步骤", "type": "bool", "desc": "关闭则跳过 Mac 亚群分析"},
        {"key": "polarization_score", "label": "M1/M2 极化评分", "type": "bool", "desc": "计算巨噬细胞 M1/M2 模块评分"}],
    12: [{"key": "title", "label": "报告标题", "type": "str", "desc": "留空则使用项目名称"}],
}

# ── Default cell-type marker library ─────────────────────────────────────────
# Consumed by r_scripts/06_annotation.R for marker-based auto-annotation.
# This is the project's canonical default classification; users may override it
# per-project via PUT /api/projects/{id}/annotation/markers. Keep gene symbols
# as HGNC where possible — 06_annotation.R intersects them against the object's
# rownames, so unmatched symbols are simply ignored (no error).
# Step-6 auto-annotation library: MAJOR cell lineages only. The keys are the
# `cell_type` values written onto the Seurat object, and downstream steps key off
# them by exact string — 08_enrichment_comp.R / 09_ec_subtype.R / 10_lsec_subtype.R
# / 11_mac_subtype.R / 07_cellchat.R expect "EC", "LSEC", "Macrophage", "T_cell".
# So the names here MUST match that contract (this is why the old plural
# "Endothelial_cells"/"Macrophages"/"T_cells" keys — and the missing "LSEC" —
# silently zeroed out every downstream analysis).
#
# Subtypes are intentionally NOT here: mixing sub-lineages (PV/CV/Ly EC, LSEC
# zones, Kupffer, mono-derived Mac) into the same which.max competition splits
# the endothelial/macrophage signal across many overlapping sets, collapsing
# real EC clusters to "Unknown". Subtyping is done later by steps 9/10/11, which
# carry their own marker panels (see DEFAULT_SUBTYPE_MARKERS below for reference).
DEFAULT_CELLTYPE_MARKERS: dict = {
    "Hepatocyte":  ["ALB", "APOA1", "APOC3", "TTR", "TF", "TAT", "CYP2E1", "ASGR1"],
    "EC":          ["PECAM1", "VWF", "CDH5", "CD34", "ENG", "KDR", "FLT1", "EGFL7"],
    "LSEC":        ["CLEC4G", "CLEC4M", "STAB2", "FCN2", "FCN3", "OIT3", "LYVE1", "CRHBP"],
    "Macrophage":  ["CD68", "CD163", "CD14", "LYZ", "CST3", "AIF1", "C1QA", "C1QB", "MARCO"],
    "T_cell":      ["CD3D", "CD3E", "CD3G", "TRAC", "CD2", "IL7R", "CD8A", "CD4"],
    "B_cell":      ["MS4A1", "CD79A", "CD79B", "CD19", "IGHM", "BANK1"],
    "NK_cell":     ["GNLY", "NKG7", "KLRD1", "NCAM1", "FGFBP2", "PRF1", "GZMB"],
    "Fibroblast":  ["COL1A1", "COL1A2", "COL3A1", "DCN", "LUM", "PDGFRB", "ACTA2",
                    "RGS5", "TAGLN", "MYL9"],
}

# Reference sub-lineage panels. NOT used by step 6. Steps 9/10/11 currently
# hardcode their own subtype markers; kept here so the taxonomy is documented in
# one place and can be unified later without re-deriving gene sets.
DEFAULT_SUBTYPE_MARKERS: dict = {
    # EC subpopulations
    "PV_ECs":       ["RAMP3", "INMT", "DNASE1L3", "LIFR", "PTGDS", "C7", "CTGF", "TIMP3",
                     "RNASE1", "ID3", "ENG", "MGP", "PCAT19", "HSPG2", "GPM6A", "PTPRB",
                     "VWF", "FAM167B", "SRPX", "LTC4S", "IFI27", "EFNB2", "DLL4"],
    "CV_ECs":       ["LHX6", "RSPO3", "WNT9", "WNT2", "KIT", "CDH13", "THBD", "FABP4"],
    "Ly_ECs":       ["LYVE1", "FLT4", "PDPN", "PROX1", "IL7"],
    "LSEC_Zone1":   ["BTNL9", "ANPEP", "CD36", "ADAM23"],
    "LSEC_Zone2_3": ["LYVE1", "CLEC4G", "FCN3", "ENG", "ICAM1"],
    # Macrophage subpopulations
    "Kupffer":      ["CD163", "C1QA", "ITGAM", "CD14", "ITGB2", "FCGR2A", "FCGR2B",
                     "CD68", "CLEC4F", "VSIG4", "TIMD4"],
    "M_Mac_cells":  ["CCR2", "CD14", "CD141", "CD16", "CD163", "CD40", "CD62L", "CD64",
                     "CD68", "CD83", "FCN1", "S100A8"],
}


STEP_DEFINITIONS = [
    (1,  "数据解析",           "01_parse_data.R"),
    (2,  "质量控制",           "02_qc_filter.R"),
    (3,  "标准化",             "03_normalize.R"),
    (4,  "批次矫正 (Harmony)", "04_batch_correct.R"),
    (5,  "降维 & 聚类",        "05_clustering.R"),
    (6,  "细胞类型注释",       "06_annotation.R"),
    (7,  "细胞通讯分析",       "07_cellchat.R"),
    (8,  "差异表达与富集分析", "08_enrichment_comp.R"),
    (9,  "EC 亚群分析",        "09_ec_subtype.R"),
    (10, "LSEC 亚群分析",      "10_lsec_subtype.R"),
    (11, "Mac 亚群分析",       "11_mac_subtype.R"),
    (12, "报告生成",           "12_generate_report.R"),
]
