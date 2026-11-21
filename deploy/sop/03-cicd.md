# SOP — CI/CD on GitHub Actions

工作流文件在 `.github/workflows/`，配套阿里云 ACK + ACR。本文档讲怎么把 GitHub repo 接上阿里云、平时怎么用。

## 工作流概览

| 文件 | 触发 | 干什么 | 部署到哪 |
|---|---|---|---|
| [ci.yml](../../.github/workflows/ci.yml) | PR / push 任何分支 | backend lint+test、frontend lint+build、helm lint | — |
| [deploy-test.yml](../../.github/workflows/deploy-test.yml) | push main / 手动 | build 3 个镜像 → ACR → `helm upgrade` test 命名空间 | `genflow-test` |
| [deploy-prod.yml](../../.github/workflows/deploy-prod.yml) | 推 `v*` tag / 手动 | build 镜像（打版本 tag）→ ACR → `helm upgrade` prod，**需 Environment 审批** | `genflow-prod` |
| [build-r-base.yml](../../.github/workflows/build-r-base.yml) | 仅手动 | 重 build 5GB r-base 镜像（R 依赖变了才跑） | ACR only |

## 环境层次

```
本地开发  Docker Desktop K8s   ns: genflow-test    values-local.yaml
   ↓
TEST     阿里云 ACK            ns: genflow-test    values-test.yaml
   ↓                                              （CI 自动发，push main 即生效）
PROD     阿里云 ACK            ns: genflow-prod    values-prod.yaml
                                                  （tag 推送 + Environment 审批）
```

> 同一个 ACK 集群两个 namespace。需要更强隔离时再拆集群。

---

## 一次性设置（GitHub 侧）

### 1. 创建两个 GitHub Environments

repo Settings → Environments → New environment

| 名字 | 保护规则 | 用途 |
|---|---|---|
| `test` | 无 | 自动部署，无人工干预 |
| `prod` | **Required reviewers: 1-2 人** + Wait timer 0s | 必须有人 approve 才往下走 |

### 2. 仓库级 Variables（明文，OK 暴露）

repo Settings → Secrets and variables → Actions → **Variables** tab：

| Variable | 值示例 | 用途 |
|---|---|---|
| `ACR_NAMESPACE` | `genflow` | ACR 里的命名空间 |
| `PROD_DOMAIN` | `genflow.example.com` | prod 部署摘要 link |

### 3. 仓库级 Secrets（密钥）

Settings → Secrets and variables → Actions → **Secrets** tab：

| Secret | 怎么拿 |
|---|---|
| `ACR_USERNAME` | 阿里云 ACR → 实例 → 访问凭证 → 显示用户名 |
| `ACR_PASSWORD` | 同上，固定密码（或建议设独立访问令牌） |

### 4. Environment 级 Secrets（test / prod 各一套）

Settings → Environments → `test` (or `prod`) → Environment secrets：

| Secret | 怎么生成 |
|---|---|
| `KUBECONFIG_B64` | 见下方「准备 kubeconfig」 |
| `VALUES_SECRETS_B64` | 见下方「准备 secret values」 |

---

## 准备 kubeconfig（每个环境一份）

最佳实践：**不**直接用 ACK 控制台下载的 admin kubeconfig（权限太大）。给 GHA 单独建一个受限的 ServiceAccount。

在你本机已经 `kubectl` 连上 ACK 后：

```bash
# 在目标 namespace 创建 SA + RBAC（只能管这个 ns）
NS=genflow-test     # 部署 prod 时换成 genflow-prod
SA=ci-deployer

kubectl create namespace $NS --dry-run=client -o yaml | kubectl apply -f -
kubectl -n $NS create serviceaccount $SA --dry-run=client -o yaml | kubectl apply -f -

cat <<EOF | kubectl apply -f -
apiVersion: rbac.authorization.k8s.io/v1
kind: Role
metadata: { namespace: $NS, name: $SA }
rules:
- apiGroups: ["", "apps", "batch", "networking.k8s.io", "autoscaling", "policy", "rbac.authorization.k8s.io"]
  resources: ["*"]
  verbs: ["*"]
---
apiVersion: rbac.authorization.k8s.io/v1
kind: RoleBinding
metadata: { namespace: $NS, name: $SA }
subjects:
- kind: ServiceAccount
  name: $SA
  namespace: $NS
roleRef:
  apiGroup: rbac.authorization.k8s.io
  kind: Role
  name: $SA
EOF

# 给 SA 创建 token（K8s 1.24+ 不再自动建 token secret）
kubectl -n $NS create token $SA --duration=8760h > /tmp/$SA-token   # 1 年
TOKEN=$(cat /tmp/$SA-token)

# 拿 cluster CA 和 API endpoint（从你现有 kubeconfig 拷）
CA_CRT=$(kubectl config view --raw --minify -o jsonpath='{.clusters[0].cluster.certificate-authority-data}')
SERVER=$(kubectl config view --raw --minify -o jsonpath='{.clusters[0].cluster.server}')

# 组装一个仅 SA 权限的 kubeconfig
cat > /tmp/kubeconfig-$NS <<EOF
apiVersion: v1
kind: Config
clusters:
- name: ack
  cluster:
    server: $SERVER
    certificate-authority-data: $CA_CRT
users:
- name: $SA
  user: { token: $TOKEN }
contexts:
- name: ci
  context: { cluster: ack, namespace: $NS, user: $SA }
current-context: ci
EOF

# 验证它能用
KUBECONFIG=/tmp/kubeconfig-$NS kubectl get pods -n $NS

# Base64 它，复制粘贴到 GitHub Environment secret KUBECONFIG_B64
base64 -i /tmp/kubeconfig-$NS | pbcopy

# 用完即删
shred -u /tmp/kubeconfig-$NS /tmp/$SA-token
```

⚠️ Token 一年过期，到期前手动 rotate。

---

## 准备 secret values（每个环境一份）

GHA 不能在镜像里塞数据库密码——存在 `values-secrets.yaml`，由 workflow 临时落盘。

写一份本机临时文件：

```bash
NS=genflow-test
cat > /tmp/values-secrets-$NS.yaml <<'EOF'
mongo:
  uri: "mongodb://genflow:<pw>@<mongo-endpoint>:3717/genflow?authSource=admin"
prefectPostgres:
  password: "<pg-password>"
redis:
  uri: "redis://:<redis-pw>@<redis-endpoint>:6379/0"
oss:
  accessKeyId: "<oss-ak-id>"
  accessKeySecret: "<oss-ak-secret>"
secrets:
  jwtSecret: "<openssl rand -hex 32>"
  uploadSignatureKey: "<openssl rand -hex 32>"
EOF

base64 -i /tmp/values-secrets-$NS.yaml | pbcopy
# 粘贴到 GitHub Environment secret VALUES_SECRETS_B64

shred -u /tmp/values-secrets-$NS.yaml
```

⚠️ **不要把这个文件提交到 git**，`.gitignore` 已经排除 `*-secrets.yaml`。

---

## 日常发版流程

### 关键设计：每个组件独立发版

backend / frontend / worker **三个组件可以独立发布**，互不影响。Helm chart 给每个组件单独的 `imageTag` 字段，CI 用 `--reuse-values` 保留未改组件当前 tag，只覆盖改动组件的 tag。

实际效果：
- 改一行 frontend 文案 → 只 build + 重启 frontend pod，backend / worker pod **零打扰**
- 修 backend bug → 只重启 backend，前端用户无感
- 紧急 hotfix worker R 脚本 → 只重启 worker pod，API 持续在线

### 自动发 test（push to main）

workflow `deploy-test.yml` **自动检测改动路径**：

| 改动路径 | 触发 build |
|---|---|
| `backend/` （不含 flows/models/config） | backend |
| `frontend/` | frontend |
| `docker/worker.Dockerfile` / `backend/flows/` / `backend/models/` / `backend/config.py` / `pipeline/` | worker |

```bash
# 改了 frontend 文案，正常 commit + push
git add frontend/app/login/page.tsx
git commit -m "fix: 登录页文案"
git push origin main
# → CI 跑完 → 只 build frontend → helm upgrade --reuse-values --set frontend.imageTag=git-<sha>
# → 仅 frontend pod 重启
```

手动重建全部（很少用）：去 Actions → `Deploy → Test` → Run workflow → 勾 `force_all`。

### 发 prod（按组件打 tag）

四种 tag 前缀：

| Tag | 部署什么 |
|---|---|
| `backend-vX.Y.Z` | 仅 backend |
| `frontend-vX.Y.Z` | 仅 frontend |
| `worker-vX.Y.Z` | 仅 worker |
| `release-vX.Y.Z` | 全部三个（major 版本统一发） |

```bash
# 仅发 backend
git tag backend-v0.1.2
git push origin backend-v0.1.2
# → GitHub Actions Deploy→Prod 跑起来 → 等 prod environment 审批 → 部署

# 同时发全部三个（例如重大重构后）
git tag release-v1.0.0
git push origin release-v1.0.0
```

**或者手动**：Actions → `Deploy → Prod` → Run workflow → 选 component（backend / frontend / worker / all）+ 输入 version。

> 必要时勾 `apply_burst` 在部署同时叠加 burst overlay（流量预热）。

### 关于 r-base（worker 的底层 R 镜像）

`r-base` 镜像 5GB，重 build 慢，**只在改 R 依赖时手动跑**：
- Actions → `Build r-base image` → Run，输入新 tag（如 `4.5.3`）
- 改 `docker/worker.Dockerfile` 的 `ARG R_BASE_IMAGE` 默认值 + workflows 里的 R_BASE_IMAGE
- 提 PR → merge → worker 走自动 build 用新 r-base

### 改了 R 依赖（rare）
- 改 `docker/r-base.Dockerfile`，提 PR 合到 main
- 手动跑 `Build r-base image` workflow，输入新 tag（如 `4.5.3`）
- 在 `docker/worker.Dockerfile` 改 `ARG R_BASE_IMAGE` 默认值
- 在 `.github/workflows/deploy-{test,prod}.yml` 的 build-args 改 r-base tag
- 提 PR → merge → 后续自动部署用新 r-base

---

## 本地开发的 namespace 规约

本地 Docker Desktop K8s 也用 `genflow-test` 命名空间，跟阿里云 test 同名，心智一致。

```bash
helm upgrade --install genflow ./deploy/helm/genflow \
  -n genflow-test --create-namespace \
  -f deploy/helm/genflow/values-local.yaml
```

切来切去时：

```bash
# 看自己当前在哪
kubectl config current-context
kubectl config view --minify --output 'jsonpath={..namespace}'

# 永久切到本地 test ns
kubectl config set-context --current --namespace=genflow-test
```

---

## 紧急情况：CI/CD 通道挂了怎么手动发

万一 GitHub Actions 出问题（runner 故障 / GitHub down），你可以本机模拟整个流程：

```bash
# 1. Build + push 镜像
TAG=v0.1.2-hotfix
REG=registry.cn-hangzhou.aliyuncs.com/genflow
for img in backend frontend worker; do
  if [ $img = worker ]; then
    docker build -f docker/worker.Dockerfile \
      --build-arg R_BASE_IMAGE=$REG/r-base:4.5.2 \
      -t $REG/$img:$TAG .
  else
    docker build -t $REG/$img:$TAG ./$img
  fi
  docker push $REG/$img:$TAG
done

# 2. helm upgrade
helm -n genflow-prod upgrade --install genflow ./deploy/helm/genflow \
  -f deploy/helm/genflow/values-prod.yaml \
  -f /path/to/values-secrets.yaml \
  --set global.imageTag=$TAG --wait
```

事后把变更补成 PR，让 git history 留底。

---

## 监控本流程

GHA 自带 deployment 历史：repo → Deployments 页签。Environment 视图能看：
- 每次部署的 SHA、tag、谁触发的
- 当前 active version
- 一键回滚到任意历史版本

对接 Slack/钉钉：用 `slackapi/slack-github-action` 在 deploy 步骤后加 notify step。
