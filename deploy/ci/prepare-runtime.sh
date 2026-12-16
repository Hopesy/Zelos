#!/usr/bin/env bash
# Export tools onto Ubuntu 24.04 so native sandbox and Docker socket tests
# exercise the hosted runner with its real users, groups and display.
set -euo pipefail
target=$1
info=$(node deploy/ci/images.mjs)
ref="ghcr.io/hopesy/zelos-$target:$(jq -r .key <<< "$info")"
if docker pull -q "$ref"; then
  ref=$(docker image inspect -f '{{index .RepoDigests 0}}' "$ref")
else
  # New dependency inputs in PRs and first pushes can precede publication.
  ref="zelos-local:$target"
  docker build -f deploy/ci/Dockerfile --target "$target" --tag "$ref" \
    --build-arg "PNPM=$(jq -r .pnpm <<< "$info")" \
    --build-arg "ELECTRON=$(jq -r .electron <<< "$info")" .
fi
echo "Using $ref" | tee -a "$GITHUB_STEP_SUMMARY"
id=$(docker create "$ref" true)
trap 'docker rm "$id" >/dev/null' EXIT
case "$target" in
  core)
    tools="$RUNNER_TEMP/zelos-tools"
    mkdir -p "$tools"
    docker cp "$id:/usr/local/." "$tools"
    docker cp "$id:/usr/bin/rg" "$tools/bin/rg"
    docker cp -L "$id:/usr/bin/fdfind" "$tools/bin/fdfind"
    "$tools/bin/fdfind" --version
    echo "$tools/bin" >> "$GITHUB_PATH"
    export PATH="$tools/bin:$PATH"
    node --version
    test "pnpm@$(pnpm --version)" = "$(jq -r .pnpm <<< "$info")"
    ;;
  graphics)
    electron=$(realpath apps/desktop/node_modules/electron)
    test "$(node -p "require('$electron/package.json').version")" = "$(jq -r .electron <<< "$info")"
    docker cp "$id:/opt/zelos/electron" "$electron/dist"
    printf electron > "$electron/path.txt"
    sudo chown root:root "$electron/dist/chrome-sandbox"
    sudo chmod 4755 "$electron/dist/chrome-sandbox"
    # Let apt resolve the runner's existing packages and security updates.
    docker cp "$id:/opt/zelos/graphics.list" "$RUNNER_TEMP/graphics.list"
    sudo docker cp "$id:/opt/zelos/debs/." /var/cache/apt/archives/
    sudo apt-get -o Acquire::Retries=3 update -qq
    mapfile -t packages < <(tr -s '[:space:]' '\n' < "$RUNNER_TEMP/graphics.list")
    sudo apt-get -o Acquire::Retries=3 install -y --no-install-recommends "${packages[@]}"
    libreoffice --version
    ;;
  drawing)
    runtime="$PWD/skills/digitize-drawing/runtime"
    # venv uses an absolute symlink to Ubuntu’s system Python.
    mkdir -p "$RUNNER_TEMP/delivery-python"
    docker cp "$id:/opt/zelos/terminal/." - | tar -x -C "$RUNNER_TEMP/delivery-python"
    for item in .venv node_modules ready.json; do
      docker cp "$id:/opt/zelos/digitize/$item" - | tar -x -C "$runtime"
    done
    node -e 'const fs=require("node:fs"), file=process.argv[1]+"/ready.json";
      fs.writeFileSync(file,JSON.stringify({...require(file),python:process.argv[1]+"/.venv/bin/python"}))' "$runtime"
    "$runtime/.venv/bin/python" -c 'import cv2,ezdxf,pymupdf'
    "$RUNNER_TEMP/delivery-python/bin/python" -c 'import jsonschema,openpyxl,pdfplumber,pypdf'
    echo "ZELOS_TERMINAL_PYTHON=$RUNNER_TEMP/delivery-python/bin/python" >> "$GITHUB_ENV"
    ;;
esac
