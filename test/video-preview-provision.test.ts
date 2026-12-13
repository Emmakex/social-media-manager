// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline regression only. Real namespace certification is performed on OVH.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
test('stage-only installer pins source, never enables live socket or restarts gateway',{skip:process.platform==='win32'},()=>{
  const path=fileURLToPath(new URL('../scripts/smm-video-preview-provision.sh',import.meta.url));
  const run=spawnSync('bash',['-n',path],{encoding:'utf8',timeout:5000});
  assert.equal(run.status,0,run.stderr);
  const s=readFileSync(path,'utf8');
  for(const x of ['preflight-only','stage-disabled','rev-parse HEAD','git -C "$repo" show "$rev:$p"','VIDEO_PREVIEW_READ_ONLY_NAMESPACE_OK','_SYSTEMD_INVOCATION_ID=','VIDEO_PREVIEW_STAGED_DISABLED','NO_GATEWAY_CHANGE','NO_REAL_VIDEO_TRANSFER','NO_PUBLICATION'])assert.ok(s.includes(x),x);
  assert.ok(s.indexOf('NO_CONFIGURATION_CHANGE')<s.indexOf('sudo mkdir -m 0700 "$provision"'));
  for(const x of ['systemctl start "$unit.socket"','systemctl enable "$unit.socket"','systemctl --user restart','sha256sum "$state/video-jobs.sqlite"'])assert.ok(!s.includes(x),x);
  const probe=readFileSync(new URL('../src/runtime/video-preview-stage-probe.ts',import.meta.url),'utf8');
  assert.ok(probe.includes("inspectLockedVideoStorageCandidate('preview')"));
  assert.ok(probe.includes("code!=='EROFS'"));
  assert.ok(!probe.includes('O_TRUNC'));
});
