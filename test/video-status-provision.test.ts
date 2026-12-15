// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline shell regression only, no privileged command execution.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const script=fileURLToPath(new URL('../scripts/smm-video-status-provision.sh',import.meta.url));
test('status provisioning syntax, sudo delimiter and explicit activation mode',{skip:process.platform==='win32'},()=>{
  const syntax=spawnSync('bash',['-n',script],{encoding:'utf8',timeout:5000});
  assert.equal(syntax.status,0,syntax.stderr);
  const s=readFileSync(script,'utf8');
  const calls=s.split('\n').filter(line=>line.startsWith('sudo -u '));
  assert.equal(calls.length,2);
  for(const line of calls)assert.ok(line.startsWith('sudo -u "$account" -- /usr/bin/node '),line);
  assert.ok(s.includes('"$1" == activate-status-only'));
  assert.ok(!s.includes('--/usr/bin/node'));
  assert.ok(!s.includes('systemctl start smm-video-decoder.socket'));
});
