#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# CI-only disposable issuer. Never run on an existing production identity server.
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
test "${RUNNER_ENVIRONMENT:-}" = github-hosted
WORK="$(mktemp -d)"
NAME="smm-issuer-lab-$(python3 -c 'import secrets; print(secrets.token_hex(8))')"
PROXY_PID=""
GATEWAY_PID=""
MONGO_NAME="$NAME-mongo"
export SMM_PRIVATE_DIR="$WORK"
COMPOSE=(docker compose --project-name "$NAME" --file deploy/private/compose.yml)
cleanup() { if [ -n "$GATEWAY_PID" ]; then kill "$GATEWAY_PID" 2>/dev/null || true; wait "$GATEWAY_PID" 2>/dev/null || true; fi; if [ -n "$PROXY_PID" ]; then kill "$PROXY_PID" 2>/dev/null || true; wait "$PROXY_PID" 2>/dev/null || true; fi; if [ "${SMM_PRIVATE_COMPOSE:-}" = 1 ]; then "${COMPOSE[@]}" down --volumes --remove-orphans >/dev/null 2>&1 || true; else docker rm -fv "$MONGO_NAME" >/dev/null 2>&1 || true; docker rm -fv "$NAME" >/dev/null 2>&1 || true; fi; rm -rf "$WORK"; }
trap cleanup EXIT
export LAB_DIR="$WORK"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=localhost' \
  -addext 'subjectAltName=DNS:localhost' \
  -keyout "$WORK/tls.key" -out "$WORK/tls.crt" >/dev/null 2>&1
python3 scripts/issuer-lab.py prepare
# Files contain only generated disposable test credentials; readable by the container UID.
chmod 755 "$WORK"
chmod 644 "$WORK/tls.key" "$WORK/tls.crt" "$WORK/realm.json"
if [ "${SMM_PRIVATE_COMPOSE:-}" = 1 ]; then
  test "${SMM_STAGING_E2E:-}" = 1
  docker pull postgres:17-alpine >/dev/null
  SMM_POSTGRES_IMAGE="$(docker image inspect --format '{{index .RepoDigests 0}}' postgres:17-alpine)"
  [[ "$SMM_POSTGRES_IMAGE" =~ ^postgres@sha256:[0-9a-f]{64}$ ]]
  export SMM_POSTGRES_IMAGE
  printf 'SMM_TESTED_POSTGRES_IMAGE=%s\n' "$SMM_POSTGRES_IMAGE"
  "${COMPOSE[@]}" config --quiet
  "${COMPOSE[@]}" up -d
  MONGO_NAME="$("${COMPOSE[@]}" ps -q mongo)"
else
docker run -d --name "$NAME" -p 127.0.0.1:18445:8443 \
  -v "$WORK/realm.json:/opt/keycloak/data/import/realm.json:ro" \
  -v "$WORK/tls.crt:/lab/tls.crt:ro" -v "$WORK/tls.key:/lab/tls.key:ro" \
  quay.io/keycloak/keycloak:26.8.2 start-dev --import-realm --features=resource-indicators \
  --hostname=https://localhost:18443 --https-certificate-file=/lab/tls.crt --https-certificate-key-file=/lab/tls.key >/dev/null
if [ "${SMM_STAGING_E2E:-}" = 1 ]; then
  docker run -d --name "$MONGO_NAME" -p 127.0.0.1:27018:27017 \
    --env-file "$WORK/mongo.env" \
    -v "$WORK/mongo-init.js:/docker-entrypoint-initdb.d/10-staging.js:ro" \
    mongo:8.0 >/dev/null
fi
fi
if [ "${SMM_STAGING_E2E:-}" = 1 ]; then
  MONGO_READY=0
  for i in $(seq 1 60); do
    if docker exec "$MONGO_NAME" mongosh --quiet --eval 'quit(db.runCommand({ping:1}).ok === 1 ? 0 : 1)' >/dev/null 2>&1; then
      # The temporary init server only listens on container loopback. Also require the published port.
      if (echo >/dev/tcp/127.0.0.1/27018) 2>/dev/null; then MONGO_READY=1; break; fi
    fi
    sleep 2
  done
  test "$MONGO_READY" = 1 || { echo 'Disposable MongoDB failed readiness'; exit 1; }
fi
node --experimental-strip-types scripts/issuer-edge-lab.ts &
PROXY_PID=$!
READY=0
for i in $(seq 1 90); do
  if curl --silent --fail --max-time 2 --cacert "$WORK/tls.crt" 'https://localhost:18443/realms/smm-lab/.well-known/openid-configuration' >/dev/null; then READY=1; break; fi
  sleep 2
done
test "$READY" = 1 || { echo 'Disposable issuer failed readiness'; exit 1; }
NODE_EXTRA_CA_CERTS="$WORK/tls.crt" python3 scripts/issuer-lab.py verify
if [ "${SMM_PRIVATE_COMPOSE:-}" = 1 ]; then
  "${COMPOSE[@]}" restart keycloak
  READY=0
  for i in $(seq 1 90); do
    if curl --silent --fail --max-time 2 --cacert "$WORK/tls.crt" "https://localhost:18443/realms/smm-lab/.well-known/openid-configuration" >/dev/null; then READY=1; break; fi
    sleep 2
  done
  test "$READY" = 1
  NODE_EXTRA_CA_CERTS="$WORK/tls.crt" python3 scripts/issuer-lab.py verify
  printf "PASS: Compose persistent identity stack authenticates after Keycloak restart\n"
fi

if [ "${SMM_PUBLIC_REALM_IMPORT:-}" = 1 ]; then
  test "${SMM_PRIVATE_COMPOSE:-}" = 1
  test "${SMM_CONFIDENTIAL_CLIENT:-}" != 1
  python3 scripts/public-realm-import-lab.py prepare
  IMPORT_COMPOSE=("${COMPOSE[@]}" --file deploy/private/realm-import-lab.yml)
  "${IMPORT_COMPOSE[@]}" config --quiet
  "${IMPORT_COMPOSE[@]}" up -d --no-deps --force-recreate keycloak
  READY=0
  for i in $(seq 1 90); do
    if curl --silent --fail --max-time 2 --cacert "$WORK/tls.crt" 'https://localhost:18443/realms/smm-lab/.well-known/openid-configuration' >/dev/null; then READY=1; break; fi
    sleep 2
  done
  test "$READY" = 1
  for realm in smm smm-lab; do
    COUNT="$("${COMPOSE[@]}" exec -T postgres psql -U smmidentity -d smmidentity -Atqc "SELECT count(*) FROM realm WHERE name='$realm';" )"
    printf "realm[%s]=%s\n" "$realm" "$COUNT"
    test "$COUNT" = 1 || { echo "Expected realm missing after import"; exit 1; }
  done
  python3 scripts/public-realm-import-lab.py verify
  if [ "${SMM_PUBLIC_GATEWAY:-}" = 1 ]; then
    node --experimental-strip-types src/runtime/public-connection.ts "$WORK/public-fixture" "$WORK/tls.crt" &
    GATEWAY_PID=$!
    READY=0
    for i in $(seq 1 30); do
      if curl -fsS --max-time 2 -H "Host: social.kairoseth.com" http://127.0.0.1:18081/.well-known/oauth-protected-resource/mcp >/dev/null 2>&1; then READY=1; break; fi
      sleep 1
    done
    test "$READY" = 1
    python3 scripts/public-realm-import-lab.py gateway
    kill "$GATEWAY_PID"
    wait "$GATEWAY_PID"
    GATEWAY_PID=""
  fi
  NODE_EXTRA_CA_CERTS="$WORK/tls.crt" python3 scripts/issuer-lab.py verify
  echo 'PASS: original private realm remains functional after second realm startup import'
fi
