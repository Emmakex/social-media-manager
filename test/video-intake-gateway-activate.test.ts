// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const script=new URL('../scripts/smm-video-intake-gateway-activate.sh',import.meta.url);
test('intake gateway rollout is discovery-only and preserves timed rollback',{skip:process.platform==='win32'},()=>{
  const r=spawnSync('bash',['-n',script.pathname],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);
  const s=readFileSync(script,'utf8');
  for(const marker of ['old=9fcfe1a11d1d89feeeba820134f79d5d7d52d512','new=6606063b674c811caff94ff7485efe86bbdd83fc',
    'status_rev=549c1793d2ab106044066c6beceb9449c478c1d0','--multimedia-video-status','--multimedia-video-intake',
    'check_receive_disabled','routine-video.json','video-intake-approval.json','--on-active=15m',
    'VIDEO_INTAKE_GATEWAY_EXACT_SOURCE_MANIFEST_VERIFIED','VIDEO_INTAKE_DISCOVERY_ONLY','NO_NEW_OAUTH_SCOPES'])assert.ok(s.includes(marker),marker);
  assert.ok(!s.includes('systemctl start smm-video-intake.socket'));
  assert.ok(!s.includes('systemctl enable'));
  assert.ok(s.indexOf('stage=arm-rollback')<s.indexOf('stage=restart-gateway'));
});
