#!/usr/bin/env bash
# Add AutoGen's isolated dependencies to the task interpreter.
set -euo pipefail
source "$(dirname -- "${BASH_SOURCE[0]}")/a2e_net.sh"
python_dir="$("$AEP_PY" -c 'import sys; print(f"python{sys.version_info.major}.{sys.version_info.minor}")')"
autogen_root="$A2E_ROOT/task/agents/autogen_agentchat"
autogen_site="$autogen_root/.venv/lib/$python_dir/site-packages"
if [ ! -d "$autogen_site" ]; then
  echo "Missing $autogen_site. Run uv sync --project '$autogen_root' with $python_dir." >&2
  return 1 2>/dev/null || exit 1
fi
export PYTHONPATH="${autogen_site}:${PYTHONPATH}"
