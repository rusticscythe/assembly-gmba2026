#!/usr/bin/env bash
# Assemble the Railway deploy folder for the founders-table service:
# the handover package (repo root) + the live launcher and v1/AI Talk sources.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$ROOT/.live-bundle}"

rm -rf "$OUT"
mkdir -p "$OUT"
for item in README.md docs screenshots app; do
  cp -R "$ROOT/$item" "$OUT/$item"
done
cp "$ROOT/railway.json" "$ROOT/.nvmrc" "$OUT/"
cp "$ROOT/live-deployment/live-server.js" "$ROOT/live-deployment/package.json" "$ROOT/live-deployment/.gitignore" "$OUT/"
cp -R "$ROOT/live-deployment/founders-table" "$OUT/founders-table"
find "$OUT" \( -name '.DS_Store' -o -name '*.log' \) -delete
find "$OUT" -name '.data' -type d -prune -exec rm -rf {} + 2>/dev/null || true
echo "Deploy folder ready: $OUT"
