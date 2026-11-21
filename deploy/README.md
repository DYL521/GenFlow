# GenFlow Kubernetes Deployment

Helm chart that deploys the full GenFlow stack (Prefect server + worker, FastAPI backend, Next.js frontend, MongoDB, Redis, Postgres) on Kubernetes.

> **运维手册见 [sop/](./sop/README.md)** — 首次上线、扩容、排障、备份都在那里。

## Layout

```
deploy/
├── scripts/k8s-local.sh         # local cluster: build images, generate secrets, helm deploy
├── sop/                         # operations SOP (go-live, scaling, CI/CD)
└── helm/genflow/
    ├── Chart.yaml
    ├── values.yaml                  # defaults — do not edit
    ├── values-local.yaml            # OrbStack / Docker Desktop / kind / minikube
    ├── values-test.yaml             # Aliyun ACK test environment
    ├── values-prod.yaml             # Aliyun ACK production
    ├── values-burst.yaml            # optional: burst node pool for heavy Jobs
    ├── values-secrets.example.yaml  # template for the untracked secrets file
    └── templates/
        ├── secrets.yaml             # fails the render if jwtSecret is missing / weak
        ├── configmap.yaml
        ├── prefect-{postgres,server,worker}.yaml
        ├── backend.yaml  frontend.yaml  mongo.yaml  redis.yaml
        ├── analysis-pvc.yaml        # shared /data/analysis in local-storage mode
        ├── gateway.yaml             # optional nginx entrypoint (no ingress controller needed)
        ├── ingress.yaml
        ├── pdb.yaml
        └── work-pool-init-job.yaml  # post-install hook: creates pool + registers deployments
```

Secrets never live in tracked files. Every install needs a values file with
`secrets.jwtSecret` / `secrets.uploadSignatureKey` (>= 32 random chars) and
`prefectPostgres.password`; name it `values-secrets*.yaml` or `*-secrets.yaml`
and git ignores it.

## Architecture

```
                      ┌── prefect-server (1 pod) ──┐
                      │   prefect-postgres          │
                      └─────────────▲───────────────┘
                                    │ poll for runs
                      ┌── prefect-worker (1 pod) ──┐
                      │   small, always-on          │
                      └─────────────▲───────────────┘
                                    │ creates K8s Jobs
                  ┌────── ephemeral Jobs (0..N) ───────┐
                  │  step-standard  4C / 16G            │
                  │  step-heavy     8C / 64G            │
                  │  (terminate after run)              │
                  └─────────────────────────────────────┘

backend (FastAPI) ←→ MongoDB / Redis / Prefect API / OSS
frontend (Next.js) ─── served via Ingress
```

## Local — OrbStack / Docker Desktop / kind / minikube

Prereqs: a local cluster, `kubectl`, `helm` ≥ 3.12, Docker. No ingress
controller is needed — `values-local.yaml` enables a small nginx gateway
exposed as a LoadBalancer on port 8090.

```bash
# first run: also build the R base image (slow, once)
BUILD_R_BASE=1 deploy/scripts/k8s-local.sh up

deploy/scripts/k8s-local.sh up          # rebuild images (tag local-<git sha>) + helm upgrade --install
deploy/scripts/k8s-local.sh status      # pods / services / PVCs / analysis Jobs
deploy/scripts/k8s-local.sh logs backend    # or frontend | prefect-worker | prefect-server | gateway | jobs
deploy/scripts/k8s-local.sh url
deploy/scripts/k8s-local.sh down        # uninstall, keep data PVCs
deploy/scripts/k8s-local.sh down --purge    # also delete the namespace and all data
```

What `up` does:

1. Builds `genflow-{backend,frontend,worker}:local-<sha>` from the working tree
   (kind / minikube: also loads them into the cluster).
2. Generates `deploy/helm/genflow/values-secrets.local.yaml` once (git-ignored,
   mode 600) with random JWT / upload / Postgres secrets, and reuses it after.
3. `helm upgrade --install genflow deploy/helm/genflow -n genflow
   -f values-local.yaml -f values-secrets.local.yaml --set global.imageTag=<tag> --wait`.

Safety: the script always passes an explicit `--kube-context` (default
`orbstack`, override with `KUBE_CONTEXT=docker-desktop`, `kind-genflow`, …) and
refuses any context whose API server is not a local address unless
`ALLOW_REMOTE_CONTEXT=1`.

Each pipeline run is a Prefect-created K8s Job in the release namespace using
the worker image; it mounts the shared analysis PVC. Resources come from
`jobTiers.standard` (local default 2 CPU / 8Gi).

Manual equivalent:

```bash
docker build -f docker/r-base.Dockerfile -t genflow-r-base:4.5.2 .
docker build -f docker/worker.Dockerfile -t genflow-worker:dev .
docker build -t genflow-backend:dev  ./backend
docker build -t genflow-frontend:dev ./frontend
cp deploy/helm/genflow/values-secrets.example.yaml deploy/helm/genflow/values-secrets.local.yaml   # fill in
helm upgrade --install genflow ./deploy/helm/genflow --kube-context <ctx> -n genflow --create-namespace \
  -f ./deploy/helm/genflow/values-local.yaml -f ./deploy/helm/genflow/values-secrets.local.yaml \
  --set global.imageTag=dev
```

## Staging — Aliyun ACK

Prereqs:
- ACK cluster (any version supported by Prefect 3 — 1.24+)
- ACR namespace with images pushed:
  - `registry.cn-hangzhou.aliyuncs.com/genflow-staging/{worker,backend,frontend}:<tag>`
- OSS bucket `genflow-staging` + RAM user with read/write on that bucket
- `cert-manager` + `ingress-nginx` installed in the cluster
- A namespace, e.g. `genflow-staging`
- ImagePullSecret for ACR in that namespace:
  ```bash
  kubectl -n genflow-staging create secret docker-registry acr-pull-secret \
    --docker-server=registry.cn-hangzhou.aliyuncs.com \
    --docker-username=<your-acr-user> \
    --docker-password=<your-acr-password>
  ```

Replace the `REPLACE_VIA_secrets_management` placeholders in `values-test.yaml` with real values. **Don't commit real secrets** — use one of:
- `--set` on the command line (one-off)
- A separate untracked `values-secrets.test.yaml` (git-ignored; `helm install -f` both)
- External Secrets Operator pointing at Aliyun KMS

Deploy:

```bash
helm upgrade --install genflow ./deploy/helm/genflow \
  -n genflow-staging --create-namespace \
  -f ./deploy/helm/genflow/values-test.yaml \
  -f ./values-secrets.test.yaml            # gitignored
```

DNS: point `staging.genflow.example.com` at the LoadBalancer IP of `ingress-nginx`.

## Production — Aliyun ACK

Same as staging with `values-prod.yaml`. Additional pre-flight:

1. **Managed services**: switch MongoDB to Aliyun ApsaraDB for MongoDB. Set `mongo.external: true` and the URI as a secret. Same for Redis if you need persistence.
2. **Heavy node pool**: provision a node pool labeled `workload=memory-optimized` for heavy Jobs. Tolerations may be needed if you taint it.
3. **Cluster autoscaler**: enable on the heavy node pool, min=0 max=N. This is the "scale to zero" mechanism.
4. **OSS**: use the `-internal.aliyuncs.com` endpoint when the cluster and bucket are in the same region (zero egress fee).
5. **Backups**: schedule mongodump + Prefect Postgres backups to OSS.
6. **Observability**:
   - Logs: SLS (Aliyun Log Service) for cluster logs
   - Metrics: Prometheus + Grafana via `kube-prometheus-stack`
   - Prefect UI: behind the same Ingress, separate path (e.g. `/prefect`) and auth proxy

## Migration phases (status)

| Phase | Status |
|-------|--------|
| P1 — Fix process-pool deployment | ✅ done (docker compose) |
| P2 — Storage abstraction (Local + OSS backends) | ✅ done (flows/storage.py) |
| P3 — Helm chart for K8s | ✅ done (this directory) |
| P4 — Deploy to Aliyun ACK staging | requires Aliyun cluster |
| P5 — Production hardening (autoscaling, monitoring, backups) | requires P4 done |

## Notes on storage backend selection

`STORAGE_BACKEND` env var on backend + worker + Jobs:
- `local` → `LocalStorage` (writes to `/data/analysis`, served from PVC)
- `oss` → `OSSStorage` (downloads project prefix into `/tmp/work` before step, uploads outputs after)
- `auto` (default) → `oss` if `OSS_ACCESS_KEY_ID` is set, else `local`

For Docker Desktop K8s without real OSS, set `storage.backend: local` (already done in `values-local.yaml`). The shared `analysis-data` PVC is mounted RWO on a single node; multi-node clusters need a RWX storage class (NAS on ACK).

## Verifying the chart locally without applying

```bash
helm template genflow ./deploy/helm/genflow -f ./deploy/helm/genflow/values-local.yaml | less
```

This expands all templates without contacting the cluster — useful for debugging.
