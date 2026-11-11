#!/usr/bin/env bash
set -euo pipefail

display_root="${ZELOS_TEST_TEMP:?ZELOS_TEST_TEMP is required}"
if [[ "${ZELOS_CI_XVFB_ACTIVE:-}" != 1 ]]; then
  # A last-client disconnect must not reset the server between readiness probes
  # and the window manager's first connection. Always own this test display.
  export ZELOS_CI_XVFB_ACTIVE=1
  exec xvfb-run -a -e "$display_root/xvfb.log" -s '-screen 0 1920x1080x24 -nolisten tcp -noreset' bash "$0" "$@"
fi

display_ready=false
for ((attempt=0; attempt<100; attempt++)); do
  if xdpyinfo -display "$DISPLAY" >/dev/null 2>&1; then
    display_ready=true
    break
  fi
  sleep 0.05
done
if [[ "$display_ready" != true ]]; then
  cat "$display_root/xvfb.log" >&2
  echo 'X display readiness timed out after 5 seconds' >&2
  exit 1
fi

# Keep the window manager alive for native window enumeration, and retain its
# diagnostics instead of silently racing startup with Chromium.
display_log="$display_root/window-manager.log"
openbox >"$display_log" 2>&1 &
display_pid=$!
finish_display() {
  display_status=$?
  if ((display_status != 0)); then
    cat "$display_log" >&2
    cat "$display_root/xvfb.log" >&2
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
