# 09 · 依赖整合记录

2026-12-13。用户在执行中将九项依赖从延期改为全部合入。原清单已清零。下表是合入记录，不能据此推断所有运行环境均已覆盖。

| PR | 变更 | main 证据 | 验证与剩余风险 |
|---|---|---|---|
| [88](https://github.com/DYL521/GenFlow/pull/88) | Node 20 → 26 slim | 7728116 | Docker 三阶段均切换。CI 中的 Node 20 仍与镜像不同 |
| [89](https://github.com/DYL521/GenFlow/pull/89) | Python 3.11 → 3.13 slim | eb38ee1 | 后端镜像成功构建，未替换本机运行中的后端 |
| [90](https://github.com/DYL521/GenFlow/pull/90) | setup-qemu-action 3 → 4 | a6eb376 | OAuth 缺 workflow 权限，通过仓库 SSH 正常合并。以发布流水线实测为准 |
| [91](https://github.com/DYL521/GenFlow/pull/91) | FastAPI 0.165.0 → 0.166.0 | f8d7420 | 保留升级后的锁文件，主线后端 CI 通过 |
| [92](https://github.com/DYL521/GenFlow/pull/92) | Next 16.5.0 → 16.5.1 | a6ea759 | Docker 输出确认 16.5.1 |
| [93](https://github.com/DYL521/GenFlow/pull/93) | pydantic-settings 2.16.3 → 2.16.4 | 48d6913 | uv 锁检查通过 |
| [94](https://github.com/DYL521/GenFlow/pull/94) | Uvicorn 0.55.0 → 0.56.0 | c2fdd35、5499f3c | 与 FastAPI 相邻声明冲突，保留两个新版本 |
| [95](https://github.com/DYL521/GenFlow/pull/95) | lucide-react 1.87.0 → 1.89.0 | 04dd08d、1e9cd9e | 清单与锁文件同时保留 Next 新版 |
| [96](https://github.com/DYL521/GenFlow/pull/96) | eslint-config-next 16.5.0 → 16.5.1 | 558626f | lint 通过。安装仍有 peer 依赖警告，后续对齐 ESLint 插件兼容范围 |

#94 和 #95 在原提交整合期间自动变基。GitHub 后来关闭了已生效的 #95，恢复同一个变基提交后重新检查并合并。78fbd18、5499f3c 和 1e9cd9e 的 Git 文件树相同，未重复引入代码。最终以 GitHub 的 MERGED 状态和 main 文件树双重核对。
