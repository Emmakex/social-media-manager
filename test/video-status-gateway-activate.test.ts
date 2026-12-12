// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline regression, no deployment.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const script=fileURLToPath(new URL('../scripts/smm-video-status-gateway-activate.sh',import.meta.url));
test('status gateway activation syntax and rollback ordering',{skip:process.platform==='win32'},()=>{
  const syntax=spawnSync('bash',['-n',script],{encoding:'utf8',timeout:5000});
  assert.equal(syntax.status,0,syntax.stderr);
  const s=readFileSync(script,'utf8');
  assert.ok(s.includes('new=9fcfe1a11d1d89feeeba820134f79d5d7d52d512'));
  assert.ok(s.includes('--multimedia-video-reference'));
  assert.ok(s.includes('--multimedia-video-status'));
  assert.ok(s.includes('cmp -s "$state/metadata-before.json" "$state/metadata-after.json"'));
  assert.ok(s.indexOf('systemd-run --user --quiet --on-active=15m')<s.indexOf('set -o noclobber'));
  assert.ok(!s.includes('systemctl start smm-video-decoder.socket'));
});

test('activation retains the exact private Node runtime across checks and restart',()=>{
  const s=readFileSync(script,'utf8');
  assert.ok(s.includes('node="$HOME/smm-node-dec09.D9Z61uVl/node-v24.24.0-private/node"'));
  assert.ok(s.includes('"/proc/$pid/exe" -ef "$node"'));
  assert.ok(s.includes('"/proc/$newpid/exe" -ef "$node"'));
  assert.ok(s.includes('== v24.24.0'));
  assert.ok(s.includes('ExecStart=$node --experimental-strip-types'));
  assert.ok(s.includes('"$node" --experimental-strip-types --test'));
  assert.ok(!s.includes('/usr/bin/node'));
});
