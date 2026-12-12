#!/usr/bin/env bash
# Deploy GenFlow to a local single-node Kubernetes cluster
# (OrbStack, Docker Desktop, kind, minikube) with the Helm chart.
#
#   deploy/scripts/k8s-local.sh up            build images + deploy (default)
#   deploy/scripts/k8s-local.sh build         build images only
#   deploy/scripts/k8s-local.sh deploy        helm upgrade --install with existing images
#   deploy/scripts/k8s-local.sh status        pods / services / recent flow Jobs
#   deploy/scripts/k8s-local.sh logs <comp>   backend | frontend | prefect-worker | prefect-server | gateway | jobs
#   deploy/scripts/k8s-local.sh url           print the web URL
#   deploy/scripts/k8s-local.sh down          helm uninstall (keeps data PVCs)
#   deploy/scripts/k8s-local.sh down --purge  also delete the namespace and ALL its data
#
# Environment:
#   KUBE_CONTEXT   kube context to use (default: orbstack). The script never uses
#                  the "current" context implicitly and refuses cloud contexts
#                  (EKS/GKE/AKS ARNs) unless ALLOW_REMOTE_CONTEXT=1.
#   NAMESPACE      default genflow          RELEASE   default genflow
#   IMAGE_TAG      default local-<git sha>[-dirty-<timestamp>]
#   R_BASE_IMAGE   default genflow-r-base:4.5.2 (built if missing when BUILD_R_BASE=1)
#   EXTRA_VALUES   extra "-f file" / "--set k=v" args appended to helm
#
# Secrets are generated once into deploy/helm/genflow/values-secrets.local.yaml
# (git-ignored, mode 600) and reused on every deploy.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CHART="$ROOT/deploy/helm/genflow"
VALUES_LOCAL="$CHART/values-local.yaml"
VALUES_SECRETS="$CHART/values-secrets.local.yaml"

KUBE_CONTEXT="${KUBE_CONTEXT:-orbstack}"
NAMESPACE="${NAMESPACE:-genflow}"
RELEASE="${RELEASE:-genflow}"
R_BASE_IMAGE="${R_BASE_IMAGE:-genflow-r-base:4.5.2}"

log()  { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33mwarn:\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31merror:\033[0m %s\n' "$*" >&2; exit 1; }

kc()   { kubectl --context "$KUBE_CONTEXT" -n "$NAMESPACE" "$@"; }

default_tag() {
  local sha
  sha="$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo nogit)"
  if [ -n "$(git -C "$ROOT" status --porcelain 2>/dev/null)" ]; then
    echo "local-${sha}-dirty-$(date +%Y%m%d%H%M%S)"
  else
    echo "local-${sha}"
  fi
}

check_tools() {
  for t in docker kubectl helm; do
    command -v "$t" >/dev/null || die "$t is required"
  done
}

check_context() {
  kubectl config get-contexts -o name | grep -qx "$KUBE_CONTEXT" \
    || die "kube context '$KUBE_CONTEXT' not found (set KUBE_CONTEXT; available: $(kubectl config get-contexts -o name | tr '\n' ' '))"
  # Decide by the API server address the context points at (context names can
  # be anything), before making any call to the cluster.
  local cluster server
  cluster="$(kubectl config view -o jsonpath="{.contexts[?(@.name==\"$KUBE_CONTEXT\")].context.cluster}")"
  server="$(kubectl config view -o jsonpath="{.clusters[?(@.name==\"$cluster\")].cluster.server}")"
  case "$server" in
    https://127.0.0.1:*|https://localhost:*|'https://[::1]':*|https://kubernetes.docker.internal:*|https://*.orb.local:*|https://192.168.*|https://10.*|https://172.*) ;;
    *)
      [ "${ALLOW_REMOTE_CONTEXT:-0}" = 1 ] \
        || die "context '$KUBE_CONTEXT' points at $server, which is not a local cluster (set ALLOW_REMOTE_CONTEXT=1 to override)" ;;
  esac
  kubectl --context "$KUBE_CONTEXT" get nodes >/dev/null || die "cannot reach cluster '$KUBE_CONTEXT'"
}

# Images built by the local Docker daemon are visible to OrbStack / Docker
# Desktop clusters directly; kind and minikube need an explicit load.
load_image() {
  local image="$1"
  case "$KUBE_CONTEXT" in
    kind-*)   kind load docker-image "$image" --name "${KUBE_CONTEXT#kind-}" ;;
    minikube) minikube image load "$image" ;;
    *) ;;
  esac
}

build_images() {
  local tag="$1"
  if ! docker image inspect "$R_BASE_IMAGE" >/dev/null 2>&1; then
    if [ "${BUILD_R_BASE:-0}" = 1 ]; then
      log "Building R base image $R_BASE_IMAGE (slow, first time only)"
      docker build -f "$ROOT/docker/r-base.Dockerfile" -t "$R_BASE_IMAGE" "$ROOT"
    else
      die "R base image $R_BASE_IMAGE not found. Build it once with BUILD_R_BASE=1, or point R_BASE_IMAGE at a prebuilt image"
    fi
  fi
  log "Building genflow-backend:$tag"
  docker build -f "$ROOT/docker/backend.Dockerfile" -t "genflow-backend:$tag" "$ROOT"
  log "Building genflow-frontend:$tag"
  docker build -f "$ROOT/docker/frontend.Dockerfile" -t "genflow-frontend:$tag" "$ROOT"
  log "Building genflow-worker:$tag"
  docker build -f "$ROOT/docker/worker.Dockerfile" --build-arg "R_BASE_IMAGE=$R_BASE_IMAGE" \
    -t "genflow-worker:$tag" "$ROOT"
  for img in backend frontend worker; do load_image "genflow-$img:$tag"; done
}

ensure_secrets() {
  [ -f "$VALUES_SECRETS" ] && return
  log "Generating $VALUES_SECRETS (git-ignored)"
  gen() { python3 -c "import secrets; print(secrets.token_urlsafe(48))"; }
  ( umask 077
    cat > "$VALUES_SECRETS" <<EOF
# Generated by deploy/scripts/k8s-local.sh — local cluster only, never commit.
# Keep this file: changing prefectPostgres.password after the first install
# locks Prefect out of its existing database volume.
secrets:
  jwtSecret: "$(gen)"
  uploadSignatureKey: "$(gen)"
prefectPostgres:
  password: "$(gen)"
EOF
  )
}

deploy() {
  local tag="$1"
  ensure_secrets
  for img in backend frontend worker; do
    docker image inspect "genflow-$img:$tag" >/dev/null 2>&1 \
      || die "image genflow-$img:$tag not found — run '$0 build' or set IMAGE_TAG"
  done
  log "helm upgrade --install $RELEASE (context=$KUBE_CONTEXT, namespace=$NAMESPACE, tag=$tag)"
  # shellcheck disable=SC2086
  helm upgrade --install "$RELEASE" "$CHART" \
    --kube-context "$KUBE_CONTEXT" --namespace "$NAMESPACE" --create-namespace \
    -f "$VALUES_LOCAL" -f "$VALUES_SECRETS" \
    --set "global.imageTag=$tag" \
    ${EXTRA_VALUES:-} \
    --wait --timeout 20m
  log "Deployed. $(print_url)"
}

print_url() {
  local svc="$RELEASE-gateway" host port
  if ! kc get svc "$svc" >/dev/null 2>&1; then
    echo "No gateway service; use the Ingress host or: kubectl --context $KUBE_CONTEXT -n $NAMESPACE port-forward svc/$RELEASE-frontend 3000"
    return
  fi
  port="$(kc get svc "$svc" -o jsonpath='{.spec.ports[0].port}')"
  host="$(kc get svc "$svc" -o jsonpath='{.status.loadBalancer.ingress[0].ip}{.status.loadBalancer.ingress[0].hostname}')"
  case "$KUBE_CONTEXT" in orbstack|docker-desktop) host="localhost" ;; esac
  if [ -z "$host" ]; then
    echo "Gateway has no external address yet; try: kubectl --context $KUBE_CONTEXT -n $NAMESPACE port-forward svc/$svc $port"
  else
    echo "Open http://$host:$port"
  fi
}

status() {
  kc get pods,svc,pvc -o wide
  echo
  kc get jobs --sort-by=.metadata.creationTimestamp 2>/dev/null | tail -n 6 || true
}

logs() {
  local comp="${1:-backend}"
  if [ "$comp" = jobs ]; then
    local pod
    pod="$(kc get pods --sort-by=.metadata.creationTimestamp -o name | grep -v -E "$RELEASE-(backend|frontend|gateway|mongo|redis|prefect)" | tail -n 1)"
    [ -n "$pod" ] || die "no flow Job pods yet"
    kc logs -f "$pod"
  else
    kc logs -f "deploy/$RELEASE-$comp"
  fi
}

down() {
  log "helm uninstall $RELEASE (context=$KUBE_CONTEXT, namespace=$NAMESPACE)"
  helm uninstall "$RELEASE" --kube-context "$KUBE_CONTEXT" --namespace "$NAMESPACE" || true
  if [ "${1:-}" = "--purge" ]; then
    read -r -p "Delete namespace '$NAMESPACE' and ALL its data (uploads, results, databases)? [y/N] " ans
    [ "$ans" = y ] || { echo "kept namespace"; return; }
    kubectl --context "$KUBE_CONTEXT" delete namespace "$NAMESPACE"
  else
    echo "Data PVCs kept in namespace '$NAMESPACE' (use 'down --purge' to delete them)."
  fi
}

main() {
  local cmd="${1:-up}"; shift || true
  check_tools
  case "$cmd" in
    build)  build_images "${IMAGE_TAG:-$(default_tag)}" ;;
    up)     check_context; local tag="${IMAGE_TAG:-$(default_tag)}"; build_images "$tag"; deploy "$tag" ;;
    deploy) check_context; deploy "${IMAGE_TAG:?set IMAGE_TAG to an already-built tag}" ;;
    status) check_context; status ;;
    logs)   check_context; logs "$@" ;;
    url)    check_context; print_url ;;
    down)   check_context; down "$@" ;;
    -h|--help|help) sed -n '2,23p' "$0" ;;
    *) die "unknown command '$cmd' (see --help)" ;;
  esac
}

main "$@"
