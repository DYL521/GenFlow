"""Project API schemas."""
from typing import List, Optional

from pydantic import BaseModel, Field


class GroupDefIn(BaseModel):
    name: str = Field(description="分组名称")
    color: str = Field(description="分组颜色")


class SampleMetaIn(BaseModel):
    sample_id: str = Field(description="样本唯一标识")
    name: str = Field(description="样本显示名称")
    group: str = Field(description="所属分组名称")
    donor_id: Optional[str] = Field(default=None, description="供体唯一标识（可选，用于防伪重复聚合）")
    batch: Optional[str] = Field(default=None, description="批次/中心标识（可选，用于 Step 08 协变量校正）")
    oss_prefix: Optional[str] = Field(default=None, description="上传文件前缀路径")


class GroupingConfigIn(BaseModel):
    groups: List[GroupDefIn] = Field(default=[], description="分组定义列表")
    samples: List[SampleMetaIn] = Field(default=[], description="样本元数据列表")
    control_group: Optional[str] = Field(default=None, description="对照组名称")
    disease_group: Optional[str] = Field(default=None, description="疾病/处理组名称")


class ProjectIn(BaseModel):
    name: str = Field(description="项目名称", examples=["肝癌微环境分析"])
    description: str = Field(default="", description="项目描述")
    tissue_preset: str = Field(default="liver", description="组织预设：liver | pbmc | generic", examples=["liver"])


class ProjectOut(BaseModel):
    id: str = Field(description="项目 ID")
    name: str = Field(description="项目名称")
    description: str = Field(description="项目描述")
    tissue_preset: str = Field(default="liver", description="组织预设")
    grouping: Optional[GroupingConfigIn] = Field(default=None, description="样本分组配置")
    created_at: Optional[str] = Field(default=None, description="创建时间（ISO 8601）")
    updated_at: Optional[str] = Field(default=None, description="更新时间（ISO 8601）")
    result_url: Optional[str] = Field(default=None, description="结果报告 URL")
    pipeline_status: str = Field(description="原始流水线状态：running|idle")
    display_status: str = Field(description="前端展示状态：idle|running|partial|awaiting_review|completed|failed|stale")
    can_run: bool = Field(description="当前是否允许发起新运行")
    current_run_id: Optional[str] = Field(default=None, description="当前运行 ID")
    steps_done: int = Field(description="已完成步骤数")
    steps_total: int = Field(description="总步骤数")
    step_cache: List[dict] = Field(default=[], description="步骤状态缓存（接口内部会再包装为 StepCacheOut）")
    annotation_confirmed_at: Optional[str] = Field(default=None, description="注释确认时间（ISO 8601）")
    annotation_confirmed: bool = Field(description="是否已确认注释结果")
    awaiting_annotation_review: bool = Field(description="是否等待注释审核")
    current_run_started_at: Optional[str] = Field(default=None, description="当前运行开始时间（ISO 8601）")


class GroupingOut(BaseModel):
    id: str = Field(description="项目 ID")
    grouping: Optional[GroupingConfigIn] = Field(description="更新后的分组配置")


class SampleDeleteOut(BaseModel):
    status: str = Field(description="操作状态")
    sample_id: str = Field(description="被删除的样本 ID")


class ConfirmAnnotationIn(BaseModel):
    overrides: List[dict] = Field(default=[], description="注释覆盖操作列表")


class AnnotationConfirmOut(BaseModel):
    id: str = Field(description="项目 ID")
    annotation_confirmed: bool = Field(description="是否已确认注释")
    n_overrides: int = Field(description="覆盖操作数量")


class MarkersIn(BaseModel):
    markers: dict[str, List[str]] = Field(description="细胞类型到 marker 基因列表的映射")


class MarkersOut(BaseModel):
    project_id: Optional[str] = Field(default=None, description="项目 ID")
    markers: dict[str, List[str]] = Field(description="生效的 marker 库")
    is_custom: Optional[bool] = Field(default=None, description="是否使用自定义 marker 库")
    default: Optional[dict[str, List[str]]] = Field(default=None, description="内置默认 marker 库")
    n_types: Optional[int] = Field(default=None, description="细胞类型数量")


class MarkersResetOut(BaseModel):
    markers: dict[str, List[str]] = Field(description="恢复后的内置 marker 库")
    is_custom: bool = Field(description="是否使用自定义 marker 库")


class AnnotationWarningsOut(BaseModel):
    """Step-6  sanity-check warnings; shape is dynamic."""
    model_config = {"extra": "allow"}


class AnnotationClustersOut(BaseModel):
    project_id: str = Field(description="项目 ID")
    clusters: List[dict] = Field(description="每簇注释摘要列表")


class TablePreviewOut(BaseModel):
    filename: str = Field(description="CSV 文件名")
    columns: List[str] = Field(description="列名列表")
    rows: List[dict] = Field(description="预览行数据")
    total_rows: int = Field(description="文件总行数（不含表头）")
    filtered_rows: int = Field(description="过滤后的行数")
    offset: int = Field(description="当前偏移量")
    limit: int = Field(description="当前分页大小")
    q: str = Field(description="搜索关键字")


class AssetsOut(BaseModel):
    figures: List[str] = Field(description="生成的图片文件名列表")
    tables: List[str] = Field(description="生成的 CSV 表文件名列表")
    has_h5ad: bool = Field(default=False, description="是否已生成标准化 .h5ad (AnnData) 导出文件")


class ResultZipIn(BaseModel):
    report_config: dict = Field(default={}, description="报告配置 JSON")
    report_title: Optional[str] = Field(default=None, description="报告标题")
    report_html: Optional[str] = Field(default=None, description="前端渲染的报告 HTML 字符串")
    materials_methods: Optional[str] = Field(default=None, description="自动生成的论文 Materials & Methods 文本")


class AnalysisWarningOut(BaseModel):
    code: str = Field(description="预警标识码")
    step: int = Field(description="触发步骤编号")
    severity: str = Field(description="严重级别：high | medium | info")
    title: str = Field(description="预警标题")
    message: str = Field(description="预警详细说明与建议")
    samples: List[str] = Field(default_factory=list, description="涉及的样本列表（可选）")


class ProjectSummaryOut(BaseModel):
    project_name: str = Field(description="项目名称")
    updated_at: Optional[str] = Field(default=None, description="项目更新时间")
    total_cells: Optional[int] = Field(default=None, description="兼容摘要计数，优先采用注释确认后、质控后、输入数量")
    input_cells: Optional[int] = Field(default=None, description="输入解析记录的细胞数")
    qc_cells: Optional[int] = Field(default=None, description="质控记录中的保留细胞数")
    reviewed_cells: Optional[int] = Field(default=None, description="注释确认后记录的细胞数")
    samples: Optional[int] = Field(default=None, description="样本数量")
    samples_by_group: dict = Field(default={}, description="按分组统计的样本数")
    cells_by_group: dict = Field(default={}, description="输入阶段按分组统计的细胞数")
    retained_pct: Optional[float] = Field(default=None, description="质控保留比例（%）")
    clusters: Optional[int] = Field(default=None, description="聚类数")
    cell_types: Optional[int] = Field(default=None, description="注释到的细胞类型数")
    top_types: List[str] = Field(default_factory=list, description="占比最高的细胞类型名称，与注释审计文件一致")
    duration_sec: Optional[float] = Field(default=None, description="流水线总耗时（秒）")
    duration_human: str = Field(description="人类可读的总耗时")
    step_timings: List[dict] = Field(default=[], description="每步耗时明细")
    deg_cell_types: List[str] = Field(default=[], description="做过差异分析的细胞类型")
    total_degs: Optional[int] = Field(default=None, description="差异基因总数")
    significant_pathways: Optional[int] = Field(default=None, description="显著通路总数")
    go_terms: Optional[int] = Field(default=None, description="GO 条目数")
    kegg_terms: Optional[int] = Field(default=None, description="KEGG 条目数")
    lr_pairs: Optional[int] = Field(default=None, description="CellChat 显著的配受体对数")
    cellchat_skipped: bool = Field(description="CellChat 是否被跳过")
    artifacts: List[dict] = Field(default=[], description="生成的产物文件列表")
    step_params: List[dict] = Field(default=[], description="每步审计记录中的运行参数；形如 {step, name, params, source}，source 为 audit 或 unavailable，不补入当前默认值")
    warnings: List[AnalysisWarningOut] = Field(default_factory=list, description="跨步骤科研质量与方法学预警列表")
    gene_harmonization: Optional[dict] = Field(default=None, description="Step 01 跨样本 Ensembl ID 基因对齐统计")
