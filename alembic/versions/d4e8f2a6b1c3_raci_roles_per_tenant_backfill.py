"""RACI roles become a PER-TENANT registry + backfill every existing tenant

The data-model review P0: roles rows are tenant-scoped but `name` was
GLOBALLY unique, so the first tenant owned the registry for everyone —
tenant #2+ saw an empty registry (list_roles is tenant-scoped) and
creating a standard role name passed the tenant-scoped duplicate check
then hit the global unique → unhandled IntegrityError → 500.

What this revision does (idempotent — every step checks before altering):

  1. Drop the global unique on roles.name (discovered by inspector — the
     baseline created it unnamed, so Postgres auto-named it roles_name_key).
  2. Add the composite unique (tenant_id, name) named uq_roles_tenant_name.
     Existing data always satisfies it: the global unique made duplicate
     names impossible anywhere, so per-tenant duplicates cannot exist yet.
  3. Backfill the 12 standard RACI roles (app/seed.py's list) for EVERY
     existing tenant that lacks them — idempotent via NOT EXISTS, safe to
     re-run. A tenant with a full registry gets nothing.

SQLite cannot ALTER a table to drop a constraint — the (tiny) roles table
is rebuilt there with the composite unique baked in. On Postgres the FK
naming is dialect-native. Downgrade drops the composite and restores the
global unique ONLY when no duplicate names exist across tenants (it
usually cannot be restored once tenant #2 has its own registry).

Revision ID: d4e8f2a6b1c3
Revises: c9d4e8f2a6b1
Create Date: 2026-11-29
"""
from sqlalchemy import inspect, text

from alembic import op

# revision identifiers, used by Alembic.
revision = "d4e8f2a6b1c3"
down_revision = "c9d4e8f2a6b1"
branch_labels = None
depends_on = None

COMPOSITE_NAME = "uq_roles_tenant_name"

# The 12 standard RACI roles (app/seed.py RACI_ROLES — mirrored here so the
# migration stays self-contained even if the seed list grows later).
RACI_ROLES = [
    ("Product Owner", "Owns the product vision, priorities, and backlog. Accountable for requirements, entry type, and UAT sign-off."),
    ("Product Manager", "Plans delivery, documents requirements, prepares release notes. Accountable for UAT gate and PIV."),
    ("Business Lead", "Runs UAT execution with business users. Responsible for validating business value."),
    ("UX Designer", "Conceptualizes UX, creates mockups/prototypes. Accountable for UX sign-off gate."),
    ("Tech Lead", "Owns technical architecture, code quality, version numbering. Accountable for In Progress gate."),
    ("Engineering Team", "Implements features, writes unit tests, peer code review. Responsible for development phase."),
    ("QA Lead", "Owns test strategy and quality gates. Accountable for SIT sign-off gate."),
    ("QA Engineer", "Writes and executes test cases (SIT, regression). Reports defects."),
    ("DevOps Lead", "Owns CI/CD, infrastructure, deployment. Accountable for deployment and rollback."),
    ("DevOps Engineer", "Maintains build pipelines, monitors systems, executes deployments."),
    ("CX Engineer", "Monitors support tickets post-release. Accountable for post-implementation support."),
    ("PMO", "Validates business value and approves post-implementation verification."),
]


def _unique_constraints(conn, table: str) -> list[dict]:
    try:
        return inspect(conn).get_unique_constraints(table)
    except Exception:
        return []


def _name_only_unique_names(conn) -> list[str]:
    """Constraints (or unique indexes) covering ONLY roles.name."""
    names = [
        u["name"] for u in _unique_constraints(conn, "roles")
        if u.get("name") and u.get("column_names") == ["name"]
    ]
    for idx in inspect(conn).get_indexes("roles"):
        if idx.get("unique") and idx.get("column_names") == ["name"] and idx.get("name"):
            names.append(idx["name"])
    return names


def _composite_exists(conn) -> bool:
    return any(
        u.get("column_names") == ["tenant_id", "name"]
        for u in _unique_constraints(conn, "roles")
    )


def _backfill_roles(conn) -> None:
    """The 12 standard roles for EVERY tenant missing them (idempotent)."""
    tenant_ids = [row[0] for row in conn.execute(text("SELECT id FROM tenants")).fetchall()]
    for tenant_id in tenant_ids:
        for name, description in RACI_ROLES:
            # Distinct placeholders per usage — psycopg deduces one type per
            # placeholder, and the SELECT-list vs WHERE usages differ
            # (text vs varchar), which would fail the live apply.
            conn.execute(
                text(
                    "INSERT INTO roles (tenant_id, name, description) "
                    "SELECT :ins_tenant_id, :ins_name, :ins_description WHERE NOT EXISTS ("
                    "SELECT 1 FROM roles WHERE tenant_id = :chk_tenant_id AND name = :chk_name)"
                ),
                {"ins_tenant_id": tenant_id, "ins_name": name, "ins_description": description,
                 "chk_tenant_id": tenant_id, "chk_name": name},
            )


def upgrade() -> None:
    conn = op.get_bind()
    dialect = conn.dialect.name

    if dialect == "postgresql":
        # 1. Drop the global unique (discovered — the baseline left it unnamed)
        for constraint in _name_only_unique_names(conn):
            conn.execute(text(f'ALTER TABLE roles DROP CONSTRAINT IF EXISTS "{constraint}"'))
        # 2. Composite unique (tenant_id, name)
        if not _composite_exists(conn):
            conn.execute(text(f"ALTER TABLE roles ADD CONSTRAINT {COMPOSITE_NAME} UNIQUE (tenant_id, name)"))
    else:
        # SQLite: rebuild the tiny roles table without the global unique and
        # with the composite baked in (idempotent — same end schema either way;
        # existing data always satisfies the composite since the global unique
        # made duplicate names impossible anywhere).
        op.execute("CREATE TABLE roles_registry_new ("
                   "id INTEGER NOT NULL, "
                   "tenant_id INTEGER, "
                   "name VARCHAR(100) NOT NULL, "
                   "description TEXT, "
                   f"CONSTRAINT {COMPOSITE_NAME} UNIQUE (tenant_id, name), "
                   "PRIMARY KEY (id)"
                   ")")
        op.execute("INSERT INTO roles_registry_new (id, tenant_id, name, description) "
                   "SELECT id, tenant_id, name, description FROM roles")
        op.execute("DROP TABLE roles")
        op.execute("ALTER TABLE roles_registry_new RENAME TO roles")
        op.create_index(op.f("ix_roles_id"), "roles", ["id"], unique=False)
        op.create_index(op.f("ix_roles_tenant_id"), "roles", ["tenant_id"], unique=False)

    # 3. Backfill every existing tenant that lacks the standard registry
    _backfill_roles(conn)


def downgrade() -> None:
    conn = op.get_bind()
    if conn.dialect.name != "postgresql":
        # SQLite rebuilds the table; the composite is baked in and the
        # backfilled per-tenant registries would violate the global unique.
        return
    for u in _unique_constraints(conn, "roles"):
        if u.get("name") == COMPOSITE_NAME:
            conn.execute(text(f'ALTER TABLE roles DROP CONSTRAINT IF EXISTS "{COMPOSITE_NAME}"'))
            break
    dupes = conn.execute(text(
        "SELECT count(*) FROM (SELECT name FROM roles "
        "WHERE name IS NOT NULL GROUP BY name HAVING count(*) > 1)"
    )).scalar()
    if dupes == 0:
        # Only restorable while no tenant has its own registry copy
        conn.execute(text("ALTER TABLE roles ADD CONSTRAINT roles_name_key UNIQUE (name)"))
