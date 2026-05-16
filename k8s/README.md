# GenFlow Kubernetes Deployment

## Apply order

```bash
# 1. Namespace
kubectl apply -f k8s/00-namespace.yaml

# 2. Secrets — EDIT VALUES FIRST
kubectl apply -f k8s/01-secrets.yaml -n genflow

# 3. ConfigMap
kubectl apply -f k8s/02-configmap.yaml -n genflow

# 4. Infrastructure
kubectl apply -f k8s/infra/ -n genflow

# 5. Backend API + Worker
kubectl apply -f k8s/backend/ -n genflow

# 6. Frontend
kubectl apply -f k8s/frontend/ -n genflow

# 7. Ingress + HPA
kubectl apply -f k8s/ingress/ -n genflow
```

## Before applying

### Secrets
```bash
echo -n 'your-jwt-secret' | base64
echo -n 'your-oss-key-id' | base64
echo -n 'your-oss-key-secret' | base64
# Replace values in k8s/01-secrets.yaml
```

### Images
Build and push to your registry:
```bash
docker build -t your-registry/genflow-backend:latest ./backend
docker build -t your-registry/genflow-frontend:latest ./frontend
docker push your-registry/genflow-backend:latest
docker push your-registry/genflow-frontend:latest
```
Update `image:` fields in `k8s/backend/deployment.yaml`, `k8s/backend/worker.yaml`, `k8s/frontend/deployment.yaml`.

### Ingress
- Change `host: genflow.example.com` in `k8s/ingress/nginx-ingress.yaml`
- Install nginx-ingress-controller if not present:
  ```bash
  helm upgrade --install ingress-nginx ingress-nginx \
    --repo https://kubernetes.github.io/ingress-nginx \
    --namespace ingress-nginx --create-namespace
  ```

## Scaling workers

Worker pods run one R analysis job each (concurrency=1). Scale by queue depth:
```bash
kubectl scale deployment worker --replicas=5 -n genflow
```
Or let HPA handle it automatically based on CPU.
