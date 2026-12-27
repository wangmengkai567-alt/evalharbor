#!/usr/bin/env bash
# Use the caller's proxy settings and allow online dataset downloads.
set -euo pipefail
export HF_HUB_OFFLINE="${HF_HUB_OFFLINE:-0}"
export HF_DATASETS_OFFLINE="${HF_DATASETS_OFFLINE:-0}"
export TRANSFORMERS_OFFLINE="${TRANSFORMERS_OFFLINE:-0}"
source "$(dirname -- "${BASH_SOURCE[0]}")/tau_env.sh"
