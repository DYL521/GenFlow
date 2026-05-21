# GenFlow UI 重设计 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将现有 Next.js + AntD 前端整体替换为 GenFlow v2 设计稿（生物实验室风格），新建 9 个页面、14 个基元、双语 + 三主题，移除 antd 依赖。

**Architecture:** Next.js 14 App Router + 路由分组 `(auth)` / `(app)`；CSS Modules + 全局 token；自研 ThemeProvider / LangProvider；新页面（QCPreview/AnnotationReview/Profile）全 mock。

**Tech Stack:** Next.js 14、React 18、TypeScript、CSS Modules、lucide-react、SWR、axios。设计源码在 `/tmp/design_unpack/genflow-design-system/project/src/`（参考实现，**porting 时改成 TS + CSS Modules**）。

**Spec:** [docs/superpowers/specs/2026-05-21-genflow-ui-redesign-design.md](../specs/2026-05-21-genflow-ui-redesign-design.md)

**设计源码路径**（下文统称 `<DSRC>`）：`/tmp/design_unpack/genflow-design-system/project/src/`

---

## 全局约定

- 所有颜色 / 字号 / 圆角 / 阴影**只用** `var(--…)`，禁止硬编码
- 每个组件：`Foo/index.tsx` + `Foo/styles.module.css`
- 每个文件加 `'use client'` 当含 hooks/state；纯展示尽量留 RSC
- 频繁 commit：每完成一个 Task（含通过烟测）就提交
- Branch：`feat/ui-redesign`（已切到）

---

# M1 — 基础设施 + 基元 + Login/Register（~3d）

## Task 1: 清理旧前端骨架

**Files:**
- Delete: `frontend/app/dashboard/`、`frontend/app/projects/`（保留 `[id]/` 后续重建）、`frontend/components/AuthGuard.tsx`、`frontend/components/FileUploadZone.tsx`、`frontend/components/LogPanel.tsx`、`frontend/components/ParameterForm.tsx`、`frontend/components/ProgressPanel.tsx`、`frontend/components/SampleGroupingTable.tsx`、`frontend/components/StepParamAccordion.{tsx,module.css}`、`frontend/components/ThemeProvider.tsx`、`frontend/components/ThemeToggle.tsx`
- Modify: `frontend/app/page.tsx`、`frontend/app/layout.tsx`、`frontend/app/globals.css`
- Modify: `frontend/package.json`

- [ ] **Step 1: 删除旧组件与页面**

```bash
cd frontend
rm -rf app/dashboard app/projects
rm components/AuthGuard.tsx components/FileUploadZone.tsx components/LogPanel.tsx
rm components/ParameterForm.tsx components/ProgressPanel.tsx components/SampleGroupingTable.tsx
rm components/StepParamAccordion.tsx components/StepParamAccordion.module.css
rm components/ThemeProvider.tsx components/ThemeToggle.tsx
```

- [ ] **Step 2: 卸载 antd，安装 lucide-react**

```bash
cd frontend
npm uninstall antd @ant-design/nextjs-registry
npm install lucide-react
```

- [ ] **Step 3: 重写 `app/page.tsx` 跳转到 /bench**

```tsx
import { redirect } from 'next/navigation'
export default function Home() { redirect('/bench') }
```

- [ ] **Step 4: 验证构建可启动（无 ts 错误为目标）**

```bash
cd frontend && npm run build 2>&1 | tail -30
```
Expected: 因 `app/login`、`app/register` 仍引用旧组件，会有错误。**预期失败**，下一步处理。

- [ ] **Step 5: 暂时 stub `app/login/page.tsx` 与 `app/register/page.tsx`**

```tsx
// app/login/page.tsx 临时占位
export default function LoginPage() { return <div>Login WIP</div> }
```
同样处理 register。

- [ ] **Step 6: 再次构建**

```bash
cd frontend && npm run build 2>&1 | tail -10
```
Expected: 成功。

- [ ] **Step 7: Commit**

```bash
git add -A && git commit -m "chore(frontend): remove antd + legacy components"
```

---

## Task 2: 迁入设计 tokens 到 globals.css

**Files:**
- Modify: `frontend/app/globals.css` — 整体替换为设计稿 `<DSRC>/foundation.css` 内容

- [ ] **Step 1: 复制 `<DSRC>/foundation.css` 全量内容覆盖 `frontend/app/globals.css`**

直接 `cp` 或 Read+Write。保留头部 `@import url('https://fonts.googleapis.com/css2?family=Geist...')`。

- [ ] **Step 2: 把 `.specimen-bg` 相关样式从 globals.css 移到 components/brand/SpecimenBg/styles.module.css**

把 globals.css 中第 230-253 行的 `.specimen-bg`/`.blob` 整段剪切，留待 Task 3。

- [ ] **Step 3: 验证 globals.css 仍被 layout.tsx import**

```bash
grep "globals.css" frontend/app/layout.tsx
```
Expected: 有 import。

- [ ] **Step 4: Commit**

```bash
git add frontend/app/globals.css && git commit -m "feat(frontend): import GenFlow design tokens to globals.css"
```

---

## Task 3: SpecimenBg + Logo 品牌组件

**Files:**
- Create: `frontend/components/brand/SpecimenBg/index.tsx`、`styles.module.css`
- Create: `frontend/components/brand/Logo/index.tsx`、`styles.module.css`

- [ ] **Step 1: SpecimenBg 组件**

```tsx
// components/brand/SpecimenBg/index.tsx
import styles from './styles.module.css'
export function SpecimenBg() {
  return (
    <div className={styles.bg} aria-hidden>
      <div className={`${styles.blob} ${styles.b1}`} />
      <div className={`${styles.blob} ${styles.b2}`} />
      <div className={`${styles.blob} ${styles.b3}`} />
    </div>
  )
}
```
对应 CSS 把 Task 2 中剪掉的 `.specimen-bg`/`.blob.b1/b2/b3` 改成 CSS Modules 形式贴入。

- [ ] **Step 2: Logo 组件**（port from `<DSRC>/components.jsx` 第 7-42 行 `Logo`）

转成 TS：`{ size?: number; withWordmark?: boolean }`。SVG 内联即可。

- [ ] **Step 3: Commit**

```bash
git add frontend/components/brand && git commit -m "feat(frontend): SpecimenBg + Logo brand components"
```

---

## Task 4: ThemeProvider（light/dark/system + 防闪烁）

**Files:**
- Create: `frontend/lib/theme.tsx`
- Modify: `frontend/app/layout.tsx`

- [ ] **Step 1: 写 `lib/theme.tsx`**

```tsx
'use client'
import { createContext, useContext, useEffect, useState } from 'react'

type Mode = 'light' | 'dark' | 'system'
type Effective = 'light' | 'dark'
type Ctx = { mode: Mode; setMode: (m: Mode) => void; effective: Effective }

const ThemeCtx = createContext<Ctx>({ mode: 'system', setMode: () => {}, effective: 'light' })

function resolve(mode: Mode): Effective {
  if (mode === 'system' && typeof window !== 'undefined') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  return mode === 'dark' ? 'dark' : 'light'
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, _setMode] = useState<Mode>('system')
  const [effective, setEffective] = useState<Effective>('light')

  useEffect(() => {
    const stored = (localStorage.getItem('gf.theme') as Mode | null) ?? 'system'
    _setMode(stored)
    setEffective(resolve(stored))
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = effective
  }, [effective])

  useEffect(() => {
    if (mode !== 'system') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => setEffective(resolve('system'))
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [mode])

  const setMode = (m: Mode) => {
    _setMode(m); localStorage.setItem('gf.theme', m); setEffective(resolve(m))
  }
  return <ThemeCtx.Provider value={{ mode, setMode, effective }}>{children}</ThemeCtx.Provider>
}
export const useTheme = () => useContext(ThemeCtx)
```

- [ ] **Step 2: 防闪烁 inline script 加到 `app/layout.tsx`**

在 `<head>` 内插入：
```tsx
<script dangerouslySetInnerHTML={{__html:`
(function(){try{
  var m=localStorage.getItem('gf.theme')||'system';
  var t=m==='system'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):m;
  document.documentElement.dataset.theme=t;
}catch(e){}})();
`}} />
```

- [ ] **Step 3: 用 ThemeProvider 包裹 layout 的 children**

- [ ] **Step 4: 临时在某页加按钮测试切换 → 看 `<html data-theme>` 是否变化**

```bash
cd frontend && npm run dev
```
打开 / → 应跳 /bench → 在 stub 页临时加一个 `<button onClick={() => setMode('dark')}>` 测试。

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat(frontend): ThemeProvider with light/dark/system + flash-free SSR"
```

---

## Task 5: LangProvider + 字典（EN/ZH）

**Files:**
- Create: `frontend/lib/i18n.tsx`
- Create: `frontend/lib/i18n-strings.ts`（字典）

- [ ] **Step 1: 把 `<DSRC>/i18n.jsx` 中 `STRINGS` 完整 port 到 `lib/i18n-strings.ts`**

转成 TS：`export const STRINGS: Record<string, { zh: string; en: string }> = { ... }`。把所有 key（约 200+）原样复制。

- [ ] **Step 2: 写 `lib/i18n.tsx`**

```tsx
'use client'
import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { STRINGS } from './i18n-strings'

type Lang = 'zh' | 'en'
type Ctx = { lang: Lang; setLang: (l: Lang) => void }
const LangCtx = createContext<Ctx>({ lang: 'zh', setLang: () => {} })

export function LangProvider({ children }: { children: React.ReactNode }) {
  const [lang, _setLang] = useState<Lang>('zh')
  useEffect(() => {
    const stored = localStorage.getItem('gf.lang') as Lang | null
    if (stored === 'en' || stored === 'zh') _setLang(stored)
  }, [])
  const setLang = (l: Lang) => { _setLang(l); localStorage.setItem('gf.lang', l) }
  useEffect(() => { document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en' }, [lang])
  return <LangCtx.Provider value={{ lang, setLang }}>{children}</LangCtx.Provider>
}
export const useLang = () => useContext(LangCtx)
export function useT() {
  const { lang } = useLang()
  return useCallback((key: string, vars?: Record<string, string | number>) => {
    const entry = STRINGS[key]
    if (!entry) return key
    let s = entry[lang] ?? entry.zh ?? key
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, String(v))
    return s
  }, [lang])
}
```

- [ ] **Step 3: 把 LangProvider 包到 layout.tsx**

- [ ] **Step 4: Commit**

```bash
git add -A && git commit -m "feat(frontend): LangProvider + EN/ZH dictionary"
```

---

## Task 6: 基元组件 — Button / Pill / Card / Spinner / EmptyState

**Files:**
- Create: `frontend/components/primitives/{Button,Pill,Card,Spinner,EmptyState}/{index.tsx,styles.module.css}`

- [ ] **Step 1: Button**（port `<DSRC>/components.jsx` 第 44-105 行）

把行内 style 改成 CSS Modules：
```tsx
// index.tsx
'use client'
import styles from './styles.module.css'
import { ReactNode } from 'react'
type Variant = 'primary' | 'secondary' | 'ghost' | 'outline' | 'danger'
type Size = 'sm' | 'md' | 'lg' | 'xl'
type Props = {
  variant?: Variant; size?: Size; leading?: ReactNode; trailing?: ReactNode
  children: ReactNode; onClick?: () => void; disabled?: boolean
  type?: 'button' | 'submit'; href?: string
}
export function Button({ variant='primary', size='md', leading, trailing, children, href, ...rest }: Props) {
  const Tag = href ? 'a' : 'button'
  const cls = `${styles.btn} ${styles[`v_${variant}`]} ${styles[`s_${size}`]}`
  return <Tag className={cls} href={href} {...(rest as any)}>{leading}{children}{trailing}</Tag>
}
```
styles.module.css 把 BTN_BASE / BTN_SIZES / variants 全部翻译成 class 选择器（`.btn { ... } .v_primary { background: var(--primary); ... }`）。`:focus-visible { box-shadow: var(--ring) }`，`:active { transform: translateY(0.5px) }`。

- [ ] **Step 2: Pill**（port `Pill` from components.jsx）

`tone: jade|magenta|coral|amber|indigo|rose|neutral`，`soft?: boolean`。CSS 用 `--stain-{tone}` 对应。

- [ ] **Step 3: Card**

```tsx
type Props = { padded?: boolean; bordered?: boolean; elevation?: 0|1|2; children: ReactNode; className?: string }
```
CSS：`background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-3); padding: var(--s-5); box-shadow: var(--shadow-1)`。

- [ ] **Step 4: Spinner**

简单 CSS `border` + `animation: spin var(--d-slow) linear infinite`，size prop。

- [ ] **Step 5: EmptyState**

`{ icon?, title, description?, action? }`，纵向居中。

- [ ] **Step 6: 在 stub login 临时挂这些组件验证渲染**

- [ ] **Step 7: Commit**

```bash
git add -A && git commit -m "feat(frontend): Button/Pill/Card/Spinner/EmptyState primitives"
```

---

## Task 7: 基元组件 — Input / Select / Switch / Slider

**Files:**
- Create: `frontend/components/primitives/{Input,Select,Switch,Slider}/{index.tsx,styles.module.css}`

- [ ] **Step 1: Input**

`{ label?, hint?, error?, prefix?, suffix?, mono?, ...nativeInputProps }`。CSS：`background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-2); padding: 0 var(--s-3); height: 36px; font: var(--ff-sans)`，`mono` 切 `--ff-mono`。focus 状态加 `--ring`，error 状态用 `--stain-rose`。

- [ ] **Step 2: Select**（不用 native，自定义弹层）

```tsx
type Option = { value: string; label: string; disabled?: boolean }
type Props = { value: string; onChange: (v: string) => void; options: Option[]; placeholder?: string }
```
键盘：↑↓ 移动、Enter 选中、Esc 关闭、Tab 关闭。弹层 absolute 定位，max-height + scroll。

- [ ] **Step 3: Switch**

`{ checked, onChange, label?, size? }`。CSS：圆角 `--r-pill` 的 track + 圆形 thumb，`--primary` 当 on。

- [ ] **Step 4: Slider**（含 dual-handle 用于 QC 阈值）

```tsx
type Props = {
  min: number; max: number; step?: number
  value: number | [number, number]   // 单值或区间
  onChange: (v: number | [number, number]) => void
  marks?: { value: number; label: string }[]
}
```
用 `<input type="range">` 单 handle 实现简版；dual 用两个 range 叠加 + JS clamp 防穿透。

- [ ] **Step 5: 在 stub login 临时挂 Input + Slider 验证**

- [ ] **Step 6: Commit**

```bash
git add -A && git commit -m "feat(frontend): Input/Select/Switch/Slider primitives"
```

---

## Task 8: 基元组件 — Tabs / DropdownMenu / Tooltip

**Files:**
- Create: `frontend/components/primitives/{Tabs,DropdownMenu,Tooltip}/{index.tsx,styles.module.css}`

- [ ] **Step 1: Tabs**

```tsx
type Item = { value: string; label: React.ReactNode; disabled?: boolean }
type Props = { value: string; onChange: (v: string) => void; items: Item[]; variant?: 'underline'|'pills' }
```
underline 变体：下方一条 jade 横线随选中 tab 滑动（transition `left/width`）。pills 变体：选中态用 `--ink-overlay` 背景。

- [ ] **Step 2: DropdownMenu**

```tsx
type MenuItem = { key: string; label: React.ReactNode; onClick?: () => void; danger?: boolean; divider?: boolean }
type Props = { trigger: React.ReactNode; items: MenuItem[]; placement?: 'bottom-end'|'bottom-start' }
```
ref 量出 trigger 位置 → 弹层 fixed 定位 + Esc 关闭 + 外部点击关闭。

- [ ] **Step 3: Tooltip**

`{ content, placement?, delay?, children }`。hover 后 delay ms 显示，跟随鼠标位置。

- [ ] **Step 4: Commit**

```bash
git add -A && git commit -m "feat(frontend): Tabs/DropdownMenu/Tooltip primitives"
```

---

## Task 9: 基元组件 — Modal / Drawer / Toast

**Files:**
- Create: `frontend/components/primitives/{Modal,Drawer,Toast}/{index.tsx,styles.module.css}`

- [ ] **Step 1: Modal**

```tsx
type Props = { open: boolean; onClose: () => void; title?: React.ReactNode; size?: 'sm'|'md'|'lg'|'xl'; footer?: React.ReactNode; children: React.ReactNode }
```
用 React `createPortal` 到 `document.body`；遮罩 + Esc 关闭 + focus trap（最简版：聚焦第一个 button）。

- [ ] **Step 2: Drawer**

```tsx
type Props = { open: boolean; onClose: () => void; side?: 'right'|'bottom'; width?: number; children: React.ReactNode; title?: React.ReactNode }
```
slide-in 动画（CSS transform）。

- [ ] **Step 3: Toast + ToastProvider**

```tsx
type Toast = { id: string; type: 'success'|'error'|'info'|'warning'; message: string }
// Provider exposes useToast() => { push: (t: Omit<Toast,'id'>) => void }
```
fixed bottom-right 堆叠，3 秒自动消失。

- [ ] **Step 4: Provider 包到 layout.tsx**

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat(frontend): Modal/Drawer/Toast primitives + ToastProvider"
```

---

## Task 10: 改造 `lib/api.ts` — 用 Toast 替换 antd Message

**Files:**
- Modify: `frontend/lib/api.ts`

- [ ] **Step 1: 查看现有 `lib/api.ts` 里 antd Message 用法**

```bash
grep -n "antd\|message\." frontend/lib/api.ts
```

- [ ] **Step 2: 把 antd message.* 调用改成 emit 一个全局事件**

由于 `lib/api.ts` 是非 React 模块，不能直接用 `useToast`。方案：
```ts
// frontend/lib/toast-bus.ts
type Listener = (t: { type: 'error'|'success'|'info'|'warning'; message: string }) => void
const listeners = new Set<Listener>()
export const toastBus = {
  emit: (t: Parameters<Listener>[0]) => listeners.forEach(l => l(t)),
  on: (l: Listener) => { listeners.add(l); return () => listeners.delete(l) },
}
```
在 ToastProvider 内 `useEffect(() => toastBus.on(push), [])`。
`api.ts` 内 `toastBus.emit({ type: 'error', message: '...' })`。

- [ ] **Step 3: 验证 `npm run build` 通过**

- [ ] **Step 4: Commit**

```bash
git add -A && git commit -m "refactor(frontend): replace antd Message with Toast bus in api.ts"
```

---

## Task 11: TopNav + ThemeToggle + LangToggle + UserMenu

**Files:**
- Create: `frontend/components/nav/{TopNav,ThemeToggle,LangToggle,UserMenu}/{index.tsx,styles.module.css}`

- [ ] **Step 1: ThemeToggle**

按钮显示 sun/moon/monitor 三态图标（lucide-react），点击循环切换 light/dark/system，调用 `useTheme().setMode()`。

- [ ] **Step 2: LangToggle**

"EN / 中" 切换按钮，点击切换 lang。

- [ ] **Step 3: UserMenu**

头像 → DropdownMenu：个人中心 / 设置 / 退出登录。

- [ ] **Step 4: TopNav**（参考 `<DSRC>/app.jsx` 的 nav 部分）

```tsx
// 左侧 Logo + 主导航(Bench/New/Running/Archive) + 中间 Search + 右侧 LangToggle/ThemeToggle/UserMenu
```
当前路由 active 状态：`usePathname()` 判定。响应式：< 768px 收起为汉堡菜单 Drawer。

- [ ] **Step 5: 创建 `app/(app)/layout.tsx`**

```tsx
import { TopNav } from '@/components/nav/TopNav'
import { AuthGuard } from '@/components/AuthGuard'  // 见 Task 12
export default function AppLayout({ children }) {
  return <AuthGuard><div className="app"><TopNav /><main>{children}</main></div></AuthGuard>
}
```

- [ ] **Step 6: Commit**

```bash
git add -A && git commit -m "feat(frontend): TopNav + Theme/Lang toggles + UserMenu"
```

---

## Task 12: AuthGuard 重写（无 antd）

**Files:**
- Create: `frontend/components/AuthGuard.tsx`

- [ ] **Step 1: 写薄 Provider**

```tsx
'use client'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false)
  const router = useRouter()
  useEffect(() => {
    const token = localStorage.getItem('gf.token')
    if (!token) router.replace('/login')
    else setReady(true)
  }, [router])
  if (!ready) return null  // 或 Spinner
  return <>{children}</>
}
```

- [ ] **Step 2: Commit**

```bash
git add -A && git commit -m "feat(frontend): AuthGuard without antd"
```

---

## Task 13: Login 页

**Files:**
- Create: `frontend/app/(auth)/layout.tsx`
- Replace: `frontend/app/(auth)/login/page.tsx`（移动原 `app/login/` 到 `(auth)/login/`）

- [ ] **Step 1: 创建路由分组并移动 login**

```bash
cd frontend/app && mkdir -p '(auth)/login' '(auth)/register'
mv login/page.tsx '(auth)/login/page.tsx'
mv register/page.tsx '(auth)/register/page.tsx'
rmdir login register
```

- [ ] **Step 2: `(auth)/layout.tsx`**

```tsx
import { SpecimenBg } from '@/components/brand/SpecimenBg'
export default function AuthLayout({ children }) {
  return <><SpecimenBg />{children}</>
}
```

- [ ] **Step 3: Port `<DSRC>/screens/Login.jsx` 到 `(auth)/login/page.tsx`**

转 TS + CSS Modules。关键区块：
- 左侧 hero：eyebrow + 大标题（`.t-display`）+ 子标题 + 3 项数据指标
- 右侧表单：Tabs 切 `账号密码` / `短信验证码` + Input + Button (primary, size=lg)
- 底部 `没有账号？立即注册`

接现有后端：调用 `/auth/login`（POST { phone/email, password }）→ 成功存 token + `router.push('/bench')`。错误用 Toast。

- [ ] **Step 4: 测试**

```bash
cd frontend && npm run dev
```
访问 / → 跳 /login → 输入测试账号 → 验证跳到 /bench。

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat(frontend): GenFlow Login page"
```

---

## Task 14: Register 页

**Files:**
- Replace: `frontend/app/(auth)/register/page.tsx`

- [ ] **Step 1: 复用 Login 双栏样式**

右侧表单换为：手机号 + 邮箱 + 密码 + 确认密码 + 验证码 + 提交按钮。底部跳回登录。

- [ ] **Step 2: 接现有 `/auth/register`**

- [ ] **Step 3: Commit**

```bash
git add -A && git commit -m "feat(frontend): GenFlow Register page"
```

---

# M2 — Bench + NewProject + ReviewSheet（~4d）

## Task 15: Mock pipeline schema

**Files:**
- Create: `frontend/lib/mock/pipeline.ts`

- [ ] **Step 1: Port `<DSRC>/pipeline.jsx`**

12 个步骤 + ~40 个参数全量复制（type/default/help/teach 字段保留）。TS interface：
```ts
export type ParamType = 'number' | 'range' | 'select' | 'boolean' | 'text'
export interface Param { id: string; type: ParamType; label: { zh: string; en: string }; default: any; range?: [number, number]; options?: any[]; advanced?: boolean; help?: { zh: string; en: string }; teach?: { what?, impact? } }
export interface Step { id: number; key: string; name: { zh, en }; phase: 'core'|'compare'|'subtype'|'output'; params: Param[]; teach?: {...} }
export const PIPELINE: Step[] = [ ... ]
```

- [ ] **Step 2: Commit**

```bash
git add -A && git commit -m "feat(frontend): mock pipeline schema (12 steps, ~40 params)"
```

---

## Task 16: Bench 页（取代 dashboard）

**Files:**
- Create: `frontend/app/(app)/bench/page.tsx`
- Create: `frontend/components/business/ProjectCard/{index.tsx,styles.module.css}`
- Create: `frontend/components/business/AttentionCard/{index.tsx,styles.module.css}`

- [ ] **Step 1: Port `<DSRC>/screens/Home.jsx`**

分区：
1. 顶部 greeting（用 `home.greeting.am/pm/eve` 按时间）
2. **需要你的操作**：mock 几条 AttentionCard（黄=待审核，红=失败，橙=运行中预警）
3. **正在分析**：从 `/projects?status=running` 拉取（保留现有 API）
4. **最近项目**：项目网格 + filter chips（全部/运行中/已完成/失败）

- [ ] **Step 2: ProjectCard** — 含项目名 + status Pill + 4 指标 + mini-UMAP 缩略图（占位 SVG）

- [ ] **Step 3: AttentionCard** — 左侧染色边、icon、标题、副标题、CTA

- [ ] **Step 4: 接现有 list API**

```ts
const { data } = useSWR('/projects', api.get)
```

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat(frontend): Bench page with attention + project grid"
```

---

## Task 17: NewProject 页 — Block 1 + Block 2（项目 + 样本）

**Files:**
- Create: `frontend/app/(app)/new/page.tsx`
- Create: `frontend/components/business/{ProjectBlock,SampleBlock,UploadDrop,RunPreviewRail}/...`

- [ ] **Step 1: 整体布局**（参考 `<DSRC>/screens/NewProject.jsx` 第 1-200 行）

左主区 + 右粘性 RunPreviewRail（width 320px）。主区 4 个 block 纵向。

- [ ] **Step 2: ProjectBlock（Block 1）**

项目名 Input + 备注 textarea + 学科 tags。

- [ ] **Step 3: SampleBlock（Block 2）**

`UploadDrop`：拖入 / 浏览 / OSS URL / GEO accession 四种入口。上传后展示样本表（文件名、cell 数估算、metadata 列）。**一期 mock**：选择本地文件后直接生成 mock 样本行。

- [ ] **Step 4: RunPreviewRail**

显示当前已配置：样本数、组别数、参数自定义数、预计步骤/时长。底部 `预览并启动` + `保存为草稿` 按钮。

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat(new): blocks 1-2 (project + samples) + run preview rail"
```

---

## Task 18: NewProject — Block 3 + Block 4（分组 + 参数 + 教学模式）

**Files:**
- Create: `frontend/components/business/{GroupBlock,ParamsBlock,StepCard,ParamRow,TeachCard}/...`

- [ ] **Step 1: GroupBlock**

样本卡片 drag-and-drop 到三组：对照/疾病/排除。组名可命名（Input inline edit）。

- [ ] **Step 2: ParamsBlock**

外层是 12 个 StepCard，每个可展开。顶部右侧 Switch `教学模式`（默认开，存 localStorage `gf.learn_mode`）。

- [ ] **Step 3: StepCard**

```tsx
<StepCard step={step} value={params[step.id]} onChange={...} learn={learnMode}>
  {learn && <TeachCard why={step.teach.why} algo={step.teach.algo} tips={step.teach.tips} />}
  <ParamGroup basics={step.params.filter(p => !p.advanced)} />
  <Disclosure title="高级"><ParamGroup advanced={step.params.filter(p => p.advanced)} /></Disclosure>
</StepCard>
```

- [ ] **Step 4: ParamRow**

```tsx
// 按 type 渲染合适控件：number→Input, range→Slider, select→Select, boolean→Switch
// 右侧「i」icon → Tooltip 弹 teach.what + teach.impact
// 行底部 chip 显示 default vs custom 状态
```

- [ ] **Step 5: 启动按钮 → 跳 `/new/review`**

```tsx
sessionStorage.setItem('gf.new_draft', JSON.stringify({ project, samples, groups, params }))
router.push('/new/review')
```

- [ ] **Step 6: Commit**

```bash
git add -A && git commit -m "feat(new): blocks 3-4 (groups + params with teach mode)"
```

---

## Task 19: ReviewSheet 页

**Files:**
- Create: `frontend/app/(app)/new/review/page.tsx`

- [ ] **Step 1: Port `<DSRC>/screens/ReviewSheet.jsx`**

从 `sessionStorage.gf.new_draft` 读 payload。表格逐步骤列出所有参数，default vs custom 标记不同颜色。

- [ ] **Step 2: 启动按钮**

调现有 `/projects` POST 创建 → 跳 `/projects/[id]/progress`。错误用 Toast。

- [ ] **Step 3: Commit**

```bash
git add -A && git commit -m "feat(new): ReviewSheet pre-run confirmation"
```

---

# M3 — Progress + QCPreview（~3d）

## Task 20: PipelineTrack + SpecimenViz 业务组件

**Files:**
- Create: `frontend/components/business/{PipelineTrack,SpecimenViz}/...`

- [ ] **Step 1: PipelineTrack**

横向 12 节点，状态 done/running/pending/failed 对应颜色（jade/coral/ink-dim/rose）。当前 running 节点 pulse 动画。点击节点可展开侧栏看该步详情。

- [ ] **Step 2: SpecimenViz**

参考 `<DSRC>/components.jsx` 中 `Specimen` 视图（找到并 port）。中心 SVG：细胞从分散点 → 聚类色块随 step 推进。

- [ ] **Step 3: Commit**

```bash
git add -A && git commit -m "feat(business): PipelineTrack + SpecimenViz"
```

---

## Task 21: Progress 页

**Files:**
- Create: `frontend/app/(app)/projects/[id]/progress/page.tsx`
- Create: `frontend/components/business/{LogDrawer,FailureCard}/...`

- [ ] **Step 1: Port `<DSRC>/screens/Progress.jsx`**

布局：
- 顶部 status header + elapsed + remaining
- 中部 SpecimenViz
- 下部 PipelineTrack
- 右上角按钮：Pause/Stop/Background/Notify
- 抽屉式 LogDrawer（替代旧 LogPanel，用现有 `useProgress` SSE）

- [ ] **Step 2: 失败态 FailureCard**

红色 banner + 错误日志 mono + 三个按钮（查看日志 / 从此步重跑 / 终止）。"从此步重跑" 弹 Modal 确认。

- [ ] **Step 3: 接现有 `useProgress.ts`**

把 step 状态字符串映射到 pipeline schema 的 `step.key`（缺则按顺序）。

- [ ] **Step 4: Commit**

```bash
git add -A && git commit -m "feat(progress): Progress page with specimen viz + pipeline track + log drawer"
```

---

## Task 22: QCPreview 页（全 mock）

**Files:**
- Create: `frontend/app/(app)/new/qc/page.tsx`
- Create: `frontend/components/business/QCViolin/...`
- Create: `frontend/lib/mock/qc.ts`

- [ ] **Step 1: mock 数据**

```ts
// 每样本生成 nFeature/nCount/percent_mt 的随机分布（lognormal）
export const QC_MOCK = generateMockQC(samples=4, cellsPerSample=2000)
```

- [ ] **Step 2: QCViolin SVG 组件**

接受 `data: number[]` + `threshold: [number, number]` + `onThresholdChange`。SVG 画 violin shape + 可拖拽的两条水平虚线。

- [ ] **Step 3: 页面布局**

三个 violin 横排（nFeature/nCount/mt%）。下方 Pill 列出每样本保留率。底部 AI 提示卡 + "应用阈值" 按钮（写回 sessionStorage.gf.new_draft.params）。

- [ ] **Step 4: Commit**

```bash
git add -A && git commit -m "feat(qc): QCPreview page with draggable violin thresholds"
```

---

# M4 — Results + AnnotationReview + Profile（~3d）

## Task 23: Results 页 + ResultsFigures

**Files:**
- Create: `frontend/app/(app)/projects/[id]/result/page.tsx`
- Create: `frontend/components/business/{FigurePanel,ResultsTOC}/...`
- Port: `<DSRC>/screens/ResultsFigures.jsx` → `frontend/components/business/figures/{UMAP,Volcano,Chord,Bars}.tsx`

- [ ] **Step 1: Port `<DSRC>/screens/Results.jsx`**

布局：sticky TOC（左）+ 主报告流（中）+ Customize 按钮（右上）。8 章节，每章节卡片 + figure + 文字描述。

- [ ] **Step 2: 8 章节渲染**

按 `res.s1 ~ res.s8` 渲染。每个 figure 来自 ResultsFigures port 过来的 SVG 组件。

- [ ] **Step 3: 接现有 result API**

```ts
const { data } = useSWR(`/projects/${id}/result`, api.get)
```
数据缺失时用 mock。

- [ ] **Step 4: Commit**

```bash
git add -A && git commit -m "feat(result): Results journal layout with TOC + figures"
```

---

## Task 24: CustomizePanel + 版本归档

**Files:**
- Create: `frontend/components/business/CustomizePanel/...`

- [ ] **Step 1: Port `<DSRC>/screens/CustomizePanel.jsx`**

右侧 Drawer，控件：
- Theme: light/dark/paper（paper 是第三种纸张主题——给 Results 加 `data-report-theme="paper"`）
- Accent: jade/magenta/coral/amber/indigo（点选改 `--primary` 实时染色）
- Font: modern(Geist)/editorial(Newsreader)/technical(Geist Mono)
- Density: spacious/normal/compact（控 `--report-density` 影响 padding/line-height）
- Sections: 8 个 Switch 切换显隐

- [ ] **Step 2: 版本归档**

```ts
type ReportVersion = { id: string; name: string; createdAt: number; config: ReportConfig }
// localStorage key: `gf.report.${projectId}.versions`
```
保存版本输入名 → push 到 array → 列表显示，点击可还原。

- [ ] **Step 3: 接到 Results 页**

Results 页用 `useReportConfig()` hook 订阅，配置变更时 inline style 注入到根 `<article>`。

- [ ] **Step 4: Commit**

```bash
git add -A && git commit -m "feat(result): CustomizePanel + report version archive"
```

---

## Task 25: AnnotationReview 页（全 mock）

**Files:**
- Create: `frontend/app/(app)/projects/[id]/annotation/page.tsx`
- Create: `frontend/components/business/{ClusterList,MarkerHeatmap}/...`
- Create: `frontend/lib/mock/annotation.ts`

- [ ] **Step 1: mock 数据**

12 个 cluster，每个含 cellCount / confidence / topMarkers / suggestedType。

- [ ] **Step 2: Port `<DSRC>/screens/AnnotationReview.jsx`**

三栏布局：
- 左：ClusterList（confidence 排序，🚩 低置信标记）
- 中：UMAP（点击 cluster 高亮）
- 右：详情面板（重命名 Input 自动补全 marker 名 / 合并到其他簇 Select / 跳过 Switch / 撤销 Button）

- [ ] **Step 3: 顶部黄色提示卡** — 基于 markers 推断哪些 cluster 需要重点检查

- [ ] **Step 4: 「全部 marker 热图」按钮 → 弹 Modal 展示 MarkerHeatmap**

- [ ] **Step 5: Commit**

```bash
git add -A && git commit -m "feat(annotation): AnnotationReview 3-column workflow"
```

---

## Task 26: Profile 页（全 mock）

**Files:**
- Create: `frontend/app/(app)/profile/page.tsx`
- Create: `frontend/lib/mock/profile.ts`

- [ ] **Step 1: Port `<DSRC>/screens/Profile.jsx`**

左侧 Tabs：资料 / 安全 / 通知 / 偏好 / API tokens / 存储 / 危险操作。右侧对应面板。

每个 panel：
- 资料：头像/姓名/邮箱/单位 Input
- 安全：当前密码 + 新密码 + 确认（提交时弹 Toast "已保存（mock）"）
- 通知：开关列表
- 偏好：默认语言/主题（接 useTheme/useLang）
- API tokens：mock 列表 + 生成新 token Modal
- 存储：使用进度条 + 文件夹列表
- 危险操作：注销账号红色按钮（弹确认 Modal，确认后弹 Toast "mock，已忽略"）

- [ ] **Step 2: UserMenu 中的"个人中心"指向 /profile**

- [ ] **Step 3: Commit**

```bash
git add -A && git commit -m "feat(profile): account center with 7 tabs"
```

---

## Task 27: 最后清理 + 跑通

**Files:**
- Modify: `frontend/package.json`、`frontend/next.config.mjs`

- [ ] **Step 1: 检查无残留 antd 引用**

```bash
cd frontend && grep -rn "from 'antd'" . --include="*.tsx" --include="*.ts" | grep -v node_modules
```
Expected: empty.

- [ ] **Step 2: 检查无硬编码颜色**

```bash
cd frontend && grep -rEn "#[0-9a-fA-F]{3,6}" components/ app/ --include="*.css" | grep -v "var(--" | grep -v ".module.css.map"
```
Expected: 仅 globals.css 的 token 定义行；其他文件无命中。

- [ ] **Step 3: 全屏跑通主流程**

```bash
cd frontend && npm run build && npm run start
```
1. /login → 登录
2. /bench → 看到三个区
3. /new → 配 1 个项目 → /new/review → 启动
4. /projects/[id]/progress → 看到 PipelineTrack 推进
5. /projects/[id]/result → 看到 8 章节
6. 顶部切 EN / dark / system —— 全站响应

- [ ] **Step 4: 响应式 320px 抽查**

devtools 缩到 320px，每页可滚动可点击。

- [ ] **Step 5: Commit + 准备 PR**

```bash
git commit --allow-empty -m "chore: GenFlow UI redesign complete (M1-M4)"
```

---

## Self-Review 摘要（已自审）

- ✅ 所有 spec 章节都有 task 对应（§4 路由 → Task 1/13/14/16/17/19/21/22/23/25/26；§5 token → Task 2；§6 主题 i18n → Task 4/5；§7 组件 → Task 3/6/7/8/9/11/20/24 等；§8 页面 → M1-M4；§9 现有代码 → Task 1/10/12）
- ✅ 无 TBD / TODO / "later"
- ✅ 类型一致：`Mode/Effective` (theme)、`Lang` (i18n)、`Step/Param` (pipeline) 跨任务一致

**Note on TDD**：本项目主体为 UI port，写视觉单元测试 ROI 低。每个 Task 用"运行 dev/build → 浏览器烟测"作为验收。如需补 unit test（如 ThemeProvider 状态机、i18n 字典 fallback、Slider dual-handle clamp），可在 M4 收尾时统一加 Jest。

---
