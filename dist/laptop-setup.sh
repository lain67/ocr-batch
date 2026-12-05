#!/usr/bin/env bash
# higgs_project — laptop presentation setup check (paths auto-derived).
set -u
cd "$(dirname "$0")"
ROOT="$(cd .. && pwd)"
pass() { echo "  ✓ $1"; }
fail() { echo "  ✗ $1"; }

echo "== 1. GPU visible =="
if lspci | grep -qi nvidia; then pass "NVIDIA GPU on PCI bus"; else
  fail "no NVIDIA GPU on PCI — enable in BIOS (Discrete GPU / dGPU Mode)"; fi

echo "== 2. Driver =="
if command -v nvidia-smi >/dev/null 2>&1; then
  nvidia-smi --query-gpu=name,driver_version --format=csv,noheader
  v=$(nvidia-smi --query-gpu=driver_version --format=csv,noheader | cut -d. -f1)
  [ "$v" -ge 580 ] 2>/dev/null && pass "driver ≥ 580 (CUDA 13 OK)" || fail "driver too old for cu130 — install nvidia-driver-580+, reboot"
else fail "nvidia-smi missing — sudo ubuntu-drivers install (or apt install nvidia-driver-580)"; fi

echo "== 3. Tauri runtime =="
pkg-config --exists webkit2gtk-4.1 && pass "webkit2gtk-4.1" || fail "sudo apt install -y libwebkit2gtk-4.1-0"

echo "== 4. HF backend (python ML stack) =="
python3 -c "import torch, transformers, PIL" 2>/dev/null && pass "torch + transformers + pillow" \
  || fail "pip install --user --break-system-packages torch torchvision transformers pillow"

echo "== 5. vLLM engine (optional) =="
VENV="$ROOT/higgs_project/.venv-vllm/bin/python"
"$VENV" -c "import vllm" 2>/dev/null && pass "storage venv works here" \
  || fail "recreate venv on this machine: uv venv --python 3.12 '$ROOT/higgs_project/.venv-vllm' && uv pip install --python '$ROOT/higgs_project/.venv-vllm/bin/python' vllm==0.22.1 transformers==4.57.6 pillow pyyaml"

echo "== 6. Model =="
[ -f "$ROOT/model/model.safetensors" ] && pass "model.safetensors present" || fail "model missing at $ROOT/model"

echo
echo "Launch: ./run.sh   (Settings → Device: CPU works even with no GPU)"
