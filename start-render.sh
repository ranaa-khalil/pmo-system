#!/usr/bin/env bash
# Prepare the database, then start the app (one worker: startup seeds the data).
set -euo pipefail
: "${PMO_DATABASE_URL:?Set PMO_DATABASE_URL to the Neon connection string}"

state=$(python -c '
from sqlalchemy import inspect
from app.database import engine
print("existing" if inspect(engine).has_table("alembic_version") else "new")' | tail -n 1)

if [ "$state" = "new" ]; then
  if [ "${PMO_ENV:-}" = "production" ]; then
    : "${PMO_SEED_PASSWORD:?Set PMO_SEED_PASSWORD}" "${PMO_SEED_CLIENT_PASSWORD:?Set PMO_SEED_CLIENT_PASSWORD}"
  fi
  python -m app.migrate
  alembic stamp head
else
  alembic upgrade head
fi
exec uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}"
