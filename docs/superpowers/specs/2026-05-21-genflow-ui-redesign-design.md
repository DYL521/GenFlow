# GenFlow UI 重设计 — Design Spec

- **日期**：2026-05-21
- **设计来源**：`genflow-design-system` 包（Claude Design 导出，HTML/CSS/React 原型）
- **作者**：dyl + Claude (designer)
- **目标分支**：`feat/ui-redesign`（基于 `feat/prefect-migration`）

---

## 1. 背景与目标

现有前端（Next.js 14 + AntD 6）视觉古板、交互生硬。Claude Design 出了一套"生物实验室"风格的高保真原型（jade 主色 + 骨纸暖底 + Newsreader 衬线大标题 + 培养皿光斑），并对信息架构做了大幅重构：4 步向导拆成单画布、加入 QC 预览/注释审核/失败恢复闭环、结果页加 Customize 编辑面板等。

本期目标：**把现有前端整体替换为新设计**，移除 AntD 依赖，全面采用新的 design token、字体、组件、交互、信息架构。后端 API 不动；新交互（QCPreview / AnnotationReview / Profile）一期全用 mock。

## 2. 范围

### 落地（in scope）

- 完整替换前端 UI；移除 `antd` + `@ant-design/nextjs-registry` 依赖
- 路由直接换（**不做向后兼容重定向**），后期再制定数据/链接迁移计划
- 9 个页面（含子页）：Login / Register / Bench / NewProject / ReviewSheet / QCPreview / Progress / AnnotationReview / Results / Profile
- 14 个基元组件 + 业务组件库
- i18n：EN + 中（自研 LangProvider/useT，不引入 i18next）
- 主题：light / dark / system（`<html data-theme>` + matchMedia 监听 + localStorage 持久化）
- 全局培养皿光斑背景、统一动画/缓动 token

### 不在范围（out of scope）

- 后端 API 改造（QC 预运行、注释 marker、Profile 账号管理接口都不做，前端 mock）
- 真实图表接入（UMAP/volcano/chord 沿用设计稿 SVG mock，留待下期）
- AI 助手（设计稿做了浮窗，本期不实现）
- 报告版本归档的后端持久化（仅 localStorage）

## 3. 技术栈与依赖

- **保留**：Next.js 14 App Router、React 18、SWR、axios、dayjs、TypeScript
- **新增**：`lucide-react`（图标，npm 装，不走 CDN）
- **移除**：`antd`、`@ant-design/nextjs-registry`
- **样式**：CSS Modules + 全局 `globals.css`（设计 token 唯一来源）；不引入 Tailwind/CSS-in-JS
- **字体**：保留设计稿的 `@import url(fonts.googleapis.com/...)`，并在 `<head>` 加 preconnect + 关键字体 preload 减少 FOIT

## 4. 路由与文件结构

```
frontend/
├── app/
│   ├── layout.tsx              ← 字体 link/preload + ThemeProvider + LangProvider + ToastProvider + <SpecimenBg/>
│   ├── globals.css             ← 设计稿 foundation.css 整体迁入（去掉 .specimen-bg .blob，由组件托管）
│   ├── (auth)/
│   │   ├── login/page.tsx
│   │   └── register/page.tsx
│   └── (app)/
│       ├── layout.tsx          ← TopNav + AuthGuard
│       ├── bench/page.tsx
│       ├── new/page.tsx
│       ├── new/review/page.tsx
│       ├── new/qc/page.tsx
│       ├── projects/[id]/
│       │   ├── progress/page.tsx
│       │   ├── annotation/page.tsx
│       │   └── result/page.tsx
│       └── profile/page.tsx
├── components/
│   ├── primitives/             ← Button/Card/Pill/Input/Select/Switch/Slider/Tabs/Drawer/Modal/Tooltip/Toast/DropdownMenu/EmptyState/Spinner
│   ├── business/               ← PipelineTrack/SpecimenViz/StepCard/ParamRow/RunPreviewRail/FigurePanel/CustomizePanel/LogPanel/QCViolin/ClusterList
│   ├── brand/                  ← Logo/SpecimenBg
│   └── nav/                    ← TopNav/LangToggle/ThemeToggle/UserMenu
├── lib/
│   ├── api.ts                  ← 保留,去掉 antd Message → 用 Toast
│   ├── i18n.ts                 ← 自研 LangProvider + useT + EN/ZH 字典
│   ├── theme.ts                ← light/dark/system 状态机 + 持久化
│   ├── mock/                   ← qc.ts / annotation.ts / profile.ts / pipeline-params.ts
│   └── useProgress.ts          ← 保留
└── package.json                ← 删 antd 依赖、加 lucide-react
```

入口跳转：`/` → 未登录 `/login`，已登录 `/bench`。

## 5. 设计 Tokens（来源唯一性）

`app/globals.css` 是 token 的**唯一来源**，所有组件只能引用 `var(--…)`。**禁止硬编码**颜色/字号/圆角/阴影；PR 评审把关。

主要 token 簇（详见设计稿 `foundation.css`）：

- **Surface**：`--bg`, `--bg-warm`, `--surface`, `--surface-2/3`, `--ink-overlay`
- **Border**：`--border`, `--border-strong`, `--hairline`
- **Ink**：`--ink`, `--ink-mid`, `--ink-dim`, `--ink-faint`
- **Stain palette**（仿 IHC/IF 染色）：jade（primary）/ magenta / coral（running）/ amber（warning）/ indigo / rose（error），每个含 main + `-soft` + `-ink`
- **Semantic**：`--primary`, `--running`, `--success`, `--warning`, `--error`, `--ring`
- **Typography**：`--ff-display`(Newsreader) / `--ff-accent`(Instrument Serif) / `--ff-sans`(Geist) / `--ff-mono`(Geist Mono) / `--ff-editorial`
- **Scale**：`--t-9…--t-96`、`--w-r/m/s/b/x`、`--r-1…--r-5/--r-pill`、`--s-1…--s-12`
- **Motion**：`--ease`, `--ease-out`, `--d-fast/d/d-slow`
- **Shadows**：`--shadow-1/2/3`
- **Gradients**：`--grad-specimen`（仅 hero/logo 用）、`--grad-text`

Light / dark 两套完整 override；utility 类全部保留：`.t-display / .t-display-md / .t-accent / .t-mono / .t-eyebrow / .t-label / .t-meta / .fade-up`。中文不上斜体（`:lang(en) .t-accent { font-style: italic }`）。

## 6. 主题与 i18n

### 主题（`lib/theme.ts`）

```ts
type ThemeMode = 'light' | 'dark' | 'system'
```

- `localStorage` 持久化 `mode`
- `mode === 'system'` 时监听 `window.matchMedia('(prefers-color-scheme: dark)')`，change 时重算 `effectiveTheme`
- 把 `effectiveTheme` 写到 `<html data-theme="light|dark">`
- **SSR 防闪烁**：在 `<head>` 注入一段同步 inline script，hydration 前根据 localStorage / system 设置 `data-theme`

### i18n（`lib/i18n.ts`）

- 复刻设计稿 `i18n.jsx`：`{ en: {...}, zh: {...} }` 字典 + `LangProvider` + `useT()`
- `lang` 持久化到 localStorage，默认跟随浏览器
- 字典初始化时 port 设计稿现有 keys（约 ~120 条），新增 key 由实施时同步双语
- **不引入** i18next / next-intl

## 7. 组件清单

### 14 个基元（`components/primitives/`）

`Button` / `Card` / `Pill` / `Input` / `Select` / `Switch` / `Slider`（含 dual-handle，QC 阈值用）/ `Tabs` / `Drawer` / `Modal` / `Tooltip` / `Toast`（全局 ToastProvider，替代 antd Message）/ `DropdownMenu` / `EmptyState` / `Spinner`

**通用约束**：
- 接受 `className` + `data-*` 透传
- 焦点用 `:focus-visible { box-shadow: var(--ring) }`
- hover/press 用 `transition: all var(--d-fast) var(--ease)`
- 所有 a11y 属性（`aria-*`、`role`、键盘导航）写齐
- 不写自己的色板；颜色只来自 token

### 业务组件（`components/business/`）

- `PipelineTrack`：横向 12 节点流水线轨道，状态映射 done/running/pending/failed
- `SpecimenViz`：活体细胞标本可视化（进度页中心 + 登录页 hero）
- `StepCard` + `ParamRow`：NewProject 12 步参数编辑，含教学卡片 + 「i」提示按钮
- `RunPreviewRail`：NewProject 右侧粘性运行预览栏
- `FigurePanel`：Results 页 UMAP/volcano/chord 等 SVG 图占位
- `CustomizePanel`：Results 右侧 Drawer（accent/theme/font/density/section toggle + 版本归档）
- `LogPanel`：日志抽屉（保留现有 SSE 实现，UI 重写）
- `QCViolin`：可拖阈值的 violin 图
- `ClusterList`：注释审核 cluster 列表 + 重命名/合并/跳过

## 8. 页面分配与里程碑

| # | 页面 | 路由 | 后端 | 估工 |
|---|---|---|---|---|
| 1 | Login | `/login` | 现有 `/auth/login` | 0.5d |
| 2 | Register | `/register` | 现有 `/auth/register` | 0.25d |
| 3 | Bench | `/bench` | 现有项目列表 + mock 待办区 | 1d |
| 4 | NewProject | `/new` | 现有项目创建（+ 完整参数 payload） | 1.5d |
| 5 | ReviewSheet | `/new/review` | 同上 | 0.5d |
| 6 | QCPreview | `/new/qc` | 全 mock | 1d |
| 7 | Progress | `/projects/[id]/progress` | 现有 SSE | 1.5d |
| 8 | AnnotationReview | `/projects/[id]/annotation` | 全 mock | 1d |
| 9 | Results | `/projects/[id]/result` | 现有 result API + Customize 用 localStorage | 2d |
| 10 | Profile | `/profile` | 全 mock | 1d |

**前置工作**：基础设施 0.5d + 基元 1.5d + 业务组件 1d + AntD 移除 0.25d。

**总估工 ~13 工作日**。里程碑：

- **M1（3d）**：基础设施 + 基元 + Login/Register — 可视化整体感觉
- **M2（4d）**：Bench + NewProject + ReviewSheet — 主流程跑通
- **M3（3d）**：Progress + QCPreview — 运行态可视化
- **M4（3d）**：Results + AnnotationReview + Profile — 后链路收尾

## 9. 现有代码处理

- **删除**：`components/AuthGuard.tsx`（重写为不依赖 AntD 的薄 Provider）、`FileUploadZone.tsx`、`LogPanel.tsx`、`ParameterForm.tsx`、`ProgressPanel.tsx`、`SampleGroupingTable.tsx`、`StepParamAccordion.{tsx,module.css}`、`ThemeProvider.tsx`、`ThemeToggle.tsx`（全部用新版替换）
- **保留并改造**：`lib/api.ts`（去 antd Message，改用 Toast）、`lib/useProgress.ts`（仅消费方变 UI）
- **删除路径**：`app/dashboard`、`app/projects/new`、`app/projects/[id]/{progress,result}`（按新路由重建）、`app/page.tsx` 跳转目标改 `/bench`
- **`package.json`**：删 `antd`, `@ant-design/nextjs-registry`；加 `lucide-react`

## 10. 风险与开放问题

1. **图表数据流**：UMAP/volcano/chord 现阶段沿用设计稿 SVG mock；真实图表接入留待下期，需另立 spec
2. **CustomizePanel 持久化**：仅 localStorage；如需多端同步，需后端"用户报告版本"接口（下期）
3. **`useProgress.ts` SSE → PipelineTrack 映射**：现有 step 状态字符串需对齐 12 步设计稿命名；实施时如有 gap 用 `lib/mock/pipeline-step-map.ts` 兜底
4. **R 参数 schema 对齐**：设计稿 `pipeline.jsx` 含 ~40 参数，可能超过现有 R 后端实际支持范围。**策略**：以设计稿为准呈现 UI，超出后端能力的参数在创建项目时不下发；后续按实际需求驱动后端补齐
5. **字体加载**：用 Google Fonts CDN @import + preconnect + preload；如果国内访问慢，后期可切到本地字体（设计稿 fonts/ 目录已带 woff 文件）
6. **AntD 一次性移除**：建议放在 M1 完成后整体替换，避免新旧组件样式混用导致漂移

## 11. 完成定义（DoD）

- 9 个页面全部按设计稿落地，3 套主题 + 双语切换可用
- `package.json` 已删 antd；`grep -r "from 'antd'" frontend/` 返回空
- 现有 SSE 进度流在 Progress 页正常工作
- 项目创建 → 进入 Progress → 完成后看 Results 主流程跑通
- 移动端 320px 起响应式正常
- 无 console error / warning
- 字体首屏 LCP < 2.5s（本地实测）

## 12. 后续（不在本期）

- 真实图表接入（plotly / echarts）
- QCPreview / AnnotationReview / Profile 的后端 API
- AI 助手抽屉
- 报告版本归档的后端持久化
- 性能优化（代码分割、字体子集化、图片优化）
- E2E 测试覆盖（Playwright）
