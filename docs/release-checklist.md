# GenFlow 发布前检查表 (Release Checklist)

在合入主分支、打标签或向外部环境发布前，逐项核对以下内容。

## 1. 密钥与仓库卫生
- [ ] 全历史密钥扫描通过：`gitleaks git . --log-opts=--all --redact --no-banner`
- [ ] 工作区无未忽略的 `.env*`、本地测试凭据（如 `.env.test.local`）、临时数据或大体积产物进入暂存区。
- [ ] `pre-commit` 检查通过（ruff、shellcheck、helm lint、Dockerfile 检查）。

## 2. 参数目录与科研溯源一致性
- [ ] 单一事实源导出检查通过：`cd backend && uv run python scripts/export_step_catalog.py --check`
- [ ] `backend/models/project.py`、`frontend/lib/generated/step-catalog.json`、`pipeline/quarto_report/step-defaults.json` 无漂移。
- [ ] 旧项目兼容：`param_defaults_version < 2` 仍解析历史默认值，不会静默改变旧项目参数。
- [ ] 报告参数只展示 `step_XX_audit.json` 中实际记录的运行参数，缺失时显式提示“未记录运行参数，无法核验”，不回填编辑器默认值。

## 3. 访问控制与数据边界
- [ ] `backend/tests/test_result_access.py` 通过：匿名请求、无效 Token、非项目所有者均无法访问 `report`、`report.pdf`、`report.zip`、`result.zip`、`figures/*`、`tables/*`、`assets` 与步骤文件下载，且响应包含 `Cache-Control: private, no-store`。
- [ ] `backend/tests/test_ws.py` 通过：WebSocket 进度流拒绝无效 Token（`4001`）及非项目所有者/不存在项目（`4003`）。
- [ ] 前端图件与产物下载全部通过认证客户端（`fetchProjectAsset` / `AssetDownload`）拉取，无直接裸链暴露受保护接口。
- [ ] 反向代理与存储目录未绕过鉴权直接静态暴露项目数据。

## 4. 自动化测试与构建
- [ ] 后端：`cd backend && uv run ruff check . && uv run pytest -q`
- [ ] 前端：`cd frontend && node --test tests/product-interactions.test.cjs && npm run lint && npx tsc --noEmit && npm run build`
- [ ] Helm / K8s（如涉及部署变更）：`helm lint deploy/helm/genflow` 且空 `jwtSecret` 时渲染失败。

## 5. 报告页面回归验证
- [ ] 在固定回归项目上验证报告页面：日间主题、深色主题与移动端视口布局正常，无横向溢出或文字重叠。
- [ ] 验证图件懒加载、放大弹窗（适应窗口 / 原始尺寸 / 下载原图）、表格预览与离线 HTML/ZIP 导出正常。
- [ ] 确认示例数据（如 GSE136103-mini）与正式分析的边界说明已在 README 中如实标注；正式分析归档镜像摘要、输入校验和、样本设计与审计文件。
