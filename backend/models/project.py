from datetime import datetime, timezone
from typing import Optional, List
from beanie import Document, PydanticObjectId
from pydantic import BaseModel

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
    key: str            # LOCAL_STORAGE_ROOT 相对路径 or OSS key
    filename: str       # 展示名
    size_bytes: int = 0
    file_type: str      # rds | png | pdf | csv | html | log

class PipelineStep(BaseModel):
    step: int
    name: str
    status: str = "pending"  # pending | ready | running | done | failed | skipped
    params: dict = {}        # 本步参数，覆盖 global_params
    inputs: List[FileRef] = []   # 依赖的输入文件
    outputs: List[FileRef] = []  # 本步产出文件
    error_message: str = ""      # 截断摘要（前端展示）
    error_log_key: str = ""      # 完整 stderr 存储路径（可下载）
    started_at: Optional[datetime] = None
    finished_at: Optional[datetime] = None
    run_count: int = 0
    stale: bool = False          # 上游重跑后可能过时
    celery_task_id: str = ""     # 当前/最近一次执行的 celery task id
    worker_hostname: str = ""    # 持有该步骤的 worker，例: "celery@<pod>"

# 每步的默认参数定义（用于初始化和前端展示）
STEP_DEFAULT_PARAMS: dict = {
    1:  {"min_cells": 3, "min_features": 200, "genome": "GRCh38"},
    2:  {"min_genes": 200, "max_genes": 6000, "max_mt_pct": 20},
    3:  {"method": "LogNormalize", "n_variable_features": 2000},
    4:  {"enable_harmony": True, "batch_key": "sample"},
    5:  {"n_pcs": 30, "resolution": 0.5, "n_neighbors": 20},
    6:  {"marker_source": "builtin", "min_pct": 0.25},
    7:  {"database": "human", "min_cells": 10},
    8:  {"organism": "human", "pvalue_cutoff": 0.05, "qvalue_cutoff": 0.2},
    9:  {"subtype_resolution": 0.3},
    10: {"subtype_resolution": 0.3},
    11: {"subtype_resolution": 0.3},
    12: {"title": ""},
}

# 每步的参数说明（前端展示用）
STEP_PARAM_SCHEMA: dict = {
    1: [
        {"key": "min_cells", "label": "最少细胞数", "type": "int", "desc": "基因至少在几个细胞中表达"},
        {"key": "min_features", "label": "最少基因数", "type": "int", "desc": "细胞至少检测到几个基因"},
        {"key": "genome", "label": "参考基因组", "type": "select", "options": ["GRCh38", "GRCm38"], "desc": "物种参考基因组版本"},
    ],
    2: [
        {"key": "min_genes", "label": "最少基因数", "type": "int", "desc": "过滤低质量细胞"},
        {"key": "max_genes", "label": "最多基因数", "type": "int", "desc": "过滤双联体"},
        {"key": "max_mt_pct", "label": "线粒体比例上限 (%)", "type": "float", "desc": "过滤死亡细胞"},
    ],
    3: [
        {"key": "method", "label": "标准化方法", "type": "select", "options": ["LogNormalize", "SCTransform"], "desc": "SCTransform 适合多样本"},
        {"key": "n_variable_features", "label": "高变基因数", "type": "int", "desc": "用于降维的特征基因数"},
    ],
    4: [
        {"key": "enable_harmony", "label": "启用 Harmony", "type": "bool", "desc": "多样本时建议开启"},
        {"key": "batch_key", "label": "批次字段", "type": "str", "desc": "样本元数据中表示批次的列名"},
    ],
    5: [
        {"key": "n_pcs", "label": "PCA 主成分数", "type": "int", "desc": "建议 20-50"},
        {"key": "resolution", "label": "聚类分辨率", "type": "float", "desc": "越大聚类数越多 (0.1-2.0)"},
        {"key": "n_neighbors", "label": "近邻数", "type": "int", "desc": "UMAP 近邻数 (10-30)"},
    ],
    6: [
        {"key": "marker_source", "label": "标记基因库", "type": "select", "options": ["builtin", "custom"], "desc": "builtin 为内置肝脏细胞库"},
        {"key": "min_pct", "label": "最低表达比例", "type": "float", "desc": "marker 基因最低表达细胞比例"},
    ],
    7: [
        {"key": "database", "label": "CellChat 数据库", "type": "select", "options": ["human", "mouse"], "desc": "对应物种的配受体数据库"},
        {"key": "min_cells", "label": "最少细胞数", "type": "int", "desc": "细胞类型至少需要的细胞数"},
    ],
    8: [
        {"key": "organism", "label": "物种", "type": "select", "options": ["human", "mouse"], "desc": "GO/KEGG 注释物种"},
        {"key": "pvalue_cutoff", "label": "P 值阈值", "type": "float", "desc": "富集显著性阈值"},
        {"key": "qvalue_cutoff", "label": "Q 值阈值", "type": "float", "desc": "FDR 校正后阈值"},
    ],
    9:  [{"key": "subtype_resolution", "label": "亚群分辨率", "type": "float", "desc": "EC 亚群聚类分辨率"}],
    10: [{"key": "subtype_resolution", "label": "亚群分辨率", "type": "float", "desc": "LSEC 亚群聚类分辨率"}],
    11: [{"key": "subtype_resolution", "label": "亚群分辨率", "type": "float", "desc": "Mac 亚群聚类分辨率"}],
    12: [{"key": "title", "label": "报告标题", "type": "str", "desc": "留空则使用项目名称"}],
}

STEP_DEFINITIONS = [
    (1,  "数据解析",          "01_parse_data.R"),
    (2,  "质量控制",          "02_qc_filter.R"),
    (3,  "标准化",            "03_normalize.R"),
    (4,  "批次矫正 (Harmony)", "04_batch_correct.R"),
    (5,  "降维 & 聚类",       "05_clustering.R"),
    (6,  "细胞类型注释",      "06_annotation.R"),
    (7,  "细胞通讯分析",      "07_cellchat.R"),
    (8,  "EC-Mac 富集分析",   "08_enrichment_comp.R"),
    (9,  "EC 亚群分析",       "09_ec_subtype.R"),
    (10, "LSEC 亚群分析",     "10_lsec_subtype.R"),
    (11, "Mac 亚群分析",      "11_mac_subtype.R"),
    (12, "报告生成",          "12_generate_report.R"),
]

class Project(Document):
    user_id: PydanticObjectId
    name: str
    description: str = ""
    status: str = "pending"    # pending | running | completed | failed
    grouping: Optional[GroupingConfig] = None
    global_params: dict = {}   # 项目级默认参数
    steps: List[PipelineStep] = []
    result_url: Optional[str] = None
    error_message: Optional[str] = None
    created_at: datetime = None
    completed_at: Optional[datetime] = None

    def model_post_init(self, __context):
        if self.created_at is None:
            self.created_at = datetime.now(timezone.utc)

    def init_steps(self):
        """初始化所有步骤为 pending 状态，带默认参数。"""
        self.steps = [
            PipelineStep(
                step=num,
                name=name,
                params=dict(STEP_DEFAULT_PARAMS.get(num, {})),
            )
            for num, name, _ in STEP_DEFINITIONS
        ]
        # Step 1 立即设为 ready（无依赖）
        self.steps[0].status = "ready"

    class Settings:
        name = "projects"
