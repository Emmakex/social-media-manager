// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const script=new URL('../scripts/smm-video-dispatch-once.sh',import.meta.url);
test('real dispatch operator script uses isolated fixed input and never deletes media',{skip:process.platform==='win32'},()=>{
  const r=spawnSync('bash',['-n',script.pathname],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);
  const s=readFileSync(script,'utf8');
  for(const marker of ['VIDEO_DISPATCH_APPROVED_QUEUED_ASSET_OK','PrivateNetwork=yes','ProtectSystem=strict','RestrictAddressFamilies=AF_UNIX',
    'flock -n -E 75','VIDEO_REAL_ORIGINAL_DIGEST_UNCHANGED','VIDEO_REAL_MEDIA_RETAINED','VIDEO_DECODER_SOCKET_DISABLED',
    'VIDEO_DISPATCH_RESULT_UNCERTAIN_CHECK_STATUS'])assert.ok(s.includes(marker),marker);
  assert.ok(!s.includes('systemctl enable'));
  assert.ok(!s.includes('systemctl start smm-video-intake.socket'));
  assert.ok(!s.includes('rm -- "$state/input'));
  const entry=readFileSync(new URL('../src/runtime/video-dispatch-once.ts',import.meta.url),'utf8');
  assert.ok(entry.includes("s.state!=='queued'||s.expired"));
  assert.ok(entry.includes('controller.dispatch(q)'));
  assert.ok(!entry.includes('controller.submit('));
});
