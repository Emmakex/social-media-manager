// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,realpath,rm,chmod,symlink,stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openVideoJobJournalCandidate } from '../src/runtime/video-job-journal.ts';
import { type VideoWorkerRequest } from '../src/runtime/video-worker-contract.ts';
const sha='a'.repeat(64),size=149254193;
function receipt(q:VideoWorkerRequest){
  return {version:1,jobId:q.jobId,sha256:q.sha256,byteLength:q.byteLength,decoderVerified:true,publicationEnabled:false,
    width:1080,height:1920,duration:243,fps:24,videoCodec:'h264',audioCodec:'aac',channels:2,sampleRate:48000};
}
async function rootTest(fn:(root:string)=>Promise<void>){
  const root=await mkdtemp(join(await realpath(tmpdir()),'smm-video-journal-'));
  try{await fn(root);}finally{await rm(root,{recursive:true,force:true});}
}
test('durable journal shares one slot across connections and completes only exact claim',async()=>{
  await rootTest(async root=>{
    const a=await openVideoJobJournalCandidate(root,()=>1000);
    const b=await openVideoJobJournalCandidate(root,()=>1001);
    try{
      const q=a.submit(sha,size);
      assert.equal((await stat(join(root,'video-jobs.sqlite'))).mode&0o777,0o600);
      assert.throws(()=>b.submit(sha,size));
      const claim=b.claim(q.jobId);
      assert.throws(()=>a.claim(q.jobId));
      assert.throws(()=>a.complete(q.jobId,'b'.repeat(64),receipt(q)));
      assert.throws(()=>a.complete(q.jobId,claim.claimToken,{...receipt(q),byteLength:size-1}));
      assert.throws(()=>a.releaseAfterDeletion(q.jobId));
      const result=a.complete(q.jobId,claim.claimToken,receipt(q));
      assert.equal(result.publicationEnabled,false);
      assert.throws(()=>b.complete(q.jobId,claim.claimToken,receipt(q)));
      assert.equal(b.status().state,'validated');
      assert.equal(Object.hasOwn(b.status(),'claimToken'),false);
      assert.throws(()=>b.submit(sha,size));
      b.releaseAfterDeletion(q.jobId);
      assert.equal(a.status().state,'idle');
    }finally{a.close();b.close();}
  });
});
test('restart preserves claimed job and expiry never permits automatic retry',async()=>{
  await rootTest(async root=>{
    let t=1000;
    const a=await openVideoJobJournalCandidate(root,()=>t);
    const q=a.submit(sha,size);const c=a.claim(q.jobId);a.close();
    const b=await openVideoJobJournalCandidate(root,()=>t);
    try{
      assert.equal(b.status().state,'claimed');
      assert.throws(()=>b.recoverAfterWorkerStopped(q.jobId));
      t=q.expiresAt;
      const expired=b.status();if(expired.state==='idle')throw Error('missing job');
      assert.equal(expired.expired,true);
      assert.throws(()=>b.claim(q.jobId));assert.throws(()=>b.submit(sha,size));
      assert.throws(()=>b.complete(q.jobId,c.claimToken,receipt(q)));
      b.recoverAfterWorkerStopped(q.jobId);
      assert.equal(b.status().state,'failed');
      assert.throws(()=>b.submit(sha,size));b.releaseAfterDeletion(q.jobId);
      const next=b.submit(sha,size);assert.notEqual(next.jobId,q.jobId);
      assert.throws(()=>b.claim(q.jobId));
    }finally{b.close();}
  });
});
test('successful receipt survives restart and validation deadline; no authorization created',async()=>{
  await rootTest(async root=>{
    let t=1000;const a=await openVideoJobJournalCandidate(root,()=>t);
    const q=a.submit(sha,size),c=a.claim(q.jobId);
    a.complete(q.jobId,c.claimToken,receipt(q));a.close();
    t=q.expiresAt+1;const b=await openVideoJobJournalCandidate(root,()=>t);
    try{
      const s=b.status();assert.equal(s.state,'validated');assert.equal(s.publicationEnabled,false);
      assert.equal(s.receipt?.sha256,sha);assert.equal(s.expired,true);
      b.releaseAfterDeletion(q.jobId);
    }finally{b.close();}
  });
});
test('rejects insecure root and symlink database',async()=>{
  await rootTest(async root=>{
    await chmod(root,0o755);await assert.rejects(openVideoJobJournalCandidate(root));
    await chmod(root,0o700);await symlink('/dev/null',join(root,'video-jobs.sqlite'));
    await assert.rejects(openVideoJobJournalCandidate(root));
  });
});

test('read-only status cannot create a database or mutate any existing job',async()=>{
  await rootTest(async root=>{
    const dbPath=join(root,'video-jobs.sqlite');
    await assert.rejects(openVideoJobJournalCandidate(root,()=>1000,true));
    await assert.rejects(stat(dbPath));
    const a=await openVideoJobJournalCandidate(root,()=>1000);
    const b=await openVideoJobJournalCandidate(root,()=>1001,true);
    try{
      assert.equal(b.status().state,'idle');
      assert.throws(()=>b.submit(sha,size));
      const q=a.submit(sha,size);
      assert.equal(b.status().state,'queued');
      assert.throws(()=>b.claim(q.jobId));
      assert.throws(()=>b.recoverAfterWorkerStopped(q.jobId));
      const c=a.claim(q.jobId);
      assert.equal(b.status().state,'claimed');
      assert.throws(()=>b.complete(q.jobId,c.claimToken,receipt(q)));
      assert.throws(()=>b.failAfterWorkerStopped(q.jobId,c.claimToken));
      a.complete(q.jobId,c.claimToken,receipt(q));
      assert.equal(b.status().state,'validated');
      assert.throws(()=>b.releaseAfterDeletion(q.jobId));
      assert.equal(a.status().state,'validated');
    }finally{b.close();a.close();}
  });
});
