// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const script=new URL('../scripts/smm-video-recovery-status-upgrade.sh',import.meta.url);
test('recovery status upgrade uses pinned baseline, preserves journals and leaves intake disabled',{skip:process.platform==='win32'},()=>{
  const r=spawnSync('bash',['-n',script.pathname],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);
  const s=readFileSync(script,'utf8');
  for(const marker of ['old_intake=a91fe563017b1f61c660ca10c3943851e3eec6a8',
    'old_status=9af0f8dfd4382c1c472f3adc9dc2b55a6852be3e','VIDEO_RECOVERY_STATUS_MARKER_OK',
    'VIDEO_RECOVERY_UPGRADE_REVIEW_REQUIRED','VIDEO_PRODUCTION_JOURNALS_UNCHANGED','VIDEO_INTAKE_SOCKET_DISABLED',
    'os.O_EXCL|os.O_NOFOLLOW','st_ctime_ns','/usr/bin/flock -n -E 75'])assert.ok(s.includes(marker),marker);
  assert.ok(!s.includes('systemctl start smm-video-intake.socket'));
  assert.ok(!s.includes('systemctl enable'));
  assert.ok(!s.includes('systemctl --user restart'));
});
