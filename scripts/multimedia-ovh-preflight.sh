#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Read-only; no secrets, services, DNS changes or provider requests.
set -Eeuo pipefail
export LC_ALL=C
test "$(id -un)" = ubuntu
test "$(hostname -s)" = kairoseth-devops-01
for c in ss awk df docker systemctl; do command -v "$c" >/dev/null; done
listeners="$(ss -H -ltn)"
blocked=0
for port in 18448 18088; do
  if awk -v p="$port" '$4 ~ (":" p "$"){found=1} END{exit !found}' <<< "$listeners"; then
    echo "PORT_${port}=OCCUPIED"; blocked=1
  else echo "PORT_${port}=FREE"; fi
done
if awk '$4=="127.0.0.1:27018"{found=1} END{exit !found}' <<< "$listeners"; then echo MONGO_LOOPBACK_PRESENT; else echo MONGO_LOOPBACK_UNCONFIRMED; blocked=1; fi
if awk '$4 ~ /:27018$/ && $4!="127.0.0.1:27018"{found=1} END{exit !found}' <<< "$listeners"; then echo MONGO_NONLOOPBACK_LISTENER; blocked=1; fi
if [[ -e "$HOME/.smm-multimedia" || -L "$HOME/.smm-multimedia" ]]; then echo MULTIMEDIA_DIRECTORY_EXISTS_PRESERVE; blocked=1; else echo MULTIMEDIA_DIRECTORY_ABSENT; fi
if [[ -f "$HOME/.smm-private-staging/mongo.env" && ! -L "$HOME/.smm-private-staging/mongo.env" ]]; then echo MONGO_ADMIN_CONFIG_PRESENT; else echo MONGO_ADMIN_CONFIG_UNCONFIRMED; blocked=1; fi
if [[ -S /run/smm-media-staging/normalize.sock ]]; then echo NORMALIZER_SOCKET_PRESENT; else echo NORMALIZER_SOCKET_UNCONFIRMED; fi
systemctl --user show smm-public-connection.service -p ActiveState -p MainPID
awk '/^MemAvailable:/{print "memory_available_kib="$2}' /proc/meminfo
df -Pk "$HOME" | awk 'NR==2{print "home_available_kib="$4}'
docker image ls --format '{{.Repository}}:{{.Tag}}' | grep -E '^(quay.io/keycloak/keycloak|postgres):' || true
echo NO_PRODUCTION_WRITES
test "$blocked" = 0
echo MULTIMEDIA_OVH_PREFLIGHT_OK
