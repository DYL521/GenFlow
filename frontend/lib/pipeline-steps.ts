// Pipeline schema — 12 steps, ~40 user-tunable params with teach content.
import { PARAM_MAP, backendDefault } from './step-catalog'
// Ported from GenFlow v2 design source (src/pipeline.jsx).

export type Bilingual = { zh: string; en: string }

export type ParamType = 'number' | 'select' | 'range' | 'boolean' | 'multi' | 'text'

export interface ParamOption {
  value: string
  label: Bilingual
  hint?: Bilingual
}

export interface ParamLearn {
  what?: Bilingual
  impact?: Bilingual
}

export interface Param {
  id: string
  type: ParamType
  label: Bilingual
  hint?: Bilingual
  default: unknown
  min?: number
  max?: number
  step?: number
  unit?: string
  options?: ParamOption[]
  advanced?: boolean
  learn?: ParamLearn
}

export type Phase = 'core' | 'compare' | 'subtype' | 'output'

export interface StepLearn {
  why?: Bilingual
  algorithm?: Bilingual
  tips?: Bilingual
}

export interface Step {
  id: string
  num: number
  phase: Phase
  name: Bilingual
  description: Bilingual
  tool: string
  eta_min: number
  learn?: StepLearn
  params: Param[]
}

export const PIPELINE: Step[] = [
  {
    id: 'step1', num: 1, phase: 'core',
    name: { zh: '数据解析与合并', en: 'Data parsing & merge' },
    description: { zh: '读取 10x 矩阵，合并多样本，添加分组元数据。', en: 'Read 10x matrices, merge samples, attach group metadata.' },
    tool: 'Seurat::Read10X', eta_min: 3,
    learn: {
      why: { zh: '把 10x 输出（h5 或 mtx）转换成 Seurat 对象 —— 单细胞分析的标准数据结构。', en: 'Convert 10x outputs (h5/mtx) into Seurat objects — the standard single-cell data structure.' },
      algorithm: { zh: '调用 Read10X / Read10X_h5 → CreateSeuratObject → merge 合并多样本。', en: 'Read10X / Read10X_h5 → CreateSeuratObject → merge for multi-sample union.' },
      tips: { zh: '低深度数据（<1k 基因/细胞）建议把"基因最少出现细胞数"降到 1。', en: 'For shallow data (<1k genes/cell), drop "min cells per gene" to 1.' },
    },
    params: [
      { id: 'organism', type: 'select', label: { zh: '物种', en: 'Organism' }, default: 'human',
        hint: { zh: '项目级设置：驱动线粒体/血红蛋白基因模式、细胞周期基因、CellChat 与 GO/KEGG 物种。', en: 'Project-level: drives mito/hemoglobin gene patterns, cell-cycle genes, and the CellChat / GO-KEGG species.' },
        options: [
          { value: 'human', label: { zh: '人 (human)', en: 'Human' } },
          { value: 'mouse', label: { zh: '小鼠 (mouse)', en: 'Mouse' } },
        ] },
      { id: 'input_format', type: 'select', label: { zh: '输入格式', en: 'Input format' }, default: 'h5',
        options: [
          { value: 'h5', label: { zh: '10x H5 (.h5)', en: '10x H5 (.h5)' } },
          { value: 'mtx', label: { zh: '10x MTX 文件夹', en: '10x MTX folder' } },
          { value: 'rds', label: { zh: 'Seurat .rds', en: 'Seurat .rds' } },
        ] },
      { id: 'min_cells_per_gene', type: 'number', label: { zh: '基因最少出现细胞数', en: 'Min cells per gene' },
        hint: { zh: '基因须在至少 N 个细胞中检出。', en: 'A gene must appear in at least N cells.' },
        default: 3, min: 0, max: 50, step: 1,
        learn: {
          what: { zh: '基因层面第一轮粗过滤。', en: 'First-pass gene-level filter.' },
          impact: { zh: '调大 → 过滤更严，可能丢失稀有标记。调小 → 保留更多基因，矩阵更大、噪声更多。', en: 'Higher: stricter filter, may lose rare markers. Lower: keeps more genes, larger noisier matrix.' },
        } },
      { id: 'min_features_pre', type: 'number', label: { zh: '细胞最少检测基因数', en: 'Min genes per cell' },
        hint: { zh: '低于此值的细胞在解析阶段直接丢弃。', en: 'Cells below this are dropped at parse time.' },
        default: 200, min: 0, max: 2000, step: 50 },
    ],
  },
  {
    id: 'step2', num: 2, phase: 'core',
    name: { zh: '质量控制', en: 'Quality control' },
    description: { zh: '基于 nFeature / 线粒体比例 / 双细胞过滤低质量细胞。', en: 'Filter low-quality cells by nFeature, mt%, and doublets.' },
    tool: 'Seurat + DoubletFinder', eta_min: 5,
    learn: {
      why: { zh: '清理破裂细胞（mt% 高）、空滴（基因数低）、双细胞（基因数异常高）。', en: 'Clean broken cells (high mt%), empty droplets (low gene count), and doublets (abnormally high gene count).' },
      algorithm: { zh: 'PercentageFeatureSet 算 mt% / hb%；subset 按阈值过滤；DoubletFinder / Scrublet 用 KNN + 模拟双细胞预测。', en: 'PercentageFeatureSet for mt%/hb%; subset by thresholds; DoubletFinder/Scrublet predict via KNN against simulated doublets.' },
      tips: { zh: '冷冻组织 mt% 可放宽到 25%；PBMC 10-15% 即可。', en: 'Frozen tissue: relax mt% to 25%. PBMC: 10-15% is plenty.' },
    },
    params: [
      { id: 'qc_method', type: 'select', label: { zh: '过滤方式', en: 'Filtering mode' }, default: 'fixed',
        hint: { zh: '固定阈值用下方数值；自适应按每样本 MAD(中位数绝对偏差)自动定界，跨样本更稳健。', en: 'Fixed uses the thresholds below; Adaptive sets per-sample bounds by MAD (median absolute deviation), more robust across samples.' },
        options: [
          { value: 'fixed', label: { zh: '固定阈值', en: 'Fixed thresholds' } },
          { value: 'adaptive', label: { zh: '自适应 (MAD)', en: 'Adaptive (MAD)' } },
          { value: 'scater_mad', label: { zh: 'scater 多维 MAD', en: 'scater multivariate MAD' } },
        ] },
      { id: 'qc_nmads', type: 'number', advanced: true,
        label: { zh: 'MAD 倍数 (自适应)', en: 'MAD multiplier (adaptive)' },
        hint: { zh: '自适应模式下超过 中位数 ± N×MAD 的细胞被剔除；越小越严，常用 3。', en: 'In adaptive mode, cells beyond median ± N×MAD are removed; lower = stricter, 3 is typical.' },
        default: 3, min: 1, max: 6, step: 0.5 },
      { id: 'min_features', type: 'number', label: { zh: 'nFeature 下限', en: 'nFeature lower' },
        hint: { zh: '低于此值认为破裂或空滴。', en: 'Below this = likely lysed cell or empty droplet.' },
        default: 200, min: 0, max: 2000, step: 50,
        learn: {
          what: { zh: '细胞应该表达的最少基因数。', en: 'Minimum genes a healthy cell should express.' },
          impact: { zh: '调高 → 质量更高但损失敏感性。调低 → 保留更多但噪声多。', en: 'Higher: tighter quality, loses sensitivity. Lower: more cells, noisier.' },
        } },
      { id: 'max_features', type: 'number', label: { zh: 'nFeature 上限', en: 'nFeature upper' },
        hint: { zh: '组织异质性高时可放宽到 7000。', en: 'Ease to 7000 for heterogeneous tissue.' },
        default: 5000, min: 1000, max: 12000, step: 100,
        learn: {
          what: { zh: '基因数异常高常为双细胞。', en: 'Abnormally high gene count signals doublets.' },
          impact: { zh: '免疫细胞 4500；肝细胞、神经元 8000+。', en: 'Immune cells: 4500. Hepatocytes/neurons: 8000+.' },
        } },
      { id: 'max_percent_mt', type: 'number', unit: '%', label: { zh: '线粒体比例上限', en: 'Max mt%' },
        hint: { zh: '冷冻样本 25%；新鲜组织 15-20%。', en: 'Frozen: 25%; fresh: 15-20%.' },
        default: 20, min: 5, max: 40, step: 1,
        learn: {
          what: { zh: 'mt% 是细胞胁迫的"温度计"。', en: 'Mt% is the cellular stress thermometer.' },
          impact: { zh: '心肌、肌肉天然高（30-40%）；免疫细胞 <10% 健康。', en: 'Cardiomyocytes/muscle naturally high. Immune cells: <10% is healthy.' },
        } },
      { id: 'max_percent_hb', type: 'number', unit: '%', advanced: true,
        label: { zh: '血红蛋白比例上限', en: 'Max hemoglobin%' },
        hint: { zh: '血液样本污染时建议过滤；默认关闭。', en: 'Filter on if blood contamination expected.' },
        default: 5, min: 0, max: 30, step: 1 },
      { id: 'doublet_enable', type: 'boolean',
        label: { zh: '双细胞检测', en: 'Doublet detection' },
        hint: { zh: '模拟人工双细胞并用 KNN 标记真实双细胞后剔除。', en: 'Simulate artificial doublets, flag real ones by KNN, and remove them.' },
        default: true },
      { id: 'decontx_enable', type: 'boolean', advanced: true,
        label: { zh: '环境 RNA 校正 (decontX)', en: 'Ambient RNA correction (decontX)' },
        hint: { zh: '估计并扣除游离 mRNA 污染；细胞悬液质量差时尤为重要。', en: 'Estimate and remove free-floating mRNA contamination; matters most for lower-quality suspensions.' },
        default: true },
      { id: 'dissociation_score', type: 'boolean', advanced: true,
        label: { zh: '解离应激评分 (FOS/JUN/HSP)', en: 'Dissociation stress score' },
        hint: { zh: '评估酶解应激转录本占比并在过高时给出质控预警。', en: 'Quantify enzymatic dissociation stress transcripts and warn on over-digested samples.' },
        default: true },
    ],
  },
  {
    id: 'step3', num: 3, phase: 'core',
    name: { zh: '标准化与高变基因', en: 'Normalization & HVG' },
    description: { zh: '标准化表达矩阵并选取高变基因。', en: 'Normalize matrix and pick highly variable genes.' },
    tool: 'Seurat::SCTransform / NormalizeData', eta_min: 8,
    learn: {
      why: { zh: '每细胞 UMI 数差异大，必须归一化；再从 30k 基因里挑出 ~2000 高变基因供下游使用。', en: 'UMI counts vary wildly; normalize first, then pick ~2000 most variable genes for downstream.' },
      algorithm: { zh: 'LogNormalize: 除总UMI×scale → log1p；SCTransform: Pearson-residual GLM 回归。', en: 'LogNormalize: divide by total UMI × scale → log1p. SCTransform: Pearson-residual GLM.' },
      tips: { zh: '深度差异大时优选 SCTransform。', en: 'Prefer SCTransform when depth varies a lot.' },
    },
    params: [
      { id: 'method', type: 'select', label: { zh: '标准化方法', en: 'Method' }, default: 'LogNormalize',
        options: [
          { value: 'SCTransform', label: { zh: 'SCTransform (推荐)', en: 'SCTransform (recommended)' } },
          { value: 'LogNormalize', label: { zh: 'LogNormalize', en: 'LogNormalize' } },
        ] },
      { id: 'n_variable_features', type: 'number', label: { zh: '高变基因数量', en: 'Variable features' },
        default: 2000, min: 500, max: 5000, step: 100 },
      { id: 'scale_factor', type: 'number', advanced: true,
        label: { zh: '缩放因子', en: 'Scale factor' },
        hint: { zh: '仅 LogNormalize 使用', en: 'LogNormalize only' },
        default: 10000, min: 1000, max: 1000000, step: 1000 },
      { id: 'cellcycle_score', type: 'boolean', advanced: true,
        label: { zh: '细胞周期评分回归', en: 'Cell-cycle regression' },
        hint: { zh: '计算 S/G2M 评分；配合下方回归变量可消除周期效应。', en: 'Score S/G2M phases; pair with the regress-out list below to remove cycle effects.' },
        default: true },
      { id: 'regress_vars', type: 'multi', advanced: true,
        label: { zh: '回归变量', en: 'Vars to regress out' },
        default: ['percent.mt'],
        options: [
          { value: 'percent.mt', label: { zh: '线粒体比例', en: 'percent.mt' } },
          { value: 'nCount_RNA', label: { zh: '总 UMI 数', en: 'nCount_RNA' } },
          { value: 'S.Score', label: { zh: 'S 期评分', en: 'S.Score' } },
          { value: 'G2M.Score', label: { zh: 'G2M 期评分', en: 'G2M.Score' } },
        ] },
    ],
  },
  {
    id: 'step4', num: 4, phase: 'core',
    name: { zh: '批次矫正', en: 'Batch correction' },
    description: { zh: '使用 Harmony 整合多批次样本。', en: 'Integrate batches with Harmony.' },
    tool: 'Harmony', eta_min: 9,
    learn: {
      why: { zh: '不同批次会有技术性效应，让相同细胞类型按样本分群。批次矫正把噪声拉平。', en: 'Batch effects make identical cell types cluster by sample. Correction flattens that.' },
      algorithm: { zh: 'Harmony 在 PCA 空间迭代地拉向"类型质心"、推开"批次质心"。', en: 'Harmony, in PCA space, pulls toward cell-type centroid, pushes from batch centroid.' },
      tips: { zh: '≤3 样本 CCA；≥4 样本 Harmony；单样本关闭。', en: '≤3 samples: CCA. ≥4: Harmony. Single sample: off.' },
    },
    params: [
      { id: 'integration_method', type: 'select', label: { zh: '整合方法', en: 'Integration method' }, default: 'harmony',
        hint: { zh: 'Harmony 快且稳（推荐）；CCA/RPCA 为 Seurat 锚点整合，RPCA 更保守、适合大或差异大的数据；关闭则仅用 PCA。', en: 'Harmony is fast and robust (recommended); CCA/RPCA are Seurat anchor integration (RPCA more conservative, better for large/divergent data); Off uses PCA only.' },
        options: [
          { value: 'harmony', label: { zh: 'Harmony (推荐)', en: 'Harmony (recommended)' } },
          { value: 'fastmnn', label: { zh: 'fastMNN (batchelor)', en: 'fastMNN (batchelor)' } },
          { value: 'cca', label: { zh: 'Seurat CCA', en: 'Seurat CCA' } },
          { value: 'rpca', label: { zh: 'Seurat RPCA', en: 'Seurat RPCA' } },
          { value: 'none', label: { zh: '不矫正 (仅 PCA)', en: 'None (PCA only)' } },
        ] },
      { id: 'batch_var', type: 'select', label: { zh: '批次变量', en: 'Batch variable' },
        default: 'orig.ident',
        options: [
          { value: 'orig.ident', label: { zh: '样本', en: 'Sample' } },
          { value: 'group', label: { zh: '分组', en: 'Group' } },
          { value: 'donor', label: { zh: '供体', en: 'Donor' } },
        ] },
      { id: 'max_iter', type: 'number', advanced: true,
        label: { zh: '最大迭代次数', en: 'Max iterations' },
        default: 20, min: 5, max: 50, step: 1 },
      { id: 'theta', type: 'number', advanced: true,
        label: { zh: 'Theta 系数', en: 'Theta' },
        hint: { zh: '越大批次矫正越激进', en: 'Higher = more aggressive correction' },
        default: 2, min: 0, max: 10, step: 0.5 },
      { id: 'compute_lisi', type: 'boolean', advanced: true,
        label: { zh: '计算 iLISI / cLISI 整合指标', en: 'Compute iLISI / cLISI metrics' },
        hint: { zh: '量化批次混合度 (iLISI) 与生物学分组保持度 (cLISI)。', en: 'Quantify batch mixing (iLISI) and biological preservation (cLISI).' },
        default: true },
    ],
  },
  {
    id: 'step5', num: 5, phase: 'core',
    name: { zh: '降维与聚类', en: 'Dim reduction & clustering' },
    description: { zh: 'PCA → UMAP，Louvain/Leiden 聚类。', en: 'PCA → UMAP, Louvain/Leiden clustering.' },
    tool: 'Seurat::RunUMAP, FindClusters', eta_min: 6,
    learn: {
      why: { zh: 'PCA 把 2000 维压到 30 维；UMAP 再压到 2 维可视化；聚类找密集相连的细胞团。', en: 'PCA: 2000→30 dims. UMAP: →2 for plots. Clustering: graph-based community detection.' },
      tips: { zh: 'ElbowPlot 选 PC 数，通常 20-40。Resolution 是最常需要尝试的参数。', en: 'ElbowPlot for PC count (20-40). Resolution is the most-tweaked param.' },
    },
    params: [
      { id: 'n_pcs', type: 'number', label: { zh: 'PCA 维数', en: 'PCA dims' },
        hint: { zh: '保留多少主成分用于下游聚类', en: 'How many PCs to feed clustering' },
        default: 30, min: 5, max: 100, step: 1 },
      { id: 'umap_n_neighbors', type: 'number', advanced: true,
        label: { zh: 'UMAP n_neighbors', en: 'UMAP n_neighbors' },
        default: 30, min: 5, max: 100, step: 1 },
      { id: 'umap_min_dist', type: 'number', advanced: true,
        label: { zh: 'UMAP min_dist', en: 'UMAP min_dist' },
        default: 0.3, min: 0.01, max: 1, step: 0.05 },
      { id: 'cluster_algo', type: 'select', label: { zh: '聚类算法', en: 'Cluster algorithm' }, default: 'Louvain',
        options: [
          { value: 'Louvain', label: { zh: 'Louvain (默认)', en: 'Louvain (default)' } },
          { value: 'Leiden', label: { zh: 'Leiden (更稳定)', en: 'Leiden (more stable)' } },
        ] },
      { id: 'cluster_resolution', type: 'range', label: { zh: '聚类分辨率', en: 'Cluster resolution' },
        hint: { zh: '越大簇越多。0.4-0.6 大群；1.0+ 精细亚群。', en: 'Higher = more clusters.' },
        default: 0.6, min: 0.1, max: 2, step: 0.1,
        learn: {
          what: { zh: '聚类粒度。', en: 'Clustering granularity.' },
          impact: { zh: '0.2 → 5-8 大类；0.6 → 15-25 簇；1.5 → 40+ 簇（常过分群）。', en: '0.2 → 5-8 broad. 0.6 → 15-25 clusters. 1.5 → 40+ (often over-clustered).' },
        } },
    ],
  },
  {
    id: 'step6', num: 6, phase: 'core',
    name: { zh: '细胞类型注释', en: 'Cell type annotation' },
    description: { zh: '基于 marker 基因自动 + 人工辅助注释。', en: 'Marker-based auto annotation, human-curated.' },
    tool: 'Seurat::FindAllMarkers, SingleR', eta_min: 10,
    learn: {
      why: { zh: '聚类只告诉"长得像"；注释 = 给簇命名（"CD8 T 细胞"）。', en: 'Clustering says cells look alike; annotation labels them ("CD8 T cell").' },
      tips: { zh: '永远人工 review；SingleR 对组织特异类型常出错。', en: 'Always human-review; SingleR misses tissue-specific types.' },
    },
    params: [
      { id: 'method', type: 'select', label: { zh: '注释方法', en: 'Method' }, default: 'auto_plus_manual',
        options: [
          { value: 'auto_plus_manual', label: { zh: '自动 + 人工校正', en: 'Auto + human review' } },
          { value: 'singleR', label: { zh: 'SingleR', en: 'SingleR' } },
          { value: 'sccatch', label: { zh: 'scCATCH', en: 'scCATCH' } },
          { value: 'manual', label: { zh: '完全人工', en: 'Fully manual' } },
        ] },
      { id: 'reference', type: 'select', label: { zh: '参考数据集', en: 'Reference dataset' },
        default: 'human_primary_atlas',
        options: [
          { value: 'human_primary_atlas', label: { zh: 'Human Primary Cell Atlas', en: 'Human Primary Cell Atlas' } },
          { value: 'immune', label: { zh: 'Monaco Immune', en: 'Monaco Immune' } },
          { value: 'liver', label: { zh: 'Liver cell atlas', en: 'Liver cell atlas' } },
          { value: 'lung', label: { zh: 'Lung cell atlas', en: 'Lung cell atlas' } },
          { value: 'custom', label: { zh: '自定义 markers', en: 'Custom markers' } },
        ] },
      { id: 'top_markers_per_cluster', type: 'number',
        label: { zh: '每簇取 top N marker', en: 'Top N markers / cluster' },
        default: 10, min: 5, max: 50, step: 1 },
      { id: 'min_logfc', type: 'number', advanced: true,
        label: { zh: 'Marker log2FC 阈值', en: 'Marker log2FC threshold' },
        default: 0.25, min: 0, max: 2, step: 0.05 },
      { id: 'min_pct', type: 'number', advanced: true,
        label: { zh: 'Marker 表达比例阈值', en: 'Marker min pct' },
        default: 0.25, min: 0, max: 1, step: 0.05 },
      { id: 'confidence_min', type: 'number', advanced: true,
        label: { zh: '注释置信度下限', en: 'Annotation confidence floor' },
        hint: { zh: '低于此值的簇标为 Unknown 并送人工审核；越高送审越多。', en: 'Clusters below this are marked Unknown and sent to manual review; higher routes more for review.' },
        default: 0.3, min: 0, max: 1, step: 0.05 },
      { id: 'singler_enable', type: 'boolean', advanced: true,
        label: { zh: 'SingleR 参考图谱交叉验证', en: 'SingleR reference cross-check' },
        hint: { zh: '使用 celldex 参考图谱并行注释，在人工审核页高亮一致/冲突簇。', en: 'Run celldex reference annotation alongside markers to flag agree/conflict clusters in review.' },
        default: true },
      { id: 'singler_ref', type: 'select', advanced: true,
        label: { zh: 'SingleR 参考图谱', en: 'SingleR reference atlas' },
        hint: { zh: 'auto 按项目物种自动选用 HPCA (人) 或 MouseRNAseq (鼠)。', en: 'auto selects HPCA for human or MouseRNAseq for mouse.' },
        default: 'auto',
        options: [
          { value: 'auto', label: { zh: '自动按物种匹配 (auto)', en: 'Auto by organism' } },
          { value: 'hpca', label: { zh: 'Human Primary Cell Atlas', en: 'Human Primary Cell Atlas' } },
          { value: 'blueprint_encode', label: { zh: 'Blueprint / ENCODE (人)', en: 'Blueprint / ENCODE (Human)' } },
          { value: 'mouse_rnaseq', label: { zh: 'MouseRNAseq (鼠)', en: 'MouseRNAseq (Mouse)' } },
          { value: 'immgen', label: { zh: 'ImmGen (鼠免疫)', en: 'ImmGen (Mouse immune)' } },
        ] },
      { id: 'milo_enable', type: 'boolean', advanced: true,
        label: { zh: 'miloR 邻域差异丰度检验', en: 'miloR neighborhood DA testing' },
        hint: { zh: '无聚类偏差 kNN 邻域丰度检验，与 propeller 互补（需每组 ≥2 供体）。', en: 'Cluster-free kNN neighborhood DA testing complementing propeller (≥2 donors/group).' },
        default: true },
      { id: 'milo_k', type: 'number', advanced: true,
        label: { zh: 'miloR kNN 近邻数', en: 'miloR kNN k' },
        default: 30, min: 10, max: 100, step: 5 },
      { id: 'milo_prop', type: 'number', advanced: true,
        label: { zh: 'miloR 采样比例', en: 'miloR sampling prop' },
        default: 0.1, min: 0.05, max: 0.3, step: 0.05 },
      { id: 'milo_fdr', type: 'number', advanced: true,
        label: { zh: 'miloR SpatialFDR 阈值', en: 'miloR SpatialFDR cutoff' },
        default: 0.1, min: 0.01, max: 0.25, step: 0.01 },
      { id: 'export_h5ad', type: 'boolean', advanced: true,
        label: { zh: '导出标准 .h5ad (AnnData)', en: 'Export standard .h5ad (AnnData)' },
        hint: { zh: '输出含 counts、UMAP 与审核后注释的 .h5ad，兼容 Scanpy / CELLxGENE。', en: 'Write counts, UMAP, and reviewed labels to .h5ad for Scanpy / CELLxGENE.' },
        default: true },
    ],
  },
  {
    id: 'step7', num: 7, phase: 'compare',
    name: { zh: '细胞通讯分析', en: 'Cell communication' },
    description: { zh: 'CellChat 推断配体-受体网络，组间对比。', en: 'CellChat ligand-receptor inference, between-group comparison.' },
    tool: 'CellChat', eta_min: 15,
    learn: {
      why: { zh: '细胞通过配体-受体"对话"；比较 Normal vs Disease 找出最响的信号通路。', en: 'Cells talk via ligand-receptor binding; comparing groups finds loudest pathways in disease.' },
      tips: { zh: '只比较 ≥10 个细胞/组的类型；ECM 子集是纤维化必选。', en: 'Only compare cell types with ≥10 cells/group; ECM subset essential for fibrosis.' },
    },
    params: [
      { id: 'db_subset', type: 'multi', label: { zh: 'LR 数据库子集', en: 'LR database subsets' },
        default: ['Secreted Signaling', 'ECM-Receptor', 'Cell-Cell Contact'],
        options: [
          { value: 'Secreted Signaling', label: { zh: '分泌信号', en: 'Secreted Signaling' } },
          { value: 'ECM-Receptor', label: { zh: 'ECM 受体', en: 'ECM-Receptor' } },
          { value: 'Cell-Cell Contact', label: { zh: '细胞接触', en: 'Cell-Cell Contact' } },
        ] },
      { id: 'min_cells_per_group', type: 'number',
        label: { zh: '每组最少细胞数', en: 'Min cells per group' },
        default: 10, min: 3, max: 100, step: 1 },
      { id: 'compute_centrality', type: 'boolean', advanced: true,
        label: { zh: '计算信号中心度', en: 'Compute signaling centrality' },
        default: true },
    ],
  },
  {
    id: 'step8', num: 8, phase: 'compare',
    name: { zh: '差异表达与富集', en: 'DEG & enrichment' },
    description: { zh: '组间差异基因 + GO/KEGG/Reactome 富集分析。', en: 'Between-group DEGs + pathway enrichment.' },
    tool: 'Seurat + clusterProfiler', eta_min: 12,
    learn: {
      why: { zh: 'DEG 告诉你哪些基因在疾病组高表达；富集分析把它们聚到可解读的通路。', en: 'DEGs show upregulated genes; enrichment aggregates them into interpretable pathways.' },
      tips: { zh: 'Wilcoxon 默认鲁棒；>6 样本用 DESeq2 pseudobulk 效力最高。', en: 'Wilcoxon default and robust; >6 samples → DESeq2 pseudobulk most powerful.' },
    },
    params: [
      { id: 'deg_test', type: 'select', label: { zh: '差异检验方法', en: 'DEG test' }, default: 'wilcox',
        options: [
          { value: 'wilcox', label: { zh: 'Wilcoxon (默认)', en: 'Wilcoxon (default)' } },
          { value: 'MAST', label: { zh: 'MAST (零膨胀)', en: 'MAST (zero-inflated)' } },
          { value: 'DESeq2', label: { zh: 'DESeq2 (pseudobulk)', en: 'DESeq2 (pseudobulk)' } },
          { value: 't', label: { zh: 't-test', en: 't-test' } },
        ] },
      { id: 'p_adj_cutoff', type: 'number', label: { zh: '调整 p 值阈值', en: 'Adj. p-value cutoff' },
        default: 0.05, min: 0.001, max: 0.1, step: 0.005 },
      { id: 'qvalue_cutoff', type: 'number', advanced: true,
        label: { zh: '富集 q 值阈值', en: 'Enrichment q-value cutoff' },
        hint: { zh: 'clusterProfiler 富集结果的 FDR(q) 阈值。', en: 'FDR (q) cutoff for clusterProfiler enrichment results.' },
        default: 0.2, min: 0.01, max: 0.5, step: 0.01 },
      { id: 'gsea_enable', type: 'boolean', advanced: true,
        label: { zh: '运行 GSEA', en: 'Run GSEA' },
        hint: { zh: '除 ORA 外再跑基于排序的 GSEA。', en: 'Also run ranked GSEA in addition to over-representation (ORA).' },
        default: true },
      { id: 'decoupler_enable', type: 'boolean', advanced: true,
        label: { zh: '运行 decoupleR 通路与 TF 活性', en: 'Run decoupleR pathway & TF activity' },
        hint: { zh: '推断 PROGENy 14 条核心通路活性与 CollecTRI 上游转录因子活性。', en: 'Infer PROGENy pathway and CollecTRI transcription factor activities from DEG stats.' },
        default: true },
      { id: 'decoupler_top_tfs', type: 'number', advanced: true,
        label: { zh: '展示 Top N 转录因子', en: 'Top N transcription factors' },
        default: 20, min: 5, max: 50, step: 5 },
      { id: 'log2fc_cutoff', type: 'number', label: { zh: 'log2FC 阈值', en: 'log2FC cutoff' },
        hint: { zh: '0.585 ≈ 1.5x；1 = 2x', en: '0.585 ≈ 1.5x; 1 = 2x' },
        default: 0.585, min: 0, max: 3, step: 0.1 },
      { id: 'p_adj_method', type: 'select', advanced: true,
        label: { zh: '多重检验校正', en: 'Multiple-test correction' },
        default: 'BH',
        options: [
          { value: 'BH', label: { zh: 'BH (Benjamini-Hochberg)', en: 'BH' } },
          { value: 'bonferroni', label: { zh: 'Bonferroni', en: 'Bonferroni' } },
          { value: 'holm', label: { zh: 'Holm', en: 'Holm' } },
        ] },
      { id: 'enrich_dbs', type: 'multi', label: { zh: '富集数据库', en: 'Enrichment databases' },
        default: ['GO_BP', 'KEGG', 'Hallmark'],
        options: [
          { value: 'GO_BP', label: { zh: 'GO Biological Process', en: 'GO Biological Process' } },
          { value: 'GO_MF', label: { zh: 'GO Molecular Function', en: 'GO Molecular Function' } },
          { value: 'GO_CC', label: { zh: 'GO Cellular Component', en: 'GO Cellular Component' } },
          { value: 'KEGG', label: { zh: 'KEGG pathway', en: 'KEGG pathway' } },
          { value: 'Reactome', label: { zh: 'Reactome', en: 'Reactome' } },
          { value: 'Hallmark', label: { zh: 'MSigDB Hallmark', en: 'MSigDB Hallmark' } },
        ] },
      { id: 'top_terms', type: 'number', advanced: true,
        label: { zh: '展示 top N 富集项', en: 'Show top N terms' },
        default: 20, min: 5, max: 100, step: 5 },
    ],
  },
  {
    id: 'step9', num: 9, phase: 'subtype',
    name: { zh: 'EC 亚群分析', en: 'EC subtype analysis' },
    description: { zh: '内皮细胞二次聚类、亚型 DEG、通路富集。', en: 'Endothelial re-clustering, subtype DEG, enrichment.' },
    tool: 'Seurat (sub-cluster)', eta_min: 8,
    learn: {
      why: { zh: '内皮细胞有多个亚型（动脉/静脉/毛细/淋巴），功能完全不同，需二次聚类。', en: 'ECs have diverse subtypes (arterial/venous/capillary/lymphatic); sub-cluster them.' },
    },
    params: [
      { id: 'enabled', type: 'boolean', label: { zh: '运行此步骤', en: 'Run this step' }, default: true },
      { id: 'focus_cell_type', type: 'select', label: { zh: '聚焦细胞类型', en: 'Focus cell type' }, default: 'EC',
        options: [
          { value: 'EC', label: { zh: '内皮细胞 (EC)', en: 'Endothelial (EC)' } },
          { value: 'custom', label: { zh: '自定义...', en: 'Custom…' } },
        ] },
      { id: 'sub_resolution', type: 'range', label: { zh: '亚群分辨率', en: 'Subcluster resolution' },
        default: 0.4, min: 0.1, max: 2, step: 0.1 },
      { id: 'module_score_method', type: 'select', advanced: true,
        label: { zh: '模块打分方法', en: 'Module scoring method' }, default: 'ucell',
        options: [
          { value: 'ucell', label: { zh: 'UCell (秩统计，推荐)', en: 'UCell (rank-based, recommended)' } },
          { value: 'seurat', label: { zh: 'Seurat AddModuleScore', en: 'Seurat AddModuleScore' } },
        ] },
      { id: 'trajectory_enable', type: 'boolean', advanced: true,
        label: { zh: 'slingshot 拟时序轨迹', en: 'slingshot pseudotime trajectory' },
        default: true },
      { id: 'trajectory_start_cluster', type: 'text', advanced: true,
        label: { zh: '拟时序起点亚群 (可选)', en: 'Trajectory root subtype (optional)' },
        hint: { zh: '留空自动推断高分化潜能起点。', en: 'Leave empty to auto-infer root cluster.' },
        default: '' },
    ],
  },
  {
    id: 'step10', num: 10, phase: 'subtype',
    name: { zh: 'LSEC 亚群分析', en: 'LSEC subtype analysis' },
    description: { zh: '肝窦内皮细胞 (LSEC) 精细分群与 GSEA。', en: 'Liver sinusoidal endothelial subtyping and GSEA.' },
    tool: 'Seurat + GSEA', eta_min: 8,
    learn: {
      why: { zh: 'LSEC 沿肝小叶呈现 zone 1-3 分区特征，需专门二次聚类 + GSEA。', en: 'LSEC follows zone 1–3 gradient; sub-cluster + GSEA for zone-specific pathways.' },
    },
    params: [
      { id: 'enabled', type: 'boolean', label: { zh: '运行此步骤', en: 'Run this step' }, default: true },
      { id: 'sub_resolution', type: 'range', label: { zh: '亚群分辨率', en: 'Subcluster resolution' },
        default: 0.4, min: 0.1, max: 2, step: 0.1 },
      { id: 'module_score_method', type: 'select', advanced: true,
        label: { zh: '模块打分方法', en: 'Module scoring method' }, default: 'ucell',
        options: [
          { value: 'ucell', label: { zh: 'UCell (秩统计，推荐)', en: 'UCell (rank-based, recommended)' } },
          { value: 'seurat', label: { zh: 'Seurat AddModuleScore', en: 'Seurat AddModuleScore' } },
        ] },
      { id: 'trajectory_enable', type: 'boolean', advanced: true,
        label: { zh: 'slingshot 拟时序轨迹', en: 'slingshot pseudotime trajectory' },
        default: true },
      { id: 'trajectory_start_cluster', type: 'text', advanced: true,
        label: { zh: '拟时序起点亚群 (可选)', en: 'Trajectory root subtype (optional)' },
        hint: { zh: '留空自动推断高分化潜能起点。', en: 'Leave empty to auto-infer root cluster.' },
        default: '' },
    ],
  },
  {
    id: 'step11', num: 11, phase: 'subtype',
    name: { zh: '巨噬细胞亚群分析', en: 'Macrophage subtype analysis' },
    description: { zh: 'Macrophage M1/M2 极化评分 + Kupffer 标记。', en: 'M1/M2 polarization scoring + Kupffer markers.' },
    tool: 'Seurat + UCell + slingshot', eta_min: 8,
    learn: {
      why: { zh: '巨噬细胞按微环境极化 M1/M2；UCell 与 slingshot 量化极化状态与演化轨迹。', en: 'Macrophages polarize M1/M2; UCell & slingshot quantify functional modules and trajectories.' },
    },
    params: [
      { id: 'enabled', type: 'boolean', label: { zh: '运行此步骤', en: 'Run this step' }, default: true },
      { id: 'sub_resolution', type: 'range', label: { zh: '亚群分辨率', en: 'Subcluster resolution' },
        default: 0.5, min: 0.1, max: 2, step: 0.1 },
      { id: 'polarization_score', type: 'boolean',
        label: { zh: '计算功能 / 极化模块评分', en: 'Compute functional / polarization score' },
        default: true },
      { id: 'module_score_method', type: 'select', advanced: true,
        label: { zh: '模块打分方法', en: 'Module scoring method' }, default: 'ucell',
        options: [
          { value: 'ucell', label: { zh: 'UCell (秩统计，推荐)', en: 'UCell (rank-based, recommended)' } },
          { value: 'seurat', label: { zh: 'Seurat AddModuleScore', en: 'Seurat AddModuleScore' } },
        ] },
      { id: 'trajectory_enable', type: 'boolean', advanced: true,
        label: { zh: 'slingshot 拟时序轨迹', en: 'slingshot pseudotime trajectory' },
        default: true },
      { id: 'trajectory_start_cluster', type: 'text', advanced: true,
        label: { zh: '拟时序起点亚群 (可选)', en: 'Trajectory root subtype (optional)' },
        hint: { zh: '留空自动推断高分化潜能起点。', en: 'Leave empty to auto-infer root cluster.' },
        default: '' },
    ],
  },
  {
    id: 'step12', num: 12, phase: 'output',
    name: { zh: '报告生成', en: 'Report generation' },
    description: { zh: '生成自包含 HTML/PDF 报告，含全部图表与表格。', en: 'Self-contained HTML/PDF report with all figures and tables.' },
    tool: 'Quarto + Jinja2', eta_min: 3,
    params: [
      { id: 'format', type: 'select', label: { zh: '导出格式', en: 'Output format' }, default: 'html_pdf',
        options: [
          { value: 'html_pdf', label: { zh: 'HTML + PDF', en: 'HTML + PDF' } },
          { value: 'html', label: { zh: '仅 HTML', en: 'HTML only' } },
          { value: 'pdf', label: { zh: '仅 PDF', en: 'PDF only' } },
        ] },
      { id: 'figure_dpi', type: 'number', advanced: true,
        label: { zh: '图像 DPI', en: 'Figure DPI' },
        hint: { zh: '发表级建议 300+', en: '300+ for publication' },
        default: 300, min: 72, max: 600, step: 1 },
      { id: 'include_intermediate_rds', type: 'boolean', advanced: true,
        label: { zh: '包含中间 .rds 文件', en: 'Include intermediate .rds files' },
        default: false },
    ],
  },
]

export const PHASES: Record<Phase, { label: Bilingual; color: string }> = {
  core: { label: { zh: '基础处理', en: 'Core' }, color: 'jade' },
  compare: { label: { zh: '比较分析', en: 'Comparative' }, color: 'amber' },
  subtype: { label: { zh: '亚群精分', en: 'Subtyping' }, color: 'magenta' },
  output: { label: { zh: '报告输出', en: 'Output' }, color: 'indigo' },
}

export type StatusKind = 'pending' | 'running' | 'done' | 'failed' | 'cancelled' | 'skipped' | 'stale'
export type TrackStatus = StatusKind | 'withSkips' | 'partial'

export const TRACK_LABELS: Record<TrackStatus, Bilingual> = {
  pending: { zh: '待执行', en: 'Pending' }, running: { zh: '运行中', en: 'Running' },
  done: { zh: '已完成', en: 'Done' }, failed: { zh: '失败', en: 'Failed' },
  skipped: { zh: '已跳过', en: 'Skipped' }, cancelled: { zh: '已终止', en: 'Cancelled' },
  stale: { zh: '需更新', en: 'Outdated' }, partial: { zh: '部分结束', en: 'Partial' },
  withSkips: { zh: '部分跳过', en: 'With skips' },
}

/** Visible pipeline steps presented to the user.
 *  The backend still runs 12 steps; steps 9–11 are grouped as one visible step. */
export interface VisibleStep {
  id: string
  displayNum: number      // 1–10 shown to the user
  backendSteps: number[]  // backend step numbers this visible step represents
  name: Bilingual
  description: Bilingual
  phase: Phase
  tool: string
  eta_min: number
}

export const VISIBLE_STEPS: VisibleStep[] = (() => {
  const fromBackend = (num: number, id: string, displayNum: number = num): VisibleStep => {
    const s = PIPELINE.find((x) => x.num === num)!
    return {
      id,
      displayNum,
      backendSteps: [num],
      name: s.name,
      description: s.description,
      phase: s.phase,
      tool: s.tool,
      eta_min: s.eta_min,
    }
  }
  return [
    fromBackend(1, 'step1'),
    fromBackend(2, 'step2'),
    fromBackend(3, 'step3'),
    fromBackend(4, 'step4'),
    fromBackend(5, 'step5'),
    fromBackend(6, 'step6'),
    fromBackend(7, 'step7'),
    fromBackend(8, 'step8'),
    {
      id: 'step9',
      displayNum: 9,
      backendSteps: [9, 10, 11],
      name: { zh: '亚群分析', en: 'Subtype analysis' },
      description: {
        zh: 'EC、LSEC 与巨噬细胞亚群精细分群与功能注释。',
        en: 'Fine-grained subtyping and functional annotation of EC, LSEC, and macrophage populations.',
      },
      phase: 'subtype',
      tool: 'Seurat sub-cluster',
      eta_min: PIPELINE[8].eta_min + PIPELINE[9].eta_min + PIPELINE[10].eta_min,
    },
    fromBackend(12, 'step10', 10),
  ]
})()

export function backendToVisible(backendStep: number): number {
  const vs = VISIBLE_STEPS.find((s) => s.backendSteps.includes(backendStep))
  return vs?.displayNum ?? backendStep
}

export function visibleStepStatus(
  vs: VisibleStep,
  stepEvents: Record<number, { status: StatusKind; progress_pct?: number }>
): TrackStatus {
  const statuses = vs.backendSteps.map(bs => stepEvents[bs]?.status ?? 'pending')
  for (const status of ['failed', 'running', 'cancelled', 'stale'] as const) {
    if (statuses.includes(status)) return status
  }
  if (statuses.every(s => s === 'done')) return 'done'
  if (statuses.every(s => s === 'skipped')) return 'skipped'
  if (statuses.every(s => s === 'done' || s === 'skipped')) return 'withSkips'
  return statuses.some(s => s === 'done' || s === 'skipped') ? 'partial' : 'pending'
}

export function visibleStepProgress(
  vs: VisibleStep,
  stepEvents: Record<number, { status: StatusKind; progress_pct?: number }>
): number {
  const running = vs.backendSteps.filter((bs) => stepEvents[bs]?.status === 'running')
  if (running.length === 0) return 0
  const avg = running.reduce((sum, bs) => sum + (stepEvents[bs]?.progress_pct ?? 0), 0) / running.length
  return Math.round(avg)
}

export type ParamValues = Record<string, Record<string, unknown>>

// Defaults of every parameter the backend runs come from the backend catalog
// (see ./step-catalog.ts), so the UI can never start a project with values that
// differ from what an API-created project would get. Literal defaults above stay
// only for frontend-only params (and are checked against the catalog in tests).
for (const step of PIPELINE) {
  const num = Number(step.id.replace('step', ''))
  for (const p of step.params) {
    const key = PARAM_MAP[step.id]?.[p.id]
    const value = key === undefined ? undefined : backendDefault(num, key)
    if (value !== undefined) p.default = value as Param['default']
  }
}

export function buildDefaults(): ParamValues {
  const out: ParamValues = {}
  for (const step of PIPELINE) {
    out[step.id] = {}
    for (const p of step.params) out[step.id][p.id] = p.default
  }
  return out
}

export function diffCount(step: Step, values?: Record<string, unknown>): number {
  if (!values) return 0
  let n = 0
  for (const p of step.params) {
    const v = values[p.id]
    if (v === undefined) continue
    const d = p.default
    if (Array.isArray(d)) {
      if (!Array.isArray(v) || v.length !== d.length || v.some((x, i) => x !== (d as unknown[])[i])) n++
    } else if (v !== d) n++
  }
  return n
}

export function totalEta(values?: ParamValues): number {
  return PIPELINE.reduce((sum, s) => {
    const hasEnabled = s.params.find((p) => p.id === 'enabled')
    if (hasEnabled && values?.[s.id]?.enabled === false) return sum
    return sum + s.eta_min
  }, 0)
}

export function formatValue(p: Param, v: unknown, lang: 'zh' | 'en' = 'zh'): string {
  if (v === undefined || v === null) return '—'
  if (p.type === 'boolean') return v ? (lang === 'zh' ? '开启' : 'On') : (lang === 'zh' ? '关闭' : 'Off')
  if (p.type === 'select' && p.options) {
    const opt = p.options.find((o) => o.value === v)
    return opt ? opt.label[lang] : String(v)
  }
  if (p.type === 'multi' && p.options) {
    if (!Array.isArray(v) || v.length === 0) return lang === 'zh' ? '无' : 'None'
    return (v as string[]).map((val) => {
      const opt = p.options!.find((o) => o.value === val)
      return opt ? opt.label[lang] : val
    }).join(' · ')
  }
  if (p.unit) return `${v}${p.unit}`
  return String(v)
}
