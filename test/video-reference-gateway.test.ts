// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { McpResourcePolicy } from '../src/auth/mcp-resource.ts';
import { startOAuthHttpLab } from '../src/mcp/oauth-http-lab.ts';
import type { PublicationService } from '../src/service/publication-service.ts';
import type { LinkedInDraftService } from '../src/service/linkedin-drafts.ts';
import type { LinkedInApprovalService } from '../src/service/linkedin-approval.ts';
const cfg={resource:'https://social.example.test/mcp',issuer:'https://issuer.example.test/'};
const probe='social_check_video_reference';
const file={file_id:'fixture',download_url:'https://example.invalid/video?secret=private-fixture',mime_type:'video/mp4'};
function fixture(enabled:boolean){
  let scope='social:read',active=true,actor='smm-owner',reads=0,revokeOnRead=0;
  const policy=new McpResourcePolicy(cfg,{linkedInPublication:true,integratedMedia:true,videoReferenceProbe:enabled,
    introspect:async()=>({active:active&&++reads!==revokeOnRead,iss:cfg.issuer,sub:'fixture',aud:cfg.resource,exp:Math.floor(Date.now()/1000)+60,scope}),
    resolveBinding:async()=>({actorId:actor,workspaceId:'smm-owner-workspace',enabled:true})});
  const noCall=()=>{throw Error('unexpected service access');};
  const svc=new Proxy({} as PublicationService,{get:noCall});
  const drafts=new Proxy({} as LinkedInDraftService,{get:noCall});
  const execution=new Proxy({} as LinkedInApprovalService,{get(_t,k){if(k==='executionEnabled')return true;return noCall;}});
  const options={linkedInDrafts:drafts,linkedInExecution:execution,integratedMedia:{register:()=>{}},videoReferenceProbe:enabled};
  return {policy,svc,options,setScope:(s:string)=>{scope=s;},setActor:(s:string)=>{actor=s;},revoke:()=>{active=false;},revokeAtFreshCheck:()=>{revokeOnRead=reads+2;}};
}
async function rpc(url:URL,method:string,params:unknown={},auth=true){
  const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream',...(auth?{authorization:'Bearer fixture'}:{})},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
  return {status:r.status,body:await r.json()};
}
test('video reference is opt-in only, with unchanged OAuth metadata and existing tool permissions',async()=>{
  const off=fixture(false),on=fixture(true);
  assert.deepEqual(off.policy.metadata(),on.policy.metadata());
  assert.equal((await off.policy.authorize('Bearer fixture',probe)).ok,false);
  assert.equal((await on.policy.authorize('Bearer fixture',probe)).ok,true);
  for(const scope of ['social:read','social:read social:draft','social:read social:draft social:apply social:media:ingest']){
    off.setScope(scope);on.setScope(scope);
    for(const t of ['social_create_draft','social_preview_post','social_apply_publish','social_ingest_image','social_apply_image_publish'])
      assert.equal((await off.policy.authorize('Bearer fixture',t)).ok,(await on.policy.authorize('Bearer fixture',t)).ok);
  }
  for(const t of ['social_ingest_video','social_apply_video_publish','social_create_video_draft'])assert.equal((await on.policy.authorize('Bearer fixture',t)).ok,false);
  assert.throws(()=>new McpResourcePolicy(cfg,{videoReferenceProbe:true,introspect:async()=>null,resolveBinding:async()=>null}));
  await assert.rejects(startOAuthHttpLab(off.svc,off.policy,{...off.options,videoReferenceProbe:true}));
  await assert.rejects(startOAuthHttpLab(on.svc,on.policy,{...on.options,videoReferenceProbe:false}));
});
test('HTTP tool discovery and invocation add only the probe and enforce fresh authorization',async()=>{
  const off=fixture(false),on=fixture(true);
  const a=await startOAuthHttpLab(off.svc,off.policy,off.options);
  try{
    const b=await startOAuthHttpLab(on.svc,on.policy,on.options);
    try{
      assert.equal((await rpc(b.url,'tools/list',{},false)).status,401);
      const old=(await rpc(a.url,'tools/list')).body.result.tools.map((x:{name:string})=>x.name).sort();
      const next=(await rpc(b.url,'tools/list')).body.result.tools.map((x:{name:string})=>x.name).sort();
      assert.deepEqual(next,[...old,probe].sort());
      const invoke=(url:URL)=>rpc(url,'tools/call',{name:probe,arguments:{video:file}});
      assert.equal((await invoke(a.url)).status,403);
      const r=await invoke(b.url);assert.equal(r.status,200);assert.notEqual(r.body.result.isError,true);
      assert.deepEqual(JSON.parse(r.body.result.content[0].text),{referenceReceived:true,declaredType:'mp4',targetClass:'unreviewed',bytesRetrieved:false,provenanceVerified:false,publicationEnabled:false});
      assert.ok(!JSON.stringify(r).includes('private-fixture'));
      on.setActor('foreign');assert.equal((await invoke(b.url)).body.result.isError,true);on.setActor('smm-owner');
      on.setScope('social:draft');assert.equal((await invoke(b.url)).status,403);on.setScope('social:read');
      on.revokeAtFreshCheck();const revoked=await invoke(b.url);assert.equal(revoked.body.result.isError,true);
      on.revoke();assert.equal((await invoke(b.url)).status,401);
    }finally{await b.close();}
  }finally{await a.close();}
});
