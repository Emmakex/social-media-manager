// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline regression: never invoke sudo or systemd.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const script=fileURLToPath(new URL('../scripts/smm-video-status-systemd-smoke.sh',import.meta.url));
test('status rehearsal shell syntax and sudo command delimiters',{skip:process.platform==='win32'},()=>{
  const syntax=spawnSync('bash',['-n',script],{encoding:'utf8',timeout:5000});
  assert.equal(syntax.status,0,syntax.stderr);
  const source=readFileSync(script,'utf8');
  const calls=source.split('\n').filter(line=>line.startsWith('sudo -u '));
  assert.equal(calls.length,2);
  for(const line of calls)assert.ok(line.startsWith('sudo -u "$account" -- /usr/bin/node '),line);
  assert.ok(!source.includes('--/usr/bin/node'));
});
