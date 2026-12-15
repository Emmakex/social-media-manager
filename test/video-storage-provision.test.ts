// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Static regression: actual persistent mount requires explicit operator rehearsal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const script=fileURLToPath(new URL('../scripts/smm-video-storage-provision.sh',import.meta.url));
test('persistent input-only mount retains journal and refuses unsafe preflight',{skip:process.platform==='win32'},()=>{
  const r=spawnSync('bash',['-n',script],{encoding:'utf8',timeout:5000});
  assert.equal(r.status,0,r.stderr);
  const s=readFileSync(script,'utf8');
  assert.ok(s.includes('preflight-only'));
  assert.ok(s.indexOf('NO_STORAGE_CHANGE')<s.indexOf('sudo fallocate'));
  assert.ok(s.includes('fallocate -l 201326592'));
  assert.ok(s.includes('Options=loop,nodev,nosuid,noexec,nodiscard,nofail'));
  assert.ok(s.includes('sudo chmod 0000 "$input"'));
  assert.ok(s.includes('VIDEO_STORAGE_UNMOUNTED_WRITE_DENIED'));
  assert.ok(s.includes('VIDEO_STORAGE_LOCK_BOUNDARY_OK'));
  assert.ok(s.includes('VIDEO_STORAGE_PRODUCTION_JOURNAL_UNCHANGED'));
  assert.ok(s.includes('VIDEO_STORAGE_RECOVERY_REQUIRED'));
  assert.ok(!s.includes('systemctl start smm-video-decoder.socket'));
  assert.ok(!s.includes('systemctl enable smm-video-decoder.socket'));
  assert.ok(!s.includes('systemctl --user restart'));
});
