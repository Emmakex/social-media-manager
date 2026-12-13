// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { McpResourcePolicy } from '../src/auth/mcp-resource.ts';
import { MEDIA_SCOPE } from '../src/auth/media-scope.ts';
import { startOAuthHttpLab } from '../src/mcp/oauth-http-lab.ts';
import type { PublicationService } from '../src/service/publication-service.ts';
import type { LinkedInDraftService } from '../src/service/linkedin-drafts.ts';
import type { LinkedInApprovalService } from '../src/service/linkedin-approval.ts';
import type { VideoIntakeExecutor } from '../src/service/video-intake-executor.ts';
import { ROUTINE_MEDIA_HOST } from '../src/runtime/routine-media-policy.ts';
const cfg={resource:'https://social.example.test/mcp',issuer:'https://issuer.example.test/'};
const tool='social_ingest_video';
const video={download_url:'https://'+ROUTINE_MEDIA_HOST+'/synthetic/video.mp4?fixture=1',file_id:'fixture-file',mime_type:'video/mp4'};
function fixture(enabled:boolean){
  let actor='smm-owner',workspace='smm-owner-workspace',scope='social:read '+MEDIA_SCOPE,checks=0,revokeAt=0,calls=0;
  const policy=new McpResourcePolicy(cfg,{linkedInPublication:true,integratedMedia:true,videoReferenceProbe:true,videoStatus:true,videoIntake:enabled,
    introspect:async()=>({active:++checks!==revokeAt,iss:cfg.issuer,sub:'fixture',aud:cfg.resource,exp:Math.floor(Date.now()/1000)+60,scope}),
    resolveBinding:async()=>({actorId:actor,workspaceId:workspace,enabled:true})});
  const noCall=()=>{throw Error('unexpected service access');};
  const svc=new Proxy({} as PublicationService,{get:noCall});
  const drafts=new Proxy({} as LinkedInDraftService,{get:noCall});
  const execution=new Proxy({} as LinkedInApprovalService,{get(_t,k){if(k==='executionEnabled')return true;return noCall;}});
  const ingest:VideoIntakeExecutor=async(v,authorize,signal)=>{
    calls++;assert.deepEqual(v,video);assert.equal(signal?.aborted,false);await authorize();
    return {state:'queued',decoderVerified:false,publicationEnabled:false,private:'never return'};
  };
  return {policy,svc,options:{linkedInDrafts:drafts,linkedInExecution:execution,integratedMedia:{register:()=>{}},
    videoReferenceProbe:true,videoStatus:async()=>({version:1,state:'idle',ingestionEnabled:false,publicationEnabled:false}),
    videoIntake:enabled?ingest:undefined},calls:()=>calls,setActor:(s:string)=>{actor=s;},setWorkspace:(s:string)=>{workspace=s;},
    setScope:(s:string)=>{scope=s;},revokeOn:(n:number)=>{revokeAt=checks+n;}};
}
async function rpc(url:URL,method:string,params:unknown={},auth=true){
  const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream',...(auth?{authorization:'Bearer fixture'}:{})},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
  return {status:r.status,body:await r.json()};
}
test('HTTP video intake mode adds exactly one tool, keeps scopes and rejects unauthorized calls',async()=>{
  const off=fixture(false),on=fixture(true);
  assert.deepEqual(off.policy.metadata(),on.policy.metadata());
  await assert.rejects(startOAuthHttpLab(off.svc,off.policy,{...off.options,videoIntake:on.options.videoIntake}));
  const a=await startOAuthHttpLab(off.svc,off.policy,off.options);
  try{
    const b=await startOAuthHttpLab(on.svc,on.policy,on.options);
    try{
      const names=async(url:URL)=>(await rpc(url,'tools/list')).body.result.tools.map((x:{name:string})=>x.name).sort();
      assert.deepEqual(await names(b.url),[...await names(a.url),tool].sort());
      const invoke=(url:URL,args:unknown={video})=>rpc(url,'tools/call',{name:tool,arguments:args});
      assert.equal((await invoke(a.url)).status,403);
      assert.equal((await rpc(b.url,'tools/list',{},false)).status,401);
      on.setScope('social:read');assert.equal((await invoke(b.url)).status,403);on.setScope('social:read '+MEDIA_SCOPE);
      on.setActor('foreign');assert.equal((await invoke(b.url)).body.result.isError,true);on.setActor('smm-owner');
      on.setWorkspace('foreign');assert.equal((await invoke(b.url)).body.result.isError,true);on.setWorkspace('smm-owner-workspace');
      for(const args of [{video,sha256:'a'.repeat(64)},{video:{...video,mime_type:'image/png'}},{video:{...video,path:'/tmp/private'}}]){
        assert.equal((await invoke(b.url,args)).body.result.isError,true);
      }
      on.revokeOn(2);assert.equal((await invoke(b.url)).body.result.isError,true);assert.equal(on.calls(),0);
      const r=await invoke(b.url);
      assert.equal(r.status,200);assert.deepEqual(JSON.parse(r.body.result.content[0].text),{state:'queued',decoderVerified:false,publicationEnabled:false});
      assert.equal(on.calls(),1);
      on.revokeOn(4);assert.equal((await invoke(b.url)).body.result.isError,true);assert.equal(on.calls(),2);
    }finally{await b.close();}
  }finally{await a.close();}
});

test('video review mode requires draft scope and exposes one review-only MCP draft tool',async()=>{
  const off=fixture(true);
  const {createVideoDraftCandidate}=await import('../src/service/video-draft-candidate.ts');
  let scope='social:read',calls=0;
  const policy=new McpResourcePolicy(cfg,{linkedInPublication:true,integratedMedia:true,videoReferenceProbe:true,videoStatus:true,videoIntake:true,videoReview:true,
    introspect:async()=>({active:true,iss:cfg.issuer,sub:'fixture',aud:cfg.resource,exp:Math.floor(Date.now()/1000)+60,scope}),
    resolveBinding:async()=>({actorId:'smm-owner',workspaceId:'smm-owner-workspace',enabled:true})});
  const identity={accountId:'linkedin-personal:'+'a'.repeat(64),owner:'urn:li:person:fixture'};
  const {parseVideoPlan}=await import('../src/core/linkedin-video-plan.ts');
  const create=createVideoDraftCandidate({drafts:{async create(v){calls++;return parseVideoPlan(v);}},
    resolveIdentity:async()=>identity,readUploadedReceipt:async(_owner,d)=>({...d,owner:identity.owner,video:'urn:li:video:fixture',parts:1}),
    readRange:async()=>Buffer.alloc(16)});
  await assert.rejects(startOAuthHttpLab(off.svc,policy,off.options),/video review mode mismatch/);
  const a=await startOAuthHttpLab(off.svc,off.policy,off.options),b=await startOAuthHttpLab(off.svc,policy,{...off.options,videoDraft:create});
  try{
    const names=async(url:URL)=>(await rpc(url,'tools/list')).body.result.tools.map((x:{name:string})=>x.name).sort();
    const name='social_create_video_draft';
    assert.deepEqual(await names(b.url),[...await names(a.url),name].sort());
    const args={title:'Fixture',text:'Exact full caption',sha256:'b'.repeat(64),byteLength:32};
    const invoke=(url:URL)=>rpc(url,'tools/call',{name,arguments:args});
    assert.equal((await invoke(a.url)).status,403);
    assert.equal((await invoke(b.url)).status,403);assert.equal(calls,0);
    scope='social:read social:draft';
    const result=await invoke(b.url);assert.equal(result.status,200);
    const v=JSON.parse(result.body.result.content[0].text);assert.equal(v.state,'drafted');assert.equal(v.publicationEnabled,false);assert.equal(calls,1);
    assert.equal((await rpc(b.url,'tools/call',{name:'social_apply_video_publish',arguments:{}})).status,403);
  }finally{await Promise.all([a.close(),b.close()]);}
});

test('explicit video upload mode adds exactly three tools without granting publication',async()=>{
  const off=fixture(true);
  let scope='social:read social:draft',actor='smm-owner',prepares=0,starts=0;
  const policy=new McpResourcePolicy(cfg,{linkedInPublication:true,integratedMedia:true,videoReferenceProbe:true,videoStatus:true,videoIntake:true,videoReview:true,videoUpload:true,
    introspect:async()=>({active:true,iss:cfg.issuer,sub:'fixture',aud:cfg.resource,exp:Math.floor(Date.now()/1000)+60,scope}),
    resolveBinding:async()=>({actorId:actor,workspaceId:'smm-owner-workspace',enabled:true})});
  const baseline=new McpResourcePolicy(cfg,{linkedInPublication:true,integratedMedia:true,videoReferenceProbe:true,videoStatus:true,videoIntake:true,videoReview:true,
    introspect:async()=>({active:true,iss:cfg.issuer,sub:'fixture',aud:cfg.resource,exp:Math.floor(Date.now()/1000)+60,scope}),
    resolveBinding:async()=>({actorId:actor,workspaceId:'smm-owner-workspace',enabled:true})});
  const {requireUploadMcpOwner}=await import('../src/service/video-upload-approval-service.ts');
  const planId='12345678-1234-4234-8234-123456789abc',hash='b'.repeat(64);
  const videoDraft=async()=>({draftId:planId,planId,reviewUrl:'https://social.kairoseth.com/owner/video/review?draftId='+planId+'&planId='+planId,expiresAt:Date.now()+60000,state:'drafted' as const,publicationEnabled:false as const});
  const videoUpload:import('../src/mcp/video-upload-tools.ts').VideoUploadTools={
    prepare:async(v,authorize,signal)=>{
      requireUploadMcpOwner(await authorize());assert.equal(signal.aborted,false);prepares++;
      return {planId,hash,sha256:v.sha256,byteLength:v.byteLength,expiresAt:Date.now()+60000,account:'linkedin-personal',purpose:'upload-only',publicationEnabled:false};
    },
    jobs:{
      async start(id,h,authorize,signal){
        const a=await authorize();requireUploadMcpOwner(a);assert.ok(a.scopes.includes('social:apply'));assert.equal(signal.aborted,false);
        assert.equal(id,planId);assert.equal(h,hash);starts++;return {planId:id,state:'started',publicationEnabled:false,retryAllowed:false};
      },
      async status(id,authorize){const a=await authorize();assert.equal(a.context.actorId,'smm-owner');return {planId:id,state:'not-started',publicationEnabled:false,retryAllowed:false};},
      async close(){}
    }
  };
  assert.deepEqual(baseline.metadata(),policy.metadata());
  await assert.rejects(startOAuthHttpLab(off.svc,policy,{...off.options,videoDraft}),/video upload mode mismatch/);
  const a=await startOAuthHttpLab(off.svc,baseline,{...off.options,videoDraft});
  const b=await startOAuthHttpLab(off.svc,policy,{...off.options,videoDraft,videoUpload});
  try{
    const names=async(url:URL)=>(await rpc(url,'tools/list')).body.result.tools.map((x:{name:string})=>x.name).sort();
    const added=['social_prepare_video_upload','social_start_video_upload','social_get_video_upload_status'];
    assert.deepEqual(await names(b.url),[...await names(a.url),...added].sort());
    const call=(name:string,args:unknown,url=b.url)=>rpc(url,'tools/call',{name,arguments:args});
    assert.equal((await call(added[0],{sha256:hash,byteLength:32},a.url)).status,403);
    scope='social:read';assert.equal((await call(added[0],{sha256:hash,byteLength:32})).status,403);
    scope='social:read social:draft';actor='foreign';
    assert.equal((await call(added[0],{sha256:hash,byteLength:32})).body.result.isError,true);
    actor='smm-owner';assert.equal(prepares,0);
    const prepared=await call(added[0],{sha256:hash,byteLength:32});
    assert.equal(JSON.parse(prepared.body.result.content[0].text).publicationEnabled,false);assert.equal(prepares,1);
    assert.equal((await call(added[1],{planId,hash})).status,403);assert.equal(starts,0);
    scope='social:read social:draft social:apply';
    assert.equal(JSON.parse((await call(added[1],{planId,hash})).body.result.content[0].text).state,'started');assert.equal(starts,1);
    assert.equal(JSON.parse((await call(added[2],{planId})).body.result.content[0].text).publicationEnabled,false);
    assert.equal((await call('social_apply_video_publish',{planId,hash})).status,403);
  }finally{await Promise.all([a.close(),b.close()]);}
});
