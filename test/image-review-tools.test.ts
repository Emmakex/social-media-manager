// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildImageReviewServer } from '../src/mcp/image-review-tools.ts';
import type { Context } from '../src/service/publication-service.ts';
const ctx:Context={actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'mcp'};
const draftId='12345678-1234-4234-8234-123456789abc',planId='22345678-1234-4234-8234-123456789abc',assetId='32345678-1234-4234-8234-123456789abc';
const hash='a'.repeat(64),imageSha256='b'.repeat(64);
const preview={draftId,planId,account:'linkedin-personal',text:'Exact text',visibility:'PUBLIC' as const,expiresAt:2000,hash,
  image:{assetId,sha256:imageSha256,byteLength:10,mime:'image/png' as const,width:1,height:1,altText:'Alt'},
  state:'planned' as const,approvalRequired:true,executionEligible:false,publicationEnabled:false};
async function fixture(){
  let context=ctx,scopes=['social:read','social:draft'],revoked=false,authCalls=0;
  const calls:string[]=[];
  const server=buildImageReviewServer({
    authorize:async()=>{authCalls++;if(revoked)throw Error('private token details');return {context,scopes};},
    drafts:{
      async create(c,text,asset){assert.deepEqual(c,ctx);assert.equal(text,preview.text);assert.equal(asset,assetId);calls.push('create');return preview;},
      async preview(c,d,p){assert.deepEqual(c,ctx);assert.equal(d,draftId);assert.equal(p,planId);calls.push('preview');return preview;}
    },
    reviews:{async receipt(c,d,p){assert.deepEqual(c,ctx);assert.equal(d,draftId);assert.equal(p,planId);calls.push('receipt');return {draftId,planId,hash,imageSha256,approvedAt:1000,expiresAt:2000,state:'reviewed' as const,executionEligible:false as const};}}
  });
  const client=new Client({name:'image-review-test',version:'1.0.0'});
  const [a,b]=InMemoryTransport.createLinkedPair();
  await server.connect(a);await client.connect(b);
  return {client,calls,authCalls:()=>authCalls,setScopes:(s:string[])=>{scopes=s;},setContext:(c:Context)=>{context=c;},revoke:()=>{revoked=true;},close:async()=>{await client.close();await server.close();}};
}
test('isolated SDK exposes only review-only tools with exact schemas and metadata',async()=>{
  const f=await fixture();
  try{
    const {tools}=await f.client.listTools();
    assert.deepEqual(tools.map(t=>t.name).sort(),['social_create_image_draft','social_get_image_receipt','social_preview_image_post']);
    const create=tools.find(t=>t.name==='social_create_image_draft')!;
    assert.equal(create.annotations?.readOnlyHint,false);
    assert.deepEqual(create._meta?.securitySchemes,[{type:'oauth2',scopes:['social:draft']}]);
    for(const t of tools.filter(t=>t!==create)){assert.equal(t.annotations?.readOnlyHint,true);assert.deepEqual(t._meta?.securitySchemes,[{type:'oauth2',scopes:['social:read']}]);}
    for(const [name,args] of [['social_create_image_draft',{text:'Exact text',assetId}],['social_preview_image_post',{draftId,planId}],['social_get_image_receipt',{draftId,planId}]] as const){
      const r=await f.client.callTool({name,arguments:args});
      assert.notEqual(r.isError,true);assert.ok(JSON.stringify(r).includes('executionEligible'));assert.ok(!JSON.stringify(r).includes('accessToken'));
    }
    assert.deepEqual(f.calls,['create','preview','receipt']);assert.equal(f.authCalls(),3);
  }finally{await f.close();}
});
test('per-call authorization blocks revoked tokens, missing scopes and foreign context; injected inputs never dispatch',async()=>{
  const f=await fixture();
  try{
    const read=()=>f.client.callTool({name:'social_preview_image_post',arguments:{draftId,planId}});
    const create=()=>f.client.callTool({name:'social_create_image_draft',arguments:{text:'Exact text',assetId}});
    f.setScopes(['social:read']);assert.equal((await create()).isError,true);assert.notEqual((await read()).isError,true);
    f.setScopes(['social:draft']);assert.equal((await read()).isError,true);assert.notEqual((await create()).isError,true);
    f.setScopes(['social:read','social:draft','social:apply']);
    for(const c of [{...ctx,actorId:'foreign'},{...ctx,workspaceId:'foreign'},{...ctx,channel:'owner-ui' as const}]){
      f.setContext(c);assert.equal((await read()).isError,true);
    }
    f.setContext(ctx);
    for(const [name,args] of [['social_create_image_draft',{text:'Exact text',assetId,approved:true}],['social_preview_image_post',{draftId,planId,actorId:'smm-owner'}],['social_apply_image_publish',{draftId,planId,hash}],['social_upload_image',{assetId}]] as const){
      const r=await f.client.callTool({name,arguments:args}).catch(()=>({isError:true}));
      assert.equal(r.isError,true);
    }
    f.revoke();const r=await read();assert.equal(r.isError,true);assert.ok(!JSON.stringify(r).includes('private token details'));
    assert.deepEqual(f.calls,['preview','create']);
  }finally{await f.close();}
});
