// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync,createHash } from 'node:crypto';
import { mkdtemp,mkdir,chmod,writeFile,readFile,readdir,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openVideoJobJournalCandidate } from '../src/runtime/video-job-journal.ts';
import { openVideoIntakeAdmissionsCandidate } from '../src/runtime/video-intake-admissions.ts';
import { planValidatedCleanup,applyValidatedCleanup } from '../src/runtime/video-cleanup-broker.ts';
import { signCleanupGrant,parseCleanupTrust,verifyCleanupGrant } from '../src/runtime/video-cleanup-contract.ts';
import { OwnerSessions,scopedOwnerSession } from '../src/runtime/owner-session.ts';
import { createVideoCleanupService } from '../src/service/video-cleanup-service.ts';
import { createVideoOperationGate } from '../src/service/video-operation-gate.ts';
const keys=generateKeyPairSync('ed25519'),trust=parseCleanupTrust({version:1,mode:'discard-validated-only',epoch:'a'.repeat(64),publicKey:keys.publicKey.export({format:'der',type:'spki'}).toString('base64')});
const b=Buffer.alloc(64,7),sha256=createHash('sha256').update(b).digest('hex');
async function fixture(fn:(f:Awaited<ReturnType<typeof make>>)=>Promise<void>){
  const root=await mkdtemp(join(tmpdir(),'smm-cleanup-'));
  try{await fn(await make(root));}finally{await rm(root,{recursive:true,force:true});}
}
async function make(root:string){
  await chmod(root,0o700);await mkdir(join(root,'input'),{mode:0o700});
  let t=1000;const now=()=>t;const signal=new AbortController().signal;
  const admissions=await openVideoIntakeAdmissionsCandidate(root,now);
  admissions.consume({version:1,purpose:'receive-only',approvalId:'c'.repeat(64),sha256,byteLength:b.length,issuedAt:t,expiresAt:t+1000});admissions.close();
  const j=await openVideoJobJournalCandidate(root,now);j.close();
  const queue=async(validate=true)=>{
    await writeFile(join(root,'input/source.mp4'),b,{mode:0o600});await chmod(join(root,'input/source.mp4'),0o444);
    const j=await openVideoJobJournalCandidate(root,now);
    try{const q=j.submit(sha256,b.length);if(validate){const c=j.claim(q.jobId,q);
      j.complete(q.jobId,c.claimToken,{version:1,jobId:q.jobId,sha256,byteLength:b.length,decoderVerified:true,publicationEnabled:false,width:720,height:1280,duration:8,fps:24,videoCodec:'h264',audioCodec:'aac',channels:2,sampleRate:48000});}
      return q;
    }finally{j.close();}
  };
  const d={root,now,signal,assertLocked:async()=>{},readTrust:async()=>({trust,fingerprint:'fixture'})};
  return {root,queue,d,now,signal,advance:()=>{t+=61000;}};
}
test('cleanup verifies exact validated original, retains admission evidence and archives decoder receipt',async()=>{
  await fixture(async f=>{
    const q=await f.queue(),before=await readFile(join(f.root,'video-intake-admissions.sqlite'));
    const target=await planValidatedCleanup(f.d),g=signCleanupGrant(trust,keys.privateKey,target,f.now());
    assert.equal(target.jobId,q.jobId);
    assert.deepEqual(await applyValidatedCleanup(f.d,g),{state:'empty',publicationEnabled:false});
    assert.deepEqual(await readdir(join(f.root,'input')),[]);
    assert.deepEqual(await readFile(join(f.root,'video-intake-admissions.sqlite')),before);
    assert.ok((await readdir(f.root)).includes('video-cleanup-'+q.jobId+'.json'));
    const j=await openVideoJobJournalCandidate(f.root,f.now,true);try{assert.equal(j.status().state,'idle');}finally{j.close();}
    const next=await f.queue();assert.notEqual(next.jobId,q.jobId);
    await assert.rejects(applyValidatedCleanup(f.d,g));assert.deepEqual(await readFile(join(f.root,'input/source.mp4')),b);
  });
});
test('cleanup denies queued jobs, altered file and expired or wrong-domain grants',async()=>{
  await fixture(async f=>{await f.queue(false);await assert.rejects(planValidatedCleanup(f.d));});
  await fixture(async f=>{
    await f.queue();const target=await planValidatedCleanup(f.d),g=signCleanupGrant(trust,keys.privateKey,target,f.now());
    assert.throws(()=>verifyCleanupGrant(g,{...trust,mode:'delegated-receive-only'} as never,f.now()));
    await chmod(join(f.root,'input/source.mp4'),0o600);await writeFile(join(f.root,'input/source.mp4'),Buffer.alloc(64,8));await chmod(join(f.root,'input/source.mp4'),0o444);
    await assert.rejects(applyValidatedCleanup(f.d,g));assert.equal((await readdir(join(f.root,'input'))).length,1);
    f.advance();assert.throws(()=>verifyCleanupGrant(g,trust,f.now()));
  });
});
test('owner cleanup requires separate browser confirmation and excludes active upload/publication',async()=>{
  await fixture(async f=>{
    await f.queue();const sessions=scopedOwnerSession(new OwnerSessions(async()=>true,f.now),'video-cleanup'),token=await sessions.login('f'.repeat(64));assert.ok(token);
    const operationGate=createVideoOperationGate(),ui={actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'owner-ui' as const};
    const authorize=async()=>({context:{...ui,channel:'mcp' as const},scopes:['social:read','social:apply']});
    const service=createVideoCleanupService({sessions,operationGate,now:f.now,readTrust:f.d.readTrust,readKey:async()=>keys.privateKey,
      request:async(g,s)=>g?applyValidatedCleanup({...f.d,signal:s},g):{state:'validated',target:await planValidatedCleanup({...f.d,signal:s})}});
    const p=await service.prepare(authorize,f.signal);
    await assert.rejects(service.apply(p.planId,p.hash,authorize,f.signal));
    const v=await service.review(ui,token,p.planId,f.signal);
    await assert.rejects(service.approve(ui,token,p.planId,p.hash,v.csrf,'publish-once',f.signal));
    await service.approve(ui,token,p.planId,p.hash,v.csrf,'discard-local-only',f.signal);
    const release=operationGate.acquire();await assert.rejects(service.apply(p.planId,p.hash,authorize,f.signal));release();
    assert.equal((await service.apply(p.planId,p.hash,authorize,f.signal)).state,'empty');
    await assert.rejects(service.apply(p.planId,p.hash,authorize,f.signal));
  });
});
