#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Read-only inventory. No sudo, installs, secrets, writes, service changes or deployment.
set -euo pipefail
export LC_ALL=C
printf 'SMM_OVH_PREFLIGHT_V1\n'
printf 'utc=%s\n' "$(date -u +%FT%TZ)"
if [ -r /etc/os-release ]; then
  grep -E '^(ID|VERSION_ID)=' /etc/os-release || true
fi
printf 'arch=%s\n' "$(uname -m)"
printf 'cpus=%s\n' "$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo unknown)"
if [ -r /proc/meminfo ]; then
  awk '/^(MemTotal|MemAvailable|SwapTotal|SwapFree):/ {printf "%s_kib=%s\n",substr($1,1,length($1)-1),$2}' /proc/meminfo
fi
for p in / /opt /var/lib/docker; do
  if [ -d "$p" ]; then
    df -Pk "$p" | awk -v p="$p" 'NR==2 {printf "disk[%s]_total_kib=%s available_kib=%s used_pct=%s\n",p,$2,$4,$5}'
  fi
done
for c in docker podman nginx caddy apache2 certbot node npm mongod psql ss systemctl; do
  if command -v "$c" >/dev/null 2>&1; then printf 'command[%s]=present\n' "$c"; else printf 'command[%s]=absent\n' "$c"; fi
done
if command -v docker >/dev/null 2>&1; then
  if timeout 8 docker info --format '{{.ServerVersion}}' >/dev/null 2>&1; then
    printf 'docker_access=available\n'
    printf 'docker_server_version=%s\n' "$(timeout 8 docker info --format '{{.ServerVersion}}' 2>/dev/null || echo unknown)"
    if timeout 8 docker compose version --short >/dev/null 2>&1; then printf 'docker_compose=available\n'; else printf 'docker_compose=unknown\n'; fi
  else printf 'docker_access=unavailable_or_denied\n'; fi
fi
if command -v systemctl >/dev/null 2>&1; then
  for s in docker nginx caddy apache2 mongod postgresql; do
    status="$(systemctl is-active "$s" 2>/dev/null || true)"
    case "$status" in active|inactive|failed|activating|deactivating) ;; *) status=unknown;; esac
    printf 'service[%s]=%s\n' "$s" "$status"
  done
fi
if command -v ss >/dev/null 2>&1 && listeners="$(ss -H -ltn 2>/dev/null)"; then
  for port in 80 443 18080 18443 18445 19090 27017 5432; do
    if printf '%s\n' "$listeners" | awk -v p="$port" '$4 ~ (":" p "$"){found=1} END{exit !found}'; then
      printf 'tcp[%s]=listening\n' "$port"
    else printf 'tcp[%s]=not_listening\n' "$port"; fi
  done
else printf 'tcp_inventory=unknown\n'; fi
if command -v getent >/dev/null 2>&1; then
  if timeout 8 getent ahosts social.kairoseth.com >/dev/null 2>&1; then printf 'social_dns=resolves\n'; else printf 'social_dns=unresolved_or_timeout\n'; fi
fi
printf 'SMM_OVH_PREFLIGHT_END\n'
