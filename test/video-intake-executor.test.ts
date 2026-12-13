// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,realpath,mkdir,chmod,writeFile,rm,unlink,stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createVideoIntakeExecutorCandidate } from '../src/service/video-intake-executor.ts';
import { readVideoPolicyCandidate,createVideoAuthorityCandidate } from '../src/runtime/routine-video-policy.ts';
import { openVideoIntakeApprovalCandidate } from '../src/runtime/video-intake-approval.ts';
import { ROUTINE_MEDIA_HOST } from '../src/runtime/routine-media-policy.ts';
import { MEDIA_SCOPE } from '../src/auth/media-scope.ts';
import { McpResourcePolicy } from '../src/auth/mcp-resource.ts';
const host=ROUTINE_MEDIA_HOST;
const video={download_url:'https://'+host+'/synthetic/video.mp4?fixture=1',file_id:'fixture-file',mime_type:'video/mp4'};
const access={context:{actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'mcp' as const},scopes:['social:read',MEDIA_SCOPE]};
const receipt=Object.freeze({version:1,state:'queued',decoderVerified:false,publicationEnabled:false});
async function fixture(fn:(root:string,authority:string)=>Promise<void>){
  const root=await mkdtemp(join(await realpath(tmpdir()),'smm-vgateway-'));
  const authority=join(root,'authority');
  try{
    await mkdir(authority,{mode:0o755});await chmod(authority,0o755);
    const now=Date.now();
    await writeFile(join(root,'routine-video.json'),JSON.stringify({mode:'owner-confirmed-video-v1',epoch:'a'.repeat(64),host,ingestionEnabled:true}),{mode:0o600});
    await writeFile(join(authority,'video-intake-approval.json'),JSON.stringify({version:1,purpose:'receive-only',approvalId:'b'.repeat(64),sha256:'c'.repeat(64),byteLength:149254193,issuedAt:now,expiresAt:now+120000}),{mode:0o444});
    // Creation mode is filtered by the caller's umask (OVH uses 077).
    // Only the synthetic fixture is chmod'ed; production guards stay strict.
    const approvalFile=join(authority,'video-intake-approval.json');
    await chmod(approvalFile,0o444);
    assert.equal((await stat(approvalFile)).mode&0o7777,0o444);
    await fn(root,authority);
  }finally{await rm(root,{recursive:true,force:true});}
}
function executor(root:string,authority:string,forward:typeof import('../src/providers/chatgpt-video-download.ts').forwardInstalledVideoCandidate){
  return createVideoIntakeExecutorCandidate(root,{readPolicy:readVideoPolicyCandidate,createAuthority:createVideoAuthorityCandidate,
    readApproval:()=>openVideoIntakeApprovalCandidate(authority,Date.now,process.getuid!()),forward});
}
test('owner gateway takes approved size and digest only from independent file',async()=>{
  await fixture(async(root,authority)=>{
    let calls=0,checks=0;
    const run=executor(root,authority,async(url,h,mime,approved,check,signal)=>{
      calls++;assert.equal(url,video.download_url);assert.equal(h,host);assert.equal(mime,'video/mp4');
      assert.deepEqual(approved,{sha256:'c'.repeat(64),byteLength:149254193});
      assert.equal(signal?.aborted,false);await check();await check();return receipt;
    });
    for(const a of [{...access,scopes:['social:read']},{...access,context:{...access.context,actorId:'foreign'}},{...access,context:{...access.context,workspaceId:'foreign'}}]){
      await assert.rejects(run(video,async()=>a));
    }
    await assert.rejects(run({...video,download_url:'https://example.invalid/video.mp4?q=1'},async()=>access));
    assert.equal(calls,0);
    assert.deepEqual(await run(video,async()=>{checks++;return access;}),{state:'queued',decoderVerified:false,publicationEnabled:false});
    assert.equal(calls,1);assert.ok(checks>=3);
  });
});
test('revoked independent approval and final OAuth denial do not return success',async()=>{
  await fixture(async(root,authority)=>{
    let entered=false;
    const run=executor(root,authority,async(_url,_host,_mime,_approved,check)=>{
      entered=true;
      await unlink(join(authority,'video-intake-approval.json'));
      await check();return receipt;
    });
    await assert.rejects(run(video,async()=>access));
    assert.equal(entered,true);
  });
  await fixture(async(root,authority)=>{
    let revoked=false;
    const run=executor(root,authority,async()=>{revoked=true;return receipt;});
    await assert.rejects(run(video,async()=>revoked?{...access,scopes:['social:read']}:access));
    assert.equal(revoked,true);
  });
});
test('one active gateway intake and pre-aborted input are rejected',async()=>{
  await fixture(async(root,authority)=>{
    let release!:()=>void,entered!:()=>void;
    const wait=new Promise<void>(ok=>release=ok),ready=new Promise<void>(ok=>entered=ok);
    const run=executor(root,authority,async()=>{entered();await wait;return receipt;});
    const c=new AbortController();c.abort();
    await assert.rejects(run(video,async()=>access,c.signal));
    const first=run(video,async()=>access);
    await ready;
    try{await assert.rejects(run(video,async()=>access));}
    finally{release();}
    await first;
  });
});
test('video intake scope is opt-in and does not change resource metadata',async()=>{
  const resource='https://social.example/mcp',issuer='https://auth.example/realms/smm';
  let scopes='social:read '+MEDIA_SCOPE;
  const deps={introspect:async()=>({active:true,iss:issuer,sub:'owner',aud:resource,exp:Math.floor(Date.now()/1000)+60,scope:scopes}),
    resolveBinding:async()=>({actorId:'smm-owner',workspaceId:'smm-owner-workspace',enabled:true}),
    integratedMedia:true,linkedInPublication:true,videoReferenceProbe:true,videoStatus:true};
  const old=new McpResourcePolicy({resource,issuer},deps);
  const next=new McpResourcePolicy({resource,issuer},{...deps,videoIntake:true});
  assert.deepEqual(old.metadata(),next.metadata());
  assert.equal((await old.authorize('Bearer fixture','social_ingest_video')).ok,false);
  assert.equal((await next.authorize('Bearer fixture','social_ingest_video')).ok,true);
  scopes='social:read';
  assert.equal((await next.authorize('Bearer fixture','social_ingest_video')).ok,false);
  assert.throws(()=>new McpResourcePolicy({resource,issuer},{...deps,videoStatus:false,videoIntake:true}));
});
