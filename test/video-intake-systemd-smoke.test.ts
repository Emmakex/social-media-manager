// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Static regression only: systemd and UID checks need actual OVH execution.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const script=fileURLToPath(new URL('../scripts/smm-video-intake-systemd-smoke.sh',import.meta.url));
test('temporary cross-UID intake uses shared lock, denies production state and preserves existing gateway',{skip:process.platform==='win32'},()=>{
  const r=spawnSync('bash',['-n',script],{encoding:'utf8',timeout:5000});
  assert.equal(r.status,0,r.stderr);
  const s=readFileSync(script,'utf8');
  for(const marker of ['SocketUser=ubuntu','SocketMode=0600','User=$account','ExecStart=/usr/bin/flock -n -E 75 $lock',
    'PrivateNetwork=yes','InaccessiblePaths=$state','RuntimeMaxSec=125s','os.fchmod(f.fileno(),0o444)',
    'VIDEO_CROSS_UID_DURABLE_ADMISSION_OK','VIDEO_CROSS_UID_PRODUCTION_UNCHANGED'])assert.ok(s.includes(marker),marker);
  assert.ok(!s.includes('systemctl enable'));
  assert.ok(!s.includes('systemctl --user restart'));
  assert.ok(s.indexOf('if ! stop_lab; then')<s.indexOf('sudo rm -rf -- "$lab"'));
});
