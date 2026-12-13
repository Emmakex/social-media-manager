// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,realpath,mkdir,rm,readdir,writeFile,link,symlink,chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { openVideoJobJournalCandidate } from '../src/runtime/video-job-journal.ts';
import { planVideoDiscardCandidate,discardVideoRecoveryCandidate } from '../src/runtime/video-intake-recovery.ts';
const bytes=Buffer.alloc(64,7),sha=createHash('sha256').update(bytes).digest('hex');
const quiet=async()=>{};
async function fixture(fn:(root:string,input:string)=>Promise<void>){
  const root=await mkdtemp(join(await realpath(tmpdir()),'smm-vrecover-'));
  const input=join(root,'input');
  try{await mkdir(input,{mode:0o700});const j=await openVideoJobJournalCandidate(root);j.close();await fn(root,input);}
  finally{await rm(root,{recursive:true,force:true});}
}
test('discard interrupted orphan only with exact plan and exclusive operator assertion',async()=>{
  await fixture(async(root,input)=>{
    const file=join(input,'.incoming.mp4');
    await writeFile(file,bytes.subarray(0,8),{mode:0o600});
    const p=await planVideoDiscardCandidate(root);
    assert.equal(p.action,'discard-orphan');assert.equal(p.fileCount,1);
    await assert.rejects(discardVideoRecoveryCandidate(root,p.fingerprint,async()=>{throw Error('not stopped');}));
    await assert.rejects(discardVideoRecoveryCandidate(root,'f'.repeat(64),quiet));
    assert.deepEqual(await readdir(input),['.incoming.mp4']);
    await writeFile(file,bytes.subarray(0,9));
    await assert.rejects(discardVideoRecoveryCandidate(root,p.fingerprint,quiet));
    const q=await planVideoDiscardCandidate(root);
    assert.notEqual(q.fingerprint,p.fingerprint);
    assert.deepEqual(await discardVideoRecoveryCandidate(root,q.fingerprint,quiet),{state:'empty',deleted:1,publicationEnabled:false});
    assert.deepEqual(await readdir(input),[]);
    await assert.rejects(discardVideoRecoveryCandidate(root,q.fingerprint,quiet));
  });
});
test('recover only the exact two-name interrupted promotion, never external hard links',async()=>{
  await fixture(async(root,input)=>{
    const pending=join(input,'.incoming.mp4'),source=join(input,'source.mp4');
    await writeFile(pending,bytes,{mode:0o444});
    await link(pending,source);
    const p=await planVideoDiscardCandidate(root);
    assert.equal(p.fileCount,2);
    assert.equal((await discardVideoRecoveryCandidate(root,p.fingerprint,quiet)).deleted,2);
    assert.deepEqual(await readdir(input),[]);
    await writeFile(source,bytes,{mode:0o444});
    await link(source,join(root,'outside'));
    await assert.rejects(planVideoDiscardCandidate(root));
  });
});
test('unknown files, symlinks, and invalid mode are never discarded',async()=>{
  await fixture(async(root,input)=>{
    const file=join(input,'source.mp4');
    await symlink('/dev/null',file);
    await assert.rejects(planVideoDiscardCandidate(root));
    await rm(file);
    await writeFile(file,bytes,{mode:0o644});
    await assert.rejects(planVideoDiscardCandidate(root));
    await chmod(file,0o444);
    await writeFile(join(input,'unrelated'),bytes);
    await assert.rejects(planVideoDiscardCandidate(root));
  });
});
test('live jobs cannot be discarded; expired jobs become failed before deletion',async()=>{
  await fixture(async(root,input)=>{
    let time=1000;const now=()=>time;
    await writeFile(join(input,'source.mp4'),bytes,{mode:0o444});
    const j=await openVideoJobJournalCandidate(root,now);const q=j.submit(sha,bytes.length);j.claim(q.jobId,q);j.close();
    await assert.rejects(planVideoDiscardCandidate(root,now));
    time=q.expiresAt;
    const p=await planVideoDiscardCandidate(root,now);
    assert.equal(p.action,'discard-job');
    let checks=0;
    // Simulate interruption after the journal is made terminal, before unlink.
    await assert.rejects(discardVideoRecoveryCandidate(root,p.fingerprint,async()=>{if(++checks===3)throw Error('interrupted');},now));
    const r=await openVideoJobJournalCandidate(root,now,true);
    try{assert.equal(r.status().state,'failed');}finally{r.close();}
    assert.deepEqual(await readdir(input),['source.mp4']);
    const next=await planVideoDiscardCandidate(root,now);
    assert.notEqual(next.fingerprint,p.fingerprint);
    await discardVideoRecoveryCandidate(root,next.fingerprint,quiet,now);
    const end=await openVideoJobJournalCandidate(root,now,true);
    try{assert.equal(end.status().state,'idle');}finally{end.close();}
    assert.deepEqual(await readdir(input),[]);
  });
});
test('terminal journal with already deleted input can be explicitly released',async()=>{
  await fixture(async(root,input)=>{
    let time=1000;const now=()=>time;
    const j=await openVideoJobJournalCandidate(root,now);const q=j.submit(sha,bytes.length);time=q.expiresAt;
    j.recoverAfterWorkerStopped(q.jobId);j.close();
    const p=await planVideoDiscardCandidate(root,now);
    assert.equal(p.fileCount,0);
    assert.equal((await discardVideoRecoveryCandidate(root,p.fingerprint,quiet,now)).deleted,0);
    assert.deepEqual(await readdir(input),[]);
    await assert.rejects(planVideoDiscardCandidate(root,now));
  });
});
