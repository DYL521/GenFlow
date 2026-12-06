.PHONY: help up down logs build-r-base build-frontend build-backend check demo-data k8s-up k8s-status k8s-down

R_BASE_IMAGE ?= genflow-r-base:4.5.2

help: ## Show available GenFlow commands
	@grep -E '^[a-zA-Z0-9_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

build-r-base: ## Build the R bioinformatics base image (docker/r-base.Dockerfile)
	docker build -f docker/r-base.Dockerfile -t $(R_BASE_IMAGE) .

build-backend: ## Build backend image (docker/backend.Dockerfile)
	docker build -f docker/backend.Dockerfile -t genflow-backend:latest .

build-frontend: ## Build frontend image (docker/frontend.Dockerfile)
	docker build -f docker/frontend.Dockerfile -t genflow-frontend:latest .

up: ## Start full stack via Docker Compose
	docker compose up -d --build

down: ## Stop Docker Compose stack (keeps persistent volumes)
	docker compose down

logs: ## Tail Docker Compose logs
	docker compose logs -f

check: ## Run full local release checks (secrets, catalog, lint, tests, build, helm)
	bash scripts/release-check.sh

demo-data: ## Download & downsample GSE136103 mini demo dataset
	python3 scripts/demo/fetch_demo_data.py

k8s-up: ## Build images and deploy to local Kubernetes via Helm
	deploy/scripts/k8s-local.sh up

k8s-status: ## Inspect local Kubernetes Pods / Services / Jobs
	deploy/scripts/k8s-local.sh status

k8s-down: ## Uninstall local Kubernetes release
	deploy/scripts/k8s-local.sh down
