// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const script=new URL('../scripts/smm-video-intake-stage-recover.sh',import.meta.url);
test('partial stage recovery preserves journals and disabled sockets',{skip:process.platform==='win32'},()=>{
  const r=spawnSync('bash',['-n',script.pathname],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);
  const s=readFileSync(script,'utf8');
  for(const marker of ['old=17e606077a55f45459a06dde680a241aad22b156','VIDEO_INTAKE_PARTIAL_STAGE_VERIFIED',
    'PRAGMA quick_check','VIDEO_INTAKE_RECOVERY_LOCK_RETAINED','VIDEO_INTAKE_PRODUCTION_JOURNALS_UNCHANGED',
    'VIDEO_INTAKE_SERVICE_STAGED_DISABLED','_SYSTEMD_INVOCATION_ID='])assert.ok(s.includes(marker),marker);
  assert.ok(!s.includes('systemctl start "$socket"'));
  assert.ok(!s.includes('systemctl enable'));
  assert.ok(!s.includes('rm -rf -- "$state"'));
});
