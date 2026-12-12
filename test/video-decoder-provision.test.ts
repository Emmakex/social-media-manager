// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const script=fileURLToPath(new URL('../scripts/smm-video-decoder-provision.sh',import.meta.url));
test('decoder provisioning sudo gate accepts only exact denial, independent of status 0 or 1', {skip:process.platform==='win32'},()=>{
  const syntax=spawnSync('bash',['-n',script],{encoding:'utf8',timeout:5000});
  assert.equal(syntax.status,0,syntax.stderr);
  const result=spawnSync('bash',[script,'policy-selftest'],{encoding:'utf8',timeout:5000});
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout.trim(),'VIDEO_SUDO_POLICY_SELFTEST_OK');
});
