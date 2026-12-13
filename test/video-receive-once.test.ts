// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const arm=new URL('../scripts/smm-video-receive-once.sh',import.meta.url);
const expire=new URL('../scripts/smm-video-receive-expire.sh',import.meta.url);
test('receive-only operator scripts preserve independent expiry and exact approval gates',{skip:process.platform==='win32'},()=>{
  for(const path of [arm,expire]){
    const r=spawnSync('bash',['-n',path.pathname],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);
  }
  const s=readFileSync(arm,'utf8'),e=readFileSync(expire,'utf8');
  for(const marker of ['APPROVE ONE VIDEO RECEIVE','ad677648dd5ba6b9dd3b4c1b97978980812fbbd0',
    '549c1793d2ab106044066c6beceb9449c478c1d0','VIDEO_RECEIVE_STORAGE_GUARD_OK',
    'PRAGMA quick_check','expiresAt=now+120000','--on-active=125s','os.O_EXCL|os.O_NOFOLLOW',
    'VIDEO_RECEIVE_WINDOW_ARMED','NO_DECODER_ACTIVATION','NO_PUBLICATION'])assert.ok(s.includes(marker),marker);
  assert.ok(s.indexOf('[[ "$answer" ==')<s.indexOf('sudo systemd-run'));
  assert.ok(s.indexOf('sudo systemd-run')<s.indexOf('sudo systemctl start smm-video-intake.socket'));
  assert.ok(s.indexOf('sudo systemd-run')<s.indexOf('create_exact "$provision/approval.expected"'));
  for(const marker of ['systemctl stop smm-video-intake.socket','st_ctime_ns','approval.expected','policy.expected',
    'VIDEO_MEDIA_AND_JOURNALS_RETAINED','VIDEO_RECEIVE_WINDOW_CLOSED'])assert.ok(e.includes(marker),marker);
  for(const x of [s,e]){
    assert.ok(!x.includes('systemctl enable smm-video-intake.socket'));
    assert.ok(!x.includes('systemctl start smm-video-decoder.socket'));
    assert.ok(!x.includes('systemctl --user restart'));
  }
  assert.ok(!e.includes('source.mp4'));
  assert.ok(!e.includes('video-jobs.sqlite'));
  assert.ok(!e.includes('video-intake-admissions.sqlite'));
});
