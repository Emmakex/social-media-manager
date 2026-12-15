// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const script=new URL('../scripts/smm-video-archive-partial.sh',import.meta.url);
test('partial recovery script requires explicit approval, preserves verified evidence and ledger',{skip:process.platform==='win32'},()=>{
  const r=spawnSync('bash',['-n',script.pathname],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);
  const s=readFileSync(script,'utf8');
  for(const marker of ['ARCHIVE VERIFIED PARTIAL','fcntl.LOCK_EX|fcntl.LOCK_NB','assert digest(source)==prefix',
    'assert digest(target)==prefix','fsync_dir(case)','assert [digest(jobs),digest(admissions)]==before',
    'VIDEO_CONSUMED_ADMISSION_RETAINED','VIDEO_ARCHIVE_MANUAL_REVIEW_REQUIRED'])assert.ok(s.includes(marker),marker);
  assert.ok(s.indexOf('assert digest(target)==prefix')<s.indexOf('source.unlink()'));
  assert.ok(s.indexOf('fsync_dir(case)')<s.indexOf('source.unlink()'));
  assert.ok(!s.includes('DELETE FROM'));
  assert.ok(!s.includes('systemctl start'));
});
