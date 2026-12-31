#!/usr/bin/env bash
# Start the local bookshelf on loopback.
set -euo pipefail
cd "$(dirname "$0")"

PORT="${READER_PORT:-8791}"
BASE_PYTHON="${READER_PYTHON:-$(command -v python3.12 || command -v python3)}"
BOOKSHELF_PYTHON=".bookshelf-venv/bin/python"

# Keep access to any optional Qwen3-TTS packages already installed for this Python.
if [ ! -x "$BOOKSHELF_PYTHON" ]; then
  if command -v uv >/dev/null 2>&1; then
    uv venv --python "$BASE_PYTHON" --system-site-packages .bookshelf-venv
  else
    "$BASE_PYTHON" -m venv --system-site-packages .bookshelf-venv
  fi
fi
if [ ! -f .bookshelf-venv/requirements-ready ] || [ requirements.txt -nt .bookshelf-venv/requirements-ready ]; then
  if command -v uv >/dev/null 2>&1; then
    uv pip install --python "$BOOKSHELF_PYTHON" -r requirements.txt
  else
    "$BOOKSHELF_PYTHON" -m pip install -r requirements.txt
  fi
  touch .bookshelf-venv/requirements-ready
fi

(
  cd web
  if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
    npm ci
  fi
  if [ ! -f dist/index.html ] || [ -n "$(find src public index.html vite.config.ts package-lock.json -newer dist/index.html -print -quit)" ]; then
    npm run build
  fi
)

if [ "${1:-}" = "--prepare" ]; then
  exit 0
fi

# One-time local Kokoro narration setup, so read-aloud works without a manual step.
if [ "${READER_SKIP_NARRATION:-0}" != "1" ] && ! "$BOOKSHELF_PYTHON" - <<'PY'
import os, sys
from importlib.util import find_spec
from pathlib import Path
target = Path(os.environ.get("READER_KOKORO_MODEL", "models/kokoro")).expanduser()
ready = (target / "config.json").is_file() and (target / "kokoro-v1_0.pth").is_file() \
    and (target / "voices" / "am_michael.pt").is_file() \
    and all(find_spec(name) for name in ("kokoro", "misaki", "soundfile", "torch", "en_core_web_sm"))
sys.exit(0 if ready else 1)
PY
then
  echo "[bookshelf] Setting up the local Kokoro narration voice (first run only)…"
  ./setup-narration.sh
fi

exec "$BOOKSHELF_PYTHON" server.py --port "$PORT"
