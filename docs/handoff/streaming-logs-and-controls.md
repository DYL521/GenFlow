# 流水线实时日志 + 停止 + 重跑 — 完整设计与执行进度

> 移交文档。前一位 Claude 已经完成方案设计、PR #1 后端全部代码 + 前端一半。
> 下一位 Claude 直接继续 PR #1 的剩余工作（前端集成 + 端到端测试 + 提交），然后开 PR #2 / #3 / #4。
> 所有架构决策已经拍板，**不要重新讨论**。

---

## 0. 总目标

让用户在 `/projects/{id}/progress` 页面：
1. **实时看到 R 脚本日志**（每步独立 panel，跟随尾部，断网自动重连补帧）
2. **中途手动停止**正在跑的 step（优雅 SIGTERM → 5s → SIGKILL，可再次运行）
3. **从某步重跑到末尾**（重置 N..12 → 顺序运行）

---

## 1. 架构决策（已拍板，不要重议）

### 1.1 协议选型
**WebSocket（复用现有的）**，不用 SSE。理由：现有 `progress:{pid}` Redis pubsub → `/ws/projects/{id}/progress` 已经在跑，加日志只是新增一种 message type。

### 1.2 状态枚举扩展
`PipelineStep.status` 增加 `cancelled`：

```
pending | ready | running | done | failed | cancelled | skipped
```

`cancelled` 视觉上中性灰（不是失败红），可重试逻辑与 `failed` 等价。

### 1.3 Redis channel 分离

| channel | 用途 | 频率 |
|---|---|---|
| `progress:{pid}` | 状态变更（running/done/failed/cancelled/cancel_ack）| 低频 |
| `logs:{pid}:{step}` | R 脚本 stdout/stderr 行 | 高频 |

WS handler `subscribe progress:{pid}` + `psubscribe logs:{pid}:*`，两个 channel 透传到前端，由前端按 `type` 字段分流。

### 1.4 取消机制（不用 celery revoke）
Redis flag 两层：
- `cancel:{pid}:{step}` — 单 step 取消
- `cancel:{pid}` — 整个 pipeline 取消（umbrella）

Worker 主循环每 100ms `redis.get()` 检查 OR 集，命中 → `proc.terminate()` → 5s 超时 → `proc.kill()` → 在 log 文件追加"── 已取消 ──"。

取消完成时 worker 发送 `{type:"cancel_ack", step}` 帧到 `progress:{pid}` channel，前端立即从"停止中..."切到"已取消"，**不靠轮询**。

### 1.5 R 子进程缓冲
`stdbuf -oL -eL Rscript ...` 强制行缓冲。已经在 worker 镜像里现成可用（GNU coreutils 9.4，路径 `/usr/bin/stdbuf`，已验证）。R 侧暂不改脚本。

### 1.6 日志文件布局（per-run + symlink）
```
projects/{pid}/logs/
  step01/
    run_001.log
    run_002.log
    latest.log     → run_002.log   (相对符号链接，每次运行重新指向)
  step02/
    ...
```

文件格式：每行 `<ISO timestamp> [O|E] <text>`，O=stdout E=stderr。文件头部一行 `=== Run #N started at ... ===`，尾部 `=== Run #N finished (rc=...) ===`。

### 1.7 前端日志缓冲
**5000 行 OR 2MB**（双维度环形）取先到。超限顶部丢弃，丢弃数显示在 panel 头部。配合虚拟滚动？暂不（5000 行普通 DOM 在现代浏览器可跑），如果实测卡再加 `react-window`。

### 1.8 消息帧版本化
所有帧带 `v: 1`，schema 演进时可多版本并存。

### 1.9 重连补帧
WS 断开 → 指数回退重连（500ms → 10s 封顶）。重连成功 → 对所有 `running` step 调 `GET /api/projects/{pid}/steps/{n}/log?from_offset=<lastByte>` 补帧。

### 1.10 stop 二次确认
用 Ant Design `Popconfirm`（inline，不是全屏 Modal），与现有删除样本/分组的交互一致。

---

## 2. PR 划分（按这个顺序做，每个独立合并）

| PR | 范围 | 风险 |
|---|---|---|
| **#1 流式日志（只读）** | Popen+stdbuf+line streaming；per-run 文件 + symlink；`logs:{pid}:{step}` channel；WS psubscribe；`GET /log` 端点；前端 LogPanel + useProgress 扩展 + 重连补帧 | 中 |
| **#2 单步停止** | `cancelled` 入枚举；`cancel:{pid}:{step}` flag；worker 100ms poll；SIGTERM→5s→KILL；`POST /cancel`；`cancel_ack` 帧；UI Popconfirm | 中 |
| **#3 从此步运行** | `POST /run-from`；重置 N..12；`pipeline_run(from_step=n)`；UI 按钮 + 确认列表 | 低 |
| **#4 项目级控制 + 历史** | 顶部 ETA / 停止当前；`cancel:{pid}` umbrella；`PipelineStep.runs: List[RunRef]` 数据模型；历史运行入口（数据先攒，UI 下一期）| 低 |

---

## 3. PR #1 执行进度（**当前位置：8 项 todo 完成 5 项**）

### ✅ 已完成（5 项）
1. ✅ 调研 pipeline.py / ws.py / r_scripts 结构
2. ✅ pipeline.py：`_run_r` → `_run_r_streaming`（Popen + 两个 reader 线程 + 100ms 批量 flush + 写文件 + 发 Redis）
3. ✅ stdbuf 验证（worker 镜像里已有）
4. ✅ ws.py：增加 `psubscribe logs:{pid}:*`，`get_message` 同时处理 `message` 和 `pmessage` 类型
5. ✅ steps.py：新 `GET /steps/{n}/log` 端点（支持 `from_offset`/`tail`/`download` 三种模式）

### 🚧 进行中（前端 hook，已写完代码但**未端到端测试**）
6. 🚧 `frontend/lib/useProgress.ts` 整个重写完毕，新增：
   - `LogLine` / `LogFrame` 类型
   - `logsByStep: Record<number, PerStepLog>` 状态
   - `appendLines(prev, more)` ring buffer 函数（5000 行 / 2MB 双限）
   - `ensureLogLoaded(step)` HTTP tail fetch
   - WS 自动重连（指数回退 500ms → 10s）
   - 重连成功后对所有 running step 自动补帧

7. 🚧 `frontend/components/LogPanel.tsx` 已新建，包含：
   - 跟随尾部 / 暂停胶囊 / 滚动检测
   - 行级着色（stderr 红、Warning 黄、INFO 青）
   - 复制可见 / 下载完整（通过 fetch + blob 因为要带 Authorization header）
   - 头部状态：跟随指示灯 + 行数 + KB + 丢弃行数
   - 运行中闪烁光标 `▎`

### ⏳ 未完成（3 项，下一位接手从这里开始）

#### 8. ⏳ 把 LogPanel 集成到 StepDetail
**当前状态**：`progress/page.tsx` 已经 `import LogPanel`，`useProgress` 解构已加上 `logsByStep, ensureLogLoaded`，`StepDetail` 函数签名已扩展接收三个新 prop（`logLines`, `logDropped`, `onEnsureLog`）。

**未完成**：
- (a) `StepDetail` 内 JSX 没加 `<LogPanel>` 元素 → 应该插在「错误摘要 div」**下方**、「`<Divider>` 参数配置区」**上方**，仅在 `step.status` ∈ `{running, done, failed, cancelled}` 时显示。
- (b) `StepDetail` 调用处（page.tsx 行 ~468）没传新的 3 个 prop → 需要传 `logLines={logsByStep[selectedStep.step]?.lines ?? []}` 等。
- (c) 进 step 卡片时调用 `onEnsureLog()` 一次（`useEffect([step.step])`）做首次 tail fetch。

具体代码块（按这个写就行）：

```tsx
// StepDetail 内，错误摘要 div 之后、Divider 参数配置之前：
{(['running', 'done', 'failed', 'cancelled'].includes(step.status)) && (
  <>
    <Divider style={{ margin: '4px 0' }} />
    <div>
      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-dim)', marginBottom: 8 }}>
        实时日志
      </div>
      <LogPanel
        projectId={projectId}
        step={step.step}
        status={step.status}
        lines={logLines}
        droppedFromHead={logDropped}
      />
    </div>
  </>
)}

// StepDetail 顶部加：
useEffect(() => { onEnsureLog() }, [step.step, onEnsureLog])
```

```tsx
// page.tsx 行 ~468 的 <StepDetail .../> 调用，加上：
<StepDetail
  key={selectedStep.step}
  step={selectedStep}
  /* ...existing props... */
  logLines={logsByStep[selectedStep.step]?.lines ?? []}
  logDropped={logsByStep[selectedStep.step]?.droppedFromHead ?? 0}
  onEnsureLog={() => ensureLogLoaded(selectedStep.step)}
/>
```

#### 9. ⏳ 端到端测试
- 重启 worker（hot-reload backend 即可，worker 需要 `docker compose restart worker`）
- 重建 frontend：`docker compose build frontend && docker compose up -d frontend`
- 跑一个真实 step（用任意现有项目，至少 20 个样本的）
- 验证：实时滚动；下载完整日志可用；刷新页面 tail 自动回填；关 WiFi 5 秒 → 自动重连 → 不丢行（最多丢边界 1-2 行）
- 验证 R 日志缓冲：实测 step 1 是否秒级流式输出（不应大段间隔出现）
- 验证 ring buffer：跑一个长日志步（QC 通常 1-2k 行），看头部"已滚出 N 行"是否正确出现

#### 10. ⏳ 提交 + 推送
拆成 1 commit（PR #1 是一个完整 feature）。建议消息：

```
feat(logs): stream R script stdout/stderr to the page in real time

Replaces subprocess.run with Popen + per-pipe reader threads. Lines are
written immediately to projects/{pid}/logs/step{NN}/run_{NNN}.log
(latest.log symlink for the canonical "current log" URL) and batched
every 100ms / 50 lines onto the new Redis channel `logs:{pid}:{step}`.

WS handler psubscribes to logs:{pid}:* in addition to progress:{pid}.
A new GET /steps/{n}/log endpoint serves either incremental (?from_offset)
or full (?download=1) reads of latest.log for tail-on-reconnect.

Frontend:
- useProgress hook extended with logsByStep (5000 line / 2 MB ring
  buffer per step), auto-reconnect with exponential backoff, and a
  tail-on-reconnect fetch for any step still marked running.
- New <LogPanel> component: follow-tail with auto-pause on user scroll,
  resume pill, per-stream colouring (stderr red, Warning yellow, INFO
  cyan), copy-visible + download-full actions.
- Integrated into <StepDetail> for any step in running/done/failed/
  cancelled.

stdbuf -oL -eL keeps R's stdout line-buffered when piped; verified in
the worker image (GNU coreutils 9.4 at /usr/bin/stdbuf).

Co-Authored-By: Claude Sonnet 4.6 <noreply@anthropic.com>
```

---

## 4. PR #1 代码现状（**所有文件已编辑，未提交**）

### 后端

**`backend/tasks/pipeline.py`**
- 顶部加常量：`LOG_FLUSH_INTERVAL_S = 0.1`, `LOG_FLUSH_LINE_LIMIT = 50`, `LOG_FRAME_VERSION = 1`
- 增加 `threading`, `time` import
- 替换 `_run_r` → `_run_r_streaming(script_name, project_id, step_num, params, run_count, redis)`
  - Popen with `stdbuf -oL -eL`
  - 两个 daemon 线程读 stdout/stderr，append 到共享 list（加锁）
  - 主循环 100ms tick：`flush_batch()` → `redis.publish(logs:{pid}:{step}, ...)`
  - 写 `step{NN}/run_{NNN}.log`，更新 `latest.log` symlink
  - 文件头尾各加一行运行元数据
  - 返回 `(ok, error_message_tail, log_path_relative)`
- 两个调用点都改了：`step_run` 行 ~330、`pipeline_run` 行 ~442

**`backend/api/ws.py`**
- 加 `await pubsub.psubscribe(f"logs:{project_id}:*")`
- `forward_progress` 内增加 `msg.get("type") not in ("message", "pmessage"): continue` 判断
- `finally` 清理加 `pubsub.punsubscribe(f"logs:{project_id}:*")`

**`backend/api/steps.py`**
- 在「下载输出文件」section 上方新增 `@router.get("/{project_id}/steps/{step_num}/log")`：
  - 参数：`from_offset: int = 0`, `tail: int = 0`, `download: bool = False`
  - 解析 `step{NN}/latest.log`，缺失时 fallback 到目录里最大的 `run_*.log`
  - download 模式返回 `FileResponse`，否则返回 `{offset, size, text}` JSON
  - 服务端路径校验防穿越

### 前端

**`frontend/lib/useProgress.ts`**（**完整重写**）
- 导出新类型：`LogLine`, `LogFrame`
- 常量：`MAX_LINES_PER_STEP = 5000`, `MAX_BYTES_PER_STEP = 2 * 1024 * 1024`
- `appendLines(prev, more)`：双限 ring buffer，超限从头丢，记 `droppedFromHead`
- 重连：`RECONNECT_INITIAL_MS = 500`, `RECONNECT_MAX_MS = 10_000`，`closedByUserRef` 区分用户主动关 vs 异常断开
- `writeFrame(raw)`：分流 `type === 'log'` 走 `logsByStep`，其他走 `steps`
- `ensureLogLoaded(step)`：拉 `/log?from_offset=...`，解析"ISO [O|E] text"格式，追加到 ring buffer
- 重连成功 onopen 自动对所有 `status === 'running'` 的 step 调一次 `ensureLogLoaded`
- 返回 `{ steps, logsByStep, connected, ensureLogLoaded }`

**`frontend/components/LogPanel.tsx`**（**新文件**）
- 接收 props: `{projectId, step, status, lines, droppedFromHead, onRefresh?}`
- 顶部状态条：跟随灯 + 行数 + KB + 丢弃数 + 复制 + 下载
- 滚动区：`maxHeight: 420(running) / 260`，等宽字体，行级 inline color
- 颜色规则：stderr/Error → 红、Warning → 黄、INFO/==> → 青、其他默认
- 跟随逻辑：`scrollHeight - scrollTop - clientHeight < 30` 判断在底；不在底就 `setFollow(false)`，累加 `pendingCount`
- 暂停胶囊：`!follow && pendingCount > 0` 时浮在右下，点击 `resumeFollow()`
- 下载用 fetch + blob（带 Authorization header）

**`frontend/app/projects/[id]/progress/page.tsx`**（**部分修改，未完**）
- 已加 `import LogPanel`
- 已加 `useProgress(id)` 的解构：`logsByStep, ensureLogLoaded`
- `StepDetail` 函数签名已扩展接收 `logLines, logDropped, onEnsureLog`
- **未完**：StepDetail 内 JSX 没真正用这三个 prop；调用 `<StepDetail>` 时也没传

---

## 5. 验证清单（PR #1 必须过的项）

- [ ] backend 重启不报错（hot-reload 自动），`docker compose logs backend | grep -i error` 干净
- [ ] worker `docker compose restart worker` 后启动正常
- [ ] `GET /api/projects/{pid}/steps/1/log` 返回 200，结构 `{offset, size, text}`
- [ ] 启动一个 step → 进度页打开 → 5 秒内看到日志在滚
- [ ] 滚到上面 → 出现"↓ N 行新内容"胶囊；点回到底自动恢复跟随
- [ ] 关 WiFi 5 秒 → 重连后用 `?from_offset` 把缺失行回填，**前端连续无空隙**
- [ ] 跑一个长日志 step（>5000 行），头部出现"已滚出 N 行"提示
- [ ] 失败 step 边框变红，错误摘要里仍能下载完整 log
- [ ] 复制按钮真的复制到剪贴板，下载按钮真的下文件

---

## 6. PR #2 / #3 / #4 设计要点（**待 PR #1 合并后做**）

### PR #2 — 单步停止

后端：
1. `models/project.py`：`PipelineStep.status` docstring 加上 `cancelled`
2. `backend/api/steps.py` 新端点：
   ```python
   @router.post("/{project_id}/steps/{step_num}/cancel")
   async def cancel_step(project_id, step_num, user):
       # auth + check step is actually running
       redis = SyncRedis.from_url(settings.redis_url)
       redis.setex(f"cancel:{project_id}:{step_num}", 30, "1")
       return {"status": "cancel_requested"}
   ```
3. `backend/tasks/pipeline.py` `_run_r_streaming` 主循环加：
   ```python
   cancel_key = f"cancel:{project_id}:{step_num}"
   if redis.get(cancel_key) or redis.get(f"cancel:{project_id}"):
       cancelled = True
       proc.terminate()
       try: proc.wait(timeout=5)
       except subprocess.TimeoutExpired: proc.kill()
       redis.delete(cancel_key)
       break
   ```
4. 返回签名改成 `(ok, msg, log_path, cancelled)`；caller 判断 `cancelled` 走新分支：set `status="cancelled"`、发 `progress:{pid}` 一帧 `{type:"cancel_ack", step}`
5. `step_run` 和 `pipeline_run` 都要处理；`pipeline_run` 在 cancelled 后停止整个 chain

前端：
1. `useProgress` 新增 `cancelling: Record<number, boolean>` 状态
2. `runStep` 旁边加 `cancelStep(pid, step)` API 函数
3. StepDetail：`step.status === 'running'` 时显示红色 `<Button danger>■ 停止</Button>` 套 `<Popconfirm>`
4. 点击 → `cancelStep` → `cancelling[step] = true` → 按钮变"停止中..."
5. 收到 `cancel_ack` 帧 → `cancelling[step] = false`，状态自然变 `cancelled`
6. STATUS_META 加 `cancelled: { color: '#888', icon: <StopOutlined />, label: '已取消' }`

### PR #3 — 从此步重跑到末尾

后端：
1. `pipeline.py` `pipeline_run` 接受可选 `from_step: int = 1` 参数（celery task）
2. 循环 `for step_num, step_name, script in STEP_DEFINITIONS: if step_num < from_step: continue`
3. 新端点：
   ```python
   @router.post("/{project_id}/steps/{step_num}/run-from")
   async def run_from(project_id, step_num, user):
       # auth + check nothing else running + ensure grouping
       proj = ...
       for s in proj.steps:
           if s.step >= step_num:
               s.status = "pending"; s.stale = False; s.outputs = []
               s.error_message = ""; s.error_log_key = ""
       proj.steps[next(i for i, s in enumerate(proj.steps) if s.step == step_num)].status = "ready"
       proj.status = "running"
       await proj.save()
       pipeline_run.apply_async(args=[project_id], kwargs={"from_step": step_num}, queue="analysis")
   ```

前端：
1. `runFrom(pid, step)` API
2. StepDetail：除 `▶ 运行此步` 外加 `▶▶ 从此步运行到末尾` 按钮
3. 点击弹 Popconfirm 列出受影响 step 数：`将重置 Step N..12 并依次运行`

### PR #4 — 项目级控制 + 历史数据

后端：
1. 顶部工具栏的"停止当前"端点：`POST /api/projects/{pid}/cancel-all` → 设 `cancel:{pid}` umbrella key
2. `pipeline.py` 主循环已经检查这个 key，自动级联停止当前 step + 不启动后续
3. 数据模型：`PipelineStep.runs: List[RunRef]`，`RunRef` 包含 `run_count, started_at, finished_at, status, log_path`
4. 每次 `_run_r_streaming` 完成时 push 一个 RunRef
5. 历史 API：`GET /steps/{n}/runs` 返回 `runs[]`；前端入口暂不做 UI（数据先攒）

前端：
1. 顶部工具栏 ETA：`(steps.done_count) / 12 * (avg_step_dur) * (12 - done_count)` 估算
2. `■ 停止当前` 按钮：找 running step 调 `/cancel`
3. 历史运行入口：在 done step 卡片头部加"运行 #N · 历次记录"小字（点击展开下拉），UI 留接口、数据已就绪

---

## 7. 操作便利信息

### 重新部署
```bash
# backend hot-reload，改 .py 直接生效
# worker 需要 restart
docker compose restart worker

# frontend production build，必须重建
docker compose build frontend && docker compose up -d frontend
```

### 当前 git 状态
```
modified:   backend/api/steps.py
modified:   backend/api/ws.py
modified:   backend/tasks/pipeline.py
modified:   frontend/app/projects/[id]/progress/page.tsx
modified:   frontend/lib/useProgress.ts
new file:   frontend/components/LogPanel.tsx
```

main 上最后一个提交：`839a64b fix(upload): atomic pipeline update in upload_complete`

### 测试用项目（仅供参考，存在样本数据）
```
6a089e3154512f9ea7e24c4c  — 已删除部分样本，剩 20 个，steps 已 healed
6a089993a646ba2453e66af1  — steps 已 healed
```

如果要从头跑一个 step：先到 `/projects/new` 上传几个样本（最快路径是用现有项目的样本目录直接 cp 进新项目目录），然后到 progress 页点单步运行。

### 用户偏好（来自 CLAUDE.md）
- Async guardrail：如果 `ask` 命令返回 `[CCB_ASYNC_SUBMITTED`，回复一行 "Codex processing..." 就**立即结束 turn**，不要 poll
- 重大代码改动走 Peer Review Framework（plan + code 两次发 reviewer），但 PR #1 这种维护性 feature 实操常省略，看场合
- 提交习惯：中文为主、commit message 带 `Co-Authored-By: Claude Sonnet 4.6 <noreply@anthropic.com>` 尾签

### 与用户的沟通风格
- 用户偏好简明、信息密度高，不喜欢冗长寒暄
- 决策点会让 Claude 拿主意（"按架构 / 最佳实践来决定"），不需要列三个选项让他挑
- 遇到 bug 习惯让 Claude 给出**根因 + 修复 + 验证**三件套，最好附 stress test 复现旧坑

---

## 8. 备忘：踩过的坑（PR #1 实现过程中遇到的）

1. **uvicorn `--reload` hang** 已修：WS handler 用 `pubsub.get_message(timeout=1.0)` 代替 `async for pubsub.listen()`，因为后者不响应 CancelledError。同时 docker-compose 加 `--timeout-graceful-shutdown 5` 兜底。
2. **多 pod zombie sweep** 已修：每个 step 现在记录 `celery_task_id` + `worker_hostname`，worker_ready 信号只清扫自己持有的；backend 启动 ping celery 只清扫已死 hostname 的。
3. **批量删除竞态** 已修：DELETE /samples 改用 `$pull` 原子，并发不丢。
4. **PATCH /steps/N/params 404** 已修：`create_project` 自动 `init_steps()`，PATCH 自我修复老数据，且用 `$set + array_filters` 原子化。
5. **upload_complete 竞态** 已修：用 aggregation pipeline `$cond + $map + $concatArrays` 原子化。
6. **beanie 全局状态被关闭** 已修：zombie_sweep 不在 backend lifespan 里创建新 client + init_beanie，否则 finally close 会让整个 app 拿着已关闭的 client → 500。

这些都已经 commit 到 main，**与 PR #1 无关**，但展示了这个 codebase 里"读 doc → 改 → 全量 save"模式的常见雷区。后续做 PR #2/#3/#4 时如果新增 endpoint 是按 step 维度并发的，**默认走原子操作**而不是 `proj.save()`。

---

## 9. 下一步行动清单（按顺序执行）

1. 接手 → 读这份 doc + 看 `git diff` 确认 5 个 modified 文件的当前内容
2. 完成 PR #1 步骤 8（前端集成 LogPanel 到 StepDetail）— 见上文第 3 节代码块
3. PR #1 步骤 9（端到端测试）— 见第 5 节验证清单
4. PR #1 步骤 10（commit + push）— 见第 3 节 commit message 模板
5. 给用户报告 PR #1 已完成，确认后开 PR #2

PR #2/3/4 的设计在第 6 节，已经足够具体到可以照写。

---

*本文档由前一位 Claude 在 PR #1 进行到 5/8 时撰写。所有架构决策已经和用户拍板，请直接执行，不要回头讨论方案。*
