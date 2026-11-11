#!/usr/bin/env bash
set -euo pipefail

if [[ -z "${DISPLAY:-}" ]]; then
  exec xvfb-run -a -s '-screen 0 1920x1080x24 -nolisten tcp' bash "$0" "$@"
fi

# Keep the window manager alive for native window enumeration, and retain its
# diagnostics instead of silently racing startup with Chromium.
display_log="${ZELOS_TEST_TEMP:?ZELOS_TEST_TEMP is required}/window-manager.log"
openbox >"$display_log" 2>&1 &
display_pid=$!
finish_display() {
  display_status=$?
  if ((display_status != 0)); then
    cat "$display_log" >&2
    xprop -root _NET_SUPPORTING_WM_CHECK _NET_CLIENT_LIST >&2 2>/dev/null || true
  fi
  kill "$display_pid" 2>/dev/null || true
  wait "$display_pid" 2>/dev/null || true
  return "$display_status"
}
trap finish_display EXIT
display_ready=false
for ((attempt=0; attempt<100; attempt++)); do
  if ! kill -0 "$display_pid" 2>/dev/null; then
    cat "$display_log" >&2
    echo 'Window manager exited before graphics tests' >&2
    exit 1
  fi
  if [[ "$(xprop -root _NET_SUPPORTING_WM_CHECK 2>/dev/null)" == *'window id # '* ]]; then
    display_ready=true
    break
  fi
  sleep 0.05
done
if [[ "$display_ready" != true ]]; then
  cat "$display_log" >&2
  echo 'Window manager readiness timed out after 5 seconds' >&2
  exit 1
fi
"$@"
