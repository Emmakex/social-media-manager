// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
test('cross-UID lab is disposable and production storage is inaccessible',{skip:process.platform==='win32'},()=>{
  const path=fileURLToPath(new URL('../scripts/smm-video-preview-cross-uid-lab.sh',import.meta.url));
  const r=spawnSync('bash',['-n',path],{encoding:'utf8',timeout:5000});
  assert.equal(r.status,0,r.stderr);
  const s=readFileSync(path,'utf8');
  for(const x of ['b58e7ffc6db8056ff2af83e54d7a2a9d1e010dcd','VIDEO_PREVIEW_OTHER_UID_DENIED','VIDEO_PREVIEW_SYNTHETIC_LAB_OK','VIDEO_PREVIEW_LAB_CLEANED','InaccessiblePaths=-/etc/smm-video-intake /var/lib/smm-video-broker /var/lib/smm-video-capacity','NO_PUBLICATION'])assert.ok(s.includes(x),x);
  assert.ok(!s.includes('systemctl start "$prod.socket"'));
  assert.ok(!s.includes('systemctl enable'));
  assert.ok(!s.includes('systemctl --user restart'));
});
