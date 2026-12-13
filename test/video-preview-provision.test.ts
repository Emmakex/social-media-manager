// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline regression only. Real namespace certification is performed on OVH.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,constants as C } from 'node:fs';
import { mkdtemp,chmod,open,rm,symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { visiblePreviewMountOptions } from '../src/runtime/video-preview-stage-probe.ts';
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

test('Linux metadata-only mount probe works on traversal-only directory and rejects symlinks',{skip:process.platform!=='linux'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'smm-preview-path-'));
  const link=dir+'-link';
  try{
    await chmod(dir,0o111);
    if(process.getuid?.()!==0)await assert.rejects(open(dir,C.O_RDONLY|C.O_DIRECTORY),{code:'EACCES'});
    const flags=await visiblePreviewMountOptions(dir);
    assert.ok(flags.includes('rw')||flags.includes('ro'));
    await symlink(dir,link);
    await assert.rejects(visiblePreviewMountOptions(link));
  }finally{
    await chmod(dir,0o700);
    await rm(link,{force:true});await rm(dir,{recursive:true,force:true});
  }
});
