#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# One bounded local end-to-end check. No real accounts, no container changes, no public listeners.
set -euo pipefail
export LC_ALL=C
umask 077
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
test "$(id -u)" -ne 0
export LAB_DIR="$HOME/.smm-private-staging"
export SMM_PRIVATE_SMOKE=1 SMM_STAGING_E2E=1
unset GITHUB_ACTIONS RUNNER_ENVIRONMENT HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy
export NO_PROXY=localhost,127.0.0.1 no_proxy=localhost,127.0.0.1
for c in node npm python3 docker ss curl timeout openssl flock; do command -v "$c" >/dev/null; done
node -e 'const [major,minor]=process.versions.node.split(".").map(Number);if(major<22||(major===22&&minor<16))process.exit(1)'
test -d node_modules
node --experimental-strip-types --input-type=module -e 'import {assertSyntheticSmokeEnvironment} from "./scripts/private-smoke-guard.ts";await assertSyntheticSmokeEnvironment()'
exec 9>"$LAB_DIR/smoke.lock"
flock -n 9 || { echo 'BLOCK: another local smoke test is running'; exit 1; }
openssl x509 -in "$LAB_DIR/tls.crt" -checkend 600 -noout >/dev/null || { echo 'BLOCK: local TLS certificate expires too soon'; exit 1; }
for s in postgres keycloak mongo; do
  test "$(docker inspect --format '{{.State.Running}} {{index .Config.Labels "com.docker.compose.project"}}' "smm-private-staging-$s-1")" = 'true smm-private-staging'
done
test "$(docker port smm-private-staging-keycloak-1 8443/tcp)" = '127.0.0.1:18445'
test "$(docker port smm-private-staging-mongo-1 27017/tcp)" = '127.0.0.1:27018'
test -z "$(docker port smm-private-staging-postgres-1)"
listeners="$(ss -H -ltn)"
for port in 18443 18080; do
  if awk -v p="$port" '$4 ~ (":" p "$"){found=1} END{exit !found}' <<< "$listeners"; then echo "BLOCK: occupied port $port"; exit 1; fi
done
PROXY_PID=''
cleanup(){ if [ -n "$PROXY_PID" ]; then kill "$PROXY_PID" 2>/dev/null || true; wait "$PROXY_PID" 2>/dev/null || true; fi; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
node --experimental-strip-types scripts/issuer-edge-lab.ts >/dev/null 2>&1 &
PROXY_PID=$!
READY=0
for i in $(seq 1 30); do
  kill -0 "$PROXY_PID" 2>/dev/null || { echo 'BLOCK: private ingress exited'; exit 1; }
  if curl --silent --fail --max-time 2 --cacert "$LAB_DIR/tls.crt" 'https://localhost:18443/realms/smm-lab/.well-known/openid-configuration' >/dev/null; then READY=1; break; fi
  sleep 1
done
test "$READY" = 1 || { echo 'BLOCK: private ingress unavailable'; exit 1; }
NODE_EXTRA_CA_CERTS="$LAB_DIR/tls.crt" timeout --kill-after=10s 180s python3 scripts/issuer-lab.py verify
printf 'OVH_PRIVATE_SMOKE_OK: authenticated MCP, persistent synthetic plan, publication blocked\n'
printf 'Temporary MCP and ingress processes stopped on exit; backing containers preserved.\n'
