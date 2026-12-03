#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Read-only candidate inventory. No image, container, volume or cache removal.
set -euo pipefail
export LC_ALL=C
printf 'SMM_OVH_CLEANUP_PREVIEW_V1\n'
printf 'utc=%s\n' "$(date -u +%FT%TZ)"
command -v docker >/dev/null
# Include stopped containers: their images must also be protected.
containers="$(timeout 20 docker ps -aq --no-trunc)"
images="$(timeout 20 docker image ls -aq --no-trunc | sort -u)"
used=''
if [ -n "$containers" ]; then
  mapfile -t ids <<< "$containers"
  used="$(timeout 30 docker container inspect --format '{{.Image}}' "${ids[@]}" | sort -u)"
fi
printf '\n[Images without any existing container reference — review only]\n'
printf 'IMAGE_ID | CREATED | LOGICAL_BYTES | TAGS\n'
count=0
while IFS= read -r id; do
  [ -n "$id" ] || continue
  if grep -Fqx -- "$id" <<< "$used"; then continue; fi
  timeout 10 docker image inspect --format '{{.Id}} | {{.Created}} | {{.Size}} | {{json .RepoTags}}' "$id" || { printf 'inventory_changed=rerun\n'; exit 1; }
  count=$((count+1))
done <<< "$images"
printf 'unreferenced_image_count=%s\n' "$count"
printf '\n[Central proxy network attachments and config mount destinations]\n'
if timeout 10 docker container inspect --format '{{range $name,$net := .NetworkSettings.Networks}}{{println $name}}{{end}}' kairoseth-edge-caddy 2>/dev/null; then
  timeout 10 docker container inspect --format '{{range .Mounts}}{{println .Type .Destination .RW}}{{end}}' kairoseth-edge-caddy
else
  printf 'proxy_inventory=unavailable\n'
fi
printf '\n[Acceptance environment metadata — no environment variables or process arguments]\n'
while IFS= read -r id; do
  [ -n "$id" ] || continue
  timeout 10 docker container inspect --format '{{.Id}} | {{.Name}} | {{.Created}} | {{.State.Status}} | compose_project={{index .Config.Labels "com.docker.compose.project"}} | compose_service={{index .Config.Labels "com.docker.compose.service"}}' "$id"
done < <(timeout 10 docker ps -aq --filter name=ia-reference-acceptance-)
printf 'SMM_OVH_CLEANUP_PREVIEW_END\n'
