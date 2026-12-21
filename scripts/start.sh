#!/usr/bin/env bash
# Install deps, build UI, and start EvalHarbor.
#
# Prerequisites:
#   - Python 3.12 or 3.13
#   - uv          https://docs.astral.sh/uv/
#   - Node.js 18+ and pnpm   https://pnpm.io/
#   - Docker      only for sandbox datasets (swe-bench, terminal-bench)
#
# Usage: bash scripts/start.sh

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

uv sync --project task --frozen --all-packages
uv sync --project server --frozen --all-packages
pnpm --dir ui install --frozen-lockfile
pnpm --dir ui build

if [[ -f .env ]]; then
    set -a
    source .env
    set +a
fi
export no_proxy="127.0.0.1,localhost,${no_proxy:-}"
export NO_PROXY="$no_proxy"

# Keep A2E's PID files in a project-owned directory. A shared
# /tmp/.a2e-server may have been created by another user or a container and
# therefore be unwritable by the current process.
A2E_RUNTIME_TMPDIR="${A2E_RUNTIME_TMPDIR:-$ROOT/.a2e-data/tmp}"
mkdir -p "$A2E_RUNTIME_TMPDIR"
export TMPDIR="$A2E_RUNTIME_TMPDIR"

cd server
exec uv run --frozen --no-sync evalharbor serve
