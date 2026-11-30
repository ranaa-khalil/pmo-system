"""risks.release_id becomes a validated FK (SET NULL) + index

The data-model review P2: release_id was an unvalidated bare integer — no
FK, no index (approval_requests.release_id has one). A risk could point at
a non-existent or cross-project release. The models now declare
ForeignKey('releases.id', ondelete='SET NULL') + index=True; the routers
validate ownership (422 when the release belongs to another project).

What this revision does (idempotent — every step checks before altering):

  1. NULL out orphaned release references: values pointing at deleted or
     never-existing releases stay unresolvable forever — the new SET NULL
     semantics say a deleted release drops the link, so an unresolvable id
     drops too. (Dialect-agnostic; a no-op when there are no orphans.)
  2. Postgres: add the FK risks.release_id → releases.id ON DELETE SET NULL
     (drop the old constraint first if one exists with the wrong ondelete).
     SQLite cannot ALTER a table to add an FK — test databases build it
     from the models; the revision adds only the index there.
  3. Index ix_risks_release_id (both dialects, guarded).

Revision ID: f1a3c5e7b9d2
Revises: e5f9a1b3c7d4
Create Date: 2026-11-29
"""
from sqlalchemy import inspect, text

from alembic import op

# revision identifiers, used by Alembic.
revision = "f1a3c5e7b9d2"
down_revision = "e5f9a1b3c7d4"
branch_labels = None
depends_on = None

INDEX_NAME = "ix_risks_release_id"


def _release_fk(conn) -> dict | None:
    for fk in inspect(conn).get_foreign_keys("risks"):
        if fk.get("constrained_columns") == ["release_id"] and fk.get("referred_table") == "releases":
            return fk
    return None


def upgrade() -> None:
    conn = op.get_bind()

    # 1. Orphaned references → NULL (matches the SET NULL semantics)
    if inspect(conn).has_table("risks") and inspect(conn).has_table("releases"):
        conn.execute(text(
            "UPDATE risks SET release_id = NULL "
            "WHERE release_id IS NOT NULL AND NOT EXISTS ("
            "SELECT 1 FROM releases WHERE releases.id = risks.release_id)"
        ))

    # 2. FK (Postgres only — SQLite builds it from the models)
    if conn.dialect.name == "postgresql":
        fk = _release_fk(conn)
        if not (fk and (fk.get("options") or {}).get("ondelete", "").upper() == "SET NULL"):
            old_name = (fk or {}).get("name") or "risks_release_id_fkey"
            conn.execute(text(f'ALTER TABLE risks DROP CONSTRAINT IF EXISTS "{old_name}"'))
            conn.execute(text(
                "ALTER TABLE risks ADD CONSTRAINT risks_release_id_fkey "
                "FOREIGN KEY (release_id) REFERENCES releases(id) ON DELETE SET NULL"
            ))

    # 3. Index (both dialects, guarded)
    if INDEX_NAME not in {i["name"] for i in inspect(conn).get_indexes("risks")}:
        op.create_index(INDEX_NAME, "risks", ["release_id"])


def downgrade() -> None:
    conn = op.get_bind()
    if INDEX_NAME in {i["name"] for i in inspect(conn).get_indexes("risks")}:
        op.drop_index(INDEX_NAME, table_name="risks")
    if conn.dialect.name == "postgresql":
        fk = _release_fk(conn)
        if fk:
            old_name = fk.get("name") or "risks_release_id_fkey"
            conn.execute(text(f'ALTER TABLE risks DROP CONSTRAINT IF EXISTS "{old_name}"'))
