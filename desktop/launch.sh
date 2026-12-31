#!/usr/bin/env bash
set -euo pipefail

project_path="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
state_path="${XDG_STATE_HOME:-$HOME/.local/state}/local-bookshelf"
profile_path="${XDG_DATA_HOME:-$HOME/.local/share}/local-bookshelf/browser"
log_path="$state_path/server.log"
port="${READER_PORT:-8791}"

show_error() {
  printf '%s\n' "$1" >&2
  if command -v zenity >/dev/null && [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
    zenity --error --title="Local Bookshelf" --text="$1" 2>/dev/null || true
  fi
  exit 1
}

[[ "$port" =~ ^[1-9][0-9]{0,4}$ ]] && (( port <= 65535 )) ||
  show_error "Set READER_PORT to a port between 1 and 65535."
book_url="http://127.0.0.1:$port/"
app_id="$(printf '%s' "$project_path" | sha256sum | cut -d ' ' -f 1)"

browser=""
for candidate in google-chrome google-chrome-stable chromium chromium-browser; do
  if command -v "$candidate" >/dev/null; then
    browser="$(command -v "$candidate")"
    break
  fi
done
browser_name=chrome
if [[ "${browser##*/}" == chromium* ]]; then
  browser_name=chromium
fi
# Chrome's Linux desktop identity includes the app URL path and browser profile name.
desktop_id="$browser_name-127.0.0.1__bookshelf-Default"
if [[ "${1:-}" == --desktop-id ]]; then
  printf '%s\n' "$desktop_id"
  exit 0
fi
[[ -n "$browser" ]] || show_error "Install Chrome or Chromium to open the bookshelf in a desktop window."
mkdir -p -- "$state_path" "$profile_path"

server_ready() {
  local response
  response="$(curl --noproxy '*' --silent --fail --max-time 1 "${book_url}api/desktop-ready")" &&
    [[ "$response" == "$app_id" ]]
}

# A second launch can reuse the same server while keeping the reading window separate from browser tabs.
exec 9>"$state_path/launch-$port.lock"
flock 9
if ! server_ready; then
  READER_PORT="$port" nohup "$project_path/run.sh" 9>&- </dev/null >>"$log_path" 2>&1 &
  server_pid=$!
  for ((attempt = 0; attempt < 240; attempt++)); do
    if server_ready; then
      break
    fi
    if ! kill -0 "$server_pid" 2>/dev/null; then
      show_error "The bookshelf server could not start on port $port. Details are in $log_path"
    fi
    sleep 0.25
  done
  server_ready || show_error "The bookshelf server is still starting. Details are in $log_path"
fi
flock -u 9
exec 9>&-

export CHROME_DESKTOP="$desktop_id.desktop"
exec "$browser" --user-data-dir="$profile_path" --no-first-run --no-default-browser-check \
  --class="$desktop_id" --app="${book_url}bookshelf"
