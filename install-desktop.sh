#!/usr/bin/env bash
set -euo pipefail

project_path="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
applications_path="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
icons_path="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor"
desktop_id="$("$project_path/desktop/launch.sh" --desktop-id)"
mkdir -p -- "$applications_path"
for size in 48 128 192 512; do
  icon_path="$icons_path/${size}x${size}/apps"
  mkdir -p -- "$icon_path"
  install -m 644 -- "$project_path/web/public/app-icons/bookshelf-$size.png" "$icon_path/local-bookshelf.png"
done

python3 - "$project_path" "$applications_path" "$desktop_id" <<'PY'
import sys
from pathlib import Path

project, applications = map(Path, sys.argv[1:3])
desktop_id = sys.argv[3]


def desktop_value(value):
    return str(value).replace("\\", "\\\\").replace("\n", "\\n").replace("\r", "\\r").replace("\t", "\\t")


def exec_argument(path):
    argument = "".join("\\" + char if char in '\\`"$' else "%%" if char == "%" else char
                       for char in str(path))
    return desktop_value(f'"{argument}"')


desktop_file = applications / f"{desktop_id}.desktop"
entry = (
    "[Desktop Entry]\n"
    "Type=Application\n"
    "Name=Local Bookshelf\n"
    "Comment=Read and manage your PDF and EPUB books\n"
    f"Exec={exec_argument(project / 'desktop' / 'launch.sh')}\n"
    "Icon=local-bookshelf\n"
    "Terminal=false\n"
    "Categories=Office;Viewer;\n"
    f"StartupWMClass={desktop_id}\n"
)
desktop_file.write_text(entry, encoding="utf-8")
# Preserve the old shortcut for anyone who already pinned it.
legacy = applications / "local-bookshelf.desktop"
if legacy.is_file() and str(project / "desktop" / "launch.sh") in legacy.read_text(encoding="utf-8"):
    legacy.write_text(entry + "NoDisplay=true\n", encoding="utf-8")
print(f"Installed Local Bookshelf at {desktop_file}")
PY

if command -v desktop-file-validate >/dev/null; then
  desktop-file-validate "$applications_path/$desktop_id.desktop"
fi
if command -v gtk-update-icon-cache >/dev/null; then
  gtk-update-icon-cache --ignore-theme-index "$icons_path"
fi
