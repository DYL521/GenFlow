# Security Policy

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

If you discover a security issue in GenFlow, please report it privately via GitHub Security Advisories (Repository → **Security** → **Report a vulnerability**) or contact the maintainers directly with:

- A description of the vulnerability and its potential impact.
- Reproduction steps, affected endpoints/files, and deployment mode (Docker Compose, Kubernetes, or local dev).
- Any suggested remediation if known.

We will acknowledge receipt and coordinate a fix before public disclosure.

## Scope & Deployment Boundaries

GenFlow is experimental research software intended for controlled local or institutional deployments. It is **not** certified for clinical diagnosis or handling regulated PHI/PII without additional institutional controls.

When deploying GenFlow, enforce the following boundaries:

1. **Authenticated Result & Asset Access**
   - Project summaries, figures (`/api/projects/{id}/figures/{filename}`), HTML/PDF/ZIP reports, and step artifact downloads require a valid Bearer JWT and project ownership verification, and return `Cache-Control: private, no-store`.
   - Never expose the local storage root (`LOCAL_STORAGE_ROOT`) or an object-storage bucket directly through a public reverse proxy, CDN, or static file server.
2. **Internal Services**
   - MongoDB, Redis, and the Prefect server UI have no built-in authentication in the default Compose configuration. Keep MongoDB and Redis unmapped on the host and bind Prefect UI strictly to `127.0.0.1` (or behind an authenticated VPN/bastion).
3. **Secrets & Credentials**
   - Always generate a strong random `JWT_SECRET` (minimum 32 bytes) via environment variables or Kubernetes Secrets; never commit `.env*` files, tokens, or test credentials.
   - Helm rendering intentionally fails if `jwtSecret` is empty.
   - CI and pre-commit run `gitleaks` against both staged changes and full Git history.
4. **Account Registration & SMS**
   - For private deployments, set `ALLOW_REGISTRATION=false` and provision accounts via `backend/scripts/create_user.py`.
   - When Aliyun SMS credentials are not configured, OTP codes are logged in mock mode; disable mock SMS or restrict log access in shared environments.
5. **Storage Mode**
   - Local filesystem storage is the supported baseline for full result viewing and export. Do not rely on OSS mode for complete result/report serving until the remaining `501` endpoints are implemented.
