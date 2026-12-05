#!/usr/bin/env bash
# higgs_project launcher — resolves everything relative to THIS file.
cd "$(dirname "$0")"
ROOT="$(cd .. && pwd)"   # …/Higgs
# if a local ML venv exists here, put it on PATH so the worker finds torch
VENV="$ROOT/dist/laptop-venv"
[ -x "$VENV/bin/python" ] && export PATH="$VENV/bin:$PATH"
export HIGGS_MODEL_DIR="${HIGGS_MODEL_DIR:-$ROOT/model}"
VLLM="$ROOT/higgs_project/.venv-vllm/bin/python"
[ -x "$VLLM" ] && export HIGGS_VLLM_PYTHON="$VLLM"
exec ./higgs_project "$@"
