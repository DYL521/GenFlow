# GenFlow 运维 SOP

| 文档 | 何时打开 |
|---|---|
| [01-go-live.md](./01-go-live.md) | 把项目部署到一个全新的阿里云 ACK 环境（test 或 prod） |
| [02-scaling-and-maintenance.md](./02-scaling-and-maintenance.md) | 已上线，需要扩容 / 发版 / 排障 / 备份 / 升级 |
| [03-cicd.md](./03-cicd.md) | GitHub Actions CI/CD 配置、密钥设置、日常发版流程 |

## 环境约定

| 环境 | 集群 | Namespace | values 文件 | 部署方式 |
|---|---|---|---|---|
| 本地 | Docker Desktop K8s | `genflow-test` | `values-local.yaml` | `helm upgrade` 手动 |
| Test | 阿里云 ACK | `genflow-test` | `values-test.yaml` | GHA 自动（push main） |
| Prod | 阿里云 ACK | `genflow-prod` | `values-prod.yaml` | GHA 手动 + Environment 审批 |

## 紧急情况速查

| 现象 | 立刻打开 |
|---|---|
| 应用刚发版炸了 | [02 §3 回滚](./02-scaling-and-maintenance.md#3-回滚) |
| 用户上传 413 失败 | [02 §4.4](./02-scaling-and-maintenance.md#44-上传失败413--大文件) |
| 进度页没日志 | [02 §4.5](./02-scaling-and-maintenance.md#45-websocket-不来日志) |
| Pipeline 卡在 pending | [02 §4.2](./02-scaling-and-maintenance.md#42-k8s-job-不创建flow-run-卡在-pending) |
| 突发流量预警 | [02 §1.1 应用层扩容](./02-scaling-and-maintenance.md#11-应用层扩容最常用3-分钟生效) |
| 整体崩溃 | [01 §10 回滚预案](./01-go-live.md#10-回滚预案) |

## 修改本 SOP 的规矩

- 任何线上排障后，把新学到的东西加进对应章节
- 季度 DR 演练后更新一次
- K8s 大版本升级后核对命令是否还有效
- **不要把密钥写进任何 .md 文件**
