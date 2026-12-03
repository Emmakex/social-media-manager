#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# CI-only disposable issuer. Never run on an existing production identity server.
set -euo pipefail
test "${GITHUB_ACTIONS:-}" = true
test "${RUNNER_ENVIRONMENT:-}" = github-hosted
WORK="$(mktemp -d)"
NAME="smm-issuer-lab-$(python3 -c 'import secrets; print(secrets.token_hex(8))')"
cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT
export LAB_DIR="$WORK"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=localhost' \
  -addext 'subjectAltName=DNS:localhost' \
  -keyout "$WORK/tls.key" -out "$WORK/tls.crt" >/dev/null 2>&1
python3 scripts/issuer-lab.py prepare
# Files contain only generated disposable test credentials; readable by the container UID.
chmod 755 "$WORK"
chmod 644 "$WORK/tls.key" "$WORK/tls.crt" "$WORK/realm.json"
docker run -d --name "$NAME" -p 127.0.0.1:18443:8443 \
  -v "$WORK/realm.json:/opt/keycloak/data/import/realm.json:ro" \
  -v "$WORK/tls.crt:/lab/tls.crt:ro" -v "$WORK/tls.key:/lab/tls.key:ro" \
  quay.io/keycloak/keycloak:26.8.2 start-dev --import-realm --features=resource-indicators \
  --hostname=https://localhost:18443 --https-certificate-file=/lab/tls.crt --https-certificate-key-file=/lab/tls.key >/dev/null
READY=0
for i in $(seq 1 90); do
  if curl --silent --fail --max-time 2 --cacert "$WORK/tls.crt" 'https://localhost:18443/realms/smm-lab/.well-known/openid-configuration' >/dev/null; then READY=1; break; fi
  sleep 2
done
test "$READY" = 1 || { echo 'Disposable issuer failed readiness'; exit 1; }
NODE_EXTRA_CA_CERTS="$WORK/tls.crt" python3 scripts/issuer-lab.py verify
