#!/usr/bin/env bash
# One n=1 A2E run using the benchmark's automatically selected primary grader.
# Usage: run_n1.sh <agent> <dataset> [extra args...]
set -euo pipefail
agent="${1:?agent}"
dataset="${2:?dataset}"
shift 2
script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
if [ "$agent" = "autogen-agentchat" ]; then
  export HF_HUB_OFFLINE="${HF_HUB_OFFLINE:-1}"
  export HF_DATASETS_OFFLINE="${HF_DATASETS_OFFLINE:-1}"
  export TRANSFORMERS_OFFLINE="${TRANSFORMERS_OFFLINE:-1}"
  source "$script_dir/autogen_env.sh"
else
  source "$script_dir/tau_env.sh"
fi
cd "$A2E_ROOT/task"

case "$dataset" in
  gdpval) echo "dataset gdpval was removed; use gdpval-aa (HF openai/gdpval)" >&2; exit 2 ;;
esac

extra=()
case "$dataset" in
  tau-bench|tau2|tau3|tau3bench|tau3-bench) extra+=(--domain retail) ;;
esac

# Same wall + in-process deadline for every harness on a given dataset.
case "$dataset" in
  deepsearchqa) wall=1800 ;;
  tau-bench|tau2|tau3|tau3bench|tau3-bench) wall=1200 ;;
  *) wall=720 ;;
esac
export A2E_RUN_DEADLINE=$((wall - 100))
export A2E_AGNO_DEADLINE="$A2E_RUN_DEADLINE"

exec timeout "$wall" "$AEP_PY" examples/run_experiment.py \
  --dataset "$dataset" \
  --agent "$agent" \
  --n 1 \
  --model "$A2E_MODEL" \
  --sample-seed 20260816 \
  "${extra[@]}" \
  "$@"
