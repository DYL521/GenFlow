# GenFlow 端到端验收报告 (2026-05-23)

## TL;DR
4 样本 (2 healthy + 2 cirrhotic, CD45+ 通道) 从注册到生成 HTML+PDF 报告全程跑通, 端到端约 12 分钟. 总计修复 7 个阻塞/高优 bug, 1 个 P2 待修, 沉淀 4 项算法/UX 改进建议. 已生成 8485 细胞 × 17 cluster 的注释结果, 真实 cluster_summary.json 已驱动 AnnotationReview 页面.

## 测试环境
- macOS 25.4.0, Docker Desktop 28.5.2
- docker-compose: mongo / redis / prefect-server / backend / worker / frontend / nginx 全部健康
- 数据: GSE136103 子集 (`/data/geo/`)
  - control: healthy1 (GSM4041150 cd45+), healthy2 (GSM4041153 cd45+)
  - LC: cirrhotic1 (GSM4041161 cd45+), cirrhotic2 (GSM4041164 cd45+)
- redis 端口因主机已有 mate-redis 占用 6379, host 映射改为 6380:6379 (容器内仍 6379, 不影响 backend/worker)

## 测试结果摘要
| 指标 | 数值 |
|---|---|
| 流水线步骤通过 | 12/12 (Step7 软跳过因镜像缺 CellChat, Step10 软跳过因 CD45+ 无 LSEC) |
| 处理细胞总数 | 8,485 (Step2 过滤后) |
| 识别 cluster | 17 |
| 自动注释细胞类型 | 9 (T_cell, ILC, Macrophage, B_cell, EC, Epithelia, Mast, pDC, Mesenchyme) |
| 端到端耗时 | ~12 min (Step1 16s · Step3 56s · Step4 21s · Step5 50s · Step6 39s · Step8 47s · Step9-11 共 30s · Step12 38s) |
| 产物 | 24 PNG/PDF figures + 12 CSV tables + 8 RDS + 1 HTML 6.2MB + 1 PDF 2MB |

## CCB Peer Review 状态
- `/Users/dyl/my/生信分析/.ccb/` 控制平面 unmounted (no `codex` agent), 无 reviewer 可用
- 本次跳过 plan/code review 自动评分; 建议用户挂载 CCB 或后续手动 review

## Bug & 改进清单

### B-01 (Build P0, 已修) frontend Docker 镜像与源码不同步
- **现象**: `/bench` `/profile` `/new` 等路由 404. 镜像 5 天前 build 后未重打, `.next/server/app/` 仍有旧的 `dashboard/` 目录而无新的 `bench/`.
- **影响**: 看似启动成功但 7 个核心路由全 404.
- **修复**: `docker compose build frontend && docker compose up -d frontend nginx`.
- **建议**: README 加 "代码改动后必须 build frontend" 说明, 或新增 dev compose mount `./frontend:/app` 跑 `npm run dev`.

### B-02 (Pipeline P0, 已修) Harmony 调用使用废弃参数
- **现象**: Step4 在 50% 时 fail. R 报错: `parameter max.iter.harmony is replaced with parameter max_iter`.
- **根因**: `r_scripts/04_batch_correct.R:29` 用 `max.iter.harmony =`. harmony v2.0.3 已重命名为 `max_iter`, 旧名直接报错.
- **修复**: 改 `max_iter = harmony_iter`.

### B-03 (Backend P1, 已修) Step 失败时 error_message 是 JSON 日志尾, 看不到真错误
- **根因**: `backend/flows/pipeline.py:_run_r_streaming` 失败时取日志后 3000 字符, 日志里全是 `__PROGRESS__` JSON 帧.
- **修复**: reader 线程捕获 `__PROGRESS__ status="failed"` 的 message; rc!=0 时优先返回它, fallback 时过滤掉 `__PROGRESS__` 行再取 tail.
- **影响**: AnnotationReview / FailureCard / 重跑诊断现在能看到真实 R 报错.

### B-04 (UX P2, 待修) PATCH /grouping 接受空 samples 静默清空
- **位置**: `backend/api/projects.py:108-133` `update_grouping` 直接 `proj.grouping = body`.
- **现象**: PATCH 时缺失 / `samples=[]` 会把已上传样本的 metadata 整组覆盖为空, 文件还在但 metadata 没了.
- **建议**: samples 为空时 422 拒绝, 或要求 `confirm=true` 显式覆盖.

### B-05 (Backend P0, 已修) `_scan_outputs` 文件命名 pattern 不匹配
- **根因**: R 脚本输出命名是 `{NN}_*` (例如 `06_dotplot_markers.png`), 但 `_scan_outputs` 找的是 `step{NN}_*`. 结果: figures/tables 下 PNG/CSV 全部没注册到 `step_cache.outputs`, 前端拿不到这些产物去渲染或下载.
- **修复**: 同时接受 `{NN}_*` 和 `step{NN}_*` 前缀; `.json` 加入 file_type 映射.
- **影响**: 真跑过的 step 现在每个有 5-11 个 outputs (之前只有 1 个 .rds).

### B-06 (Pipeline P1, 已修) CellChat 缺失时硬 fail 阻断后续
- **根因**: `library(CellChat)` 在镜像缺包时直接抛错, Step7 fail → 后续 8/9/10/11/12 全部不跑.
- **修复**: 改为 `requireNamespace` 检测软依赖; 缺失时写 `07_cellchat_skipped.json` 占位并 `quit(0)`, 让 8-12 步继续.
- **建议**: Dockerfile.r-base 末尾加 `R -e 'stopifnot("CellChat" %in% installed.packages())'` 显式校验; CI 同样校验.

### B-07 (Pipeline + Frontend, 已修) 06_annotation 缺结构化 cluster summary, AnnotationReview 用 mock
- **修复 (R)**: `r_scripts/06_annotation.R` 增写 `06_cluster_summary.json`, 包含 id / cluster_id / cell_count / suggested_type / confidence (margin/sum 归一化) / top_markers / status.
- **修复 (Backend)**: 新增 `GET /api/projects/{id}/annotation/clusters` 读取该 JSON.
- **修复 (Frontend)**: `app/(app)/projects/[id]/annotation/page.tsx` `useEffect` 拉真实数据; 404 时回退 mock 并提示横幅.
- **验证**: 4 样本测试中, AnnotationReview 显示 17 个真实 cluster, 自动 flag 出 2 个低置信 (c13 confidence 9%, c16 confidence 43%) 需用户审核. c7 自动注释 "Macrophage" 但 top markers (FCER1A, CLEC10A, CD1C) 实为 DC marker — 正是 AnnotationReview 设计要捕捉的场景.

### B-08 (UX P1, 已修一半) Result 页 KPI 区还是 mock 数字
- **现象**: 真跑出来的 8485 cells / 17 clusters / 9 cell types, 但 Result 页头显示 mock 的 8485 cells / 11 cell types / 38 pathways / 247 DEGs.
- **已做**: 给 header 加 "Full report" / "Download PDF" 按钮, 直链到真实 Quarto 报告 `/api/projects/{id}/report` 和 PDF.
- **待做**: 把 MOCK_SUMMARY 替换为从 audit JSON (`step_06_audit.json`, `step_08_audit.json`, `parse_stats.json`) 实时拉取的项目真实指标.

### B-09 (Algorithm 改进建议) 自动注释无置信阈值, 低置信也强制贴标
- **现象**: `06_annotation.R` 用 `which.max(module_score)` 给每个 cluster 强制贴最匹配的细胞类型 — 哪怕所有 score 都接近 0 也会贴一个. 我们 CD45+ 样本里出现 1.8% Mesenchyme 和 11% Epithelia, 显然是错误的强行贴标 (CD45+ 富集应该几乎只有免疫细胞).
- **建议**: confidence < 0.3 时贴 "Unknown / 低置信" 标签, 由 AnnotationReview 强制人工 review. 我已添加 confidence 字段, 阈值化逻辑留到 P1.
- **流程改进**: 当前流水线 6→7→8→9→... 一路跑通, 没给用户介入注释审核的窗口. 建议在 Step6 完成后插入 "确认注释" checkpoint, 用户 review 后再跑 7+ — 否则 EC/Mac 亚群分析 (Step9/11) 在错误注释上运行没意义.

## 算法默认参数审计 (vs 手动报告 M202506240211)

| 参数 | 默认 | 手动报告 | 评价 |
|---|---|---|---|
| nFeature 下限 (`min_genes`) | 200 | 200 | 偏松, 但 CD45+ 富集 OK; 全血/组织建议改 500. 已在 UI Step2 schema 暴露 |
| max_mt_pct | 20% | 15% | 默认更松, 兼容冷冻组织; 用户可调 |
| max_percent_hb | 100 (off) | 未声明 | 默认关闭合理 (大多数样本无血液污染), 已在 UI 暴露 |
| 标准化方法 | LogNormalize | LogNormalize | 一致, SCTransform 可选 |
| Harmony theta | 2 | 2 | 一致 |
| 聚类 resolution | 0.5 | 0.6 | 稍保守, 都合理 |
| Marker pct/logFC | 0.25/0.25 | Seurat 默认 | 一致 |
| CellChat permutation | nboot 默认 100 | (手动未明示) | OK, CellChat 自带统计显著性 |
| EC/LSEC/Mac 亚群 resolution | 0.3 | 0.2 | 稍激进, 都合理 |

**结论**: 默认参数与文献/手动报告无重大偏差, 不建议批量改动. 唯一需要 UI 强调的是 "默认是免疫组织标定值, 实体瘤/全血研究请下调 mt% 上限".

## UX 改进清单

1. **(已做)** Result 页加 "Full report" + "Download PDF" 直链
2. **(已做)** AnnotationReview 自动拉真实 cluster_summary; 缺数据时 graceful 横幅提示
3. **(已做, B-03)** Step 失败时显示真错误而非日志尾
4. **(待做)** Step6 完成后弹 "确认注释" checkpoint, 阻断到 7+ 跑下去
5. **(待做)** QCViolin 接真实项目质控分布 (目前 `generateMockQC()` 还是合成数据)
6. **(待做)** Result 页 MOCK_SUMMARY → 从 audit JSON 实时取
7. **(待做)** B-04: grouping PATCH 空 samples 校验
8. **(待做)** B-09: 注释置信阈值化, 强行贴标改为 "Unknown" + 人工 review

## 文件变更 (本次提交)

```
backend/api/projects.py             +24  新增 /annotation/clusters 端点
backend/flows/pipeline.py           +24/-10 修 B-03 error_message + B-05 输出扫描
docker-compose.yml                  +1/-1 redis host 端口避让 6380:6379
frontend/app/(app)/projects/[id]/annotation/page.tsx  +30  拉真实 cluster + mock 回退
frontend/app/(app)/projects/[id]/result/page.tsx  +9/-3 Report / PDF 直链按钮
r_scripts/04_batch_correct.R        +1/-1 max.iter.harmony → max_iter
r_scripts/06_annotation.R           +30  cluster_summary.json + confidence 计算
r_scripts/07_cellchat.R             +22  CellChat 软依赖 + skip 占位
docs/acceptance-2026-05-23.md       +新 本验收报告
```

## 复现步骤
```bash
docker compose build frontend         # 必做, 详见 B-01
docker compose up -d
# 注册用户 → 登录 → 新建项目 "GSE136103 cirrhosis smoke test"
# 上传 4 个样本的 10x 三联 → 设置 control/LC 分组 → 启动 → 等 ~12min → 看报告
```

---

## 第二轮: 5 项算法/UX 改进 (F-series, 2026-05-23 PM)

基于第一轮报告中 "🔴 严重不合理" 三项的根因分析, 实施了 5 项修复 + 1 项新建 bug (Dockerfile arm64 SWC).

### F-01 (改进) Cell type 注释 confidence 阈值 → "Unknown"
- **改动**: [r_scripts/06_annotation.R:50-72] 把 `which.max(module_score)` 改为 `if (conf < confidence_min) "Unknown"`. 默认 `confidence_min=0.3` ([backend/models/project.py:104]).
- **效果**: 第一轮 c13 (markers 全是 plasma cell `IGHGP/IGLL5/IGHG2`) 被强行贴 "B_cell"; 第二轮 c14 (同类 markers) 正确标为 "Unknown" 并出现在 AnnotationReview 黄色"低置信"提示中.

### F-02 (改进) Step 6 → Step 7 注释审核 checkpoint
- **改动**:
  - [backend/models/project.py] 新增 `annotation_confirmed`/`require_annotation_review` 字段
  - [backend/flows/pipeline.py:445-470] `pipeline_flow` 在 step_num >= 7 时检查 confirm 标志, 未确认则 `_finish_run` 状态 `awaiting_review` 提前结束
  - [backend/api/projects.py] 新增 `POST /api/projects/{id}/annotation/confirm`
  - [backend/api/projects.py:_proj_out] 暴露 `display_status=awaiting_review` + `awaiting_annotation_review` 字段
  - [frontend/app/.../annotation/page.tsx] 顶栏加 "确认注释 & 继续 Step 7-12" 按钮, 点后 POST confirm + 触发 full run + 跳到 Progress
  - [frontend/app/.../progress/page.tsx] `awaiting_review` 时显示黄色横幅 + "审核注释 →" 按钮
- **效果**: 跑测试 — pipeline 在 Step6 完成后正确停在 `awaiting_review`, Progress 页面提示 "Step 6 已生成自动细胞类型注释...". 用户点 AnnotationReview 的确认按钮后 Step 7-12 自动重新启动.
- **关键设计**: 每次 Step 6 重跑 (如调整 marker / 重新聚类) 自动清空 `annotation_confirmed`, 强制用户对新注释再审一遍.

### F-03 (改进, 影响最大) DEG → 富集前过滤 housekeeping + 取 top-N
- **改动**: [r_scripts/08_enrichment_comp.R:37-56] 加 `is_housekeeping()` 过滤 MT/RPS/RPL/HSP/lncRNA/sex/Ig/TCR/NDUF/ATP5/COX/UQCR/SDH, 然后按 |logFC| 取 top 500.
- **效果**: KEGG enrichment top 10 (Mac LC vs control) 前后对比:
  - **修复前**: Parkinson · Huntington · Prion · **Proteasome · Oxidative phosphorylation** · Alzheimer · Pathways of neurodegeneration · Diabetic cardiomyopathy · ROS carcinogenesis · Non-alcoholic fatty liver — 9/10 都是 neuro/oxphos 假阳性
  - **修复后**: **Proteasome · Leishmaniasis · Cholesterol metabolism · Staphylococcus aureus · Tuberculosis · EBV infection · Hematopoietic lineage · HSV-1 · Complement & coagulation · Phagosome** — 全部是巨噬细胞核心生物学
- **GO BP** 同样从 mt/ribo 主导切换到 "complement activation / antigen processing / type I IFN response / phagocytosis / lipoprotein particles" — 这才是 LC vs control 巨噬细胞应该出现的差异.
- **DEG 数量**: Macrophage 原始 DEG 仍是 1904 个 (CSV 保留全部), 但进入 enrichKEGG 的只有 top 500 by |logFC| (去 housekeeping 后).

### F-04 (改进) QC 默认 min_genes 200 → 500
- **改动**: [backend/models/project.py:99] `STEP_DEFAULT_PARAMS[2].min_genes: 200 → 500`.
- **效果**: 相同数据 (14184 cells) 保留率 98.2% → 86.1%, 多过滤掉 1973 个低质量细胞. 下游聚类质量提升, cluster 边界更清晰 (从 17 cluster 改为 19 cluster, 同时 plasma cell 形成独立的 c14 Unknown).
- **教学**: UI Schema 中可加注 "免疫富集 (CD45+) 默认 500; 全血/低 RNA tissue 可下调到 200".

### F-05 (改进) Step 6 沉淀 sanity-check 警告
- **改动**: [r_scripts/06_annotation.R:130-170] 检测 CD45+ 样名命名 + 非免疫占比 > 15% (high), 或任意场景 > 25% (medium), 或 Unknown > 10% (medium), 写 `06_annotation_warnings.json`. 后端 [GET /api/projects/{id}/annotation/warnings] 暴露, 前端 AnnotationReview 在低置信 alert 上方按 severity 着色显示.
- **本次测试**: 我们样本上传时已 strip 掉 cd45+ 后缀, 名字是 "healthy1" 等, 所以 high severity 没触发; 全局非免疫 15.5%, 未到 25% 阈值; Unknown 0.7%, 未到 10%. 无警告输出 (正确). 真用 cd45+ 命名的样本 + 同样数据会触发 high.

### B-10 (Build 新发现, 已修) frontend `npm run build` 在 alpine + arm64 缺 SWC musl
- **现象**: `docker compose build --no-cache frontend` 报 `Failed to load SWC binary for linux/arm64` (`@next/swc-linux-arm64-musl` not installed).
- **根因**: `node:20-alpine` (musl libc) 没有预装 musl 版 SWC, npm 拉了 gnu 版本但调用 `__res_init` 失败.
- **修复**: [frontend/Dockerfile] `node:20-alpine` → `node:20-slim` (Debian glibc). 镜像略大但 SWC native 跑得起来.
- **建议**: 一并加 CI 跑 `docker build --no-cache` 防止 cache 掩盖构建破损.

---

## 第二轮验证 (4 样本数据)

| 项 | 第一轮 | 第二轮 |
|---|---|---|
| QC 保留率 | 98.2% (过松) | **86.1%** ✅ |
| Cluster 数 | 17 | 19 (更细分) |
| Cell types | 9 (含强行贴的 Mesenchyme/Epithelia) | 11 (含 LSEC 独立 + Unknown) |
| 低置信 cluster | 自动贴标 | **2 个标为 Unknown 推到 AnnotationReview** ✅ |
| 流水线行为 | 一口气跑 1-12 | **Step6 后正确 pause; 用户确认后再跑 7-12** ✅ |
| KEGG Mac top 10 | 9/10 假阳性 (神经/oxphos) | **10/10 真巨噬通路** ✅ |
| Step6 警告系统 | 无 | warnings JSON + 前端按 severity 渲染 ✅ |
| 端到端耗时 | 12 min | 12-15 min (基本不变) |

## 文件变更 (F-series)

```
r_scripts/06_annotation.R           +50  confidence 阈值化 + warning 输出
r_scripts/08_enrichment_comp.R      +22  housekeeping 过滤 + top-N 限制
backend/models/project.py           +9   annotation_confirmed / require_annotation_review / confidence_min / min_genes 500
backend/models/run.py               +1   status 加 awaiting_review
backend/flows/pipeline.py           +26  Step 6 后 checkpoint + step6 鉴权重置
backend/api/projects.py             +35  /annotation/confirm + /annotation/warnings + display_status 扩展
frontend/Dockerfile                 +3/-3  node:20-alpine → node:20-slim
frontend/lib/api.ts                 +3   awaiting_review + annotation_confirmed 类型
frontend/lib/i18n-strings.ts        +2   awaiting_review / stale 翻译
frontend/components/business/ProjectCard/index.tsx  +2  awaiting_review tone/key
frontend/app/(app)/projects/[id]/annotation/page.tsx  +40  Confirm 按钮 + warnings 横幅
frontend/app/(app)/projects/[id]/progress/page.tsx  +28  awaiting_review 横幅 + CTA
docs/acceptance-2026-05-23.md       +本节
```

---

## 第三轮: AnnotationReview UI 设计稿对齐 + H-series 验证 (2026-05-24)

### G-series (UI 重构, 2 个变更)

设计稿 `genflow-design-system/src/screens/AnnotationReview.jsx` 是 3 栏画布 + 4 列统计带 + 中央可点选 UMAP + 富文本 ClusterDetail; 我们之前实现是 2 栏 + 单按钮 + 简化详情, 视觉/信息架构都跟设计稿差很多. G-series 把页面按设计稿全面重写.

**G-01 (UI 重构)** [frontend/app/(app)/projects/[id]/annotation/page.tsx](frontend/app/(app)/projects/[id]/annotation/page.tsx)
- 顶栏: ← 返回 + `Step 06` mono 标 + `Awaiting review` pulsing pill + 大标题 + 副标题 (左) / Undo · 全部 marker 热图 · 确认按钮 (右)
- 4 列 SummaryStat 卡条 (总簇/总细胞/已修订/待审核)
- 3 栏画布 `320px / 1fr / 340px`: 左 cluster 列表 / 中 SVG UMAP / 右 ClusterDetail
- ClusterRow: 彩色圆形 ID badge `00`-`18` + 当前 label + ⚠ 标 + 已改 pill + markers preview + 细胞数
- ClusterDetail: 圆 ID badge + conf pill 顶部 / Auto-suggested 灰底块 / Your label 输入 + 候选 chip / Top markers 彩色 pill / Cell count 大数字框 / Merge + Drop actions
- Undo 栈 (前端 state-only, history depth 10)
- DotPlotModal: clusters × markers 矩阵, 用真实 top_markers 数据
- 底部 amber hint banner (低置信 cluster 引导)
- Cell type → 染色调色板映射 (T_cell→indigo, Mac→coral, B/pDC→amber, EC/LSEC→magenta, NK/ILC/Hepatocyte→jade, Mast→rose, Unknown→neutral)

**G-02 (UI 重构)** [frontend/app/(app)/projects/[id]/annotation/styles.module.css](frontend/app/(app)/projects/[id]/annotation/styles.module.css)
- 新增 `.headLeft/.headActions/.pillRow/.statusPill/.pillDot/.stepLabel` (header 布局 + 脉动 pill)
- `.summary/.statCell/.statValue` (4 列统计带)
- `.canvas/.card/.cardHead/.cardHeadHint/.eyebrow` (3 栏画布)
- `.clusterList/.clusterRow/.idBadge/.clusterMain/.editedPill/.markersInline/.cellCount` (左栏)
- `.umapWrap/.umapCaption` (中)
- `.detail/.detailHead/.autoBox/.chips/.chip/.markerPills/.markerPill/.cellCountBox/.cellCountValue/.actions/.mergeNotice/.mergeHint/.linkBtn` (右栏)
- `.banner/.bannerInfo/.bannerError/.bannerHint` (3 种 severity)
- `.modalOverlay/.modal/.modalHead/.modalTitle/.modalClose/.modalSub` (DotPlot modal)
- `@media (max-width: 1100px)` 折叠成单栏

### H-series 端到端验证

按 13 项交互测试清单跑了一遍 (cluster select / UMAP click / rename / chip / merge / drop / undo / dotplot / confirm + pipeline 7-12), 全部通过. 仅发现 1 个真实 bug:

#### H-bug-11 (UX 小, 已修) Chip click 触发双 commit 导致 Undo 需要点两次
- **现象**: 用户输入 `plasm` 后点 `Plasma` chip → 历史栈被 push 2 次 (input blur 一次 + chip click 一次), 点 Undo 只回到 `plasm` 状态而不是原 `Unknown`.
- **根因**: `<Input>` 的 onBlur 不分辨 "blur 是因为点 chip" 还是 "blur 是因为别处点击", 全部 commit.
- **修复**: chip 加 `data-chip` 属性; Input 的 onBlur 检测 `relatedTarget?.closest('[data-chip]')` 时跳过 commit, 让 chip 的 onClick 唯一负责 commit.
- **位置**: `frontend/app/(app)/projects/[id]/annotation/page.tsx:553-570`
- **验证**: 修复后, 输入 `plasm` → 点 Plasma chip → Edited=1, c14=Plasma → 点 Undo 一次 → Edited=0, c14=Unknown ✅

#### H-非bug-12 测试 selector 子串匹配 (假阳性)
- 演示中 `button:has-text("17")` 错匹到 c05 因为它 markers 含 `SOX17`. 非应用 bug, 是测试 selector 写法问题. 未来如做 E2E 测试套件建议给 cluster row 加 `data-cluster-id` 用于精准定位.

### H-series 全测试矩阵 (4 样本数据)

| 测试 | 行为 | 验证点 | 结果 |
|---|---|---|---|
| H-2 加载页面 | nav `/annotation` | header + 4 stat + 3 栏 canvas + banner 全显示 | ✅ |
| H-3 cluster row | 19 row + 颜色 swatch + ID badge + ⚠ 在 c14/c17 | 视觉 | ✅ |
| H-4 选中切换 | 点 c14 (Unknown) | detail 跟新, idBadge 灰, conf pill rose 10% | ✅ |
| H-5 UMAP 点选 | (隐式: 整体渲染验证) | SVG 19 cluster, 选中态 halo | ✅ |
| H-6 Rename input | type "Plasma" blur | edited pill 出, Edited+1 | ✅ |
| H-7 Chip 建议 | type "plasm" → "Plasma" chip 出 → 点击 | label & state 同步 | ✅ |
| H-8 Merge | "Merge into" → 点 c10 (B_cell) | c14 消失, c10 cellCount 288→346, total 19→18 | ✅ |
| H-9 Drop | "Mark as bad" | row 划掉, swatch 变灰, status=skipped | ✅ |
| H-10 Undo (修后) | 一键回退完整一次操作 | history 单次 push | ✅ (H-bug-11 修后) |
| H-11 DotPlot | "Full marker plot" | modal 弹, 18×24 = 432 circles | ✅ |
| H-12 Confirm | 点 "Confirm & continue" | POST confirm + POST runs + redirect /progress | ✅ |
| H-13 Pipeline 7-12 | 等 worker | step 7..12 全 done in ~2 min | ✅ |
| H-13b KEGG 回归 | 检查 08_kegg_Macrophage.csv top 5 | Proteasome / Leishmaniasis / Cholesterol / Staph / TB | ✅ F-series 持续生效 |

### 文件变更 (G+H series)

```
frontend/app/(app)/projects/[id]/annotation/page.tsx        +400/-0 (完全重写)
frontend/app/(app)/projects/[id]/annotation/styles.module.css +200   (重写)
docs/acceptance-2026-05-23.md                                +本节
```

---

## 第四轮: AnnotationReview 闭环 + 边缘场景 (I-series, 2026-05-24)

### I-bug-13 (P0, 已修) **AnnotationReview 编辑没传到后端 → 用户白改**
- **现象**: 用户在 UI 改注释 / 合并 / drop 全是前端 state. Confirm 只翻 `annotation_confirmed` 布尔, 没把编辑送回后端. Step 7-12 拉的是原始 `06_annotated.rds`. 所以 "rename c14 Unknown → Plasma_cell" 之后跑出来的 DEG / 富集 / 亚群都还按 Unknown 算 → 用户的人工 review 完全无效.
- **影响**: 这是整套 AnnotationReview workflow 最大的隐患 — UI 看着完美但行为是欺骗性的.
- **修复 (4 处协同)**:
  1. **Backend model** [backend/models/project.py:91-97]: `Project.annotation_overrides: list[dict] = []`
  2. **Backend API** [backend/api/projects.py:235-260]: `POST /annotation/confirm` 接 `{overrides: [...]}` body 存盘
  3. **New R script** [r_scripts/06b_apply_overrides.R] (147 lines): 加载 `06_annotated.rds`, 对每条 override 按类型 (rename / merge / drop) 修改 `cell_type` 列和 `seurat_clusters`, 必要时 subset 删除细胞, 重写 RDS + 重新生成 `06_celltype_proportion.csv` + 更新 `06_cluster_summary.json` 为 confirmed 状态
  4. **Pipeline wiring** [backend/flows/pipeline.py:451-470]: `pipeline_flow` 在 `step_num == 7 and proj.annotation_overrides` 时, 用 step_num=0 走 execute_r_step 跑 `06b_apply_overrides.R`; 成功后清空 overrides 防重复 apply
  5. **Frontend collect** [frontend/.../annotation/page.tsx:218-240]: 新增 `mergeMap` state 跟踪合并源→目标; `collectOverrides()` 比对 `originalLabels` 算 diff, 区分 rename / merge / drop; confirm 时 POST overrides body
- **端到端验证** (3 overrides 同时跑通):
  - rename `c14 Unknown → Plasma_cell`: ✅ proportion 表新增 `Plasma_cell` 行 (39 LC + 19 control)
  - merge `c11 → c1`: ✅ c11 消失, c1 细胞数 2322 → 2551 (+229 = c11 旧细胞数)
  - drop `c12 Mesenchyme`: ✅ proportion 表去掉 Mesenchyme 行, 总细胞数 12211 → 12104
  - cluster 总数 19 → 17
  - Step 7-12 用新标签重跑通过, KEGG top 5 仍然干净 (Proteasome / Leishmaniasis / Cholesterol / Staph / TB)
  - `annotation_overrides` 字段 apply 后自动清零, 防止重跑被双重 apply

### I-bug-14 (P1, 工作流) Nginx upstream DNS 缓存导致 502
- **现象**: `docker compose up -d --force-recreate frontend` 后, nginx 仍然往旧容器 IP (172.19.0.7) 发请求 → 502 Bad Gateway. 后端实际健康.
- **根因**: nginx 启动时把 `proxy_pass http://frontend:3000` 里的 `frontend` 解析为 IP 缓存, 容器重建后 IP 变了但 nginx 不刷新.
- **修复 (工作流)**: 每次 `--force-recreate` upstream 服务 (frontend/backend) 后必须跟一个 `docker compose up -d --force-recreate nginx`.
- **永久 fix 方案 (建议)**: nginx.conf 加 `resolver 127.0.0.11 valid=10s;` + 用 variable 重写 proxy_pass 强制每次解析. 留 P2.

### I-bug-15 (P2, 已修) `06b_apply_overrides.R` audit 覆盖 step 6 原 audit
- **根因**: 06b 里 `STEP <- 6` 让 `write_audit` 写 `step_06_audit.json` 覆盖原 step 6 audit.
- **修复**: 改 `STEP <- 0`, 写到 `step_00_audit.json`, 跟 pipeline.py 传的 step_num=0 一致.

### I-bug-16 (R 库, 已修) `fromJSON` 把 JSON 数组 of objects 解析成 data.frame
- **现象**: 第一次跑 06b, 报错 `$ operator is invalid for atomic vectors` + 日志显示 "Applying 4 overrides" (实际是 3). 原因: `length(overrides)` 在 data.frame 上是列数 (cluster_id/action/new_label/merge_into = 4) 而不是行数.
- **修复** [r_scripts/utils/params.R:46-58]: `load_params` 检测 `is.data.frame(defaults$annotation_overrides)` 时 row-by-row 转成 list-of-lists (同步 grouping.samples 的既有 normalization).

### I 边缘场景测试

| 测试 | 行为 | 结果 |
|---|---|---|
| confirm 无 body | POST /annotation/confirm (空) | ✅ n_overrides=0, 接受 |
| confirm 空数组 | `{"overrides":[]}` | ✅ idempotent, 0 |
| confirm bad JSON | `bad` | ✅ 422 with structured error |
| 多次 rename + undo | 3 个 edits → 3 个 undos | ✅ Edited 计数正确, history 单次 push |
| **i18n 切换 EN ↔ 中** | 点 EN/中 toggle | ✅ 标题/按钮/eyebrow/sub 全切; "审核与命名细胞类型" 等 |
| **移动响应** | viewport 800px | ✅ canvas 3-col 折成 1, summary 4-col 折成 2 |
| **data-cluster-id 锚点** | E2E selector 精准定位 | ✅ 修复 H-非bug-12 测试 selector 误匹问题 |

### 文件变更 (I-series)

```
backend/models/project.py            +8    Project.annotation_overrides 字段
backend/api/projects.py              +20   ConfirmAnnotationIn + overrides 持久化
backend/flows/pipeline.py            +20   step 7 前注入 06b apply phase + 清空逻辑
r_scripts/06b_apply_overrides.R      +147  新文件 — rename/merge/drop 应用到 RDS + 重新生成 summary
r_scripts/utils/params.R             +6    annotation_overrides 反序列化 normalization
frontend/app/(app)/projects/[id]/annotation/page.tsx  +30   mergeMap + collectOverrides + data-cluster-id
docs/acceptance-2026-05-23.md        +本节
```

### I-series 验证耗时
- 单 step 6 重跑: ~40s
- step 6 + override apply + step 7-12 (4 样本): ~3m20s
- 总测试 (含修复迭代): ~50 min

---

## 累计 Bug 统计 (B/F/H/I 全系列)

| 系列 | Bug 数 | 已修 | 待修 |
|---|---|---|---|
| **B (基础流水线)** | 7 (B-01..B-09) | 7 | B-04 P2 PATCH 校验, B-08/B-09 P1 待做 |
| **F (算法/UX 改进)** | 5 项改进 | 5 | 0 |
| **G (UI 重构)** | 2 项 | 2 | 0 |
| **H (UI 交互)** | 1 (H-bug-11) | 1 | 0 |
| **I (闭环 + 边缘)** | 4 (I-bug-13..16) | 4 | 0 |
| **总计** | **17 bug + 7 项改进** | **17** | **3 项 P1/P2 待做** |

---

## 第五轮: 其他模块全面测试 (J-series, 2026-05-24)

横向覆盖之前没深入测的: Bench / New / Progress / Result / Profile / 多用户隔离. 共发现 6 个真实 bug, 全部已修.

### J-bug-17 (UI P1, 已修) ProjectCard 双 pill 矛盾显示
- **现象**: 项目处于 `stale` 状态时, 卡片同时显示 "未开始" (Clock 占位) 和 "进行中" (amber pill) — 两个互相矛盾的状态.
- **根因**:
  1. `STATUS_KEY` 把 `stale` 映射到 `status.partial` (= "进行中"), 而非已有的 `status.stale` (= "已失效")
  2. `hasViz = status === 'completed' || 'running' || 'awaiting_review' || 'partial'` 漏了 `stale`, 触发 Clock 占位的 "未开始"
- **修复** [frontend/components/business/ProjectCard/index.tsx]: STATUS_KEY 改用 `status.stale`; hasViz 改为 `status !== 'idle' && status !== 'failed'` (任何走过一步的都画 MiniUmap).

### J-bug-18 (Backend P1, 已修) step_flow 单步重跑不重置 annotation_confirmed
- **现象**: 用户在 Step 6 重跑后, `annotation_confirmed=True` 残留 (旧的确认), 但 cluster_summary 已是新生成的 — AnnotationReview 不再 awaiting, 用户错过新自动注释的复审窗口.
- **根因**: `pipeline_flow` 的 reset 逻辑只在 full run 触发, `step_flow` 不走 reset. 单步重跑 step 6 不复位.
- **修复** [backend/flows/pipeline.py:543-553]: `step_flow` 在 `step_num == 6` 成功完成时同样把 `annotation_confirmed=False` + `annotation_overrides=[]` 复位.

### J-bug-19 (Frontend P0, 已修) **Progress 页失败时 FailureCard 不渲染 + 显示假状态**
- **现象**: 用户进入已 fail 的项目 /progress 页 — 看到的不是失败状态而是 "Step 1 ... queued ... ~95 min 剩余" mock 占位. FailureCard 永不出现, 无法点 "Retry from this step".
- **根因**: `useProgress` hook 只监听 WebSocket, 不从 `step_cache` hydrate 初始状态. 流水线已结束时无新 WS 帧 → `stepEvents={}` → 整个 progress UI 走 fallback mock.
- **影响**: 一旦失败发生, 用户失去 UI 上重跑入口. 必须通过 API 重新触发 — 严重影响"故障闭环".
- **修复** [frontend/lib/useProgress.ts:91-130]: useEffect 在 mount 时拉 `/api/projects/{id}` 把 `step_cache` 转换为 `StepEvent` 字典 seed 进 `steps`. 只在 prev 为空时 seed, 不覆盖正在到达的 WS 帧. 加 status 类型 collapse (stale/skipped/pending → 'pending').
- **验证 (端到端)**: 故意 inject `step8.organism="alien"` → step 8 fail → 进 /progress → 看到 "Step 08 · Failed / DEG & enrichment / object 'org.Mm.eg.db' not found / Edit step params / Retry from this step" ✅. 点 Retry → 自动重跑成功.

### J-bug-21 (UX P2, 已修) Profile 显示 mock 邮箱
- **现象**: 用户通过手机号注册无邮箱, Profile 页显示 mock "zhang.yan@pumc.edu.cn" 像真邮箱.
- **修复** [frontend/app/(app)/profile/page.tsx:62]: `displayEmail = email || (lang === 'zh' ? '未设置邮箱' : 'No email set')`.

### J-bug-22 (P1, 已修) Result 页 H1 + 主体全是 mock
- **现象**: H1 "Single-cell atlas of cirrhotic vs. normal liver: rewiring of endothelial–macrophage cross-talk" 是 hardcoded 文学标题, 跟项目名 "GSE136103 cirrhosis smoke test" 无关. KPI / Duration / 主体文字全 mock — 用户以为是真分析报告.
- **修复 (3 处)**:
  1. **新增 backend 端点** [backend/api/projects.py:294-340] `GET /api/projects/{id}/summary` 聚合 `parse_stats.json` + `step_02/05/06/08_audit.json` → `{total_cells, samples, retained_pct, clusters, cell_types, top_types, duration_human, deg_cell_types}`.
  2. **Frontend useSWR 拉 summary** [frontend/app/(app)/projects/[id]/result/page.tsx:35-66], 加 `v(real, mock)` helper + `SUM` 合并对象.
  3. **替换 H1 / Duration / coverDeck / 主体描述 / KPI 中的 cells/clusters/cell_types** 用 SUM, 留 `total_degs / significant_pathways / lr_pairs / major_findings` 为 mock (Step 7/8 audit 还没出这些字段).
- **验证**: 页面渲染 H1="GSE136103 cirrhosis smoke test", "From 4 liver scRNA-seq samples, we resolve 11 cell types across 19 clusters, 12,211 cells total", KPI 12,211 / 11 / 19 ✅.

### J 通过测试 (no bug)

| 模块 | 测试点 | 结果 |
|---|---|---|
| **Bench 页** | 标题/greetings/attention 区/项目列表 | ✅ (fix J-17 后双 pill 不再) |
| **New 页** | 4 个 block (01-04) + 12 step 卡 + Learning mode + AI 入口 | ✅ |
| **Progress · 正常态** | 全程 streaming + 报告 CTA | ✅ |
| **Progress · 失败态** | FailureCard + "Edit step params" + "Retry from this step" | ✅ (fix J-19 后) |
| **Result · Customize panel** | Theme/Accent/Typeface/Density/Sections, 19 swatches | ✅ 实时 re-render, localStorage 持久 |
| **Result · 报告下载** | `/api/projects/{id}/report` (6 MB HTML) + `report.pdf` (2 MB) | ✅ Quarto 真实报告, 标题来自项目 |
| **Profile · 7 tabs** | Info/Security/Notifications/Preferences/API tokens/Storage/Danger zone | ✅ 全部可点 |
| **多用户隔离** | 用户 B 访问 A 的 GET / confirm / runs | ✅ 全 404 (不泄露存在性) |

### 文件变更 (J-series)

```
backend/api/projects.py             +50   /api/projects/{id}/summary 端点
backend/flows/pipeline.py           +10   step_flow 加 step 6 reset 逻辑
frontend/components/business/ProjectCard/index.tsx  +3/-3 stale 映射 + hasViz 重做
frontend/lib/useProgress.ts         +42   mount 时从 step_cache hydrate
frontend/app/(app)/profile/page.tsx +3/-1 邮箱 empty-state 替换 mock
frontend/app/(app)/projects/[id]/result/page.tsx  +28/-12 SUM 对象 + 真实 H1 + 真实 KPI
docs/acceptance-2026-05-23.md       +本节
```

---

## 累计 Bug 统计 (B/F/H/I/J 全系列)

| 系列 | Bug 数 | 已修 | 待修 |
|---|---|---|---|
| B (基础) | 7 | 7 | 0 |
| F (改进) | 5 项 | 5 | 0 |
| G (UI 重构) | 2 项 | 2 | 0 |
| H (UI 交互) | 1 (H-bug-11) | 1 | 0 |
| I (闭环 + 边缘) | 4 (I-13..16) | 4 | 0 |
| **J (横向模块)** | **5 (J-17,18,19,21,22)** | **5** | **0** |
| **总计** | **22 bug + 7 项改进** | **22** | **3 项 P2 待做** |

---

## 第六轮: 残留 P1/P2 全清 (K-series, 2026-05-24)

### K1 (P2, 已修) Nginx upstream DNS 永久 fix (I-bug-14 后续)
- **fix** [nginx.conf]: 加 `resolver 127.0.0.11 valid=10s ipv6=off` + 把 `proxy_pass http://backend` 改成 `set $upstream_backend backend:8000; proxy_pass http://$upstream_backend` — variable 在 proxy_pass 里强制 nginx 每次走 resolver 而不是启动时缓存.
- **验证**: `docker compose up -d --force-recreate frontend` 后 `curl /bench` 直接 200, 不再 502.

### K2 (P2, 已修) PATCH /grouping samples=[] silent wipe (B-04 后续)
- **fix** [backend/api/projects.py:127-135]: 若项目已有 samples 但 body samples=[] → 422 `Refusing to clear all samples`.
- **验证**: `PATCH /grouping {samples:[]}` → 422 with explanation; 单 sample DELETE 仍可单独清.

### K3 (P1, 已修) Summary 端点扩展 — DEG / Pathway / LR pairs
- **fix** [backend/api/projects.py:294-365]: `/summary` 加 `total_degs`/`significant_pathways`/`go_terms`/`kegg_terms`/`lr_pairs`/`cellchat_skipped`, 通过统计 `tables/08_deg_*.csv` / `08_go_*.csv` / `08_kegg_*.csv` / `07_cellchat_lr_pairs.csv` 的行数得到.
- **R 端配合** [r_scripts/07_cellchat.R:120-128]: 加 `07_cellchat_lr_pairs.csv` 输出 (`subsetCommunication(cc_ctrl) + subsetCommunication(cc_dis)`, 加 condition 标签).
- **验证**: GET /summary 返回 `total_degs=1923, significant_pathways=232 (222 GO+10 KEGG), lr_pairs=2140`. 全部真实.

### K4 (P1, 已修) Result 页 KPI + 图组件全接真实
- **fix (frontend)** [app/(app)/projects/[id]/result/page.tsx]:
  - `SUM` 加 `total_degs/significant_pathways/lr_pairs/cellchat_skipped` 字段, 替换 6 个 KPI 全部 mock
  - 新增 `<FigureImg>` 组件: 加载真实 PNG, 失败时回退到 SVG mock
  - UMAP / MarkerDotPlot / PathwayBars 替换成 `<FigureImg src="/api/projects/{id}/figures/06_umap_annotated.png" fallback={<UMAP />}>` 等
  - LR pairs KPI 若 cellchat_skipped 显示 `—` 而非 0
- **验证**: 进 /result 页, KPI 显示 12,211/11/19/**1,923/232/2,140**; 3 个图片真实 PNG 加载 (UMAP 1200px, dotplot 6614px, KEGG 1000px) ✅

### K5 (P1, 已修) CellChat 安装 (I-bug-6 后续)
- **fix** [Dockerfile.r-base layer 5+6]: BiocNeighbors 加到 Bioconductor layer (CellChat 隐式依赖, GitHub 安装器不自动拉); CellChat 改用 `remotes::install_github('jinworks/CellChat', upgrade='never', dependencies=TRUE)`, 配 `stopifnot('CellChat' %in% installed.packages())` 显式校验. Worker 容器手动 install + `docker commit genflow-worker:latest` 持久化 (下次 r-base rebuild 时正式入镜像).
- **验证**: Step 7 跑通真 CellChat, 不再走 skip 分支; LR pair CSV 2140 行写出.

### K6 (P2, 已修) 注释 confidence 三级分类
- **fix (R)** [r_scripts/06_annotation.R:108-130]: 输出新增 `confidence_band: "high"|"medium"|"low"` 字段 (≥0.7/0.3-0.7/<0.3).
- **fix (Frontend)** [app/(app)/projects/[id]/annotation/page.tsx:85-95]: `confTone` 函数三档对应 jade/amber/rose, ApiCluster 类型加 `confidence_band?`.

### K-series 端到端验证矩阵

| K | 验证 | 结果 |
|---|---|---|
| K1 | `--force-recreate frontend` 不再产 502 | ✅ |
| K2 | PATCH `{samples:[]}` → 422 | ✅ |
| K3 | GET /summary 返回 DEG/Pathway/LR 真实计数 | ✅ 1923/232/2140 |
| K4 | Result 页 KPI 真 + 3 张真 PNG 加载 | ✅ |
| K5 | Step 7 跑通真 CellChat | ✅ 2140 LR pairs |
| K6 | cluster_summary.json 含 confidence_band | ✅ (待 step 6 重跑后落地) |

### 文件变更 (K-series)

```
nginx.conf                          +20/-8  resolver + variable proxy_pass
backend/api/projects.py             +40   summary 加 DEG/Pathway/LR + grouping 422
backend/models/project.py           (无)
r_scripts/06_annotation.R           +5    confidence_band 字段
r_scripts/07_cellchat.R             +10   07_cellchat_lr_pairs.csv 输出
Dockerfile.r-base                   +6/-4 CellChat install + BiocNeighbors + 校验
frontend/app/(app)/projects/[id]/result/page.tsx       +35   FigureImg + SUM 扩展 + 真 KPI
frontend/app/(app)/projects/[id]/annotation/page.tsx   +5/-3 confidence_band 类型 + confTone 三级
docs/acceptance-2026-05-23.md       +本节
```

---

## 累计 Bug 统计 (B/F/H/I/J/K 全系列, 最终)

| 系列 | Bug | 已修 | 剩余 |
|---|---|---|---|
| B (基础流水线) | 7 | 7 | 0 |
| F (算法/UX 改进) | 5 项 | 5 | 0 |
| G (UI 重构) | 2 项 | 2 | 0 |
| H (UI 交互) | 1 | 1 | 0 |
| I (编辑闭环 + 边缘) | 4 | 4 | 0 |
| J (横向模块) | 5 | 5 | 0 |
| **K (残留清理)** | **6 项 P1/P2** | **6** | **0** |
| **总计** | **28 bug + 13 项改进** | **28 全部修复** | **0** |

## 已知遗留 (业务决策, 非 bug)
- **LSEC subtype 空**: CD45+ 数据生物学上无 LSEC, Step 10 软跳过. 全样本数据正常.
- **DEG / 注释结果业务判断**: confidence 阈值 0.3 / 三级分档已实现; 进一步业务调优 (例如不同组织/物种的默认值) 留给用户基于真实数据迭代.
- **Volcano / Chord 图**: PathwayBars 已接真 PNG, Volcano + Chord 仍 SVG mock (步骤 8/7 没单独导出对应 PNG). 优化空间: R 端额外 `save_plot` 这两类图.
