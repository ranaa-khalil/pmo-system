# Kubernetes deployment (obelion-projects)

The GitOps manifests deploy the PMO application to the obelion-projects
cluster via Kustomize + ArgoCD, with **Vault (via the Vault Secrets
Operator) as the single source of truth for all application environment
variables**.

## Structure

```
k8s/
├── gateway-pmo.yaml      # dedicated Istio Gateway (apply once, outside Kustomize)
├── kustomize/
│   ├── base/             # Deployment, Job (migrate), Service, PVC, ServiceAccount
│   └── overlays/
│       ├── dev/          # namespace pmo-system-dev, VSO resources, VirtualService
│       └── prod/         # namespace pmo-system-prod, VSO resources, VirtualService
```

Environment-specific configuration (namespace, image tag, hostnames,
env values) lives in the overlays. Kubernetes-specific settings (image
tags, probes, resources, ingress) stay in Kustomize — all APPLICATION
environment variables come from Vault.

## Secrets — Vault via VSO

HashiCorp Vault Secrets Operator (VSO, chart 2.0.0) syncs the KV v2 paths
into the `pmo-secrets` Kubernetes Secret in each namespace:

- DEV:  `secret/pmo-system/dev`  → `pmo-system-dev/pmo-secrets`
- PROD: `secret/pmo-system/prod` → `pmo-system-prod/pmo-secrets`

Per environment (`overlays/<env>/vso.yaml`):

- ServiceAccount `pmo-system-vault` + Vault Kubernetes auth role
  `pmo-system-<env>` (read-only policy on that environment's path only —
  DEV can never read PROD secrets and vice versa)
- `VaultConnection` → internal endpoint `http://vault.vault.svc.cluster.local:8200`
- `VaultStaticSecret` with 60s refresh (`refreshAfter`), `destination`
  `pmo-secrets` (`create: true`), and `rolloutRestartTargets` on the
  Deployment — application pods automatically reload updated variables

The Deployment and the migration Job consume variables exclusively via
`envFrom.secretRef: pmo-secrets`. Do NOT create the Secret manually — VSO
owns it and refuses to adopt secrets without its owner labels.

## Schema migrations — ArgoCD PreSync hook

`base/migration-job.yaml` defines Job `pmo-migrate`, an ArgoCD PreSync
hook that runs on every sync BEFORE the new rollout:

1. PreSync wave -1: VSO resources are created (they persist after the
   sync — `HookFailed` policy) and VSO writes `pmo-secrets`.
2. PreSync wave 0: the `wait-for-vault-secrets` init container blocks
   until the Vault-managed keys exist (covers initial deployments), then
   the Job runs `app.migrate.run_migrations()` under a PostgreSQL session
   advisory lock (no concurrent migrations against the same database).
   Schema-writer rules apply: Alembic is the single schema writer —
   create-missing-tables + reference data only, never destructive.
3. Main phase: the Deployment starts with
   `PMO_SKIP_STARTUP_MIGRATION=true` (set in Vault) — pod startup runs no
   schema writes; the PreSync job is the single controlled migration path.

A failed migration blocks the rollout (PreSync hook must succeed).

## Apply / operate

ArgoCD Applications (`argocd/app-{dev,prod}.yaml`, auto-sync, prune off,
selfHeal on) manage everything from this repo. The dedicated PMO Istio
Gateway is applied once:

```bash
kubectl apply -f k8s/gateway-pmo.yaml
```

Hosts: `pmo-dev.obelion.ai` (DEV) and `pmo.obelion.ai` (PROD) via the
wildcard `*.obelion.ai` TLS certificate (`obelion-ai-tls`).

## Run database migrations manually

```bash
kubectl -n <namespace> create job --from=job/pmo-migrate pmo-migrate-manual
kubectl -n <namespace> logs job/pmo-migrate-manual
```

## Backup before production schema changes

Before applying a backward-incompatible or destructive production
migration (requires explicit operator approval), take a CNPG backup:

```bash
# pg_dump through the CNPG pod
kubectl -n postgres exec postgres-1 -- \
  pg_dump -U postgres -d pmo-system-prod > pmo-system-prod-$(date +%F).sql
# or a CNPG Backup resource per the CNPG operator docs
```
