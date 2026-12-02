// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startMcpHttpLab } from '../src/mcp/http-lab.ts';
import { PublicationService } from '../src/service/publication-service.ts';
import type { Aggregate, StoredPlan } from '../src/storage/mongo-publication.ts';

function fixture(){
  const p:StoredPlan={id:'plan',accountId:'account',revision:1,text:'synthetic draft',visibility:'PUBLIC',expiresAt:100000,hash:'a'.repeat(64),state:'planned'};
  const d:Aggregate={_id:'draft',workspaceId:'lab-workspace',revision:1,text:p.text,plans:[p]};
  let calls=0;
  const service=new PublicationService({
    role:async(w,a)=>w==='lab-workspace'&&a==='lab-owner'?'owner':null,
    account:async(w,i)=>w==='lab-workspace'&&i==='account'?{id:i,workspaceId:w,enabled:true,provider:'mock'}:null,
    store:{
      create:async(w,text)=>({...structuredClone(d),workspaceId:w,text}),
      read:async(w,i)=>w===d.workspaceId&&i===d._id?structuredClone(d):null,
      plan:async()=>structuredClone(p),
      approve:async()=>{throw Error('not available in protocol lab');},
      claim:async()=>{throw Error('not approved');},
      finish:async()=>{throw Error('not approved');}
    },
    submitMock:async()=>{calls++;return {state:'accepted',providerId:'mock:receipt'};},
    now:()=>1000
  });
  return {service,calls:()=>calls,token:randomBytes(32).toString('hex')};
}
// Use Node's raw HTTP client for the Host guard: fetch/Undici may normalize Host.
async function statusWithHost(url:URL,token:string,host:string):Promise<number>{
  return new Promise((resolve,reject)=>{
    const req=request(url,{method:'POST',headers:{host,authorization:'Bearer '+token,'content-type':'application/json','content-length':'2'}},res=>{
      res.resume();
      res.once('end',()=>resolve(res.statusCode ?? 0));
      res.once('error',reject);
    });
    req.setTimeout(5000,()=>req.destroy(new Error('HTTP guard request timed out')));
    req.once('error',reject);
    req.end('{}');
  });
}
const identity={actorId:'lab-owner',workspaceId:'lab-workspace'};
function transport(url:URL,token:string){
  return new StreamableHTTPClientTransport(url,{requestInit:{headers:{authorization:'Bearer '+token}}});
}
test('official SDK client discovers five tools and invokes draft and preview over HTTP',async()=>{
  const f=fixture();const lab=await startMcpHttpLab(f.service,identity,f.token);
  const client=new Client({name:'synthetic-test-client',version:'0.1.0'});
  try{
    await client.connect(transport(lab.url,f.token));
    const list=await client.listTools();
    assert.deepEqual(list.tools.map(t=>t.name).sort(),['social_apply_publish','social_create_draft','social_get_receipt','social_plan_publish','social_preview_post']);
    const created=await client.callTool({name:'social_create_draft',arguments:{text:'synthetic text'}});
    assert.notEqual(created.isError,true);
    const preview=await client.callTool({name:'social_preview_post',arguments:{draftId:'draft',planId:'plan'}});
    assert.notEqual(preview.isError,true);
    assert.equal(f.calls(),0);
  }finally{await client.close();await lab.close();}
});
test('HTTP rejects missing credentials, wrong token, origin, host and unsupported methods',async()=>{
  const f=fixture();const lab=await startMcpHttpLab(f.service,identity,f.token);
  try{
    assert.equal((await fetch(lab.url,{method:'POST'})).status,401);
    assert.equal((await fetch(lab.url,{method:'POST',headers:{authorization:'Bearer '+randomBytes(32).toString('hex')}})).status,401);
    assert.equal((await fetch(lab.url,{method:'POST',headers:{authorization:'Bearer '+f.token,origin:'https://invalid.example'}})).status,403);
    assert.equal(await statusWithHost(lab.url,f.token,'invalid.example'),403);
    // Same request with the correct Host must reach the protocol layer.
    const protocolStatus=await statusWithHost(lab.url,f.token,lab.url.host);
    assert.notEqual(protocolStatus,403);
    assert.notEqual(protocolStatus,401);
    assert.equal((await fetch(lab.url,{headers:{authorization:'Bearer '+f.token}})).status,405);
    assert.equal(f.calls(),0);
  }finally{await lab.close();}
});
test('MCP cannot approve, spoof actor or execute an unapproved plan',async()=>{
  const f=fixture();const lab=await startMcpHttpLab(f.service,identity,f.token);
  const client=new Client({name:'synthetic-test-client',version:'0.1.0'});
  try{
    await client.connect(transport(lab.url,f.token));
    const result=await client.callTool({name:'social_apply_publish',arguments:{draftId:'draft',planId:'plan',hash:'a'.repeat(64)}});
    assert.equal(result.isError,true);
    const spoof=await client.callTool({name:'social_create_draft',arguments:{text:'synthetic',actorId:'other'}}).catch(()=>({isError:true}));
    assert.equal(spoof.isError,true);
    const approve=await client.callTool({name:'social_approve',arguments:{}}).catch(()=>({isError:true}));
    assert.equal(approve.isError,true);
    assert.equal(f.calls(),0);
  }finally{await client.close();await lab.close();}
});
