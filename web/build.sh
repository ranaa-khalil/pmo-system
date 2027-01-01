#!/usr/bin/env bash
# Build the design frontend to web/out (committed: Render runs Python only and serves these files).
set -euo pipefail
cd "$(dirname "$0")"
npm ci --no-audit --no-fund
npx next build
