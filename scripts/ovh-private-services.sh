#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Install/start only new private synthetic user services. No sudo, Caddy, container changes or real accounts.
set -euo pipefail
export LC_ALL=C
umask 077
MODE="${1:-plan}"
case "$MODE" in plan|install|status) ;; *) echo 'Usage: ovh-private-services.sh plan|install|status'; exit 2;; esac
test "$#" -le 1
test "$(id -u)" -ne 0
for c in systemctl loginctl node docker ss curl timeout flock; do command -v "$c" >/dev/null; done
REPO="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
NODE="$(readlink -f "$(command -v node)")"
LAB="$HOME/.smm-private-staging"
UNITS="$HOME/.config/systemd/user"
EDGE=smm-private-issuer.service
MCP=smm-private-mcp.service
for p in "$REPO" "$NODE" "$LAB" "$UNITS"; do
  [[ "$p" =~ ^/[a-zA-Z0-9_./-]+$ ]] || { echo 'BLOCK: unsupported path'; exit 1; }
done
unset GITHUB_ACTIONS RUNNER_ENVIRONMENT HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy NODE_OPTIONS
export LAB_DIR="$LAB" SMM_PRIVATE_SMOKE=1 NODE_EXTRA_CA_CERTS="$LAB/tls.crt"
export NO_PROXY=localhost,127.0.0.1 no_proxy=localhost,127.0.0.1
cd "$REPO"
node -e 'const [major,minor]=process.versions.node.split(".").map(Number);if(major<22||(major===22&&minor<16))process.exit(1)'
test -d node_modules
timeout 10 systemctl --user show-environment >/dev/null || { echo 'BLOCK: user service manager unavailable'; exit 1; }
linger="$(loginctl show-user "$(id -u)" --property=Linger --value 2>/dev/null || true)"
case "$linger" in yes|no) ;; *) linger=unknown;; esac
printf 'user_linger=%s\n' "$linger"
check_health(){
  timeout 10 systemctl --user is-active "$EDGE" || return 1
  timeout 10 systemctl --user is-active "$MCP" || return 1
  curl --noproxy '*' --silent --fail --max-time 3 --cacert "$LAB/tls.crt" 'https://localhost:18443/realms/smm-lab/.well-known/openid-configuration' >/dev/null || return 1
  curl --noproxy '*' --silent --fail --max-time 3 'http://127.0.0.1:18080/.well-known/oauth-protected-resource/mcp' | "$NODE" -e 'let s="";process.stdin.on("data",c=>s+=c);process.stdin.on("end",()=>{const m=JSON.parse(s);if(m.resource!=="https://social.example.test/mcp"||!Array.isArray(m.scopes_supported)||m.scopes_supported.includes("social:apply"))process.exit(1);});' || return 1
  local status listeners
  status="$(curl --noproxy '*' --silent --max-time 3 --output /dev/null --write-out '%{http_code}' -H 'Content-Type: application/json' --data '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' 'http://127.0.0.1:18080/mcp')" || return 1
  test "$status" = 401 || return 1
  listeners="$(ss -H -ltn)" || return 1
  for port in 18080 18443; do
    awk -v p="$port" '$4 ~ (":" p "$"){n++;if($4!="127.0.0.1:" p)bad=1} END{exit !(n==1&&!bad)}' <<< "$listeners" || return 1
  done
  echo 'PRIVATE_SERVICES_HEALTH_OK'
}
if [ "$MODE" = status ]; then check_health; exit 0; fi
"$NODE" --experimental-strip-types scripts/private-service-check.ts
for s in postgres keycloak mongo; do
  test "$(docker inspect --format '{{.State.Running}} {{index .Config.Labels "com.docker.compose.project"}}' "smm-private-staging-$s-1")" = 'true smm-private-staging'
done
test "$(docker port smm-private-staging-keycloak-1 8443/tcp)" = '127.0.0.1:18445'
test "$(docker port smm-private-staging-mongo-1 27017/tcp)" = '127.0.0.1:27018'
test -z "$(docker port smm-private-staging-postgres-1)"
check_new(){
  local listeners load
  listeners="$(ss -H -ltn)"
  for port in 18080 18443; do
    if awk -v p="$port" '$4 ~ (":" p "$"){found=1} END{exit !found}' <<< "$listeners"; then echo "BLOCK: occupied port $port"; return 1; fi
  done
  for unit in "$EDGE" "$MCP"; do
    if [ -e "$UNITS/$unit" ] || [ -L "$UNITS/$unit" ]; then echo "BLOCK: existing unit $unit"; return 1; fi
    load="$(systemctl --user show "$unit" --property=LoadState --value 2>/dev/null || true)"
    if [ "$load" != not-found ]; then echo "BLOCK: existing service $unit"; return 1; fi
  done
}
check_new
if [ "$MODE" = plan ]; then echo 'PRIVATE_SERVICES_PREFLIGHT_OK'; exit 0; fi
# Use the same lock as the temporary smoke test; keep it through start and verification.
exec 9>"$LAB/smoke.lock"
flock -n 9 || { echo 'BLOCK: local smoke test in progress'; exit 1; }
check_new
mkdir -p "$UNITS"
common(){
  cat <<EOF
[Service]
Type=simple
WorkingDirectory=$REPO
Environment=LAB_DIR=$LAB
Environment=SMM_PRIVATE_SMOKE=1
Environment=NODE_EXTRA_CA_CERTS=$LAB/tls.crt
Environment=NO_PROXY=localhost,127.0.0.1
UnsetEnvironment=GITHUB_ACTIONS RUNNER_ENVIRONMENT NODE_OPTIONS HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy
ExecStartPre=$NODE --experimental-strip-types $REPO/scripts/private-service-check.ts
Restart=on-failure
RestartSec=5s
TimeoutStopSec=15s
UMask=0077
NoNewPrivileges=true
StandardOutput=journal
StandardError=journal
EOF
}
# No overwrites; keep files for diagnosis if systemd rejects them.
(
  set -o noclobber
  { printf '[Unit]\nDescription=SMM private synthetic OAuth ingress\nStartLimitIntervalSec=60\nStartLimitBurst=5\n'; common
    printf 'ExecStart=%s --experimental-strip-types %s/scripts/issuer-edge-lab.ts\n[Install]\nWantedBy=default.target\n' "$NODE" "$REPO"; } > "$UNITS/$EDGE"
  { printf '[Unit]\nDescription=SMM private synthetic draft-only MCP\nRequires=%s\nAfter=%s\nPartOf=%s\nStartLimitIntervalSec=60\nStartLimitBurst=5\n' "$EDGE" "$EDGE" "$EDGE"; common
    printf 'ExecStart=%s --experimental-strip-types %s/src/runtime/staging.ts %s/staging.json\n[Install]\nWantedBy=default.target\n' "$NODE" "$REPO" "$LAB"; } > "$UNITS/$MCP"
)
systemctl --user daemon-reload
# If health fails, stop only these newly created services. No container or data changes.
trap 'systemctl --user disable --now "$MCP" "$EDGE" >/dev/null 2>&1 || true' EXIT
systemctl --user start "$MCP"
READY=0
for i in $(seq 1 30); do
  if check_health >/dev/null 2>&1; then READY=1; break; fi
  sleep 1
done
test "$READY" = 1 || { echo 'BLOCK: new private services failed health checks'; exit 1; }
systemctl --user enable "$EDGE" "$MCP"
check_health
trap - EXIT
echo 'PRIVATE_SERVICES_STARTED'
if [ "$linger" != yes ]; then echo 'NOTE: user manager may stop on logout; boot persistence not confirmed. No linger change made.'; fi
