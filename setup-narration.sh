#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
./run.sh --prepare

python_path=".bookshelf-venv/bin/python"
if command -v uv >/dev/null 2>&1; then
  pip_command=(uv pip install --python "$python_path")
else
  pip_command=("$python_path" -m pip install)
fi

if ! "$python_path" -c 'import torch' >/dev/null 2>&1; then
  "${pip_command[@]}" torch
fi
"${pip_command[@]}" -r requirements-narration.txt
"${pip_command[@]}" --no-deps kokoro==0.9.4

"$python_path" - <<'PY'
import os
from pathlib import Path
from huggingface_hub import hf_hub_download

target = Path(os.environ.get("READER_KOKORO_MODEL", "models/kokoro")).expanduser()
for filename in ("config.json", "kokoro-v1_0.pth", "voices/am_michael.pt"):
    if not (target / filename).is_file():
        hf_hub_download("hexgrad/Kokoro-82M", filename=filename, local_dir=target)
print(f"Local Kokoro narration is set up in {target}.")
PY
