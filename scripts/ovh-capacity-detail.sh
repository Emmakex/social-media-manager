#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Read-only follow-up: no sudo, inspect environments, pruning, restarts or config changes.
set -euo pipefail
export LC_ALL=C
printf 'SMM_OVH_CAPACITY_DETAIL_V1\n'
printf 'utc=%s\n' "$(date -u +%FT%TZ)"
printf '\n[Filesystem]\n'
df -hP /
if command -v docker >/dev/null 2>&1 && timeout 8 docker info --format '{{.ServerVersion}}' >/dev/null 2>&1; then
  root="$(timeout 8 docker info --format '{{.DockerRootDir}}' 2>/dev/null || true)"
  if [ -n "$root" ] && [ -d "$root" ]; then df -hP "$root"; fi
  printf '\n[Docker aggregate disk usage]\n'
  timeout 45 docker system df 2>/dev/null || printf 'docker_disk_usage=unavailable_or_timeout\n'
  printf '\n[Running containers and published ports]\n'
  timeout 10 docker ps --format 'table {{.Names}}\t{{.Image}}\t{{.Ports}}' 2>/dev/null || printf 'docker_inventory=unavailable\n'
  printf '\n[Container CPU and memory snapshot]\n'
  timeout 20 docker stats --no-stream --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}' 2>/dev/null || printf 'docker_stats=unavailable_or_timeout\n'
else
  printf 'docker_access=unavailable\n'
fi
printf '\n[Web listeners]\n'
if command -v ss >/dev/null 2>&1; then
  ss -H -ltnp '( sport = :80 or sport = :443 )' 2>/dev/null || printf 'web_listener_details=unavailable\n'
fi
printf '\n[DNS local IPv4 comparison]\n'
if command -v getent >/dev/null 2>&1 && command -v ip >/dev/null 2>&1; then
  addresses="$(timeout 8 getent ahostsv4 social.kairoseth.com 2>/dev/null | awk '{print $1}' | sort -u || true)"
  local_addresses="$(ip -o -4 addr show scope global 2>/dev/null | awk '{split($4,a,"/");print a[1]}' || true)"
  if [ -z "$addresses" ] || [ -z "$local_addresses" ]; then
    printf 'dns_matches_local_ipv4=unknown\n'
  elif grep -Fxf <(printf '%s\n' "$local_addresses") <(printf '%s\n' "$addresses") >/dev/null; then
    printf 'dns_matches_local_ipv4=yes\n'
  else
    printf 'dns_matches_local_ipv4=no_or_proxied\n'
  fi
fi
printf 'SMM_OVH_CAPACITY_DETAIL_END\n'
