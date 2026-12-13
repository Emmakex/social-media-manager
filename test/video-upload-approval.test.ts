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
  return {root,store,shared,service,token,authorize,signal,executor,calls:()=>calls,expire:()=>{now=901000;},change:()=>{changed=true;},revoke:()=>{revoked=true;}};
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
