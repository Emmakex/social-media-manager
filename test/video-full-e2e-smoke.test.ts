// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline source regression; actual systemd and native decode require OVH.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const script=fileURLToPath(new URL('../scripts/smm-video-full-e2e-smoke.sh',import.meta.url));
test('full-size native rehearsal uses only temporary units, capped storage and synthetic fixture',{skip:process.platform==='win32'},()=>{
  const r=spawnSync('bash',['-n',script],{encoding:'utf8',timeout:5000});
  assert.equal(r.status,0,r.stderr);
  const s=readFileSync(script,'utf8');
  assert.ok(s.includes('fallocate -l 201326592'));
  assert.ok(s.includes('color=c=black:s=1080x1920:r=24'));
  assert.ok(s.includes('-t 243 -c:v libx264'));
  assert.ok(s.includes("struct.pack('>I4s',n,b'free')"));
  assert.ok(s.includes('149254193-os.stat(p).st_size'));
  assert.ok(s.includes('mount -t ext4 -o nodev,nosuid,noexec'));
  assert.ok(s.includes('BindReadOnlyPaths=$lab/volume/input/source.mp4:/input/source.mp4'));
  assert.ok(s.includes('sudo systemctl start "$unit.socket"'));
  assert.ok(!s.includes('systemctl start smm-video-decoder.socket'));
  assert.ok(!s.includes('systemctl enable'));
  assert.ok(s.indexOf('if ! stop_lab_decoder; then')<s.indexOf('sudo umount -- "$lab/volume"'));
  assert.ok(s.includes('VIDEO_E2E_PRODUCTION_JOURNAL_UNCHANGED'));
});
