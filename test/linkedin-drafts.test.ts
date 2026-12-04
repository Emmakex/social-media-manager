// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MongoPublicationStore, type Aggregate, type CollectionPort } from '../src/storage/mongo-publication.ts';
import { LinkedInApprovalService } from '../src/service/linkedin-approval.ts';
import { ApprovalLedger,type ApprovalPort,type ApprovalRecord } from '../src/storage/linkedin-approval-ledger.ts';
import { LinkedInDraftService } from '../src/service/linkedin-drafts.ts';
import { buildLinkedInDraftServer } from '../src/mcp/linkedin-draft-tools.ts';
import { McpResourcePolicy } from '../src/auth/mcp-resource.ts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Context, PublicationService } from '../src/service/publication-service.ts';
import { startOAuthHttpLab } from '../src/mcp/oauth-http-lab.ts';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
const ctx:Context={actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'mcp'};
function fixture(){
  const docs=new Map<string,Aggregate>();let now=1000,account='linkedin-personal:'+'a'.repeat(64);
  const collection:CollectionPort={insertOne:async(d)=>{docs.set(d._id,structuredClone(d));},findOne:async(f)=>{const d=docs.get(String(f._id));return d&&d.workspaceId===f.workspaceId?structuredClone(d):null;},updateOne:async()=>{throw Error('draft path must not update');}};
  const store=new MongoPublicationStore(collection);
  const service=new LinkedInDraftService({store,resolveAccount:async()=>account,now:()=>now});
  return {docs,service,advance:()=>{now+=900000;},change:()=>{account='linkedin-personal:'+'b'.repeat(64);}};
}
test('real draft atomically stores exact preview; credentials and account fingerprint are not returned',async()=>{
  const f=fixture();const text='Hola\n\n'+ 'https://'+'example.com\n#MCP';
  const p=await f.service.create(ctx,text);
  assert.equal(p.text,text);assert.equal(p.publicationEnabled,false);assert.equal(p.approvalRequired,true);assert.equal(p.account,'linkedin-personal');assert.equal(JSON.stringify(p).includes('a'.repeat(64)),false);
  assert.equal(f.docs.size,1);assert.deepEqual(await f.service.preview(ctx,p.draftId,p.planId),p);
  f.advance();assert.equal((await f.service.preview(ctx,p.draftId,p.planId)).state,'expired');
});
test('draft rejects other identities, malformed text, changed account and tampered stored text',async()=>{
  const f=fixture();await assert.rejects(f.service.create({...ctx,actorId:'other'},'x'));await assert.rejects(f.service.create({...ctx,workspaceId:'other'},'x'));await assert.rejects(f.service.create(ctx,'x\u202e'));await assert.rejects(f.service.create(ctx,'x'.repeat(3001)));
  assert.equal(f.docs.size,0);
  const p=await f.service.create(ctx,'original');const d=f.docs.get(p.draftId)!;d.text='altered';d.plans[0].text='altered';
  await assert.rejects(f.service.preview(ctx,p.draftId,p.planId));d.text='original';d.plans[0].text='original';f.change();await assert.rejects(f.service.preview(ctx,p.draftId,p.planId));
});
test('SDK exposes only draft and preview, rejects injected fields, no apply or approval',async()=>{
  const f=fixture(),server=buildLinkedInDraftServer(f.service,ctx),client=new Client({name:'test',version:'1'});
  const [a,b]=InMemoryTransport.createLinkedPair();
  try{await server.connect(a);await client.connect(b);
    const list=await client.listTools();assert.deepEqual(list.tools.map(t=>t.name).sort(),['social_create_draft','social_preview_post']);
    const bad=await client.callTool({name:'social_create_draft',arguments:{text:'hello',actorId:'other'}});assert.equal(bad.isError,true);assert.equal(f.docs.size,0);
    const good=await client.callTool({name:'social_create_draft',arguments:{text:'hello'}});assert.notEqual(good.isError,true);assert.equal(f.docs.size,1);
  }finally{await client.close();await server.close();}
});
test('draft OAuth policy keeps read and write scopes distinct and blocks apply even with broad token',async()=>{
  const resource='https://example.com/mcp',issuer='https://example.com/issuer';let scope='social:read';
  const policy=new McpResourcePolicy({resource,issuer},{draftOnly:true,linkedInDraftOnly:true,now:()=>1000,introspect:async()=>({active:true,iss:issuer,aud:resource,sub:'subject',exp:100,scope}),resolveBinding:async()=>({...ctx,enabled:true})});
  assert.equal((await policy.authorize('Bearer token','social_create_draft')).ok,false);
  assert.equal((await policy.authorize('Bearer token','social_preview_post')).ok,true);
  scope='social:read social:draft social:apply';assert.equal((await policy.authorize('Bearer token','social_create_draft')).ok,false);
  scope='social:read social:draft';assert.equal((await policy.authorize('Bearer token','social_create_draft')).ok,true);
  scope='social:draft';assert.equal((await policy.authorize('Bearer token','social_create_draft')).ok,false);
  assert.equal((await policy.authorize('Bearer token','social_apply_publish')).ok,false);assert.equal((await policy.authorize('Bearer token','social_get_receipt')).ok,false);
  assert.deepEqual(policy.metadata().scopes_supported.sort(),['social:draft','social:read']);
});

test('protected HTTP draft mode never dispatches mock service or publishing, checks scopes per call',async()=>{
  const f=fixture(),resource='https://example.com/mcp',issuer='https://example.com/issuer';
  const policy=new McpResourcePolicy({resource,issuer},{draftOnly:true,linkedInDraftOnly:true,now:()=>1000,
    introspect:async(token)=>({active:token==='read' || token==='draft',iss:issuer,aud:resource,sub:'subject',exp:100,scope:token==='draft'?'social:read social:draft':'social:read'}),
    resolveBinding:async()=>({...ctx,enabled:true})});
  const forbidden=new Proxy({} as PublicationService,{get(){throw Error('mock service inaccessible');}});
  const lab=await startOAuthHttpLab(forbidden,policy,{draftOnly:true,linkedInDrafts:f.service});
  const client=new Client({name:'draft-http-test',version:'1'});
  const rpc=(name:string,args:unknown,token:string)=>fetch(lab.url,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json',accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
  try{
    await client.connect(new StreamableHTTPClientTransport(lab.url,{requestInit:{headers:{authorization:'Bearer draft'}}}));
    assert.deepEqual((await client.listTools()).tools.map(t=>t.name).sort(),['social_create_draft','social_preview_post']);
    assert.equal((await rpc('social_create_draft',{text:'blocked'},'read')).status,403);
    assert.equal((await rpc('social_apply_publish',{},'draft')).status,403);
    assert.equal((await rpc('social_approve',{},'draft')).status,403);
    assert.equal((await rpc('social_create_draft',{text:'blocked'},'revoked')).status,401);
    assert.equal(f.docs.size,0);
    const res=await client.callTool({name:'social_create_draft',arguments:{text:'synthetic protected draft'}});
    assert.notEqual(res.isError,true);assert.equal(f.docs.size,1);
    const d=[...f.docs.values()][0];
    const preview=await rpc('social_preview_post',{draftId:d._id,planId:d.plans[0].id},'read');
    assert.equal(preview.status,200);assert.match(await preview.text(),/synthetic protected draft/);
  }finally{await client.close();await lab.close();}
});

test('isolated execution HTTP exposes only four tools and requires full OAuth consent plus independent approval',async()=>{
  const f=fixture(),resource='https://example.com/mcp',issuer='https://example.com/issuer';
  const docs=new Map<string,ApprovalRecord>();let calls=0;
  const port:ApprovalPort={
    async insertOne(x){if(docs.has(x._id))throw Error('duplicate');docs.set(x._id,structuredClone(x));},
    async findOne(q){const d=docs.get(String(q._id));return d&&Object.entries(q).every(([k,v])=>d[k as keyof ApprovalRecord]===v)?structuredClone(d):null;},
    async updateOne(q,u){const d=docs.get(String(q._id));if(!d||!Object.entries(q).every(([k,v])=>{const x=d[k as keyof ApprovalRecord];return v&&typeof v==='object'&&'$eq'in v&&'$gt'in v?x===v.$eq&&typeof x==='number'&&x>Number(v.$gt):x===v;}))return {modifiedCount:0};Object.assign(d,u.$set);return {modifiedCount:1};}
  };
  const exec=new LinkedInApprovalService({drafts:{read:async(w,id)=>{const d=f.docs.get(id);return d&&d.workspaceId===w?structuredClone(d):null;}},ledger:new ApprovalLedger(port),resolveAccount:async()=>'linkedin-personal:'+'a'.repeat(64),now:()=>1000,execution:{epoch:'d'.repeat(64),createdAfter:1000},submit:async()=>{calls++;return {state:'accepted',providerId:'urn:li:share:123'};}});
  const policy=new McpResourcePolicy({resource,issuer},{linkedInPublication:true,now:()=>1000,
    introspect:async(t)=>({active:true,iss:issuer,aud:resource,sub:'subject',exp:100,scope:t==='full'?'social:read social:draft social:apply':t==='bad'?'social:read social:apply':'social:read social:draft'}),
    resolveBinding:async()=>({...ctx,enabled:true})});
  const forbidden=new Proxy({} as PublicationService,{get(){throw Error('mock service inaccessible');}});
  assert.equal((await policy.authorize('Bearer bad','social_apply_publish')).ok,false);
  assert.equal((await policy.authorize('Bearer read','social_apply_publish')).ok,false);
  await assert.rejects(startOAuthHttpLab(forbidden,policy,{linkedInDrafts:f.service}));
  const lab=await startOAuthHttpLab(forbidden,policy,{linkedInDrafts:f.service,linkedInExecution:exec});
  const client=new Client({name:'execution-test',version:'1'});
  try{
    await client.connect(new StreamableHTTPClientTransport(lab.url,{requestInit:{headers:{authorization:'Bearer full'}}}));
    assert.deepEqual((await client.listTools()).tools.map(t=>t.name).sort(),['social_apply_publish','social_create_draft','social_get_receipt','social_preview_post']);
    const p=await f.service.create(ctx,'Synthetic execution fixture');
    const arguments_={draftId:p.draftId,planId:p.planId,hash:p.hash};
    const apply=()=>client.callTool({name:'social_apply_publish',arguments:arguments_});
    assert.equal((await apply()).isError,true);assert.equal(calls,0);
    await exec.approve({...ctx,channel:'owner-ui'},p.draftId,p.planId,p.hash);
    assert.notEqual((await apply()).isError,true);assert.equal(calls,1);
    assert.equal((await apply()).isError,true);assert.equal(calls,1);
    const receipt=await client.callTool({name:'social_get_receipt',arguments:{draftId:p.draftId,planId:p.planId}});assert.match(JSON.stringify(receipt),/urn:li:share:123/);
  }finally{await client.close();await lab.close();}
});
