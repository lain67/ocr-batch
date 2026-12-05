#!/usr/bin/env bash
# Run ON THE LAPTOP (needs internet, once): sets up everything the app needs.
set -e
cd "$(dirname "$0")"
echo "== system runtime =="
sudo apt install -y libwebkit2gtk-4.1-0 python3-venv python3-pip
echo "== ML venv (laptop-venv, used automatically by run.sh) =="
python3 -m venv laptop-venv
./laptop-venv/bin/pip install --upgrade pip
# default wheels are CUDA builds — GPU is used automatically once enabled;
# on a GPU-less machine they run on CPU just fine
./laptop-venv/bin/pip install torch torchvision transformers pillow accelerate
echo "== verify =="
./laptop-venv/bin/python -c "import torch, transformers, PIL; print('torch', torch.__version__, '| cuda:', torch.cuda.is_available())"
echo
echo "Done. Launch the app with:  ./run.sh"
echo "GPU off? Settings → Device: CPU (works with zero GPU)."
