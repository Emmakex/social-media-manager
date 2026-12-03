#!/usr/bin/env bash
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Read-only Caddy topology checks; no full config, environment, secret or reload output.
set -euo pipefail
export LC_ALL=C
EDGE=kairoseth-edge-caddy
printf 'SMM_CADDY_CONNECTION_PREFLIGHT_V1\n'
test "$(timeout 10 docker inspect --format '{{.State.Running}}' "$EDGE")" = true
timeout 10 docker exec "$EDGE" caddy version
printf '[Edge networks]\n'
timeout 10 docker inspect --format '{{range $name,$net := .NetworkSettings.Networks}}{{println $name}}{{end}}' "$EDGE"
printf '[Edge config mounts: destination and type only]\n'
timeout 10 docker inspect --format '{{range .Mounts}}{{println .Type .Destination .RW}}{{end}}' "$EDGE"
printf '[Existing public port bindings]\n'
timeout 10 docker port "$EDGE"
printf '[Candidate private ports]\n'
listeners="$(ss -H -ltn)"
for port in 18081 18446; do
  if awk -v p="$port" '$4 ~ (":" p "$"){found=1} END{exit !found}' <<< "$listeners"; then printf 'tcp[%s]=occupied\n' "$port"; else printf 'tcp[%s]=free\n' "$port"; fi
done
# Read from the existing admin API inside its container if available; never print config.
if timeout 10 docker exec "$EDGE" wget -q -O - http://127.0.0.1:2019/config/ 2>/dev/null | python3 -c '
import json,sys,fnmatch
try:
    raw=sys.stdin.buffer.read(4*1024*1024+1)
    if len(raw)>4*1024*1024: raise ValueError()
    doc=json.loads(raw)
    if not isinstance(doc,dict): raise ValueError()
    matches=[]
    def visit(x):
        if isinstance(x,dict):
            for k,v in x.items():
                if k=="host" and isinstance(v,list):
                    matches.extend(y.lower() for y in v if isinstance(y,str))
                visit(v)
        elif isinstance(x,list):
            for v in x: visit(v)
    visit(doc.get("apps",{}).get("http",{}))
    name="social.kairoseth.com"
    print("exact_host_match="+("yes" if name in matches else "no"))
    print("possible_wildcard_match="+("yes" if any("*" in x and fnmatch.fnmatchcase(name,x) for x in matches) else "no"))
except Exception:
    sys.exit(1)
'; then :; else printf 'caddy_route_inventory=unknown\n'; fi
printf 'SMM_CADDY_CONNECTION_PREFLIGHT_END\n'
