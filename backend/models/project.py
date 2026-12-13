from __future__ import annotations

from datetime import datetime, timezone
from typing import List, Optional

from beanie import Document, PydanticObjectId
from pydantic import BaseModel, Field

from models.tissue_registry import (
    TISSUE_PRESETS,
    get_preset_subtype_config,
    get_tissue_preset,
)

# ── Shared sub-models ────────────────────────────────────────────────────────

class GroupDef(BaseModel):
    name: str = Field(description="分组名称，前端展示用")
    color: str = Field(description="分组颜色，十六进制色值，如 #3B82F6")

class SampleMeta(BaseModel):
    sample_id: str = Field(description="样本唯一标识，通常由前端生成")
    name: str = Field(description="样本显示名称")
    group: str = Field(description="样本所属分组名称，空字符串表示未分配")
    donor_id: Optional[str] = Field(default=None, description="供体唯一标识（用于同供体技术重复聚合，留空则默认按 sample_id）")
    batch: Optional[str] = Field(default=None, description="批次/中心标识（可选，用于 Step 08 pseudobulk 协变量校正 ~ batch + group）")
    oss_prefix: Optional[str] = Field(default=None, description="该样本上传文件在存储中的前缀路径")

class GroupingConfig(BaseModel):
    groups: List[GroupDef] = Field(default=[], description="项目下的所有分组定义")
    samples: List[SampleMeta] = Field(default=[], description="项目下的所有样本元数据")
    control_group: Optional[str] = Field(default=None, description="对照组分组名称，差异分析时使用")
    disease_group: Optional[str] = Field(default=None, description="疾病/处理组分组名称，差异分析时使用")

class FileRef(BaseModel):
    key: str = Field(description="文件在对象存储或本地存储中的 key")
    filename: str = Field(description="原始文件名")
    size_bytes: int = Field(default=0, description="文件大小，单位字节")
    file_type: str = Field(description="文件类型：rds、png、pdf、csv、html、log")


# ── Step cache (denormalised snapshot for fast UI reads) ─────────────────────

class StepCache(BaseModel):
    """Mirrors the last-known state of each step; updated after every step transition."""
    step: int = Field(description="步骤编号 1-12")
    name: str = Field(description="步骤中文名称")
    status: str = Field(default="pending", description="步骤状态：pending|ready|running|done|failed|stale")
    stale: bool = Field(default=False, description="是否为 stale 状态，表示下游结果可能需要重跑")
    run_count: int = Field(default=0, description="该步骤累计运行次数")
    outputs: List[FileRef] = Field(default=[], description="步骤生成的输出文件列表")
    last_started_at: Optional[datetime] = Field(default=None, description="最近一次开始时间")
    last_finished_at: Optional[datetime] = Field(default=None, description="最近一次结束时间")
    last_run_id: Optional[str] = Field(default=None, description="最近一次运行记录 ID（ObjectId 字符串）")
    error_message: str = Field(default="", description="失败时的错误信息")
    log_key: str = Field(default="", description="日志文件在存储中的 key")

    @property
    def duration_seconds(self) -> Optional[float]:
        if self.last_started_at and self.last_finished_at:
            return (self.last_finished_at - self.last_started_at).total_seconds()
        return None


# ── Project (config + cache, no runtime state) ───────────────────────────────

class Project(Document):
    user_id: PydanticObjectId = Field(description="项目所属用户 ID")
    name: str = Field(description="项目名称")
    description: str = Field(default="", description="项目描述")
    # Tissue preset (see TISSUE_PRESETS): picks the default marker library for
    # step 6, which subtype steps (9-11) run by default, and step 8's DEG cell
    # types. Existing projects predate presets and were all liver → default.
    tissue_preset: str = Field(default="liver", description="组织预设：liver | pbmc | tme | lung | brain | kidney | generic")
    # Which STEP_DEFAULT_PARAMS generation this project resolves defaults from.
    # Missing on documents created before versioning -> 1 (legacy values).
    param_defaults_version: int = Field(default=1, description="默认参数版本；旧项目为 1，保持其原有默认值")
    grouping: Optional[GroupingConfig] = Field(default=None, description="样本分组与样本元数据配置")

    # Per-step user-configured params: {"1": {...}, "2": {...}, ...}
    step_params: dict = Field(default={}, description="每个步骤的用户自定义参数，键为步骤编号字符串")

    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), description="项目创建时间")
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), description="项目最后更新时间")

    # Denormalised step state for fast UI rendering
    step_cache: List[StepCache] = Field(default=[], description="12 个步骤的缓存状态，用于前端快速渲染")

    # Points to the most recent PipelineRun (any status)
    current_run_id: Optional[PydanticObjectId] = Field(default=None, description="当前/最近一次运行 ID")

    result_url: Optional[str] = Field(default=None, description="结果报告访问 URL")

    # Annotation review gate: pipeline_flow pauses after step 6 until the user
    # confirms (or overrides) the auto-annotation via AnnotationReview. Reset
    # to False whenever step 6 reruns so a re-annotated project re-enters the
    # review queue. Skipping the gate is opt-in via require_annotation_review.
    annotation_confirmed_at: Optional[datetime] = Field(default=None, description="最近一次注释确认时间")
    annotation_confirmed: bool = Field(default=False, description="用户是否已确认自动注释结果")
    require_annotation_review: bool = Field(default=True, description="是否必须在步骤 6 后进入人工注释审核")

    # User edits captured at AnnotationReview time. Applied by
    # `06b_apply_overrides.R` before step 7 runs, so downstream subtype/DEG
    # analyses see the human-curated cell types, not the auto-annotated ones.
    # Shape: [{ "cluster_id": str, "action": "rename"|"merge"|"drop",
    #           "new_label": str?, "merge_into": str? }]
    annotation_overrides: List[dict] = Field(default=[], description="注释审核阶段用户提交的覆盖操作列表")

    # Per-page in-progress UI drafts (annotation review edits, marker editor
    # state), keyed by page name. Lets unsaved work continue on another device;
    # cleared when the work is committed. Opaque JSON blobs owned by the client.
    drafts: dict = Field(default={}, description="前端各页面的未提交草稿，按页面名存储，用于跨设备续编")

    def init_step_cache(self):
        """Populate step_cache with all 12 steps in pending/ready state."""
        self.step_cache = [
            StepCache(step=num, name=name,
                      status="ready" if num == 1 else "pending")
            for num, name, _ in STEP_DEFINITIONS
        ]

    def get_preset(self) -> dict:
        return get_tissue_preset(self.tissue_preset)

    def get_default_step_params(self, step_num: int) -> dict:
        """Defaults for this project before any user override: the catalog,
        pinned to legacy values for pre-version-2 projects, then the tissue preset."""
        defaults = dict(STEP_DEFAULT_PARAMS.get(step_num, {}))
        if self.param_defaults_version < 2:
            defaults.update(LEGACY_DEFAULT_OVERRIDES.get(step_num, {}))
        preset = self.get_preset()
        if step_num in SUBTYPE_STEPS:
            defaults["enabled"] = step_num in preset["subtype_steps"]
        if step_num == 8:
            defaults["deg_cell_types"] = list(preset["deg_cell_types"])
        return defaults

    def get_step_params(self, step_num: int) -> dict:
        params = self.get_default_step_params(step_num)
        params.update(self.step_params.get(str(step_num), {}))
        return params

    # ── Cell-type marker library (step 6) ────────────────────────────────────
    # The marker gene sets that drive auto-annotation live only in
    # pipeline/r_scripts/06_annotation.R. We surface them here so the frontend can edit
    # them per-project; the resolved library is injected into step-6 params by
    # flows.pipeline._get_merged_params and consumed by 06_annotation.R.
    def has_custom_markers(self) -> bool:
        custom = (self.step_params.get("6") or {}).get("custom_markers")
        return bool(isinstance(custom, dict) and len(custom) > 0)

    def get_celltype_markers(self) -> dict:
        """Effective marker library: the user's edited set if present, else the
        tissue preset's builtin library."""
        custom = (self.step_params.get("6") or {}).get("custom_markers")
        if isinstance(custom, dict) and len(custom) > 0:
            return custom
        return {k: list(v) for k, v in self.get_preset()["markers"].items()}

    def has_custom_subtype_markers(self, step_num: int) -> bool:
        stored = self.step_params.get(str(step_num)) or {}
        custom = stored.get("subtype_markers")
        custom_targets = stored.get("target_cell_types")
        custom_label = stored.get("slot_label")
        custom_mod = stored.get("module_markers")
        custom_pol = stored.get("polarization_markers") if step_num == 11 else None
        return bool(
            (isinstance(custom, dict) and len(custom) > 0)
            or (isinstance(custom_targets, list) and len(custom_targets) > 0)
            or (isinstance(custom_label, str) and bool(custom_label.strip()))
            or (isinstance(custom_mod, dict) and len(custom_mod) > 0)
            or (isinstance(custom_pol, dict) and len(custom_pol) > 0)
        )

    def get_subtype_config(self, step_num: int) -> dict:
        """Effective subtype slot config for steps 9/10/11: user override if
        present, else the project's tissue preset slot, else DEFAULT_SUBTYPE_CONFIGS."""
        base = get_preset_subtype_config(self.tissue_preset, step_num, DEFAULT_SUBTYPE_CONFIGS)
        stored = self.step_params.get(str(step_num)) or {}
        custom = stored.get("subtype_markers")
        markers = (
            {k: list(v) for k, v in custom.items()}
            if isinstance(custom, dict) and len(custom) > 0
            else {k: list(v) for k, v in (base.get("markers") or {}).items()}
        )
        custom_targets = stored.get("target_cell_types")
        targets = (
            list(custom_targets)
            if isinstance(custom_targets, list) and len(custom_targets) > 0
            else list(base.get("target_cell_types") or [])
        )
        base_label = base.get("label") or DEFAULT_SUBTYPE_CONFIGS.get(str(step_num), {}).get("label") or {"zh": f"亚群槽位 {step_num}", "en": f"Subtype Slot {step_num}"}
        custom_label = stored.get("slot_label")
        slot_label = custom_label.strip() if isinstance(custom_label, str) and custom_label.strip() else None

        # Generalized functional module markers (all subtype slots; step 11 stays
        # backwards-compatible with `polarization_markers`).
        custom_mod = stored.get("module_markers")
        custom_pol = stored.get("polarization_markers") if step_num == 11 else None
        base_mod = base.get("module_markers") or base.get("polarization_markers") or {}
        if isinstance(custom_mod, dict) and len(custom_mod) > 0:
            module_markers = {k: list(v) for k, v in custom_mod.items()}
        elif isinstance(custom_pol, dict) and len(custom_pol) > 0:
            module_markers = {k: list(v) for k, v in custom_pol.items()}
        else:
            module_markers = {k: list(v) for k, v in base_mod.items()}

        out = {
            "label": base_label,
            "slot_label": slot_label,
            "target_cell_types": targets,
            "markers": markers,
            "module_markers": module_markers,
            "is_custom": self.has_custom_subtype_markers(step_num),
        }
        if step_num == 11:
            out["polarization_markers"] = dict(module_markers)
        return out

    class Settings:
        name = "projects"


# ── Pipeline step catalogue ──────────────────────────────────────────────────

# ── Step parameter catalog ──────────────────────────────────────────────────
# The single source of truth for step defaults and allowed options. The
# frontend (frontend/lib/generated/step-catalog.json) and the report
# (pipeline/quarto_report/step-defaults.json) are generated from this module by
# backend/scripts/export_step_catalog.py; CI fails when they are stale.
#
# Defaults version 2 adopted the values the web UI had been sending (they had
# drifted apart from this table). Projects created before that keep resolving
# the version-1 values for the keys that changed — see LEGACY_DEFAULT_OVERRIDES.
PARAM_DEFAULTS_VERSION = 2

STEP_DEFAULT_PARAMS: dict = {
    1:  {"min_cells": 3, "min_features": 200, "organism": "human", "gene_id_harmonize": True, "bpcells_mode": "auto"},
    2:  {"min_genes": 200, "max_genes": 5000, "max_mt_pct": 20, "max_percent_hb": 5,
        "decontx_enable": True, "doublet_enable": True, "qc_method": "fixed", "qc_nmads": 3,
        "dissociation_score": True},
    3:  {"method": "LogNormalize", "n_variable_features": 2000,
        "scale_factor": 10000, "regress_vars": ["percent.mt"],
        "cellcycle_score": True},  # LogNormalize is more memory-efficient for large cohorts
    4:  {"integration_method": "harmony", "enable_harmony": True, "batch_key": "orig.ident",
        "theta": 2, "max_iter": 20, "compute_lisi": True},
    5:  {"n_pcs": 30, "resolution": 0.6, "n_neighbors": 30, "cluster_algo": "Louvain"},
    6:  {"marker_source": "builtin", "min_pct": 0.25, "min_logfc": 0.25,
        "top_markers_per_cluster": 10, "confidence_min": 0.3, "proportion_test": True,
        "singler_enable": True, "singler_ref": "auto",
        "milo_enable": True, "milo_k": 30, "milo_prop": 0.1, "milo_fdr": 0.1,
        "export_h5ad": True},
    # database (step 7) / organism (step 8) are injected per-run from the
    # project-level organism on step 1 — not stored here, to avoid showing a
    # stale species in the report.
    7:  {"min_cells": 10, "compute_centrality": True,
        "db_subset": ["Secreted Signaling", "ECM-Receptor", "Cell-Cell Contact"],
        "focus_cell_type": "", "liana_consensus": True},
    8:  {"deg_method": "pseudobulk", "deg_test": "wilcox",
        "pvalue_cutoff": 0.05, "log2fc_cutoff": 0.585, "qvalue_cutoff": 0.2,
        "p_adj_method": "BH", "top_terms": 20, "gsea_enable": True,
        "gsea_rank_metric": "log2fc", "filter_housekeeping": True,
        "decoupler_enable": True, "decoupler_top_tfs": 20},
    9:  {"subtype_resolution": 0.4, "enabled": True, "module_score_method": "ucell",
        "trajectory_enable": True, "trajectory_start_cluster": ""},
    10: {"subtype_resolution": 0.4, "enabled": True, "module_score_method": "ucell",
        "trajectory_enable": True, "trajectory_start_cluster": ""},
    11: {"subtype_resolution": 0.5, "enabled": True, "polarization_score": True,
        "module_score_method": "ucell", "trajectory_enable": True, "trajectory_start_cluster": ""},
    12: {"title": ""},
}

# Version-1 values of the defaults that changed in version 2. Applied to projects
# with param_defaults_version < 2 so an existing project never silently changes
# the parameters it was analysed with (projects created via the API stored no
# explicit params and relied on these).
LEGACY_DEFAULT_OVERRIDES: dict = {
    2:  {"min_genes": 500, "max_genes": 6000, "max_percent_hb": 100},
    4:  {"batch_key": "sample"},
    5:  {"resolution": 0.5, "n_neighbors": 20},
    9:  {"subtype_resolution": 0.3},
    10: {"subtype_resolution": 0.3},
    11: {"subtype_resolution": 0.3},
}

# Backend parameters without a control in the web UI, and why.
BACKEND_ONLY_PARAMS: dict = {
    1:  {"gene_id_harmonize": "automatic Ensembl-ID gene harmonization across 10x samples",
         "bpcells_mode": "auto enables BPCells on-disk sparse matrices for >100k-cell cohorts"},
    4:  {"enable_harmony": "legacy switch; integration_method decides"},
    6:  {"marker_source": "derived: 'custom' when the project has a custom marker library",
         "proportion_test": "always on; no UI control yet"},
    7:  {"focus_cell_type": "optional override for signaling-changes scatter; empty = auto-select highest shift",
         "liana_consensus": "optional multi-method consensus verification via liana when installed"},
    8:  {"deg_method": "pseudobulk with automatic Wilcoxon fallback; not user-selectable",
         "gsea_rank_metric": "editable via Step 8 param schema (default: log2fc; optional: signed_stat)",
         "filter_housekeeping": "filters MT/ribo/housekeeping genes before ORA/GSEA (default: true)"},
    12: {"title": "defaults to the project name"},
}

STEP_PARAM_SCHEMA: dict = {
    1: [
        {"key": "min_cells",    "label": "最少细胞数",      "label_en": "Min cells per gene",   "type": "int",    "desc": "基因至少在几个细胞中表达", "desc_en": "Minimum number of cells expressing a gene"},
        {"key": "min_features", "label": "最少基因数",      "label_en": "Min features per cell", "type": "int",    "desc": "细胞至少检测到几个基因",   "desc_en": "Minimum number of detected genes per cell"},
        {"key": "genome",       "label": "参考基因组",      "label_en": "Reference genome",     "type": "select", "options": ["GRCh38", "GRCm38"], "desc": "物种参考基因组版本", "desc_en": "Species reference genome assembly"},
    ],
    2: [
        {"key": "min_genes",      "label": "最少基因数",           "label_en": "Min detected genes",   "type": "int",   "desc": "过滤低质量细胞",          "desc_en": "Lower bound to filter low-quality cells"},
        {"key": "max_genes",      "label": "最多基因数",           "label_en": "Max detected genes",   "type": "int",   "desc": "过滤双联体",              "desc_en": "Upper bound to filter potential doublets"},
        {"key": "max_mt_pct",     "label": "线粒体比例上限 (%)",   "label_en": "Max mitochondrial (%)", "type": "float", "desc": "过滤死亡细胞",            "desc_en": "Upper threshold for mitochondrial transcript percentage"},
        {"key": "max_percent_hb",     "label": "血红蛋白比例上限 (%)", "label_en": "Max hemoglobin (%)",      "type": "float",  "desc": "100=关闭；血液污染时下调",       "desc_en": "100 disables; lower when erythrocyte contamination is present"},
        {"key": "qc_method",          "label": "QC 过滤策略",         "label_en": "QC filtering strategy",  "type": "select", "options": ["fixed", "adaptive", "scater_mad"], "desc": "fixed 固定阈值；adaptive / scater_mad 按样本多维 MAD 自动识别离群细胞", "desc_en": "fixed thresholds or per-sample adaptive / scater multivariate MAD outlier detection"},
        {"key": "dissociation_score", "label": "计算解离应激评分",     "label_en": "Dissociation stress score", "type": "bool", "desc": "评估 FOS/JUN/HSP 解离应激转录本占比并预警过度消化样本", "desc_en": "Quantify FOS/JUN/HSP dissociation stress transcripts and flag over-digested samples"},
    ],
    3: [
        {"key": "method",               "label": "标准化方法", "label_en": "Normalization method", "type": "select", "options": ["LogNormalize", "SCTransform"], "desc": "SCTransform 适合多样本", "desc_en": "LogNormalize is memory-lean; SCTransform models sequencing depth via NB regression"},
        {"key": "n_variable_features",  "label": "高变基因数", "label_en": "Variable features",    "type": "int",    "desc": "用于降维的特征基因数",   "desc_en": "Number of highly variable genes for PCA"},
        {"key": "scale_factor",         "label": "缩放因子",   "label_en": "Scale factor",         "type": "int",    "desc": "仅 LogNormalize 使用",  "desc_en": "Library-size scale factor (LogNormalize only)"},
        {"key": "regress_vars",         "label": "回归变量",   "label_en": "Vars to regress",      "type": "multi",  "options": ["percent.mt", "nCount_RNA", "S.Score", "G2M.Score"], "desc": "ScaleData/SCTransform 回归掉的变量", "desc_en": "Technical covariates regressed out during scaling"},
    ],
    4: [
        {"key": "integration_method", "label": "批次整合方法", "label_en": "Integration method", "type": "select", "options": ["harmony", "cca", "rpca", "fastmnn", "none"], "desc": "多样本推荐 Harmony 或 fastMNN", "desc_en": "Harmony or fastMNN recommended for multi-sample cohorts"},
        {"key": "enable_harmony",     "label": "启用 Harmony", "label_en": "Enable Harmony",     "type": "bool",   "desc": "多样本时建议开启", "desc_en": "Recommended for multi-sample cohorts"},
        {"key": "batch_key",          "label": "批次字段",     "label_en": "Batch column",       "type": "str",    "desc": "样本元数据中表示批次的列名", "desc_en": "Metadata column used as batch variable"},
        {"key": "theta",              "label": "Theta 系数",   "label_en": "Harmony theta",      "type": "float",  "desc": "越大批次矫正越激进", "desc_en": "Diversity penalty; higher values mix batches more aggressively"},
        {"key": "max_iter",           "label": "最大迭代次数", "label_en": "Max iterations",     "type": "int",    "desc": "Harmony 最大迭代数", "desc_en": "Maximum Harmony optimization iterations"},
        {"key": "compute_lisi",       "label": "计算 iLISI / cLISI 整合指标", "label_en": "Compute iLISI / cLISI metrics", "type": "bool", "desc": "量化整合前后批次混合度 (iLISI) 与生物学分组保持度 (cLISI)", "desc_en": "Quantify batch mixing (iLISI) and biological preservation (cLISI) before vs after integration"},
    ],
    5: [
        {"key": "n_pcs",        "label": "PCA 主成分数", "label_en": "PCA dimensions",       "type": "int",    "desc": "建议 20-50",                               "desc_en": "Number of PCs for neighbor graph and UMAP (recommended 20–50)"},
        {"key": "resolution",   "label": "聚类分辨率",   "label_en": "Clustering resolution", "type": "float",  "desc": "越大聚类数越多 (0.1-2.0)",                 "desc_en": "Higher values produce more clusters (0.1–2.0)"},
        {"key": "n_neighbors",  "label": "近邻数",       "label_en": "k-nearest neighbors",  "type": "int",    "desc": "UMAP 近邻数 (10-30)",                      "desc_en": "Neighborhood size for kNN graph and UMAP (10–30)"},
        {"key": "cluster_algo", "label": "聚类算法",     "label_en": "Clustering algorithm", "type": "select", "options": ["Louvain", "Leiden"], "desc": "Leiden 更稳定（支持原生 igraph 与 leidenalg）", "desc_en": "Leiden is more stable (supports native igraph and leidenalg)"},
    ],
    6: [
        {"key": "marker_source", "label": "标记基因库",     "label_en": "Marker library",     "type": "select", "options": ["builtin", "custom"], "desc": "builtin 使用所选组织预设的内置 Marker 库", "desc_en": "builtin uses the selected tissue preset marker library"},
        {"key": "min_pct",       "label": "最低表达比例",   "label_en": "Min expression pct", "type": "float",  "desc": "marker 基因最低表达细胞比例", "desc_en": "Minimum fraction of cells expressing a marker gene"},
        {"key": "min_logfc",     "label": "Marker log2FC 阈值", "label_en": "Marker log2FC cutoff", "type": "float", "desc": "FindAllMarkers logfc.threshold", "desc_en": "Minimum log2 fold-change threshold for FindAllMarkers"},
        {"key": "top_markers_per_cluster", "label": "每簇 top N marker", "label_en": "Top N markers per cluster", "type": "int", "desc": "dotplot 每簇展示的 marker 数", "desc_en": "Number of top markers displayed per cluster in DotPlot"},
        {"key": "singler_enable", "label": "启用 SingleR 参考图谱交叉验证", "label_en": "Enable SingleR reference cross-check", "type": "bool", "desc": "使用 celldex 参考图谱与 Marker 打分并行验证", "desc_en": "Cross-check marker-based labels against celldex reference atlases"},
        {"key": "singler_ref", "label": "SingleR 参考图谱", "label_en": "SingleR reference atlas", "type": "select", "options": ["auto", "hpca", "blueprint_encode", "mouse_rnaseq", "immgen"], "desc": "auto 按物种自动选择默认参考图谱", "desc_en": "auto selects the default reference atlas for the project organism"},
        {"key": "milo_enable", "label": "启用 miloR 邻域差异丰度检验", "label_en": "Enable miloR neighborhood DA", "type": "bool", "desc": "无聚类偏差 kNN 邻域差异丰度检验（与 propeller 互补）", "desc_en": "Cluster-free kNN neighborhood differential abundance testing (complements propeller)"},
        {"key": "milo_k",      "label": "miloR kNN 近邻数", "label_en": "miloR kNN neighbors", "type": "int", "desc": "构建邻域图的近邻数 (默认 30)", "desc_en": "Number of nearest neighbors for Milo kNN graph (default 30)"},
        {"key": "milo_prop",   "label": "miloR 邻域采样比例", "label_en": "miloR sampling proportion", "type": "float", "desc": "索引细胞采样比例 (0.05-0.3)", "desc_en": "Proportion of cells sampled as neighborhood indices (0.05–0.3)"},
        {"key": "milo_fdr",    "label": "miloR SpatialFDR 阈值", "label_en": "miloR SpatialFDR cutoff", "type": "float", "desc": "显著差异丰度邻域的 SpatialFDR 阈值", "desc_en": "SpatialFDR significance threshold for differential neighborhoods"},
        {"key": "export_h5ad", "label": "导出标准化 .h5ad (AnnData)", "label_en": "Export standard .h5ad (AnnData)", "type": "bool", "desc": "使用 zellkonverter 导出含 counts/UMAP/注释元数据的 .h5ad 文件，便于衔接 Scanpy 与 CELLxGENE", "desc_en": "Export counts, UMAP, and reviewed cell_type metadata to .h5ad for Scanpy / CELLxGENE"},
    ],
    7: [
        {"key": "database",  "label": "CellChat 数据库", "label_en": "CellChat database", "type": "select", "options": ["human", "mouse"], "desc": "对应物种的配受体数据库", "desc_en": "Species-matched ligand-receptor database"},
        {"key": "db_subset", "label": "LR 数据库子集",   "label_en": "LR DB subsets",     "type": "multi",  "options": ["Secreted Signaling", "ECM-Receptor", "Cell-Cell Contact"], "desc": "纤维化研究建议包含 ECM-Receptor", "desc_en": "Include ECM-Receptor for fibrosis/matrix studies"},
        {"key": "min_cells", "label": "最少细胞数",      "label_en": "Min cells per type", "type": "int",    "desc": "细胞类型至少需要的细胞数", "desc_en": "Minimum cells required per cell type for communication"},
        {"key": "compute_centrality", "label": "计算信号中心度", "label_en": "Compute centrality", "type": "bool", "desc": "netAnalysis_computeCentrality", "desc_en": "Compute sender/receiver signaling centrality scores"},
        {"key": "focus_cell_type", "label": "信号变化焦点细胞群", "label_en": "Focus cell type", "type": "str", "desc": "留空则自动选择组间通讯变化最大的细胞类型", "desc_en": "Leave empty to auto-select the cell type with largest signaling shift"},
    ],
    8: [
        {"key": "organism",       "label": "物种",       "label_en": "Organism", "type": "select", "options": ["human", "mouse"], "desc": "GO/KEGG 注释物种", "desc_en": "Species for GO/KEGG/Reactome annotation"},
        {"key": "deg_cell_types", "label": "差异分析目标细胞类型", "label_en": "Target cell types for DEG", "type": "multi", "options": ["EC", "LSEC", "Macrophage", "Hepatocyte", "Cholangiocyte", "T_cell", "B_cell", "NK_cell", "Fibroblast", "Neutrophil", "Plasma_cell", "pDC", "Platelet"], "desc": "留空则按组织预设自动选择主要细胞类型", "desc_en": "Leave empty to auto-select major lineages from the tissue preset"},
        {"key": "deg_test",       "label": "差异检验方法", "label_en": "Fallback DEG test", "type": "select", "options": ["wilcox", "MAST", "DESeq2", "t"], "desc": "MAST/DESeq2 需对应包；缺失时回退 wilcox", "desc_en": "Single-cell fallback test when replicates < 2/group"},
        {"key": "pvalue_cutoff",  "label": "P 值阈值",   "label_en": "P-value cutoff",  "type": "float",  "desc": "富集显著性阈值", "desc_en": "Significance cutoff for pathway enrichment"},
        {"key": "qvalue_cutoff",  "label": "Q 值阈值",   "label_en": "Q-value cutoff",  "type": "float",  "desc": "FDR 校正后阈值", "desc_en": "FDR-adjusted q-value threshold"},
        {"key": "p_adj_method",   "label": "多重检验校正", "label_en": "Multiple-testing adjustment", "type": "select", "options": ["BH", "bonferroni", "holm", "BY", "none"], "desc": "富集 p 值校正方法", "desc_en": "P-value adjustment method for enrichment"},
        {"key": "top_terms",      "label": "展示 top N 富集项", "label_en": "Top N enriched terms", "type": "int", "desc": "dotplot 展示的富集条目数", "desc_en": "Number of top terms displayed in enrichment plots"},
        {"key": "gsea_rank_metric", "label": "GSEA 基因排序指标", "label_en": "GSEA ranking metric", "type": "select", "options": ["log2fc", "signed_stat"], "desc": "log2fc 为默认效应量排序；signed_stat 结合显著性 (-log10 p) 抑制低表达噪音", "desc_en": "log2fc ranks by effect size; signed_stat weights by significance (-log10 p)"},
        {"key": "decoupler_enable", "label": "启用 decoupleR 通路与 TF 活性推断", "label_en": "Enable decoupleR pathway & TF activity", "type": "bool", "desc": "基于 pseudobulk 统计量推断 PROGENy 信号通路与 CollecTRI 转录因子活性", "desc_en": "Infer PROGENy pathway and CollecTRI transcription factor activities from DEG statistics"},
        {"key": "decoupler_top_tfs", "label": "展示 top N 转录因子", "label_en": "Top N active/repressed TFs", "type": "int", "desc": "CollecTRI 转录因子活性图展示数量", "desc_en": "Number of top activated/repressed transcription factors plotted"},
    ],
    9:  [{"key": "subtype_resolution", "label": "亚群分辨率", "label_en": "Subtype resolution", "type": "float", "desc": "亚群槽位 1 聚类分辨率", "desc_en": "Clustering resolution for subtype slot 1"},
        {"key": "enabled", "label": "运行此步骤", "label_en": "Enable step", "type": "bool", "desc": "关闭则跳过此亚群分析", "desc_en": "Disable to skip this subtype analysis"},
        {"key": "module_score_method", "label": "功能模块打分方法", "label_en": "Module scoring method", "type": "select", "options": ["ucell", "seurat"], "desc": "UCell 基于秩统计无数据集依赖；seurat 为 AddModuleScore", "desc_en": "UCell rank-based scoring (dataset-independent) or Seurat AddModuleScore"},
        {"key": "trajectory_enable", "label": "启用 slingshot 拟时序轨迹", "label_en": "Enable slingshot trajectory", "type": "bool", "desc": "在亚群 UMAP 上推断拟时序主曲线与动态基因", "desc_en": "Infer pseudotime trajectories and dynamic genes via slingshot"},
        {"key": "trajectory_start_cluster", "label": "拟时序起点亚群", "label_en": "Trajectory root subtype", "type": "str", "desc": "留空则自动推断高分化潜能起点（CytoTRACE2 / 转录复杂度）", "desc_en": "Leave empty to auto-infer root cluster (CytoTRACE2 / transcriptional complexity)"}],
    10: [{"key": "subtype_resolution", "label": "亚群分辨率", "label_en": "Subtype resolution", "type": "float", "desc": "亚群槽位 2 聚类分辨率", "desc_en": "Clustering resolution for subtype slot 2"},
        {"key": "enabled", "label": "运行此步骤", "label_en": "Enable step", "type": "bool", "desc": "关闭则跳过此亚群分析", "desc_en": "Disable to skip this subtype analysis"},
        {"key": "module_score_method", "label": "功能模块打分方法", "label_en": "Module scoring method", "type": "select", "options": ["ucell", "seurat"], "desc": "UCell 基于秩统计无数据集依赖；seurat 为 AddModuleScore", "desc_en": "UCell rank-based scoring (dataset-independent) or Seurat AddModuleScore"},
        {"key": "trajectory_enable", "label": "启用 slingshot 拟时序轨迹", "label_en": "Enable slingshot trajectory", "type": "bool", "desc": "在亚群 UMAP 上推断拟时序主曲线与动态基因", "desc_en": "Infer pseudotime trajectories and dynamic genes via slingshot"},
        {"key": "trajectory_start_cluster", "label": "拟时序起点亚群", "label_en": "Trajectory root subtype", "type": "str", "desc": "留空则自动推断高分化潜能起点（CytoTRACE2 / 转录复杂度）", "desc_en": "Leave empty to auto-infer root cluster (CytoTRACE2 / transcriptional complexity)"}],
    11: [{"key": "subtype_resolution", "label": "亚群分辨率", "label_en": "Subtype resolution", "type": "float", "desc": "亚群槽位 3 聚类分辨率", "desc_en": "Clustering resolution for subtype slot 3"},
        {"key": "enabled", "label": "运行此步骤", "label_en": "Enable step", "type": "bool", "desc": "关闭则跳过此亚群分析", "desc_en": "Disable to skip this subtype analysis"},
        {"key": "polarization_score", "label": "功能/极化模块评分", "label_en": "Functional / polarization score", "type": "bool", "desc": "计算功能模块（如 M1/M2 极化）评分", "desc_en": "Compute functional / polarization module scores"},
        {"key": "module_score_method", "label": "功能模块打分方法", "label_en": "Module scoring method", "type": "select", "options": ["ucell", "seurat"], "desc": "UCell 基于秩统计无数据集依赖；seurat 为 AddModuleScore", "desc_en": "UCell rank-based scoring (dataset-independent) or Seurat AddModuleScore"},
        {"key": "trajectory_enable", "label": "启用 slingshot 拟时序轨迹", "label_en": "Enable slingshot trajectory", "type": "bool", "desc": "在亚群 UMAP 上推断拟时序主曲线与动态基因", "desc_en": "Infer pseudotime trajectories and dynamic genes via slingshot"},
        {"key": "trajectory_start_cluster", "label": "拟时序起点亚群", "label_en": "Trajectory root subtype", "type": "str", "desc": "留空则自动推断高分化潜能起点（CytoTRACE2 / 转录复杂度）", "desc_en": "Leave empty to auto-infer root cluster (CytoTRACE2 / transcriptional complexity)"}],
    12: [{"key": "title", "label": "报告标题", "label_en": "Report title", "type": "str", "desc": "留空则使用项目名称", "desc_en": "Leave empty to default to the project name"}],
}

# ── Default cell-type marker library ─────────────────────────────────────────
# Consumed by pipeline/r_scripts/06_annotation.R for marker-based auto-annotation.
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
DEFAULT_CELLTYPE_MARKERS: dict = TISSUE_PRESETS["liver"]["markers"]

# ── Tissue presets ───────────────────────────────────────────────────────────
# Loaded declaratively from backend/config/tissue_presets/*.json via
# models/tissue_registry.py. Keep PBMC / GENERIC aliases for backwards-compat.
SUBTYPE_STEPS = (9, 10, 11)
PBMC_CELLTYPE_MARKERS: dict = TISSUE_PRESETS["pbmc"]["markers"]
GENERIC_CELLTYPE_MARKERS: dict = TISSUE_PRESETS["generic"]["markers"]


# ── Default subtype marker configurations (Steps 9, 10, 11) ──────────────────
# Single source of truth for subtype re-clustering panels, injected by
# flows.pipeline._get_merged_params() and editable per project via
# /api/projects/{id}/annotation/subtype-markers/{step}.
DEFAULT_SUBTYPE_CONFIGS: dict = {
    "9": {
        "label": {"zh": "EC 内皮亚群 (Step 9)", "en": "EC Subtypes (Step 9)"},
        "target_cell_types": ["EC", "LSEC"],
        "markers": {
            "Artery EC":    ["GJA5", "LTBP4", "FBLN2", "CXCL12", "EFNB2"],
            "Capillary EC": ["CA4", "RGCC", "HPGD", "BTNL9", "PRX"],
            "Vein EC":      ["ACKR1", "PLVAP", "IL6ST", "ADGRG6"],
            "Tip EC":       ["ESM1", "APLN", "PGF", "ANGPT2"],
            "Lymph EC":     ["PROX1", "LYVE1", "PDPN", "CCL21"],
            "LSEC":         ["STAB1", "STAB2", "CLEC4G", "FCN2", "FCN3"],
        },
    },
    "10": {
        "label": {"zh": "LSEC 肝窦内皮亚群 (Step 10)", "en": "LSEC Subtypes (Step 10)"},
        "target_cell_types": ["LSEC"],
        "markers": {
            "Zone 1 LSEC":    ["FCN2", "FCN3", "C1QB", "C1QC", "CLEC1B"],
            "Zone 2 LSEC":    ["CLEC4G", "CLEC4M", "LYVE1", "STAB1"],
            "Zone 3 LSEC":    ["STAB2", "CD14", "ICAM1", "VCAM1"],
            "Activated LSEC": ["PECAM1", "CDH5", "VWF", "KDR", "NOS3"],
        },
    },
    "11": {
        "label": {"zh": "Macrophage 巨噬细胞亚群 (Step 11)", "en": "Macrophage Subtypes (Step 11)"},
        "target_cell_types": ["Macrophage"],
        "markers": {
            "Kupffer Cell":      ["VSIG4", "TIMD4", "MARCO", "CD163", "CLEC4F"],
            "Monocyte-derived":  ["CD14", "S100A8", "S100A9", "VCAN", "FCN1"],
            "Inflammatory Mac":  ["IL1B", "TNF", "CXCL8", "CCL3", "CCL4"],
            "Anti-inflam Mac":   ["MRC1", "CD163", "IL10", "TGFB1", "FOLR2"],
            "Proliferating Mac": ["MKI67", "TOP2A", "PCNA", "STMN1"],
        },
        "polarization_markers": {
            "M1": ["CD86", "NOS2", "TNF", "IL1B", "CXCL9", "CXCL10", "IL6"],
            "M2": ["CD163", "MRC1", "ARG1", "IL10", "TGFB1", "FOLR2"],
        },
    },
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
