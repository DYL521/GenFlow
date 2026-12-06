import type { Lang } from '@/lib/i18n-strings'

export interface ErrorDiagnosis {
  code: string
  title: Record<Lang, string>
  cause: Record<Lang, string>
  suggestion: Record<Lang, string>
}

interface DiagnosisRule {
  pattern: RegExp
  diagnosis: ErrorDiagnosis
}

const RULES: DiagnosisRule[] = [
  {
    pattern: /(exit code 137|cannot allocate vector|std::bad_alloc|\bOOM\b|out of memory|\bKilled\b)/i,
    diagnosis: {
      code: 'oom',
      title: { zh: '内存不足（OOM）', en: 'Out of memory (OOM)' },
      cause: {
        zh: '当前队列细胞数或高维矩阵超出了分析 Worker 的可用内存上限。',
        en: 'The cohort size or intermediate matrix exceeded available worker memory.',
      },
      suggestion: {
        zh: '建议将 Step 03 标准化方法切换为内存更省的 LogNormalize，或适当提高 Worker 容器内存上限后从此步重试。',
        en: 'Switch Step 03 normalization to memory-lean LogNormalize, or increase worker memory limits before retrying.',
      },
    },
  },
  {
    pattern: /(No cells remain|less than \d+ cells|0 cells|insufficient cells|not enough cells)/i,
    diagnosis: {
      code: 'too_few_cells',
      title: { zh: '过滤后可用细胞数过少', en: 'Too few cells remaining' },
      cause: {
        zh: '当前 QC 阈值或目标细胞群细胞数过低，无法继续下游建模。',
        en: 'Current QC thresholds or the selected cell population left too few cells for downstream modeling.',
      },
      suggestion: {
        zh: '建议在 Step 02 适当放宽 min_genes / max_mt_pct 阈值，或在 Step 08/09–11 检查目标细胞类型名称是否与注释一致。',
        en: 'Relax min_genes / max_mt_pct in Step 02, or verify that the configured target cell types match your Step 06 annotations.',
      },
    },
  },
  {
    pattern: /(fewer than 2|only 1 group|at least 2 groups|single group|replicate)/i,
    diagnosis: {
      code: 'insufficient_groups',
      title: { zh: '实验分组或生物学重复不足', en: 'Insufficient groups or replicates' },
      cause: {
        zh: '组间比较需要至少两个有效分组，且供体级统计检验要求每组有足够生物学重复。',
        en: 'Group comparisons require at least two non-empty groups and sufficient biological replicates.',
      },
      suggestion: {
        zh: '请检查项目样本分组与 donor_id 配置，确保对照组与实验组均包含有效样本。',
        en: 'Verify sample group assignments and donor_id values so both control and disease groups contain valid samples.',
      },
    },
  },
  {
    pattern: /(Read10X|barcodes\.tsv|features\.tsv|matrix\.mtx|h5ad|HDF5|cannot open the connection|No such file)/i,
    diagnosis: {
      code: 'input_format',
      title: { zh: '输入矩阵文件缺失或格式异常', en: 'Input matrix missing or malformed' },
      cause: {
        zh: '样本压缩包/10x 三件套（barcodes/features/matrix）或 .h5/.h5ad/.rds 文件不完整或损坏。',
        en: 'One or more uploaded 10x triplets (barcodes/features/matrix) or .h5/.h5ad/.rds files appear incomplete or corrupted.',
      },
      suggestion: {
        zh: '请核对每个样本是否包含完整文件，必要时点击“重新上传问题样本”后重试。',
        en: 'Verify that every sample contains complete matrix files and re-upload any affected sample before retrying.',
      },
    },
  },
  {
    pattern: /(there is no package called|could not find function|package .* is not available)/i,
    diagnosis: {
      code: 'missing_package',
      title: { zh: 'Worker 镜像缺少所需 R 依赖包', en: 'Missing R package in worker image' },
      cause: {
        zh: '当前步骤所选算法依赖的 R/Bioconductor 包未安装在当前 Worker 容器中。',
        en: 'The R/Bioconductor package required by the selected method is not installed in the current worker container.',
      },
      suggestion: {
        zh: '建议拉取最新预构建 Worker 镜像，或在参数中切换为默认内置算法（如 Louvain / wilcox）后重试。',
        en: 'Pull the latest prebuilt worker image, or switch to a built-in default method (e.g. Louvain / wilcox) and retry.',
      },
    },
  },
]

export function diagnoseStepError(error: string): ErrorDiagnosis | null {
  const msg = (error || '').trim()
  if (!msg) return null
  for (const r of RULES) {
    if (r.pattern.test(msg)) return r.diagnosis
  }
  return null
}
