// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { McpResourcePolicy } from '../src/auth/mcp-resource.ts';
import { startOAuthHttpLab } from '../src/mcp/oauth-http-lab.ts';
import type { PublicationService } from '../src/service/publication-service.ts';
const cfg={resource:'https://social.example.test/mcp',issuer:'https://identity.example.test/'};
const deniedService=new Proxy({} as PublicationService,{get(){throw Error('publication must not be accessed');}});
const file={file_id:'synthetic-id',download_url:'https://example.invalid/file?secret=synthetic-secret',mime_type:'image/png'};
function policy(enabled:boolean){
  return new McpResourcePolicy(cfg,{connectionOnly:true,draftOnly:true,fileProbe:enabled,
    introspect:async token=>({active:token==='valid'||token==='no-read',iss:cfg.issuer,sub:'synthetic-owner',aud:cfg.resource,exp:Math.floor(Date.now()/1000)+60,scope:token==='no-read'?'social:draft':'social:read'}),
    resolveBinding:async()=>({actorId:'smm-owner',workspaceId:'smm-owner-workspace',enabled:true})});
}
async function rpc(url:URL,method:string,params:unknown={},token?:string){
  const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
  return {status:r.status,body:await r.json()};
}
test('real HTTP OAuth diagnostic exposes only status and reference probe, with no transfer or publish',async()=>{
  const app=await startOAuthHttpLab(deniedService,policy(true),{connectionOnly:true,draftOnly:true,fileProbe:true});
  try{
    assert.equal((await rpc(app.url,'tools/list')).status,401);
    const list=await rpc(app.url,'tools/list',{},'valid');
    assert.equal(list.status,200);
    assert.deepEqual(list.body.result.tools.map((t:{name:string})=>t.name).sort(),['social_check_image_reference','social_get_status']);
    const probe=list.body.result.tools.find((t:{name:string})=>t.name==='social_check_image_reference');
    assert.deepEqual(probe._meta['openai/fileParams'],['image']);
    const invoke=(token:string)=>rpc(app.url,'tools/call',{name:'social_check_image_reference',arguments:{image:file}},token);
    assert.equal((await invoke('no-read')).status,403);
    const r=await invoke('valid');assert.equal(r.status,200);
    assert.equal(r.body.result.isError,undefined);
    const data=JSON.parse(r.body.result.content[0].text);
    assert.deepEqual(data,{referenceReceived:true,declaredImageMime:'image/png',bytesRetrieved:false,provenanceVerified:false,publicationEnabled:false});
    assert.ok(!JSON.stringify(r).includes('synthetic-secret'));
    for(const name of ['social_apply_publish','social_apply_image_publish','social_create_draft','social_upload_image'])assert.equal((await rpc(app.url,'tools/call',{name,arguments:{}},'valid')).status,403);
  }finally{await app.close();}
});
test('default status is unchanged; mismatched and publication policies cannot enable probe',async()=>{
  const p=policy(false);
  await assert.rejects(startOAuthHttpLab(deniedService,p,{connectionOnly:true,draftOnly:true,fileProbe:true}));
  await assert.rejects(startOAuthHttpLab(deniedService,policy(true),{connectionOnly:true,draftOnly:true}));
  assert.throws(()=>new McpResourcePolicy(cfg,{fileProbe:true,linkedInPublication:true,introspect:async()=>null,resolveBinding:async()=>null}));
  const app=await startOAuthHttpLab(deniedService,p,{connectionOnly:true,draftOnly:true});
  try{
    const list=await rpc(app.url,'tools/list',{},'valid');
    assert.deepEqual(list.body.result.tools.map((t:{name:string})=>t.name),['social_get_status']);
    assert.equal((await rpc(app.url,'tools/call',{name:'social_check_image_reference',arguments:{image:file}},'valid')).status,403);
  }finally{await app.close();}
});
