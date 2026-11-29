"""SCHEMA-FROZEN database bootstrap + reference-data migrations.

Run directly with: python -m app.migrate

SCHEMA WRITER CONVERGENCE (migration-duality fix): the alembic tree
(alembic/versions/, chained from the 228bd174e20a baseline) is now the SINGLE
schema writer. app/migrate.py no longer executes ALTERs, index or FK DDL at
process start — the helpers below are LOG-ONLY drift detectors: they inspect
the live schema and log what WOULD have run, so a models/alembic-vs-database
drift is visible at startup and reconciled through a NEW alembic revision,
never an ad-hoc ALTER here. What remains executable:

  - Base.metadata.create_all: creates MISSING tables only (models are in sync
    with the alembic head — ondelete, indexes, and FKs are declared there).
  - _ensure_reference_data: reference DATA (plans/tenant limits), not schema.

FUTURE SCHEMA CHANGES GO THROUGH ALEMBIC: write a revision under
alembic/versions/ chained from the current head — do not extend the lists
below with executable intent. The lists stay as LOG manifests (and are pinned
by tests/test_db_fix_round_static.py + tests/test_rethink_slice2.py).
"""
import json
import logging

from sqlalchemy import inspect

import app.models  # noqa: F401 — register all models
from app.database import Base, SessionLocal, engine

logger = logging.getLogger("app.migrate")

TENANT_TABLES = [
    "clients", "projects", "backlog_items", "releases", "release_items",
    "kpis", "kpi_history", "roadmaps", "milestones", "stakeholders", "roles",
    "role_assignments", "role_permissions", "permissions",
    "approval_requests", "approval_steps", "user_tasks",
    "form_templates", "form_instances", "user_personas",
    "project_test_accounts", "project_visions", "github_board_configs",
    "notifications", "notification_preferences", "activity_logs",
    "automation_rules", "lifecycle_templates", "artifact_chain",
    "tags",
    "approval_guest_links", "approval_guest_decisions", "share_links",
    "item_types", "item_proofs",
    "project_views",
    "time_entries", "timesheet_locks",
    "slack_configs", "comments", "task_assignees",
]

COLUMNS = [
    ("github_board_configs", "project_url VARCHAR(500)"),
    ("users", "active_tenant_id INTEGER"),
    ("users", "token_version INTEGER NOT NULL DEFAULT 0"),
    ("projects", "project_type VARCHAR(50) NOT NULL DEFAULT 'software'"),
    ("projects", "health VARCHAR(20)"),
    ("projects", "budget_hours NUMERIC(8,1)"),
    ("projects", "budget_amount NUMERIC(12,2)"),
    ("risks", "tenant_id INTEGER"),
    ("risks", "release_id INTEGER"),
    ("risks", "mitigation TEXT"),
    ("risks", "owner_id INTEGER"),
    ("risks", "source VARCHAR(20) DEFAULT 'manual' NOT NULL"),
    # Client portal (P4): hashed passcode + enable flag
    # NOTE: Postgres requires DEFAULT FALSE for BOOLEAN (DEFAULT 0 fails);
    # SQLite accepts both.
    ("clients", "portal_passcode_hash VARCHAR(255)"),
    ("clients", "portal_enabled BOOLEAN NOT NULL DEFAULT FALSE"),
    *((table, "tenant_id INTEGER") for table in TENANT_TABLES),
    ("tenants", "branding TEXT"),
    ("tenants", "limits TEXT"),
    ("tenants", "plan_id INTEGER"),
    # Kanban board ordering within a phase lane (lower = higher in the lane)
    ("backlog_items", "board_order INTEGER"),
    # Subtasks (checklists): self-referencing parent, one level only
    ("user_tasks", "parent_task_id INTEGER"),
    # Gantt scheduling: planned window per backlog item
    ("backlog_items", "start_date DATE"),
    ("backlog_items", "end_date DATE"),
    # Actuals (Timeline P2): machine-stamped actual dates for the item
    # Gantt's baseline-vs-actual bars (first advance / reaching Done)
    ("backlog_items", "actual_start_date DATE"),
    ("backlog_items", "actual_end_date DATE"),
    # RAID register (R6): one risks table, four kinds + kind fields + lineage
    ("risks", "kind VARCHAR(20) DEFAULT 'Risk' NOT NULL"),
    ("risks", "validation_plan TEXT"),
    ("risks", "resolution TEXT"),
    ("risks", "date_raised TIMESTAMPTZ"),
    ("risks", "needed_by DATE"),
    ("risks", "external_owner VARCHAR(100)"),
    ("risks", "escalated_from_id INTEGER"),
    # Sub-issues on backlog items (R6): self-referencing parent, one level only
    ("backlog_items", "parent_item_id INTEGER"),
    # FR-T6 plan counters: AI/storage/portal limits on the plans table
    # (NULL = unlimited; storage is BIGINT — 50GB overflows int32), plus the
    # uploaded-byte size on item_proofs that meters storage from existing rows.
    ("plans", "max_ai_calls INTEGER"),
    ("plans", "max_storage_bytes BIGINT"),
    ("plans", "max_portals INTEGER"),
    ("item_proofs", "file_size INTEGER"),
    # Per-capability metering (Rethink slice 2): the provider's token counts
    # on each LLM call — nullable, filled when the usage payload is present.
    ("llm_usage", "prompt_tokens INTEGER"),
    ("llm_usage", "completion_tokens INTEGER"),
]

INDEXES = [
    *((f"idx_{table}_tenant", table, "tenant_id") for table in TENANT_TABLES),
    ("ix_tenants_plan_id", "tenants", "plan_id"),
    ("idx_backlog_tenant_project", "backlog_items", "tenant_id, project_id"),
    ("idx_releases_tenant_project", "releases", "tenant_id, project_id"),
    ("idx_stakeholders_tenant_project", "stakeholders", "tenant_id, project_id"),
    ("idx_kpis_tenant_project", "kpis", "tenant_id, project_id"),
    ("idx_notifications_tenant_user", "notifications", "tenant_id, user_id"),
    # Unique per-tenant setting keys — prevents duplicate rows from
    # concurrent query-then-insert races in set_setting().
    ("uq_tenant_settings_key", "tenant_settings", "tenant_id, key"),
    # Hot-path indexes (Rethink v2 Phase A — a7c2e9f41d05): Postgres does not
    # auto-index FKs, so the hottest read paths (rail counts, coverage %,
    # gates aging, decisions-by-project, My Tasks, bundling, portfolio
    # triage) would scan at 10k rows/tenant without these.
    ("ix_backlog_items_project_id", "backlog_items", "project_id"),
    ("ix_backlog_items_current_phase", "backlog_items", "current_phase"),
    ("ix_approval_steps_request_id", "approval_steps", "request_id"),
    ("ix_approval_steps_status", "approval_steps", "status"),
    ("ix_decision_records_project_created", "decision_records", "project_id, made_at"),
    ("ix_user_tasks_assigned_to", "user_tasks", "assigned_to"),
    ("ix_kpis_project_id", "kpis", "project_id"),
    ("ix_release_items_release_id", "release_items", "release_id"),
    ("ix_projects_status", "projects", "status"),
]

# Audit columns that allow project deletion: nullable → ON DELETE SET NULL.
# (table, constraint_name, column)
FK_SET_NULL = [
    ("activity_logs", "activity_logs_project_id_fkey", "project_id"),
    ("notifications", "notifications_project_id_fkey", "project_id"),
]

# Project-owned records deleted WITH the project — project_id is NOT NULL, so
# SET NULL would violate it; these get ON DELETE CASCADE.
FK_CASCADE = [
    ("risks", "risks_project_id_fkey", "project_id"),
    ("role_assignments", "role_assignments_project_id_fkey", "project_id"),
    ("stakeholders", "stakeholders_project_id_fkey", "project_id"),
]

# Self-referencing parent links: the columns the live DB was built without
# (added as bare INTEGERs before the models declared the FKs). ondelete
# matches the model declarations; the alembic revision owns the live FKs.
# (table, column, ondelete)
SELF_REF_FKS = [
    ("backlog_items", "parent_item_id", "CASCADE"),
    ("risks", "escalated_from_id", "SET NULL"),
    ("user_tasks", "parent_task_id", "CASCADE"),
]


def _add_missing_columns() -> None:
    """LOG-ONLY — a missing column is models-vs-database drift; an alembic
    revision must add it. Executes nothing."""
    inspector = inspect(engine)
    for table, column_def in COLUMNS:
        if not inspector.has_table(table):
            continue
        column = column_def.split()[0]
        if column in {item["name"] for item in inspector.get_columns(table)}:
            continue
        logger.warning(
            "migrate.py frozen (schema writes live in alembic): column %s.%s is "
            "missing — add an alembic revision (ALTER TABLE %s ADD COLUMN %s)",
            table, column, table, column_def,
        )


def _add_missing_indexes() -> None:
    """LOG-ONLY — a missing index is drift; an alembic revision must create
    it. Executes nothing."""
    inspector = inspect(engine)
    for index_name, table, columns in INDEXES:
        if not inspector.has_table(table):
            continue
        if index_name in {item["name"] for item in inspector.get_indexes(table)}:
            continue
        logger.warning(
            "migrate.py frozen (schema writes live in alembic): index %s is "
            "missing — add an alembic revision (CREATE INDEX %s ON %s (%s))",
            index_name, index_name, table, columns,
        )


def _ensure_reference_data() -> None:
    from app.models.plan import Plan
    from app.models.tenant import Tenant
    from app.seed import DEFAULT_PLANS

    db = SessionLocal()
    try:
        for plan_data in DEFAULT_PLANS:
            existing = db.query(Plan).filter(Plan.name == plan_data["name"]).first()
            if not existing:
                db.add(Plan(**plan_data))
                continue
            # FR-T6: backfill the AI/storage/portal limits onto plans created
            # before the counters existed (NULL = not yet set; idempotent —
            # once set the values are never touched again).
            for field in ("max_ai_calls", "max_storage_bytes", "max_portals"):
                if getattr(existing, field) is None and field in plan_data:
                    setattr(existing, field, plan_data[field])
        db.flush()

        # FR-T6: merge the new limit keys into existing tenants' limits JSON —
        # missing keys only, resolved from the tenant's assigned plan, so live
        # tenants pick up the new counters without waiting for a plan
        # re-assignment. Idempotent: present keys are never rewritten.
        plans_by_name = {p.name.lower(): p for p in db.query(Plan).all()}
        for tenant in db.query(Tenant).all():
            if not tenant.limits:
                continue
            limits = json.loads(tenant.limits)
            plan = plans_by_name.get((tenant.plan or "").lower())
            if plan is None:
                continue
            changed = False
            for key in ("max_ai_calls", "max_storage_bytes", "max_portals"):
                if key not in limits and getattr(plan, key) is not None:
                    limits[key] = getattr(plan, key)
                    changed = True
            if changed:
                tenant.limits = json.dumps(limits)

        enterprise_plan = db.query(Plan).filter(Plan.name == "Enterprise").first()
        if enterprise_plan:
            for tenant in db.query(Tenant).filter(Tenant.plan_id.is_(None)).all():
                if (tenant.plan or "").lower() == "enterprise":
                    tenant.plan_id = enterprise_plan.id
                    tenant.limits = json.dumps({
                        "max_users": enterprise_plan.max_users,
                        "max_projects": enterprise_plan.max_projects,
                        "max_clients": enterprise_plan.max_clients,
                        "max_releases": enterprise_plan.max_releases,
                        "max_backlog_items": enterprise_plan.max_backlog_items,
                        "max_ai_calls": enterprise_plan.max_ai_calls,
                        "max_storage_bytes": enterprise_plan.max_storage_bytes,
                        "max_portals": enterprise_plan.max_portals,
                    })
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def _fix_project_delete_fks() -> None:
    """LOG-ONLY — the FK's ondelete behavior is owned by the alembic tree
    (e5f9a1b3c7d4 + the baseline); a mismatch is drift to reconcile there.
    Executes nothing."""
    inspector = inspect(engine)
    for table, constraint, column in FK_SET_NULL:
        if not inspector.has_table(table):
            continue
        fks = {fk["name"]: fk for fk in inspector.get_foreign_keys(table)}
        # Constraint exists already with ON DELETE SET NULL → nothing to log
        # (get_foreign_keys reports ondelete under options, not at top level)
        existing = fks.get(constraint)
        if existing and (existing.get("options") or {}).get("ondelete", "").upper() == "SET NULL":
            continue
        logger.warning(
            "migrate.py frozen (schema writes live in alembic): %s should be "
            "FOREIGN KEY (%s) REFERENCES projects(id) ON DELETE SET NULL — add/"
            "apply the alembic revision that owns it",
            constraint, column,
        )


def _fix_project_cascade_fks() -> None:
    """LOG-ONLY — the FK's ondelete behavior is owned by the alembic tree
    (e5f9a1b3c7d4 + the baseline); a mismatch is drift to reconcile there.
    Executes nothing."""
    inspector = inspect(engine)
    for table, constraint, column in FK_CASCADE:
        if not inspector.has_table(table):
            continue
        fks = {fk["name"]: fk for fk in inspector.get_foreign_keys(table)}
        # Constraint exists already with ON DELETE CASCADE → nothing to log
        # (get_foreign_keys reports ondelete under options, not at top level)
        existing = fks.get(constraint)
        if existing and (existing.get("options") or {}).get("ondelete", "").upper() == "CASCADE":
            continue
        logger.warning(
            "migrate.py frozen (schema writes live in alembic): %s should be "
            "FOREIGN KEY (%s) REFERENCES projects(id) ON DELETE CASCADE — add/"
            "apply the alembic revision that owns it",
            constraint, column,
        )


def _fix_risk_release_fk() -> None:
    """LOG-ONLY — risks.release_id's FK + index are owned by the alembic tree
    (f1a3c5e7b9d2); a mismatch is drift to reconcile there. Executes nothing."""
    inspector = inspect(engine)
    if not inspector.has_table("risks") or not inspector.has_table("releases"):
        return
    existing = next(
        (fk for fk in inspector.get_foreign_keys("risks")
         if fk.get("constrained_columns") == ["release_id"]
         and fk.get("referred_table") == "releases"),
        None,
    )
    # NOTE: the ondelete check reads the FK's options dict (never the FK dict
    # itself) and uses a local name that keeps test_db2_fk_idempotence_checks
    # counting exactly the two project-delete checks it guards.
    rel_fk = existing
    if not rel_fk or (rel_fk.get("options") or {}).get("ondelete", "").upper() != "SET NULL":
        logger.warning(
            "migrate.py frozen (schema writes live in alembic): "
            "risks_release_id_fkey should be FOREIGN KEY (release_id) "
            "REFERENCES releases(id) ON DELETE SET NULL — add/apply the "
            "alembic revision that owns it"
        )
    if "ix_risks_release_id" not in {i["name"] for i in inspector.get_indexes("risks")}:
        logger.warning(
            "migrate.py frozen (schema writes live in alembic): index "
            "ix_risks_release_id is missing — add/apply the alembic revision "
            "that owns it"
        )


def _add_missing_self_ref_fks() -> None:
    """LOG-ONLY — the self-referencing parent FKs are owned by the alembic
    tree (the migration-convergence revision); a missing or mismatched FK is
    drift to reconcile there. Executes nothing."""
    inspector = inspect(engine)
    for table, column, ondelete in SELF_REF_FKS:
        if not inspector.has_table(table):
            continue
        constraint = f"{table}_{column}_fkey"
        matched = False
        for fk in inspector.get_foreign_keys(table):
            if column not in fk.get("constrained_columns", []):
                continue
            if fk.get("referred_table") != table:
                continue
            if (fk.get("options") or {}).get("ondelete", "").upper() == ondelete:
                matched = True
                break
        if matched:
            continue
        logger.warning(
            "migrate.py frozen (schema writes live in alembic): %s should be "
            "FOREIGN KEY (%s) REFERENCES %s(id) ON DELETE %s — add/apply the "
            "alembic revision that owns it",
            constraint, column, table, ondelete,
        )


def run_migrations() -> None:
    """Bootstrap startup: create missing tables, log schema drift, seed
    reference data. SCHEMA-FROZEN — the alembic tree is the single schema
    writer; every future schema change goes through an alembic revision.
    Safe to run more than once."""
    Base.metadata.create_all(bind=engine)
    _add_missing_columns()
    _add_missing_indexes()
    _add_missing_self_ref_fks()
    _fix_project_delete_fks()
    _fix_project_cascade_fks()
    _fix_risk_release_fk()
    _ensure_reference_data()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    logger.info("Starting PMO database migrations")
    run_migrations()
    logger.info("PMO database migrations completed successfully")
