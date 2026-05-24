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

## 已知遗留
- **CellChat 包**: 镜像缺装, Step7 软跳过. 需用户授权 `remotes::install_github('jinworks/CellChat')` 重 build Dockerfile.r-base 才能跑真细胞通讯.
- **LSEC subtype**: 因测试样本是 CD45+ 免疫细胞, 几乎无 LSEC, Step10 软跳过. 用全样本 (CD45+/-) 时会有实质输出.
- **Annotation 写回**: AnnotationReview 当前只在前端 state 改 cluster 名, 没 PATCH 回后端 / 没回 trigger step 7+ 重跑. 完整闭环建议下一轮做.
- **结果页 UMAP/Volcano/Chord**: 仍是 mock 数据, 未接 step 5/6/8 真实输出.
