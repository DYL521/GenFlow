# 01 · 发布与审查基线

| 记录 | 值 |
|---|---|
| Git 标签 | [v3.0.0-rc.2](https://github.com/DYL521/GenFlow/releases/tag/v3.0.0-rc.2)，不移动旧标签 |
| main 提交 | 1e9cd9ee22dea62c169055ac50ee0d823f7a54ef |
| Git 文件树 | fe25177dd4d47f0cda4a380a8bfc68570a44515d |
| 产品改动 | [#97](https://github.com/DYL521/GenFlow/pull/97) 合入 ea5bceb，包含 [#87](https://github.com/DYL521/GenFlow/pull/87) 的 93691ef，以及 6266ce5 和 0f4fde0 |
| 依赖 | [#88–96 整合表](09-dependency-backlog.md)。2026-12-13 复核 #87–97 均为 MERGED |
| 正式版 | v2.0.0 保持 Latest。未创建生产部署标签，未调用生产 workflow |
| 审查分支 | codex/ux-medical-audit，从上述 main 创建，差异仅为审查文档和脱敏证据 |

## 验证层次

- [产品 PR 检查](https://github.com/DYL521/GenFlow/actions/runs/49078915636)六项通过。产品代码阶段本地 release-check.sh 通过，后端所选 78 项、前端交互 31 项，以及 lint、类型、构建、R 语法和 Helm。历史扫描在远端执行。本地脚本未安装 gitleaks，不以本机扫描替代远端结果。
- [最终 main CI](https://github.com/DYL521/GenFlow/actions/runs/49079764730)成功，包含全历史扫描、预提交检查、后端、前端、R 和 Helm。[自动测试部署](https://github.com/DYL521/GenFlow/actions/runs/49079764710)为 skipped，不能视作云端验收。
- 本次 localhost 默认端口属于其他产品。实际回归使用 Docker Compose nginx 映射的 18080 和 AGENTS.md 指定的固定项目。最终依赖版构建前后端，只替换本机前端，使用已有后端与 worker。浏览器观测与候选版本文件树相同，未把本地既有后端等同于新镜像。
- [GHCR 发布](https://github.com/DYL521/GenFlow/actions/runs/49079923124)成功。通过 docker buildx imagetools inspect 复核候选索引摘要。镜像名为 ghcr.io/dyl521/genflow-组件名:v3.0.0-rc.2。

| 组件 | Linux 平台 | OCI 索引摘要 |
|---|---|---|
| worker | amd64 | `sha256:e36149fa7d1cdf27e169224b25a4f53326ef5731652167016a55ef0e2e1dd2a0` |
| backend | amd64、arm64 | `sha256:a95b8dc3f7630df263e4c9e5baa8b74ce5e3a50b7a37c589334713316fd7a7e7` |
| frontend | amd64、arm64 | `sha256:3a2d73197e136a1fead818a9b8a9f14cbc41f4b50082039eead7be5358cdca6e` |

## 发布结论

[隔离烟测](https://github.com/DYL521/GenFlow/actions/runs/49080816446)通过。GitHub Linux runner 拉取候选镜像并启动独立 Compose，验证站点、健康检查、未登录访问拒绝和 worker 在线。未运行真实研究。arm64 仅检查镜像清单，未对该平台执行同等烟测。

[GitHub Pre-release](https://github.com/DYL521/GenFlow/releases/tag/v3.0.0-rc.2) 已公开，明确披露方法描述、统计阶段、计数四舍五入、分享和平台限制。该候选版不可视为正式验收。如需回退，停止使用候选镜像，选择此前经过本环境验证的镜像组合及相配配置，保留数据卷和运行结果。后续修复使用新标签。
