// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline source regression only; kernel rehearsal runs on dedicated OVH lab.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const script=fileURLToPath(new URL('../scripts/smm-video-quota-smoke.sh',import.meta.url));
test('quota rehearsal syntax, fixed bounded lab and guarded cleanup',{skip:process.platform==='win32'},()=>{
  const r=spawnSync('bash',['-n',script],{encoding:'utf8',timeout:5000});
  assert.equal(r.status,0,r.stderr);
  const s=readFileSync(script,'utf8');
  assert.ok(s.includes('fallocate -l 201326592'));
  assert.ok(s.includes('nodiscard,lazy_itable_init=0,lazy_journal_init=0'));
  assert.ok(s.includes('mount -t ext4 -o nodev,nosuid,noexec "$loop" "$lab/volume"'));
  assert.ok(s.includes('/usr/bin/flock -n -E 75 "$lab/broker.lock"'));
  assert.ok(s.indexOf('sudo umount -- "$lab/volume"')<s.indexOf('sudo rm -rf -- "$lab"'));
  assert.ok(!s.includes('systemctl start'));
  assert.ok(s.includes('VIDEO_QUOTA_PRODUCTION_JOURNAL_UNCHANGED'));
});
