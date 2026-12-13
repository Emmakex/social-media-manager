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
