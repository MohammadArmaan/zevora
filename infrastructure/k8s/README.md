# Kubernetes (optional)

Production runs on Render today. These manifests show the same backend deployed on Kubernetes,
and the app is built for it: stateless pods, Redis-backed Socket.IO fan-out, liveness/readiness
probes, graceful SIGTERM handling, and migrations as a separate Job.

```
base/
  api-deployment.yaml     API pods: probes, preStop drain, non-root, read-only rootfs
  api-service.yaml        ClusterIP service
  api-hpa.yaml            CPU autoscaling with slow scale-down (protects WebSocket clients)
  api-pdb.yaml            keeps ≥1 API pod during node drains
  worker-deployment.yaml  BullMQ workers (same image, different command)
  migrate-job.yaml        `prisma migrate deploy` from the migrator image
  ingress.yaml            ingress-nginx with WebSocket-friendly timeouts
overlays/local/           kind / minikube / Docker Desktop
```

## Run locally with kind

```bash
brew install kind
kind create cluster --name zevora
kubectl apply -f https://raw.githubusercontent.com/kubernetes/ingress-nginx/main/deploy/static/provider/kind/deploy.yaml

# Build and load images
docker build -f infrastructure/docker/api.Dockerfile -t zevora-api:dev .
docker build -f infrastructure/docker/api.Dockerfile --target migrator -t zevora-migrate:dev .
kind load docker-image zevora-api:dev zevora-migrate:dev --name zevora

# Secrets (point at Neon/Upstash, or at Postgres/Redis you run in the cluster)
kubectl create namespace zevora
kubectl -n zevora create secret generic zevora-api-secrets \
  --from-literal=DATABASE_URL=... --from-literal=DIRECT_DATABASE_URL=... --from-literal=REDIS_URL=... \
  --from-env-file=<(node apps/api/scripts/generate-keys.mjs | sed -E 's/^([A-Z_]+)="(.*)"$/\1=\2/')

kubectl apply -k infrastructure/k8s/overlays/local
kubectl -n zevora get pods
```

Requires Kubernetes ≥ 1.30 (the `preStop.sleep` hook). The HPA needs metrics-server.
