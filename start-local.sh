#!/bin/bash
# Runs the PMO system on this computer with a local SQLite database.
# Usage: bash start-local.sh      Stop: Ctrl+C
# Other port: PORT=8001 bash start-local.sh
set -e
cd "$(dirname "$0")"
PORT="${PORT:-8000}"

PY=""
for c in python3.12 python3.13 python3.11 python3; do
  if command -v "$c" >/dev/null 2>&1 && "$c" -c 'import sys; sys.exit(not ((3,11) <= sys.version_info[:2] <= (3,13)))' 2>/dev/null; then
    PY="$c"; break
  fi
done
if [ -z "$PY" ] && [ ! -x venv/bin/python ]; then
  echo "Python 3.11, 3.12 or 3.13 is needed. Install 3.12 from https://www.python.org/downloads/ and run this again."
  exit 1
fi

[ -x venv/bin/python ] || "$PY" -m venv venv
if [ ! -f venv/.ready ] || [ requirements.txt -nt venv/.ready ]; then
  echo "Installing packages (first run only)..."
  venv/bin/python -m pip install -q -r requirements.txt
  touch venv/.ready
fi

# Private local keys, created once and reused so saved data stays readable.
if [ ! -f .env.local ]; then
  ( umask 077
    venv/bin/python -c 'import secrets; from cryptography.fernet import Fernet
print("export PMO_SECRET_KEY=" + secrets.token_hex(32))
print("export INFRA_ENCRYPTION_KEY=" + Fernet.generate_key().decode())' > .env.local )
fi
. ./.env.local
export PMO_ENV=development
export PMO_DATABASE_URL="sqlite:///./pmo_system.db"
export PMO_APP_URL="http://localhost:$PORT"

echo "Open http://localhost:$PORT when you see 'Application startup complete'. Press Ctrl+C to stop."
exec venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port "$PORT"
