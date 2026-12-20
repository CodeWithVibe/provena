#!/usr/bin/env bash
# Start Provena locally: databases (Docker), backend API (port 18080), web app (port 15173).
# Python comes from PROVENA_PYTHON in .env (defaults to `python`). Stop with Ctrl+C.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
[ -f .env ] || (cd app/backend && python -m provena.cli init-env)
PY="$(grep -E '^PROVENA_PYTHON=' .env | cut -d= -f2- || true)"; PY="${PY:-python}"
export PYTHONNOUSERSITE=1

docker compose up -d --wait
cd app/backend
"$PY" -c "from provena import db
with db.connect() as c:
    ok = c.execute(\"select to_regclass('account') is not null as ok\").fetchone()['ok']
raise SystemExit(0 if ok else 1)" || "$PY" -m provena.cli init-db
"$PY" -m provena.cli index   # embeds only passages without a vector; the first run takes a while

"$PY" -m uvicorn provena.main:app --host 127.0.0.1 --port 18080 &
API=$!
trap 'kill $API 2>/dev/null' EXIT
cd ../frontend
[ -d node_modules ] || npm install --no-audit --no-fund
echo "Open http://127.0.0.1:15173"
npm run dev
