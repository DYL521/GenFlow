# SOP — 手动扩容与日常运维

适用：已上线 GenFlow 后的常态运维 + 流量突发时的手动扩容 + 常见故障处置。

> 上线流程见 [01-go-live.md](./01-go-live.md)

---

## 0. 平时该看什么（每周巡检 10 分钟）

```bash
NS=genflow-prod   # 改成你的命名空间

# 1. 所有 pod 健康
kubectl -n $NS get pods --field-selector=status.phase!=Running
# 应为空。有就看 describe / logs

# 2. HPA 是否在工作
kubectl -n $NS get hpa
# CPU TARGETS 列不能是 <unknown>（说明 metrics-server 挂了）

# 3. 节点资源水位
kubectl top nodes
# control-plane 节点 CPU/MEM <70% 算正常；超 80% 该扩节点了

# 4. 计算池有没有泄漏的 Job（活了很久没退出）
kubectl -n $NS get pods --no-headers | awk '$1 ~ /^[a-z]+-[a-z]+-/ && $3 == "Running" {print $1, $5}'
# AGE > 1h 的可疑，需人工查

# 5. 阿里云控制台速看：Mongo / PG / Redis 的连接数 / CPU / 慢查询
```

每月做一次：
- 检查 OSS 总占用，老项目数据归档到低频/归档存储省钱
- 检查 ACR 镜像数量，删 >30 天的旧 tag（保留每个语义版本最新即可）
- 拉一次备份恢复演练（在 staging 环境从生产备份恢复一遍）

---

## 1. 手动扩容（突发流量预热）

### 1.1 应用层扩容（最常用，3 分钟生效）

何时用：得知未来 24-72 小时会有峰值（活动 / 演示 / 投放）。

```bash
helm -n $NS upgrade genflow ./deploy/helm/genflow \
  -f ./deploy/helm/genflow/values-prod.yaml \
  -f ./deploy/helm/genflow/values-burst.yaml \
  -f /path/to/values-secrets.yaml \
  --reuse-values=false
```

`values-burst.yaml` 把 backend 从 2 拉到 6（HPA 还会继续往上扩），frontend 从 2 拉到 4。

### 验证
```bash
kubectl -n $NS get deploy genflow-backend  -o wide  # READY 应该追上 DESIRED
kubectl -n $NS get hpa                              # MINPODS 列更新了
```

### 1.2 ingress-nginx 扩容（如果 SLB 出口压力大）

```bash
helm -n ingress-nginx upgrade ingress-nginx ingress-nginx/ingress-nginx \
  --reuse-values \
  --set controller.autoscaling.minReplicas=4 \
  --set controller.autoscaling.maxReplicas=12
```

### 1.3 数据库扩容（持续高并发才需要）

突发 1-3 天不用动数据库，日常档规格通常够。**真要扩**——比如发现 Mongo CPU 持续 >70%：

| 库 | 操作位置 | 影响 |
|---|---|---|
| MongoDB | 控制台 → 实例 → 变配 → 升规 | 30 秒主从切换，应用层短暂重连 |
| Postgres | 控制台 → 实例 → 变配 | 同上 |
| Redis | 控制台 → 实例 → 变配 | 同上 |

升规前**一定先开通用版变配 / 临时开启 Proxy** 减少业务断连。详见各产品的[变配文档](https://help.aliyun.com)。

### 1.4 计算池扩容（如果分析队列堆积）

何时用：Prefect UI 看到 `Late` 状态 flow run 多，Job 在排队。

```bash
# 通过控制台改 compute 节点池的最大节点数
# 或用 aliyun cli
aliyun cs ScaleClusterNodePool \
  --ClusterId <cluster-id> \
  --NodepoolId <nodepool-id> \
  --Count <new-max-node-count>
```

ACK 控制台 → 节点池 → 编辑 → 最大节点数 改到目标值，保存。Cluster Autoscaler 看到 pending pod 自动开新节点（2-5 分钟）。

### 1.5 切回日常档

```bash
helm -n $NS upgrade genflow ./deploy/helm/genflow \
  -f ./deploy/helm/genflow/values-prod.yaml \
  -f /path/to/values-secrets.yaml
```

不带 `-f values-burst.yaml`，副本数回到 baseline，HPA 慢慢缩容。

---

## 2. 发版（image 更新）

### 2.1 新 tag push 到 ACR

```bash
TAG=v0.1.1
REG=registry.cn-hangzhou.aliyuncs.com/genflow-prod

# 只 build 改动过的镜像。若改了 backend：
docker build -t $REG/backend:$TAG ./backend
docker push $REG/backend:$TAG

# 若改了 R script 或 flows：worker 镜像也要 rebuild
docker build -f docker/worker.Dockerfile -t $REG/worker:$TAG .
docker push $REG/worker:$TAG
```

### 2.2 滚动升级

```bash
helm -n $NS upgrade genflow ./deploy/helm/genflow \
  -f ./deploy/helm/genflow/values-prod.yaml \
  -f /path/to/values-secrets.yaml \
  --set global.imageTag=$TAG \
  --wait --timeout 10m
```

K8s 滚动更新：每次替换 1 个 pod，旧的 ready 才删，零停机。

### 验证
```bash
kubectl -n $NS rollout status deployment/genflow-backend
# successfully rolled out

kubectl -n $NS get pods -l app.kubernetes.io/component=backend \
  -o jsonpath='{range .items[*]}{.spec.containers[0].image}{"\n"}{end}'
# 全部应为新 tag
```

### 2.3 数据库 schema 变更

我们用 Beanie ODM，没有强制迁移。但加非空字段 / 改字段类型时：
1. 先发**只读兼容**版本（同时识别新旧字段）
2. 跑后台脚本批量改数据
3. 再发只用新字段的版本

不要在一个 release 里既改 schema 又删旧字段——会有窗口期老 pod 写老数据、新 pod 读不出来。

---

## 3. 回滚

```bash
# 看历史版本
helm -n $NS history genflow

# 回到上一版
helm -n $NS rollback genflow

# 回到指定版本号
helm -n $NS rollback genflow <revision>
```

回滚是同步的——镜像 tag、replicaCount、env 全部回到旧版本，1-2 分钟完成。

⚠️ **数据库 schema 不会回滚**。如果上一个版本写过新字段，回滚后老代码不识别。

---

## 4. 故障排查清单

### 4.1 Pod CrashLoopBackOff

```bash
kubectl -n $NS describe pod <pod>          # 看 Events 和 Last State
kubectl -n $NS logs <pod> --previous       # 看上次崩溃的日志
```

常见原因：
- **环境变量缺失** → 检查 ConfigMap / Secret 是否同步了 helm 改动
- **镜像拉不到** → 检查 ImagePullSecret，跨账号 ACR 要授权
- **依赖未起来** → 看 backend 是不是在等 Mongo / Redis，可能它们规格不够慢启动

### 4.2 K8s Job 不创建（flow run 卡在 Pending）

```bash
# 看 prefect-worker 在不在 poll
kubectl -n $NS logs -l app.kubernetes.io/component=prefect-worker --tail 50

# 看 work pool 状态
kubectl -n $NS exec deploy/genflow-prefect-server -- sh -c \
  "PREFECT_API_URL=http://localhost:4200/api prefect work-pool inspect genflow-k8s"

# 看 ServiceAccount 权限是否对（Worker 创建 Job 需要 batch/jobs 权限）
kubectl -n $NS auth can-i create jobs --as=system:serviceaccount:$NS:genflow-prefect-worker
# 应返回 yes
```

### 4.3 Job pod 创建但立刻退出

```bash
# 看最新的 Job pod（即使已 Completed）
LATEST=$(kubectl -n $NS get pods --no-headers --sort-by=.metadata.creationTimestamp | tail -1 | awk '{print $1}')
kubectl -n $NS logs $LATEST

# 看 Job pod 的 env / volumeMounts 对不对
kubectl -n $NS get pod $LATEST -o yaml | grep -A 20 "env:\|volumeMounts:"
```

历史踩过的坑：
- `pyproject.toml` 在 /app 触发 Prefect 自动重建 venv → 已在 docker/worker.Dockerfile 修复
- Job 没有 MONGO_URI / REDIS_URL → 通过 `job_variables.env` 注入（[flows/deploy.py](../../backend/flows/deploy.py)）
- Job 没挂 PVC → [flows/init_pool.py](../../backend/flows/init_pool.py) patch base job template

### 4.4 上传失败（413 / 大文件）

ingress-nginx 默认 1MB body 限制。检查 ingress 注解：
```bash
kubectl -n $NS get ingress genflow -o jsonpath='{.metadata.annotations}'
```

应包含：
```
nginx.ingress.kubernetes.io/proxy-body-size: "5g"
```

### 4.5 WebSocket 不来日志

```bash
# Redis 有人订阅吗？
kubectl -n $NS exec deploy/genflow-redis -- redis-cli pubsub channels '*'
# 应该有 progress:<project_id> 和 logs:<project_id>:* 之类

# backend 日志里有 WS 连接吗？
kubectl -n $NS logs deploy/genflow-backend --tail 200 | grep -i ws

# Job pod 在 publish 吗？
kubectl -n $NS exec deploy/genflow-redis -- redis-cli MONITOR | head -20
# 应看到 PUBLISH 命令
```

### 4.6 OSS 上传 403

- 浏览器 console 看具体错误（CORS / 签名）
- OSS 控制台检查 CORS 规则
- 检查 RAM 子用户权限范围是否限定了 bucket

---

## 5. 镜像 / 仓库 清理

ACR 个人版限制 300 个 image。每月清一次：

```bash
# 列出仓库下所有 tag（用 aliyun CLI）
aliyun cr GET /repositories/<namespace>/<repo>/tags --version 2018-12-01

# 删除超过 30 天的 tag（保留 latest 和最新 3 个版本）
aliyun cr DELETE /repositories/<namespace>/<repo>/tags/<old-tag> --version 2018-12-01
```

ACK 节点本地镜像通过 kubelet GC 自动清，节点磁盘水位 >85% 触发。

---

## 6. 备份与恢复

### 6.1 数据库备份

阿里云控制台已自动每日备份（保留 7 天）。**每月**做一次：
- 把最新备份**复制**到 OSS（防止地域故障）
- staging 环境用最新备份恢复一次（验证可恢复性）

### 6.2 OSS 数据备份

OSS 标准存储多副本不需要额外备份。但**跨地域容灾**建议开「跨区域复制」：
- 控制台 → bucket → 数据复制 → 跨区域复制
- 目标 region 选与主 region 不同的（如 cn-shanghai）

### 6.3 配置备份

`values-secrets.yaml` 必须存在密码管理器 + 加密备份到 OSS（与生产 bucket 分开）。

Helm chart 本身在 git 里，不算备份对象。

---

## 7. 灾难恢复（DR）演练

每季度一次，在 staging 跑：

1. 删 staging 整个 helm release：`helm uninstall genflow`
2. 删 PVC（模拟存储丢失）
3. 从生产 OSS 备份恢复 Mongo / PG 数据到 staging
4. 跑 [01-go-live.md](./01-go-live.md) 完整流程
5. 端到端冒烟测试
6. 记录耗时（目标：<4 小时）

把这次演练学到的东西更新到本 SOP。

---

## 8. 升级 K8s 版本

ACK 控制台 → 集群升级。**先在 staging 做**。

升级前：
- [ ] 看 ACK 升级说明里的 breaking changes
- [ ] 备份 etcd（控制台一键操作）
- [ ] 把所有 Deployment 副本数 `>= 2`（避免单 pod 在节点 drain 时整段下线）
- [ ] 业务低峰期操作

升级中：
- ACK 滚动升级节点，每次 drain 一个，PodDisruptionBudget 自动生效
- 全程业务无感（如果你的 chart 配了 PDB 和多副本——我们有）

升级后：
- [ ] `kubectl get pods -A` 检查无异常
- [ ] 跑一遍冒烟测试
- [ ] 更新本 SOP 里的版本号
