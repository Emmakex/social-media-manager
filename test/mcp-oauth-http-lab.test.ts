// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { startOAuthHttpLab } from '../src/mcp/oauth-http-lab.ts';
import { McpResourcePolicy } from '../src/auth/mcp-resource.ts';
import { createIntrospector } from '../src/auth/introspection.ts';
import { PublicationService } from '../src/service/publication-service.ts';

const cfg={resource:'https://social.example.test/mcp',issuer:'https://identity.example.test/'};
const now=1700000000000;
async function fixture(draftOnly=false,connectionOnly=false){
  let active=true,creates=0,submits=0;
  const introspect=createIntrospector({endpoint:'https://identity.example.test/introspect',clientId:'synthetic',clientSecret:'synthetic-secret'},async(_url,init)=>{
    const token=new URLSearchParams(String(init?.body)).get('token');
    return Response.json({active:active&&token==='synthetic-token',iss:cfg.issuer,sub:'synthetic-subject',aud:cfg.resource,exp:now/1000+60,scope:draftOnly?'social:draft social:read social:apply':'social:draft social:read'});
  });
  const policy=new McpResourcePolicy(cfg,{introspect,resolveBinding:async()=>({actorId:'server-actor',workspaceId:'server-workspace',enabled:true}),now:()=>now,draftOnly,connectionOnly});
  const service=new PublicationService({
    role:async(w,a)=>w==='server-workspace'&&a==='server-actor'?'owner':null,
    account:async()=>null,
    store:{
      create:async(w,text)=>{creates++;return {_id:'draft',workspaceId:w,revision:1,text,plans:[]};},
      read:async()=>null,
      plan:async()=>{throw Error('unavailable');},
      approve:async()=>{throw Error('unavailable');},
      claim:async()=>{throw Error('unavailable');},
      finish:async()=>{throw Error('unavailable');}
    },
    submitMock:async()=>{submits++;return {state:'accepted',providerId:'mock:receipt'};},
    now:()=>now
  });
  const lab=await startOAuthHttpLab(service,policy,{draftOnly,connectionOnly});
  return {...lab,disable:()=>{active=false;},creates:()=>creates,submits:()=>submits};
}
const bearer='Bearer synthetic-token';
async function rpc(url:URL,message:unknown,token?:string){
  return fetch(url,{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream',...(token?{authorization:token}:{})},body:JSON.stringify(message)});
}
const call=(name:string,args:unknown)=>({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}});
test('protected-resource metadata and unauthenticated challenge agree',async()=>{
  const f=await fixture();
  try{
    const metadata=await fetch(f.metadataUrl);
    assert.equal(metadata.status,200);
    const m=await metadata.json() as {resource:string};
    assert.equal(m.resource,cfg.resource);
    const r=await rpc(f.url,{jsonrpc:'2.0',id:1,method:'tools/list'});
    assert.equal(r.status,401);
    assert.match(r.headers.get('www-authenticate')??'',/https:\/\/social\.example\.test\/\.well-known\/oauth-protected-resource\/mcp/);
  }finally{await f.close();}
});
test('official client uses resolved identity; revoked token blocks next request',async()=>{
  const f=await fixture();
  const client=new Client({name:'synthetic-test-client',version:'0.1.0'});
  try{
    await client.connect(new StreamableHTTPClientTransport(f.url,{requestInit:{headers:{authorization:bearer}}}));
    assert.equal((await client.listTools()).tools.length,5);
    const r=await client.callTool({name:'social_create_draft',arguments:{text:'synthetic draft'}});
    assert.notEqual(r.isError,true);
    assert.equal(f.creates(),1);
    f.disable();
    const denied=await rpc(f.url,call('social_create_draft',{text:'blocked'}),bearer);
    assert.equal(denied.status,401);
    assert.equal(f.creates(),1);
  }finally{await client.close();await f.close();}
});
test('HTTP tool scope, unknown tool and batch rejection prevent dispatch',async()=>{
  const f=await fixture();
  try{
    const denied=await rpc(f.url,call('social_apply_publish',{draftId:'draft',planId:'plan',hash:'a'.repeat(64)}),bearer);
    assert.equal(denied.status,403);
    assert.match(denied.headers.get('www-authenticate')??'',/scope="social:apply"/);
    assert.equal((await rpc(f.url,call('social_approve',{}),bearer)).status,403);
    assert.equal((await rpc(f.url,[call('social_create_draft',{text:'batch'})],bearer)).status,400);
    assert.equal((await rpc(f.url,call('social_create_draft',{text:'invalid'}),'Bearer wrong-token')).status,401);
    assert.equal(f.creates(),0);
    assert.equal(f.submits(),0);
  }finally{await f.close();}
});

test('staging draft-only mode hides and blocks apply even with apply scope',async()=>{
  const f=await fixture(true);
  const client=new Client({name:'synthetic-staging-client',version:'0.1.0'});
  try{
    await client.connect(new StreamableHTTPClientTransport(f.url,{requestInit:{headers:{authorization:bearer}}}));
    const tools=(await client.listTools()).tools;
    assert.equal(tools.length,4);
    assert.ok(!tools.some(t=>t.name==='social_apply_publish'));
    const m=await (await fetch(f.metadataUrl)).json() as {scopes_supported:string[]};
    assert.ok(!m.scopes_supported.includes('social:apply'));
    assert.equal((await rpc(f.url,call('social_apply_publish',{draftId:'draft',planId:'plan',hash:'a'.repeat(64)}),bearer)).status,403);
    assert.equal(f.submits(),0);
    const r=await client.callTool({name:'social_create_draft',arguments:{text:'staging draft'}});
    assert.notEqual(r.isError,true);
    assert.equal(f.creates(),1);
  }finally{await client.close();await f.close();}
});

test('connection-only mode exposes just a harmless authenticated status tool',async()=>{
  const f=await fixture(true,true);
  const client=new Client({name:'connection-check-client',version:'0.1.0'});
  try{
    await client.connect(new StreamableHTTPClientTransport(f.url,{requestInit:{headers:{authorization:bearer}}}));
    const tools=(await client.listTools()).tools;
    assert.deepEqual(tools.map(t=>t.name),['social_get_status']);
    assert.equal(tools[0].annotations?.readOnlyHint,true);
    const result=await client.callTool({name:'social_get_status',arguments:{}});
    assert.notEqual(result.isError,true);
    assert.deepEqual(result.structuredContent,{service:'social-media-manager',mode:'connection-check',publicationEnabled:false});
    const m=await (await fetch(f.metadataUrl)).json() as {scopes_supported:string[]};
    assert.deepEqual(m.scopes_supported,['social:read']);
    for(const name of ['social_create_draft','social_plan_publish','social_preview_post','social_apply_publish','social_get_receipt']){
      assert.equal((await rpc(f.url,call(name,{}),bearer)).status,403);
    }
    assert.equal((await rpc(f.url,call('social_get_status',{}))).status,401);
    f.disable();
    assert.equal((await rpc(f.url,call('social_get_status',{}),bearer)).status,401);
    assert.equal(f.creates(),0);
    assert.equal(f.submits(),0);
  }finally{await client.close();await f.close();}
});
