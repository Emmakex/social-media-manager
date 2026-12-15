// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm,readFile,readdir,chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { OwnerSessions,scopedOwnerSession } from '../src/runtime/owner-session.ts';
import { createVideoUploadGrantStore } from '../src/storage/video-upload-grant-store.ts';
import { createVideoUploadApprovalService } from '../src/service/video-upload-approval-service.ts';
import { createVideoUploadJobs } from '../src/service/video-upload-jobs.ts';
import { OwnerVideoWeb } from '../src/runtime/owner-video-web.ts';
import { OwnerVideoPreviewCandidate } from '../src/runtime/owner-video-preview-candidate.ts';
import { OwnerVideoReviewService } from '../src/service/owner-video-review.ts';
import { createApprovedVideoUploadExecutor } from '../src/runtime/video-approved-upload.ts';
import { claimVideoUploadAttemptCandidate } from '../src/runtime/video-upload-attempt-journal.ts';
const actorId='smm-owner',workspaceId='smm-owner-workspace',accountId='linkedin-personal:'+'a'.repeat(64),owner='urn:li:person:fixture';
const access={context:{actorId,workspaceId,channel:'mcp' as const},scopes:['social:read','social:draft']};
const ui={actorId,workspaceId,channel:'owner-ui' as const},password='b'.repeat(64);
const bytes=Buffer.alloc(64,5),descriptor={sha256:createHash('sha256').update(bytes).digest('hex'),byteLength:bytes.length};
async function fixture(fn:(f:Awaited<ReturnType<typeof make>>)=>Promise<void>){
  const root=await mkdtemp(join(tmpdir(),'smm-upload-approval-'));await chmod(root,0o700);
  try{await fn(await make(root));}finally{await rm(root,{recursive:true,force:true});}
}
async function make(root:string){
  let now=1000,changed=false,revoked=false,calls=0;
  const clock=()=>now,signal=new AbortController().signal;
  const store=createVideoUploadGrantStore(root),shared=new OwnerSessions(async p=>p===password,clock),sessions=scopedOwnerSession(shared,'video-upload');
  const authorize=async()=>{if(revoked)throw Error('revoked');return access;};
  const resolveIdentity=async()=>({accountId,owner:changed?'urn:li:person:other':owner});
  const read=async(d:typeof descriptor,first:number,last:number,s:AbortSignal)=>{assert.deepEqual(d,descriptor);assert.ok(!s.aborted);return Buffer.from(bytes.subarray(first,last+1));};
  const service=createVideoUploadApprovalService({store,sessions,resolveIdentity,read,now:clock});
  const token=await sessions.login(password);assert.ok(token);
  const credentials={clientId:'fixture-client',clientSecret:'fixture-secret',accessToken:'fixture-token'};
  const executor=createApprovedVideoUploadExecutor({store,root,now:clock,resolveAccount:async()=>accountId,
    readEnrollment:async()=>({accountId,subject:changed?'other':'fixture',expiresAt:2000,credentials}),
    verify:async e=>({subject:e.subject,expiresAt:e.expiresAt}),claim:claimVideoUploadAttemptCandidate,read,
    transport:()=>async r=>{
      calls++;assert.ok(!r.url.includes('/rest/posts'));
      if(r.url.endsWith('action=initializeUpload'))return {status:200,redirected:false,body:{value:{video:'urn:li:video:fixture',uploadUrlsExpireAt:50000,uploadToken:'',uploadInstructions:[{firstByte:0,lastByte:63,uploadUrl:'https://www.linkedin.com/dms-uploads/fixture?x=1'}]}}};
      if(r.method==='PUT'){assert.deepEqual(r.body,bytes);return {status:200,redirected:false,body:null,etag:'part-0'};}
      if(r.url.endsWith('action=finalizeUpload'))return {status:204,redirected:false,body:null};
      return {status:200,redirected:false,body:{id:'urn:li:video:fixture',owner,status:'AVAILABLE'}};
    }});
  return {root,store,shared,service,token,authorize,signal,executor,clock,resolveIdentity,read,calls:()=>calls,expire:()=>{now=901000;},change:()=>{changed=true;},revoke:()=>{revoked=true;}};
}
test('independent browser upload approval persists and permits only one journaled asset upload',async()=>{
  await fixture(async f=>{
    const p=await f.service.prepare(descriptor,f.authorize,f.signal);
    await assert.rejects(f.executor(p.planId,p.hash,f.authorize,f.signal));assert.equal(f.calls(),0);
    const v=await f.service.review(ui,f.token,p.planId,f.signal);
    assert.equal(v.hash,p.hash);assert.equal(v.publicationEnabled,false);
    await assert.rejects(f.service.approve(ui,f.token,p.planId,p.hash,v.csrf,'publish',f.signal));
    const a=await f.service.approve(ui,f.token,p.planId,p.hash,v.csrf,'upload-only',f.signal);assert.equal(a.state,'upload-approved');
    await assert.rejects(f.service.approve(ui,f.token,p.planId,p.hash,v.csrf,'upload-only',f.signal));
    const grant=await f.store.readGrant(p.planId);assert.equal(grant.publicationEnabled,false);
    const out=await f.executor(p.planId,p.hash,f.authorize,f.signal);assert.equal(out.state,'available');assert.equal(out.publicationEnabled,false);
    await assert.rejects(f.executor(p.planId,p.hash,f.authorize,f.signal));assert.equal(f.calls(),4);
    for(const name of await readdir(f.root))assert.ok(!(await readFile(join(f.root,name),'utf8')).includes('fixture-token'));
  });
});
test('upload approval denies foreign scope, cross-action CSRF, changed identity and expiry',async()=>{
  await fixture(async f=>{
    await assert.rejects(f.service.prepare(descriptor,async()=>({...access,scopes:['social:read']}),f.signal));
    const p=await f.service.prepare(descriptor,f.authorize,f.signal),v=await f.service.review(ui,f.token,p.planId,f.signal);
    const wrong=scopedOwnerSession(f.shared,'video-review').issue(f.token,{draftId:p.planId,planId:p.planId,hash:p.hash,expiresAt:p.expiresAt});
    await assert.rejects(f.service.approve(ui,f.token,p.planId,p.hash,wrong,'upload-only',f.signal));
    await assert.rejects(f.service.approve(ui,f.token,p.planId,p.hash,v.csrf,'upload-only',f.signal));
    const next=await f.service.review(ui,f.token,p.planId,f.signal);
    await f.service.approve(ui,f.token,p.planId,p.hash,next.csrf,'upload-only',f.signal);
    await assert.rejects(f.executor(p.planId,'f'.repeat(64),f.authorize,f.signal));
    f.change();await assert.rejects(f.executor(p.planId,p.hash,f.authorize,f.signal));
    f.expire();await assert.rejects(f.executor(p.planId,p.hash,f.authorize,f.signal));assert.equal(f.calls(),0);
  });
});

test('upload browser uses an independent native form and records authorization without transfer',async()=>{
  await fixture(async f=>{
    const p=await f.service.prepare(descriptor,f.authorize,f.signal);
    const sessions=scopedOwnerSession(f.shared,'video-review');
    const review=new OwnerVideoReviewService({sessions,now:f.clock,readPlan:async()=>null,resolveIdentity:f.resolveIdentity,
      readUploadedReceipt:async()=>{throw Error('no upload');},recordReview:async()=>{throw Error('no review');}});
    const web=new OwnerVideoWeb(sessions,review,undefined,{service:f.service,preview:new OwnerVideoPreviewCandidate(f.service,f.read)});
    const cookie='__Host-smm-owner='+f.token,origin='https://social.kairoseth.com';
    const u='/owner/video/upload/review?planId='+p.planId;
    const form=await web.handle({method:'GET',url:u,cookie,signal:f.signal});assert.equal(form.status,200);
    const html=String(form.body);assert.match(html,/Autorizar únicamente la subida/);assert.match(html,/<video controls/);
    const csrf=/name="csrf" value="([a-f0-9]{64})"/.exec(html)?.[1];assert.ok(csrf);
    const media=await web.handle({method:'GET',url:'/owner/video/upload/media?'+new URLSearchParams({planId:p.planId,hash:p.hash}),cookie,signal:f.signal,range:'bytes=0-15',fetchSite:'same-origin'});
    assert.equal(media.status,206);assert.deepEqual(media.body,bytes.subarray(0,16));
    const post={method:'POST',url:'/owner/video/upload/approve',cookie,contentType:'application/x-www-form-urlencoded',signal:f.signal,body:new URLSearchParams({planId:p.planId,hash:p.hash,csrf,confirm:'upload-only'}).toString()};
    assert.equal((await web.handle({...post,origin:'null'})).status,403);
    assert.equal((await web.handle({...post,origin})).status,200);
    assert.equal(f.calls(),0);assert.equal((await f.store.readGrant(p.planId)).publicationEnabled,false);
  });
});
test('bounded upload job requires apply scope, persists marker, reports outcome and never repeats',async()=>{
  await fixture(async f=>{
    const p=await f.service.prepare(descriptor,f.authorize,f.signal),v=await f.service.review(ui,f.token,p.planId,f.signal);
    await f.service.approve(ui,f.token,p.planId,p.hash,v.csrf,'upload-only',f.signal);
    const jobs=createVideoUploadJobs({store:f.store,execute:f.executor,resolveIdentity:f.resolveIdentity,now:f.clock});
    const apply=async()=>({...await f.authorize(),scopes:['social:read','social:draft','social:apply']});
    await assert.rejects(jobs.start(p.planId,p.hash,f.authorize,f.signal));
    assert.equal((await jobs.status(p.planId,f.authorize)).state,'not-started');
    const started=await jobs.start(p.planId,p.hash,apply,f.signal);assert.equal(started.state,'started');
    const until=Date.now()+5000;
    while((await jobs.status(p.planId,f.authorize)).state==='running'&&Date.now()<until)await new Promise(ok=>setTimeout(ok,10));
    assert.equal((await jobs.status(p.planId,f.authorize)).state,'available');
    await jobs.close();assert.equal(f.calls(),4);
    const restarted=createVideoUploadJobs({store:f.store,execute:f.executor,resolveIdentity:f.resolveIdentity,now:f.clock});
    await assert.rejects(restarted.start(p.planId,p.hash,apply,f.signal));assert.equal((await restarted.status(p.planId,f.authorize)).state,'available');await restarted.close();
    assert.equal(f.calls(),4);
  });
});
