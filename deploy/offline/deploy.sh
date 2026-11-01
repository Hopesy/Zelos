#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
runtime=$PWD
cd -- "$runtime/.."
root=$PWD
action=${1:-up}
case "$action" in init|load|up|down|status|logs|verify|verify-files|check|export-ca|migrate-storage) ;; *) echo 'Usage: bash runtime/deploy.sh [init|load|up|down|status|logs|verify|verify-files|check|export-ca|migrate-storage]' >&2; exit 2;; esac
[[ $# -le 1 ]] || { echo 'Expected one action.' >&2; exit 2; }

verify_files() {
  echo 'Checking package SHA256...'
  sha256sum --check --strict "$runtime/SHA256SUMS"
}
read_images() {
  # Generated values contain only image refs, IDs and architecture; never source .env.
  while IFS='=' read -r key value; do
    case "$key" in ZELOS_OFFLINE_APP_IMAGE|ZELOS_OFFLINE_APP_ID|ZELOS_OFFLINE_POSTGRES_IMAGE|ZELOS_OFFLINE_POSTGRES_ID|ZELOS_OFFLINE_CADDY_IMAGE|ZELOS_OFFLINE_CADDY_ID|ZELOS_OFFLINE_ARCH)
      [[ "$value" =~ ^[a-zA-Z0-9:._/-]+$ ]] || { echo 'Invalid image metadata.' >&2; exit 1; }
      export "$key=$value";;
    *) echo 'Invalid image metadata key.' >&2; exit 1;; esac
  done < "$runtime/.images.env"
  local os arch
  os=$(docker info --format '{{.OSType}}')
  arch=$(docker info --format '{{.Architecture}}')
  case "$arch" in x86_64) arch=amd64;; aarch64) arch=arm64;; esac
  [[ "$os/$arch" == "linux/$ZELOS_OFFLINE_ARCH" ]] || { echo "Package requires linux/$ZELOS_OFFLINE_ARCH; Docker is $os/$arch." >&2; exit 1; }
}
images_present() {
  [[ "$(docker image inspect --format '{{.Id}}' "$ZELOS_OFFLINE_APP_IMAGE" 2>/dev/null)" == "$ZELOS_OFFLINE_APP_ID" ]] &&
  [[ "$(docker image inspect --format '{{.Id}}' "$ZELOS_OFFLINE_POSTGRES_IMAGE" 2>/dev/null)" == "$ZELOS_OFFLINE_POSTGRES_ID" ]] &&
  [[ "$(docker image inspect --format '{{.Id}}' "$ZELOS_OFFLINE_CADDY_IMAGE" 2>/dev/null)" == "$ZELOS_OFFLINE_CADDY_ID" ]]
}
load_images() {
  docker image load --input "$runtime/images.tar"
  images_present || { echo 'Imported image IDs differ from the package manifest.' >&2; exit 1; }
}
init_config() {
  if [[ -f .env ]]; then echo 'Keeping existing .env.'; return; fi
  local socket endpoint system
  system=$(docker info --format '{{.OperatingSystem}}')
  endpoint=${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}
  if [[ "$system" == *'Docker Desktop'* ]]; then socket=/var/run/docker.sock
  elif [[ "$endpoint" == unix://* ]]; then socket=${endpoint#unix://}
  else echo 'For a remote Docker daemon, create .env from .env.example and set its DOCKER_SOCKET and secrets first.' >&2; exit 1; fi
  # Generate secrets with Node already shipped in zelos-app. Output never enters logs.
  (umask 077; set -C
    docker run --rm -i --pull never --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
      --env "ZELOS_INIT_SOCKET=$socket" --entrypoint node "$ZELOS_OFFLINE_APP_ID" -e \
      'const fs=require("node:fs"),c=require("node:crypto");process.stdout.write(fs.readFileSync(0,"utf8").replace("__POSTGRES_PASSWORD__",c.randomBytes(24).toString("hex")).replace("__ENCRYPTION_KEY__",c.randomBytes(32).toString("base64")).replace("__DOCKER_SOCKET__",process.env.ZELOS_INIT_SOCKET))' \
      < .env.example > .env.pending
    mv -- .env.pending .env
  )
  echo 'Created .env. Review ports, public URL and Docker settings before first deployment.'
}
compose() {
  docker compose --project-directory "$root" --env-file "$root/.env" --env-file "$runtime/.images.env" -f "$runtime/deploy/compose.offline.yml" "$@"
}
check_service() {
  local ca
  ca=$(compose exec -T edge cat /data/caddy/pki/authorities/local/root.crt)
  compose exec -T -e "ZELOS_CHECK_CA=$ca" app node --input-type=module - --runtime --proxy < "$runtime/scripts/check-deployed-service.mjs"
}
export_ca() {
  mkdir -p -- "$runtime/certs"
  compose cp edge:/data/caddy/pki/authorities/local/root.crt "$runtime/certs/zelos-root.crt"
  sha256sum "$runtime/certs/zelos-root.crt"
  echo 'Public CA exported. See README.md to trust it on each client.'
}

case "$action" in
  verify-files) verify_files; echo 'Offline package files verified.'; exit 0;;
  load|init|up|verify)
    verify_files
    read_images
    if [[ "$action" == load ]]; then load_images; exit; fi
    if [[ "$action" == verify ]]; then images_present || { echo 'Run bash runtime/deploy.sh load first.' >&2; exit 1; }; echo 'Package and image IDs verified.'; exit; fi
    images_present || load_images
    init_config
    [[ "$action" != init ]] || exit 0
    ;;
  *) read_images; [[ -f .env ]] || { echo 'Run bash runtime/deploy.sh init first.' >&2; exit 1; };;
esac
docker compose version >/dev/null
case "$action" in
  up) compose config --quiet; compose up -d --no-build --pull never --wait --wait-timeout 180; compose ps; check_service; export_ca;;
  migrate-storage) compose stop app; compose up -d --no-build --pull never --wait db; compose run --rm --no-deps app node cli-entry.mjs storage migrate --cloud --home /app/data; echo 'Storage migrated. Run bash runtime/deploy.sh up to start and verify the service.';;
  down) compose down;;
  status) compose ps;;
  logs) compose logs --tail 100 -f;;
  check) check_service;;
  export-ca) export_ca;;
esac
