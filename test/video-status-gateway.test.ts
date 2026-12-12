// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { McpResourcePolicy } from '../src/auth/mcp-resource.ts';
import { startOAuthHttpLab } from '../src/mcp/oauth-http-lab.ts';
import type { PublicationService } from '../src/service/publication-service.ts';
import type { LinkedInDraftService } from '../src/service/linkedin-drafts.ts';
import type { LinkedInApprovalService } from '../src/service/linkedin-approval.ts';
const cfg={resource:'https://social.example.test/mcp',issuer:'https://issuer.example.test/'};
const tool='social_get_video_status';
function fixture(enabled:boolean){
  let actor='smm-owner',workspace='smm-owner-workspace',scope='social:read',checks=0,revokeAt=0,reads=0,fail=false;
  const policy=new McpResourcePolicy(cfg,{linkedInPublication:true,integratedMedia:true,videoReferenceProbe:true,videoStatus:enabled,
    introspect:async()=>({active:++checks!==revokeAt,iss:cfg.issuer,sub:'fixture',aud:cfg.resource,exp:Math.floor(Date.now()/1000)+60,scope}),
    resolveBinding:async()=>({actorId:actor,workspaceId:workspace,enabled:true})});
  const noCall=()=>{throw Error('unexpected service access');};
  const svc=new Proxy({} as PublicationService,{get:noCall});
  const drafts=new Proxy({} as LinkedInDraftService,{get:noCall});
  const execution=new Proxy({} as LinkedInApprovalService,{get(_t,k){if(k==='executionEnabled')return true;return noCall;}});
  const read=async()=>{reads++;if(fail)throw Error('private path');return {version:1,state:'idle',nonce:'private nonce',ingestionEnabled:false,publicationEnabled:false};};
  const options={linkedInDrafts:drafts,linkedInExecution:execution,integratedMedia:{register:()=>{}},videoReferenceProbe:true,videoStatus:enabled?read:undefined};
  return {policy,svc,options,reads:()=>reads,setActor:(s:string)=>{actor=s;},setWorkspace:(s:string)=>{workspace=s;},
    setScope:(s:string)=>{scope=s;},revokeOn:(n:number)=>{revokeAt=checks+n;},fail:()=>{fail=true;}};
}
async function rpc(url:URL,method:string,params:unknown={},auth=true){
  const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream',...(auth?{authorization:'Bearer fixture'}:{})},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
  return {status:r.status,body:await r.json()};
}
test('status mode is explicit; existing reference mode and scopes are preserved',async()=>{
  const off=fixture(false),on=fixture(true);
  assert.deepEqual(off.policy.metadata(),on.policy.metadata());
  assert.equal((await off.policy.authorize('Bearer fixture',tool)).ok,false);
  assert.equal((await on.policy.authorize('Bearer fixture',tool)).ok,true);
  for(const name of ['social_check_video_reference','social_ingest_image','social_apply_publish','social_prepare_video','social_publish_video_post']){
    assert.equal((await off.policy.authorize('Bearer fixture',name)).ok,(await on.policy.authorize('Bearer fixture',name)).ok);
  }
  assert.throws(()=>new McpResourcePolicy(cfg,{videoStatus:true,introspect:async()=>null,resolveBinding:async()=>null}));
  await assert.rejects(startOAuthHttpLab(off.svc,off.policy,{...off.options,videoStatus:on.options.videoStatus}));
  await assert.rejects(startOAuthHttpLab(on.svc,on.policy,{...on.options,videoStatus:undefined}));
});
test('HTTP status tool adds exactly one read-only operation and enforces owner and fresh checks',async()=>{
  const off=fixture(false),on=fixture(true);
  const a=await startOAuthHttpLab(off.svc,off.policy,off.options);
  try{
    const b=await startOAuthHttpLab(on.svc,on.policy,on.options);
    try{
      const names=async(url:URL)=>(await rpc(url,'tools/list')).body.result.tools.map((x:{name:string})=>x.name).sort();
      assert.deepEqual(await names(b.url),[...await names(a.url),tool].sort());
      const invoke=(url:URL,args:unknown={})=>rpc(url,'tools/call',{name:tool,arguments:args});
      assert.equal((await invoke(a.url)).status,403);
      assert.equal((await rpc(b.url,'tools/list',{},false)).status,401);
      const r=await invoke(b.url);
      assert.equal(r.status,200);assert.deepEqual(JSON.parse(r.body.result.content[0].text),{state:'idle',ingestionEnabled:false,publicationEnabled:false});
      assert.equal(on.reads(),1);
      assert.equal((await invoke(b.url,{path:'/private'})).body.result.isError,true);assert.equal(on.reads(),1);
      on.setActor('foreign');assert.equal((await invoke(b.url)).body.result.isError,true);on.setActor('smm-owner');
      on.setWorkspace('foreign');assert.equal((await invoke(b.url)).body.result.isError,true);on.setWorkspace('smm-owner-workspace');
      on.setScope('social:draft');assert.equal((await invoke(b.url)).status,403);on.setScope('social:read');
      on.revokeOn(2);assert.equal((await invoke(b.url)).body.result.isError,true);assert.equal(on.reads(),1);
      on.revokeOn(3);assert.equal((await invoke(b.url)).body.result.isError,true);assert.equal(on.reads(),2);
      on.fail();const failed=await invoke(b.url);assert.equal(failed.body.result.isError,true);assert.ok(!JSON.stringify(failed).includes('private path'));
    }finally{await b.close();}
  }finally{await a.close();}
});
