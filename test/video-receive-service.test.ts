// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { OwnerSessions,scopedOwnerSession } from '../src/runtime/owner-session.ts';
import { createVideoReceiveService } from '../src/service/video-receive-service.ts';
import { parseVideoReceiveTrust,verifySignedVideoReceiveGrant } from '../src/runtime/video-receive-delegation.ts';
import { ROUTINE_MEDIA_HOST } from '../src/runtime/routine-media-policy.ts';
import { MEDIA_SCOPE } from '../src/auth/media-scope.ts';
const descriptor={sha256:'b'.repeat(64),byteLength:64};
const ui={actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'owner-ui' as const};
const access={context:{...ui,channel:'mcp' as const},scopes:['social:read',MEDIA_SCOPE]};
const video={file_id:'fixture-file',download_url:'https://'+ROUTINE_MEDIA_HOST+'/fixture/video.mp4?sig=fixture',mime_type:'video/mp4'};
async function fixture(){
  let now=1000,policyEpoch='a'.repeat(64),calls=0,identifications=0,revoked=false;
  const keys=generateKeyPairSync('ed25519'),trust=parseVideoReceiveTrust({version:1,mode:'delegated-receive-only',epoch:'c'.repeat(64),publicKey:keys.publicKey.export({format:'der',type:'spki'}).toString('base64')});
  const sessions=scopedOwnerSession(new OwnerSessions(async()=>true,()=>now),'video-receive'),token=await sessions.login('f'.repeat(64));assert.ok(token);
  const a=async()=>{if(revoked)throw Error();return access;};
  const service=createVideoReceiveService({sessions,readTrust:async()=>({trust,fingerprint:'fixture'}),readKey:async()=>keys.privateKey,
    policy:async()=>({host:ROUTINE_MEDIA_HOST,epoch:policyEpoch,ingestionEnabled:true}),status:async()=>({state:'idle'}),now:()=>now,
    identify:async(url,host,check,s)=>{identifications++;assert.equal(url,video.download_url);assert.equal(host,ROUTINE_MEDIA_HOST);assert.ok(!s.aborted);await check();return descriptor;},
    forward:async(url,host,g,check,s)=>{
      calls++;assert.equal(url,video.download_url);assert.equal(host,ROUTINE_MEDIA_HOST);assert.equal(g.approval.issuedAt,now);
      assert.equal(g.approval.expiresAt,now+120000);assert.equal(g.approval.sha256,descriptor.sha256);
      assert.ok(!s.aborted);verifySignedVideoReceiveGrant(g,trust,now);await check();return {state:'queued'};
    }});
  return {service,token,a,signal:new AbortController().signal,calls:()=>calls,identifications:()=>identifications,advance:()=>{now+=180000;},rotate:()=>{policyEpoch='d'.repeat(64);},revoke:()=>{revoked=true;}};
}
test('receive authorization requires explicit browser confirmation and mints short-lived grant at transfer, never twice',async()=>{
  const f=await fixture(),p=await f.service.prepare(descriptor,f.a,f.signal);
  await assert.rejects(f.service.receive(video,f.a,f.signal));
  const v=await f.service.review(ui,f.token,p.planId);
  await assert.rejects(f.service.approve(ui,f.token,p.planId,p.hash,v.csrf,'upload-only'));
  await f.service.approve(ui,f.token,p.planId,p.hash,v.csrf,'receive-only');
  assert.equal(f.calls(),0);f.advance();
  assert.equal((await f.service.receive(video,f.a,f.signal)).state,'queued');
  await assert.rejects(f.service.receive(video,f.a,f.signal));assert.equal(f.calls(),1);
});
test('receive rejects revoked policy, missing scope and foreign host before transfer',async()=>{
  const f=await fixture();
  await assert.rejects(f.service.prepare(descriptor,async()=>({...access,scopes:['social:read']}),f.signal));
  const p=await f.service.prepare(descriptor,f.a,f.signal),v=await f.service.review(ui,f.token,p.planId);
  await f.service.approve(ui,f.token,p.planId,p.hash,v.csrf,'receive-only');
  await assert.rejects(f.service.receive({...video,download_url:'https://foreign.example/file?sig=x'},f.a,f.signal));
  f.rotate();await assert.rejects(f.service.receive(video,f.a,f.signal));assert.equal(f.calls(),0);
});

test('attachment identification binds file ID and measured descriptor without storage or transfer before approval',async()=>{
  const f=await fixture(),p=await f.service.prepareAttachment(video,f.a,f.signal);
  assert.equal(p.identifiedFromAttachment,true);assert.equal(p.sha256,descriptor.sha256);assert.equal(p.byteLength,descriptor.byteLength);
  assert.equal(f.identifications(),1);assert.equal(f.calls(),0);
  assert.ok(!JSON.stringify(p).includes(video.file_id));assert.ok(!JSON.stringify(p).includes(video.download_url));
  await assert.rejects(f.service.receive(video,f.a,f.signal));
  const v=await f.service.review(ui,f.token,p.planId);await f.service.approve(ui,f.token,p.planId,p.hash,v.csrf,'receive-only');
  await assert.rejects(f.service.receive({...video,file_id:'different-file'},f.a,f.signal));
  assert.equal(f.calls(),0);assert.equal((await f.service.receive(video,f.a,f.signal)).state,'queued');
  assert.equal(f.calls(),1);assert.equal(f.identifications(),1);
});
