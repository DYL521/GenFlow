# SOP — 阿里云 ACK 首次上线

适用：把 GenFlow 部署到一个全新的阿里云 ACK 集群（staging 或 production）。
每一步都要按顺序执行，不要跳。每一节末尾的「验证」必须通过才进入下一节。

> 紧急情况想回滚 → 跳到 [§10 回滚](#10-回滚预案)

---

## 0. 准备清单（动手前 24 小时内确认）

人 / 账号：
- [ ] 阿里云主账号或具备 `AdministratorAccess` 的 RAM 子账号
- [ ] 域名 + 在阿里云 / Cloudflare 已配 DNS 解析权限
- [ ] 本机已安装：`kubectl >= 1.28`、`helm >= 3.12`、`docker`、`aliyun` CLI（可选）

资源：
- [ ] 计划好命名空间：`genflow-staging` / `genflow-prod`
- [ ] 计划好镜像 tag：`v0.1.0`（用语义化版本，不用 `latest`）
- [ ] 预估月度预算（参考 [deploy/README.md](../README.md) 容量章节）

文档同步：
- [ ] 看一眼 [values-test.yaml](../helm/genflow/values-test.yaml) / [values-prod.yaml](../helm/genflow/values-prod.yaml)，了解需要填的占位符

---

## 1. 创建 ACK 集群

阿里云控制台 → 容器服务 ACK → 创建集群。

| 配置项 | 推荐值 |
|---|---|
| 集群类型 | ACK Pro（带 SLA） |
| K8s 版本 | 最新次新版（避免 `.0` 小版本） |
| 网络插件 | Terway（VPC 路由） |
| 计费方式 | 按量付费（先体验，稳定后转包年获取 60% 折扣） |
| 地域 | 与 OSS 同 region（cn-hangzhou 推荐） |
| Pod CIDR | 10.244.0.0/16 |
| Service CIDR | 10.96.0.0/16 |

**节点池配置**（最少 2 个池）：

| 节点池 | 实例规格 | 数量 | 用途 |
|---|---|---|---|
| `control-plane`（默认）| ecs.g7.xlarge (4C/16G) | 2-3 固定 | 控制面 + 业务服务常驻 |
| `compute`（新建）| ecs.r7.4xlarge (16C/128G) | 0-50 弹性 | Prefect Job 跑分析 |

**`compute` 节点池开 Cluster Autoscaler**：
- 最小节点数：0
- 最大节点数：10（先小，验证后改大）
- 缩容延迟：10 分钟
- 给节点池打标签 `workload=compute`

### 验证
```bash
aliyun cs DescribeClusters | grep <你的集群名>
# 状态应为 running
```

下载 kubeconfig 到 `~/.kube/config`（控制台「集群信息 → 连接信息」复制）：

```bash
kubectl config use-context <ack-cluster-name>
kubectl get nodes      # 应看到 2-3 个 control-plane 节点
kubectl get nodes -L workload   # compute 池如果是 min=0 暂时为空，正常
```

---

## 2. 创建并配置 ACR（容器镜像仓库）

阿里云控制台 → 容器镜像服务 ACR → 创建实例（个人版起步即可，¥0/月）。

新建命名空间：`genflow-<env>`（如 `genflow-prod`）。

新建三个仓库（公开/私有自选，私有更稳）：
- `genflow-<env>/r-base`
- `genflow-<env>/worker`
- `genflow-<env>/backend`
- `genflow-<env>/frontend`

本机登录：
```bash
docker login registry.cn-hangzhou.aliyuncs.com \
  -u <your-acr-username> \
  --password-stdin <<< "$ACR_PASSWORD"
```

### 验证
```bash
docker pull registry.cn-hangzhou.aliyuncs.com/aliyun/registry-helloworld:latest
# 拉得下来说明登录成功（任意公共测试镜像）
```

---

## 3. 创建 OSS bucket（数据存储）

阿里云控制台 → 对象存储 OSS → 创建 Bucket：

| 配置 | 值 |
|---|---|
| Bucket 名 | `genflow-<env>`（全网唯一） |
| 区域 | 与 ACK 同 region |
| 存储类型 | 标准存储 |
| 读写权限 | 私有 |
| 服务端加密 | OSS 完全托管 |
| 版本控制 | 开启（防误删） |

创建一个 RAM 子用户专用于 OSS 访问：
- 用户名：`genflow-<env>-oss`
- 权限策略：只授权 `AliyunOSSFullAccess` 限定到该 bucket（自定义 policy）
- 创建 AccessKey，**立刻复制保存**（控制台只展示一次）

CORS 配置（让前端预签名 PUT 不被浏览器拦）：
```
来源：https://<你的域名>
方法：GET, PUT, POST, HEAD
允许 Headers：*
暴露 Headers：ETag, x-oss-request-id
```

### 验证
```bash
ossutil ls oss://genflow-<env>/ -i <access-key> -k <secret> -e oss-cn-hangzhou.aliyuncs.com
# 应返回空列表（不报权限错）
```

---

## 4. 创建托管数据库

按本环境的并发预期选规格，参考 [deploy/README.md](../README.md) 容量章节。

### 4.1 ApsaraDB MongoDB
控制台 → 云数据库 MongoDB → 副本集实例：

| 配置 | 日常档 | 生产档 |
|---|---|---|
| 规格 | 通用型 2C/4G | 通用型 16C/64G |
| 存储 | SSD 50G | SSD 500G |
| 引擎版本 | 7.0 |
| 网络 | VPC（**与 ACK 同 VPC**）|
| 备份 | 每日，保留 7 天 |

设置 root 密码 → 创建专用账号 `genflow` → 授权数据库 `genflow`（读写）。

记录连接串：`mongodb://genflow:<pw>@<endpoint>:3717/genflow?authSource=admin`

### 4.2 RDS Postgres（给 Prefect Server）
控制台 → 云数据库 RDS PG：

| 配置 | 值 |
|---|---|
| 规格 | 通用型 2C/4G（生产 4C/16G） |
| 版本 | 15 |
| 存储 | SSD 50G |
| 网络 | VPC（同 ACK） |

创建账号 `prefect` + 数据库 `prefect`，授权读写。

### 4.3 Tair / 云数据库 Redis
控制台 → 云数据库 Redis：

| 配置 | 值 |
|---|---|
| 规格 | 标准版 1G（生产 4G 集群版） |
| 版本 | 7.0 |
| 网络 | VPC（同 ACK） |

设置实例密码，记录连接串。

### 验证
ACK 节点能 telnet 到三个数据库的端口：

```bash
kubectl run nettest --rm -it --image=busybox --restart=Never -- sh -c "
nc -zv <mongo-endpoint> 3717 && \
nc -zv <pg-endpoint> 5432 && \
nc -zv <redis-endpoint> 6379"
```

---

## 5. 安装集群级 addon

在管控节点池上装 ingress + cert-manager + autoscaler：

### 5.1 ingress-nginx

```bash
helm repo add ingress-nginx https://kubernetes.github.io/ingress-nginx
helm repo update

helm install ingress-nginx ingress-nginx/ingress-nginx \
  -n ingress-nginx --create-namespace \
  --set controller.replicaCount=2 \
  --set controller.autoscaling.enabled=true \
  --set controller.autoscaling.minReplicas=2 \
  --set controller.autoscaling.maxReplicas=8 \
  --set controller.service.type=LoadBalancer \
  --set controller.service.annotations."service\.beta\.kubernetes\.io/alibaba-cloud-loadbalancer-spec"=slb.s2.small
```

控制台拿到 SLB 公网 IP，把 `<域名>` 和 `*.<域名>` 解析到这个 IP。

### 5.2 cert-manager（自动签 Let's Encrypt 证书）

```bash
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.15.3/cert-manager.yaml

# 等 cert-manager pod ready 后创建 ClusterIssuer
cat <<EOF | kubectl apply -f -
apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata:
  name: letsencrypt-prod
spec:
  acme:
    server: https://acme-v02.api.letsencrypt.org/directory
    email: <你的邮箱>
    privateKeySecretRef: { name: letsencrypt-prod-key }
    solvers:
      - http01: { ingress: { class: nginx } }
EOF
```

### 5.3 cluster-autoscaler
阿里云 ACK 内置，控制台「节点池 → 自动伸缩」开启即可。

### 验证
```bash
kubectl get pods -n ingress-nginx              # 全部 Running
kubectl get pods -n cert-manager               # 全部 Running
kubectl get svc -n ingress-nginx ingress-nginx-controller -o jsonpath='{.status.loadBalancer.ingress[0].ip}'
# 应输出公网 IP
```

---

## 6. Push 镜像到 ACR

本机：

```bash
TAG=v0.1.0
REG=registry.cn-hangzhou.aliyuncs.com/genflow-prod

# Build
docker build -f docker/r-base.Dockerfile -t $REG/r-base:4.5.2 .
docker build -f docker/worker.Dockerfile -t $REG/worker:$TAG .
docker build -t $REG/backend:$TAG ./backend
docker build -t $REG/frontend:$TAG ./frontend

# Push
docker push $REG/r-base:4.5.2
docker push $REG/worker:$TAG
docker push $REG/backend:$TAG
docker push $REG/frontend:$TAG
```

> 第一次 push r-base 大约 5GB，按你本机上行带宽估时间。

---

## 7. 创建 namespace + ImagePullSecret + Secrets

```bash
NS=genflow-prod
kubectl create namespace $NS

# ACR pull secret
kubectl -n $NS create secret docker-registry acr-pull-secret \
  --docker-server=registry.cn-hangzhou.aliyuncs.com \
  --docker-username=<acr-user> \
  --docker-password='<acr-pw>'

# 业务密钥（不要提交到 git，单独管理）
cat > /tmp/values-secrets.yaml <<EOF
mongo:
  uri: "mongodb://genflow:<pw>@<mongo-endpoint>:3717/genflow?authSource=admin"
prefectPostgres:
  password: "<pg-password>"
redis:
  uri: "redis://:<pw>@<redis-endpoint>:6379/0"
oss:
  accessKeyId: "<ram-ak-id>"
  accessKeySecret: "<ram-ak-secret>"
secrets:
  jwtSecret: "$(openssl rand -hex 32)"
  uploadSignatureKey: "$(openssl rand -hex 32)"
EOF
chmod 600 /tmp/values-secrets.yaml
```

⚠️ `/tmp/values-secrets.yaml` 含明文密码。部署完立刻：
- 用密码管理器（1Password / Bitwarden）存一份
- `shred -u /tmp/values-secrets.yaml` 删本机副本

---

## 8. 首次 helm install

```bash
helm install genflow ./deploy/helm/genflow \
  -n $NS \
  -f ./deploy/helm/genflow/values-prod.yaml \
  -f /tmp/values-secrets.yaml \
  --set global.imageTag=$TAG \
  --wait --timeout 10m
```

`--wait` 等所有 pod ready 才返回；`--timeout 10m` 防 stuck。

### 验证
```bash
# 全部 1/1 Running
kubectl -n $NS get pods

# work-pool-init Job 跑过
kubectl -n $NS get events --sort-by=.lastTimestamp | grep work-pool-init | tail -5

# Prefect deployment 注册了
kubectl -n $NS exec deploy/genflow-prefect-server -- sh -c "PREFECT_API_URL=http://localhost:4200/api prefect deployment ls"

# 健康检查
INGRESS_IP=$(kubectl -n ingress-nginx get svc ingress-nginx-controller -o jsonpath='{.status.loadBalancer.ingress[0].ip}')
curl -sS -H "Host: <你的域名>" http://$INGRESS_IP/health
# 应返回 {"status":"ok"}
```

---

## 9. 端到端冒烟测试

1. 浏览器开 `https://<你的域名>`（cert-manager 几分钟内会自动签好证书；如果还在签，先用 http）
2. 注册新账号 → 登录
3. 新建项目 → 上传一个**小**测试数据集（2-3 个样本）
4. 点开始分析
5. 观察：
   - `kubectl get pods -w` 看 Job pod 起来
   - 进度页面的实时日志能滚出来
   - 跑完后报告页打得开

如果失败，直接看 [02-scaling-and-maintenance.md](./02-scaling-and-maintenance.md) 的 §故障排查。

---

## 10. 回滚预案

**helm rollback**（应用层问题）：
```bash
helm -n $NS history genflow                    # 看版本号
helm -n $NS rollback genflow <revision-1>      # 回到上一个版本
```

**`kubectl delete`**（紧急情况，整套删了重来）：
```bash
helm -n $NS uninstall genflow                  # 删应用，PVC 不动
kubectl -n $NS delete pvc -l app.kubernetes.io/instance=genflow   # 含数据，确认再做
```

**数据库回滚**：阿里云控制台 → 数据库实例 → 备份恢复 → 选时间点恢复到新实例 → 改连接串重 helm upgrade。

---

## 上线后第一周必看

- [ ] 装 SLS 接所有 pod 日志：阿里云控制台 → 容器服务 → 日志中心 → 启用
- [ ] 装 Prometheus + Grafana：`helm install kube-prometheus-stack ...`
- [ ] 给 Mongo / PG / Redis 都开自动备份 + 跨可用区
- [ ] 给 SLB 加 CDN（如果有静态资源访问）
- [ ] 配 Aliyun 监控告警：节点 CPU/内存 >80%、Pod 重启 >3 次、SLB 5xx 异常
- [ ] **删 `/tmp/values-secrets.yaml`**
