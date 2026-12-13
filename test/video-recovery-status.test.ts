// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,realpath,mkdir,chmod,rm,symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { openVideoJobJournalCandidate } from '../src/runtime/video-job-journal.ts';
import { beginVideoIntakeRecoveryCandidate,videoIntakeRecoveryPendingCandidate } from '../src/runtime/video-intake-recovery-marker.ts';
import { readVideoRecoveryAwareStatusCandidate } from '../src/runtime/video-recovery-status-service.ts';
import { serveVideoStatusCandidate } from '../src/runtime/video-status-transport.ts';
import { createVideoStatusRequest,encodeVideoStatusFrame,decodeVideoStatusFrame,parseVideoStatusReply } from '../src/runtime/video-status-contract.ts';
async function fixture(fn:(root:string)=>Promise<void>){
  const root=await mkdtemp(join(await realpath(tmpdir()),'smm-vmarker-'));
  try{
    const j=await openVideoJobJournalCandidate(root);j.close();
    await mkdir(join(root,'input'),{mode:0o000}); // status must not need access to input
    await fn(root);
  }finally{await chmod(join(root,'input'),0o700);await rm(root,{recursive:true,force:true});}
}
test('durable marker blocks idle even with empty journal and inaccessible input',async()=>{
  await fixture(async root=>{
    assert.equal((await readVideoRecoveryAwareStatusCandidate(root)).state,'idle');
    await beginVideoIntakeRecoveryCandidate(root);
    assert.equal(await videoIntakeRecoveryPendingCandidate(root),true);
    await assert.rejects(beginVideoIntakeRecoveryCandidate(root));
    const q=createVideoStatusRequest();
    const response=await serveVideoStatusCandidate(Readable.from([encodeVideoStatusFrame(q)]),
      ()=>readVideoRecoveryAwareStatusCandidate(root));
    assert.deepEqual(parseVideoStatusReply(decodeVideoStatusFrame(response),q),
      {version:1,nonce:q.nonce,state:'recovery-required',ingestionEnabled:false,publicationEnabled:false});
  });
});
test('successful durable queue clears only its own marker',async()=>{
  await fixture(async root=>{
    const pending=await beginVideoIntakeRecoveryCandidate(root);
    const j=await openVideoJobJournalCandidate(root);
    try{j.submit('a'.repeat(64),64);}finally{j.close();}
    assert.equal((await readVideoRecoveryAwareStatusCandidate(root)).state,'recovery-required');
    await pending.finishAfterQueued();
    assert.equal(await videoIntakeRecoveryPendingCandidate(root),false);
    assert.equal((await readVideoRecoveryAwareStatusCandidate(root)).state,'queued');
    await assert.rejects(pending.finishAfterQueued());
  });
});
test('unexpected symlink marker fails conservatively without dereferencing',async()=>{
  await fixture(async root=>{
    await symlink('/nonexistent',join(root,'video-intake-pending'));
    assert.equal((await readVideoRecoveryAwareStatusCandidate(root)).state,'recovery-required');
    await assert.rejects(beginVideoIntakeRecoveryCandidate(root));
  });
});
