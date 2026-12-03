#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Install ONLY the private synthetic identity/database staging foundation.
# No Caddy, public ingress, existing workloads, real accounts, pruning or volume deletion.
set -euo pipefail
export LC_ALL=C
umask 077
MODE="${1:-plan}"
if [ "$MODE" != plan ] && [ "$MODE" != install ]; then echo 'Usage: private-ovh-bootstrap.sh plan|install [verified-postgres-image]'; exit 2; fi
if [ "$MODE" = plan ] && [ "$#" -gt 1 ]; then exit 2; fi
if [ "$MODE" = install ] && [ "$#" -ne 2 ]; then echo 'Exact PostgreSQL digest from passing CI required'; exit 2; fi
[ "$(id -u)" -ne 0 ] || { echo 'Run as the existing unprivileged OVH operator'; exit 1; }
for c in docker ss df awk grep timeout python3 openssl curl flock; do command -v "$c" >/dev/null || { echo "Missing command: $c"; exit 1; }; done
PROJECT=smm-private-staging
ROOT="$HOME/.smm-private-staging"
REPO="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
test -f "$REPO/deploy/private/compose.yml"
test -f "$REPO/scripts/issuer-lab.py"
check(){
  local root path available total memory
  timeout 10 docker info >/dev/null 2>&1 || { echo 'Docker inaccessible'; return 1; }
  timeout 10 docker compose version >/dev/null
  root="$(timeout 10 docker info --format '{{.DockerRootDir}}')"
  # Both Docker storage and private configuration must have room; no deletion.
  for path in "$root" "$HOME"; do
    read -r total available < <(df -Pk "$path" | awk 'NR==2{print $2,$4}')
    [[ "$total" =~ ^[0-9]+$ && "$available" =~ ^[0-9]+$ ]]
    printf 'filesystem_total_kib=%s available_kib=%s\n' "$total" "$available"
    # Retain >=20% free after a conservative provisional 6 GiB installation budget.
    if (( available < total/5 + 6*1024*1024 )); then echo 'BLOCK: insufficient disk headroom'; return 1; fi
  done
  memory="$(awk '/^MemAvailable:/{print $2}' /proc/meminfo)"
  [[ "$memory" =~ ^[0-9]+$ ]]
  printf 'memory_available_kib=%s\n' "$memory"
  if (( memory < 5*1024*1024 )); then echo 'BLOCK: require 5 GiB available memory before installation'; return 1; fi
  local listeners ids
  listeners="$(ss -H -ltn)"
  for port in 18080 18443 18445 27018; do
    if awk -v p="$port" '$4 ~ (":" p "$"){found=1} END{exit !found}' <<< "$listeners"; then echo "BLOCK: occupied port $port"; return 1; fi
  done
  for kind in container volume network; do
    if [ "$kind" = container ]; then
      ids="$(timeout 10 docker container ls -aq --filter "label=com.docker.compose.project=$PROJECT")"
    else
      ids="$(timeout 10 docker "$kind" ls -q --filter "label=com.docker.compose.project=$PROJECT")"
    fi
    if [ -n "$ids" ]; then echo "BLOCK: existing project $kind"; return 1; fi
  done
  if [ -e "$ROOT" ] || [ -L "$ROOT" ]; then echo 'BLOCK: private directory already exists; preserve it'; return 1; fi
  echo 'PRIVATE_BOOTSTRAP_PREFLIGHT_OK'
}
if [ "$MODE" = plan ]; then
  check
  echo 'Read-only plan: private database and identity foundation; no public services or MCP listener.'
  exit 0
fi
SMM_POSTGRES_IMAGE="$2"
[[ "$SMM_POSTGRES_IMAGE" =~ ^postgres@sha256:[0-9a-f]{64}$ ]] || { echo 'Invalid PostgreSQL digest'; exit 1; }
export SMM_POSTGRES_IMAGE
# Cooperating installs serialize; recheck all gates before creating files.
exec 9>"$HOME/.smm-private-bootstrap.lock"
flock -n 9 || { echo 'Another bootstrap holds the lock'; exit 1; }
check
mkdir -m 700 -- "$ROOT"
# A failed install retains this directory and its data for review, never deletes it.
export SMM_PRIVATE_DIR="$ROOT" LAB_DIR="$ROOT" SMM_STAGING_E2E=1 SMM_PRIVATE_COMPOSE=1
openssl req -x509 -newkey rsa:2048 -nodes -days 7 -subj '/CN=localhost' \
  -addext 'subjectAltName=DNS:localhost' -keyout "$ROOT/tls.key" -out "$ROOT/tls.crt" >/dev/null 2>&1
python3 "$REPO/scripts/issuer-lab.py" prepare
# Bind-mounted files readable inside their dedicated containers; host parent remains 0700.
chmod 644 "$ROOT/tls.crt" "$ROOT/tls.key" "$ROOT/realm.json" "$ROOT/mongo-init.js"
printf '%s\n' "$SMM_POSTGRES_IMAGE" > "$ROOT/postgres-image.lock"
COMPOSE=(docker compose --project-name "$PROJECT" --file "$REPO/deploy/private/compose.yml")
"${COMPOSE[@]}" config --quiet
"${COMPOSE[@]}" up -d
READY=0
for i in $(seq 1 90); do
  if curl --silent --fail --max-time 2 --noproxy '*' --cacert "$ROOT/tls.crt" \
      --connect-to localhost:18443:127.0.0.1:18445 \
      'https://localhost:18443/realms/smm-lab/.well-known/openid-configuration' >/dev/null; then READY=1; break; fi
  sleep 2
done
if [ "$READY" != 1 ]; then echo 'BLOCK: private Keycloak readiness failed; preserve configuration and volumes'; exit 1; fi
"${COMPOSE[@]}" ps
echo 'PRIVATE_FOUNDATION_STARTED: loopback only; authenticated MCP and issuer ingress not started.'
echo 'Keep private files private. No real data. Do not expose or attach to Caddy.'
