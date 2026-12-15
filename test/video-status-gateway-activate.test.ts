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

test('activation requires the exact reviewed source manifest and offline contract blobs',()=>{
  const s=readFileSync(script,'utf8');
  const match=s.match(/<<'SOURCE_DIFF'\n([\s\S]*?)\nSOURCE_DIFF/);
  assert.ok(match);
  const rows=match[1].split('\n');
  assert.equal(rows.length,26);
  assert.equal(new Set(rows).size,26);
  assert.deepEqual(rows.filter(x=>x.startsWith('M\t')),[
    'M\tsrc/auth/mcp-resource.ts',
    'M\tsrc/mcp/oauth-http-lab.ts',
    'M\tsrc/providers/linkedin-rest-video-contract.ts',
    'M\tsrc/runtime/public-connection.ts'
  ]);
  assert.equal(rows.filter(x=>x.startsWith('A\t')).length,22);
  assert.ok(s.includes('diff --no-renames --name-status "$old" "$new" -- src'));
  assert.ok(s.includes('"$actual_source_diff" != "$expected_source_diff"'));
  assert.ok(s.includes('2d2b64ad754165ccc7cdc391334b412da0103378'));
  assert.ok(s.includes('a87a97a26576b6c8e66d3cc5cdf1add069183962'));
});

test('activation distinguishes listener readiness from post-start assertions',()=>{
  const s=readFileSync(script,'utf8');
  for(const name of ['effective-working-directory','restart-gateway','wait-for-gateway','compare-metadata','anonymous-denial','verify-new-argv','verify-node-continuity','verify-rollback-timer']){
    assert.ok(s.includes('stage='+name),name);
  }
  assert.ok(s.includes('deadline=$((SECONDS+90))'));
  assert.ok(s.includes('metadata > "$state/metadata-after.json" 2>/dev/null'));
  assert.ok(s.includes('VIDEO_STATUS_GATEWAY_LISTENER_READY'));
  assert.ok(s.includes('VIDEO_STATUS_ACTIVATION_FAILED_STAGE=%s RC=%s'));
});

test('effective drop-in ordering and both service properties are checked before restart',()=>{
  const s=readFileSync(script,'utf8');
  assert.ok(s.includes('DropInPaths --value'));
  assert.ok(s.includes('drop="$drop_dir/$last_name.video-status.conf"'));
  assert.ok(s.includes('"$(basename "$drop")" > "$last_name"'));
  assert.ok(s.includes('"$actual_loaded" == "$expected_loaded"'));
  assert.ok(s.includes('stage=effective-execstart'));
  assert.ok(s.includes('VIDEO_STATUS_OVERRIDE_ROLLED_BACK_NO_RESTART'));
  assert.ok(s.indexOf('stage=effective-execstart')<s.indexOf('touch "$state/restart-requested"'));
  assert.ok(!s.includes('zzzz-video-status.conf'));
});
