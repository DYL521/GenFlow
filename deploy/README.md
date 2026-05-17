# GenFlow Kubernetes Deployment

Helm chart that deploys the full GenFlow stack (Prefect server + worker, FastAPI backend, Next.js frontend, MongoDB, Redis, Postgres) on Kubernetes.

> **运维手册见 [sop/](./sop/README.md)** — 首次上线、扩容、排障、备份都在那里。

## Layout

```
deploy/helm/genflow/
├── Chart.yaml
├── values.yaml              # defaults — do not edit
├── values-local.yaml        # Docker Desktop K8s
├── values-staging.yaml      # Aliyun ACK staging
├── values-prod.yaml         # Aliyun ACK production
└── templates/
    ├── _helpers.tpl
    ├── secrets.yaml
    ├── configmap.yaml
    ├── prefect-postgres.yaml
    ├── prefect-server.yaml
    ├── prefect-worker.yaml
    ├── backend.yaml
    ├── frontend.yaml
    ├── mongo.yaml
    ├── redis.yaml
    ├── analysis-pvc.yaml
    ├── ingress.yaml
    └── work-pool-init-job.yaml   # post-install hook: creates pool + registers deployments
```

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

## Local — Docker Desktop K8s

Prereqs:
- Docker Desktop with Kubernetes enabled (Settings → Kubernetes → Enable)
- `helm` ≥ 3.12
- ingress-nginx in the cluster: `helm install ingress-nginx ingress-nginx/ingress-nginx -n ingress-nginx --create-namespace`

Build and load images into the local Docker daemon (Docker Desktop K8s reads from there):

```bash
# from project root
docker build -f Dockerfile.r-base   -t genflow-r-base:4.5.2 .
docker build -f Dockerfile.worker   -t genflow-worker:latest .
docker build -t genflow-backend:latest  ./backend
docker build -t genflow-frontend:latest ./frontend
```

Deploy:

```bash
helm install genflow ./deploy/helm/genflow -f ./deploy/helm/genflow/values-local.yaml
```

Wait for everything to be Ready (`kubectl get pods -w`). The `work-pool-init` Job will register Prefect deployments after the server is healthy.

Add to `/etc/hosts`:

```
127.0.0.1  genflow.local
```

Open http://genflow.local — frontend served, API at `/api/...`, WebSocket at `/ws/...`.

Tear down:

```bash
helm uninstall genflow
kubectl delete pvc -l app.kubernetes.io/instance=genflow   # PVCs are NOT auto-deleted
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

Replace the `REPLACE_VIA_secrets_management` placeholders in `values-staging.yaml` with real values. **Don't commit real secrets** — use one of:
- `--set` on the command line (one-off)
- A separate untracked `values-staging.secrets.yaml` (and `helm install -f` both)
- External Secrets Operator pointing at Aliyun KMS

Deploy:

```bash
helm upgrade --install genflow ./deploy/helm/genflow \
  -n genflow-staging --create-namespace \
  -f ./deploy/helm/genflow/values-staging.yaml \
  -f ./values-staging.secrets.yaml         # gitignored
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
