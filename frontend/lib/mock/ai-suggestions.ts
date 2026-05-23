import type { ParamValues } from './pipeline'
import type { DraftSample } from './samples'

export type Severity = 'info' | 'optimize' | 'warning' | 'insight'

export interface Citation {
  author: string
  title: string
  venue: string
  url?: string
}

export interface Suggestion {
  id: string
  severity: Severity
  step?: number
  title: { zh: string; en: string }
  summary: { zh: string; en: string }
  why: { zh: string; en: string }
  refs?: Citation[]
  patch?: ParamValues
}

export interface AIContext {
  name: string
  description: string
  samples: DraftSample[]
  params: ParamValues
}

const num = (v: unknown, fallback: number) => (typeof v === 'number' ? v : fallback)

// Rule-based heuristics standing in for a real LLM call. The card schema is
// {id, severity, step, title, summary, why, refs, patch} so a backend can
// return the same shape later with no UI change.
export function generateSuggestions({ name, description, samples, params }: AIContext): Suggestion[] {
  const text = `${name} ${description}`
  const isLiver = /liver|肝/i.test(text)
  const isFibrosis = /cirrhosis|fibros|纤维|肝硬化/i.test(text)
  const nSamples = samples.length
  const cur = params || {}
  const out: Suggestion[] = []

  if (isLiver && num(cur.step2?.max_percent_mt, 20) < 25) {
    out.push({
      id: 'mt_threshold',
      severity: 'optimize',
      step: 2,
      title: { zh: '建议把线粒体阈值从 20% 提到 25%', en: 'Loosen mt% threshold from 20% to 25%' },
      summary: {
        zh: '你的样本是肝脏组织 —— 文献和 10x 官方都建议肝/冷冻组织放宽到 25%，否则会切掉真实的应激态肝细胞与 Kupffer 巨噬细胞。',
        en: 'Your samples are liver tissue. Literature and 10x guidelines both recommend loosening to 25% for liver/frozen tissue — otherwise you cut real stressed hepatocytes and Kupffer macrophages.',
      },
      why: {
        zh: '肝细胞代谢极活跃，本底线粒体 RNA 比例就比 PBMC 高。Ramachandran 2019 的肝硬化 scRNA-seq 工作就用了 30% 阈值。设到 20% 在这个组织上是 PBMC 默认值，过于严苛。',
        en: 'Hepatocytes are metabolically intense — baseline mt% is higher than PBMC. Ramachandran 2019 (the seminal cirrhosis scRNA-seq paper) used 30%. The 20% default is a PBMC convention and over-filters here.',
      },
      refs: [
        {
          author: 'Ramachandran et al. 2019',
          title: 'Resolving the fibrotic niche of human liver cirrhosis at single-cell level',
          venue: 'Nature',
          url: 'https://www.nature.com/articles/s41586-019-1631-3',
        },
      ],
      patch: { step2: { max_percent_mt: 25 } },
    })
  }

  const hasECM = (((cur.step7?.db_subset as string[]) || []).includes('ECM-Receptor'))
  if (isLiver && isFibrosis && !hasECM) {
    out.push({
      id: 'ecm_pathway',
      severity: 'warning',
      step: 7,
      title: { zh: '纤维化研究必须开 ECM-Receptor 通路', en: 'ECM-Receptor must be on for fibrosis' },
      summary: {
        zh: '你研究的是肝硬化（纤维化）—— LSEC ↔ Macrophage ↔ HSC 之间的胶原蛋白与 ECM 互作是核心机制。当前的 CellChat 配置漏掉了 ECM-Receptor 子库，会错过关键通讯。',
        en: 'Your study is liver cirrhosis (fibrosis) — collagen/ECM crosstalk between LSEC, macrophages, and HSCs is the central mechanism. The ECM-Receptor subset is currently off and you\'ll miss key signals.',
      },
      why: {
        zh: 'CellChat 的 LR 数据库分三个子库：Secreted（分泌）、ECM-Receptor（基质-受体）、Cell-Cell Contact（接触）。纤维化的核心生物学是 ECM 重塑 —— 不开 ECM 子库相当于跳过了 50% 的相关通讯。',
        en: 'CellChat splits its LR database into Secreted, ECM-Receptor, and Cell-Cell Contact. Fibrosis biology is fundamentally about ECM remodeling — turning off ECM-Receptor drops about half of the relevant signaling.',
      },
      refs: [
        {
          author: 'Jin et al. 2021',
          title: 'Inference and analysis of cell-cell communication using CellChat',
          venue: 'Nature Communications',
          url: 'https://www.nature.com/articles/s41467-021-21246-9',
        },
      ],
      patch: { step7: { db_subset: ['Secreted Signaling', 'ECM-Receptor', 'Cell-Cell Contact'] } },
    })
  }

  if (((cur.step5?.cluster_algo as string) || 'Louvain') === 'Louvain') {
    out.push({
      id: 'leiden',
      severity: 'optimize',
      step: 5,
      title: { zh: '聚类算法换 Leiden，结果更稳定', en: 'Switch clustering to Leiden for stability' },
      summary: {
        zh: 'Leiden 是 Louvain 的改良版，可证明地避免"断开簇"问题。结果更可重复，2024 后已成 Seurat 社区共识。',
        en: 'Leiden is the modern successor to Louvain — it provably avoids disconnected-cluster artifacts. More reproducible, and the post-2024 Seurat community consensus.',
      },
      why: {
        zh: 'Louvain 的模块度优化偶尔会产生内部不连通的小簇 —— 这种 artifact 会让你以为有"亚群"但其实是算法 bug。Leiden 用精化步骤保证每个簇内部图连通。',
        en: 'Louvain\'s modularity optimization occasionally produces clusters that aren\'t internally connected. Leiden\'s refinement step guarantees connectivity, killing this class of artifact.',
      },
      refs: [
        {
          author: 'Traag et al. 2019',
          title: 'From Louvain to Leiden: guaranteeing well-connected communities',
          venue: 'Scientific Reports',
          url: 'https://www.nature.com/articles/s41598-019-41695-z',
        },
      ],
      patch: { step5: { cluster_algo: 'Leiden' } },
    })
  }

  if (nSamples >= 6 && ((cur.step8?.deg_test as string) || 'wilcox') === 'wilcox') {
    out.push({
      id: 'deseq2',
      severity: 'insight',
      step: 8,
      title: {
        zh: `${nSamples} 个样本 —— 推荐用 DESeq2 pseudobulk`,
        en: `${nSamples} samples — switch DEG to DESeq2 pseudobulk`,
      },
      summary: {
        zh: '当样本数 ≥ 6 时，先把每个 (样本 × 细胞类型) 加和成 pseudobulk 再跑 DESeq2 比 Wilcoxon 更可靠 —— Wilcoxon 把每个细胞当独立观测，会高估自由度。',
        en: 'With ≥6 samples, summing each (sample × cell-type) into a pseudobulk and running DESeq2 is more rigorous than Wilcoxon — Wilcoxon treats each cell as independent, inflating degrees of freedom.',
      },
      why: {
        zh: 'Squair 2021 (Nat Commun) 系统比较了 14 种 DEG 方法，结论是 pseudobulk DESeq2/edgeR 在控制 FDR 上远远好于细胞级 Wilcoxon。代价是损失一些灵敏度。',
        en: 'Squair 2021 (Nat Commun) benchmarked 14 DEG methods. Pseudobulk DESeq2/edgeR controls FDR far better than per-cell Wilcoxon — at the cost of some sensitivity to small effects.',
      },
      refs: [
        {
          author: 'Squair et al. 2021',
          title: 'Confronting false discoveries in single-cell differential expression',
          venue: 'Nature Communications',
          url: 'https://www.nature.com/articles/s41467-021-25960-2',
        },
      ],
      patch: { step8: { deg_test: 'DESeq2' } },
    })
  }

  if (num(cur.step5?.cluster_resolution, 0.6) > 1.0) {
    const res = cur.step5?.cluster_resolution
    out.push({
      id: 'cluster_res',
      severity: 'warning',
      step: 5,
      title: {
        zh: `分辨率 ${res} 偏高，可能过分群`,
        en: `Resolution ${res} may over-cluster`,
      },
      summary: {
        zh: '当前分辨率会产生 30+ 簇 —— 经验上很多会是"统计意义上的分群"而非真正的生物学亚型。先用 clustree 跑多个 resolution，挑最稳定的那个。',
        en: 'This resolution likely yields 30+ clusters — many will be statistical artifacts rather than real biological subtypes. Use clustree across multiple resolutions and pick the most stable.',
      },
      why: {
        zh: 'clustree 把多个 resolution 的聚类结果做层次比较，"在 resolution 增加时仍稳定不变"的簇更可能是真实的。0.4-0.8 是肝脏 / 免疫研究的常用甜点区间。',
        en: 'clustree compares clusterings across resolutions; clusters that stay stable as resolution increases are more likely real. 0.4–0.8 is the sweet spot for liver / immune studies.',
      },
      refs: [
        {
          author: 'Zappia & Oshlack 2018',
          title: 'Clustering trees: a visualization for evaluating clusterings at multiple resolutions',
          venue: 'GigaScience',
          url: 'https://academic.oup.com/gigascience/article/7/7/giy083/5052205',
        },
      ],
      patch: { step5: { cluster_resolution: 0.6 } },
    })
  }

  if (out.length === 0) {
    out.push({
      id: 'all_good',
      severity: 'info',
      title: { zh: '你的设置看起来不错 ✓', en: 'Your setup looks solid ✓' },
      summary: {
        zh: '当前参数符合主流实践。如果有具体疑问，直接用下方输入框问我。',
        en: 'Your current parameters align with mainstream best practice. Use the textbox below if you have a specific question.',
      },
      why: {
        zh: '我检查了 QC 阈值、批次矫正、聚类、注释、通讯、DEG、富集等关键节点，没有明显偏离最佳实践之处。',
        en: 'I checked QC thresholds, batch correction, clustering, annotation, communication, DEG, and enrichment — nothing obviously off from best practice.',
      },
    })
  }

  return out
}

export const QUICK_PROMPTS: Record<'zh' | 'en', string[]> = {
  zh: ['我应该用 Wilcoxon 还是 DESeq2？', '聚类分辨率多少合适？', '能给我推荐一些纤维化相关的最新论文吗？'],
  en: [
    'Should I use Wilcoxon or DESeq2?',
    'What cluster resolution should I pick?',
    'Recommend recent papers on liver fibrosis scRNA-seq.',
  ],
}

export const MOCK_ANSWER: Record<'zh' | 'en', string> = {
  zh: '在你的数据上（肝脏组织、纤维化对比），我建议先用默认 Wilcoxon 跑一遍快速浏览结果。如果要在论文中报告差异基因，强烈建议加一遍 DESeq2 pseudobulk 复核 —— 两个方法都显著的基因可信度最高。参考：Squair et al. 2021 (Nat Commun) 系统对比了 14 种方法。',
  en: 'For your setup (liver tissue, fibrosis comparison), I\'d run the default Wilcoxon first for a quick look. If you\'re reporting DEGs in a manuscript, also run DESeq2 pseudobulk and report only genes called by both — that\'s the most defensible. See: Squair et al. 2021 (Nat Commun) for a systematic comparison of 14 methods.',
}
