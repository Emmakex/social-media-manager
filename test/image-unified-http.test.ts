// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Real loopback HTTP and SDK; synthetic access and operations, no provider.
import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { createImageUnifiedOAuthPolicy } from '../src/auth/image-unified-oauth.ts';
import { startUnifiedImageHttp } from '../src/runtime/image-unified-http.ts';
import { IMAGE_UNIFIED_HOST,IMAGE_UNIFIED_ORIGIN,IMAGE_UNIFIED_RESOURCE,IMAGE_UNIFIED_METADATA,imageOwnerLinks } from '../src/runtime/image-unified-routing.ts';
import { OwnerImageExecutionWeb } from '../src/runtime/owner-image-execution-web.ts';
import { OwnerSessions } from '../src/runtime/owner-session.ts';
import { IMAGE_REVIEW_HEADERS } from '../src/runtime/owner-image-review.ts';
const now=1700000000000,issuer='https://issuer.example.test/realms/multimedia',clientId='fixture-client';
const draftId='12345678-1234-4234-8234-123456789abc',planId='22345678-1234-4234-8234-123456789abc',hash='a'.repeat(64),csrf='b'.repeat(64),password='c'.repeat(64);
test('dedicated loopback transport isolates browser consent, OAuth tool calls and fixed host',async()=>{
  let scopes='social:read social:draft social:apply',applies=0,grants=0,revoked=false;
  const policy=createImageUnifiedOAuthPolicy({resource:IMAGE_UNIFIED_RESOURCE,issuer,clientId},{
    now:()=>now,introspect:async()=>({active:!revoked,iss:issuer,aud:IMAGE_UNIFIED_RESOURCE,sub:'fixture',exp:now/1000+3600,client_id:clientId,scope:scopes}),
    resolveBinding:async()=>({actorId:'smm-owner',workspaceId:'smm-owner-workspace',enabled:true})
  });
  const sessions=new OwnerSessions(async p=>p===password,()=>now);
  const ownerWeb=new OwnerImageExecutionWeb(sessions,{
    async review(){return {status:200,headers:IMAGE_REVIEW_HEADERS,body:'exact execution review'};},
    async authorize(_c,_t,q,challenge,confirm){
      assert.deepEqual(q,{draftId,planId,hash});assert.equal(challenge,csrf);assert.equal(confirm,'publish');grants++;
      return {draftId,planId,state:'authorized',expiresAt:now+60000,publicationPerformed:false};
    }
  },IMAGE_UNIFIED_ORIGIN);
  const h=await startUnifiedImageHttp({...policy,ownerWeb:r=>ownerWeb.handle(r),async createServer(header,isActive:()=>boolean=()=>true){
    const mcp=new McpServer({name:'unified-http-fixture',version:'1.0.0'});
    mcp.registerTool('social_apply_image_publish',{inputSchema:z.strictObject({draftId:z.string(),planId:z.string(),hash:z.string()})},async()=>{
      if(!isActive()||!(await policy.authorize(header,'social_apply_image_publish')).ok||grants!==1)throw Error('not authorized');
      applies++;return {content:[{type:'text' as const,text:'synthetic only'}]};
    });return mcp;
  }});
  async function send(method:string,path:string,body='',headers:Record<string,string>={}){
    return new Promise<{status:number;headers:Record<string,string|string[]|undefined>;body:string}>((ok,fail)=>{
      const req=request({hostname:'127.0.0.1',port:h.port,method,path,headers:{host:IMAGE_UNIFIED_HOST,accept:'application/json, text/event-stream',
        ...(method==='POST'?{'content-type':'application/json','content-length':String(Buffer.byteLength(body))}:{}),...headers}},res=>{
        const parts:Buffer[]=[];res.on('data',x=>parts.push(Buffer.from(x)));res.on('end',()=>ok({status:res.statusCode!,headers:res.headers,body:Buffer.concat(parts).toString()}));
      });req.on('error',fail);req.end(body);
    });
  }
  const authorization='Bearer fixture',call=JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'social_apply_image_publish',arguments:{draftId,planId,hash}}});
  const ids={draftId,planId},form=(v:Record<string,string>)=>new URLSearchParams(v).toString();
  const postOwner=(p:string,v:Record<string,string>,cookie?:string,origin=IMAGE_UNIFIED_ORIGIN)=>send('POST',p,form(v),{
    'content-type':'application/x-www-form-urlencoded',origin,...(cookie?{cookie}:{})});
  try{
    assert.equal((await send('GET',IMAGE_UNIFIED_METADATA,'',{host:'evil.example'})).status,403);
    assert.equal(JSON.parse((await send('GET',IMAGE_UNIFIED_METADATA)).body).resource,IMAGE_UNIFIED_RESOURCE);
    const denied=await send('POST','/mcp',call);assert.equal(denied.status,401);assert.ok(String(denied.headers['www-authenticate']).includes('resource_metadata'));
    assert.equal((await send('POST','/mcp',call,{authorization,cookie:'owner=fixture'})).status,400);
    assert.equal((await send('POST','/mcp','['+call+']',{authorization})).status,400);
    assert.equal((await send('POST','/mcp',JSON.stringify({jsonrpc:'2.0',method:'tools/call',params:{name:'social_apply_image_publish'}}),{authorization})).status,400);
    scopes='social:read';assert.equal((await send('POST','/mcp',call,{authorization})).status,403);scopes='social:read social:draft social:apply';
    assert.equal((await send('GET','/owner/review?draftId='+draftId)).status,404);
    const link=new URL(imageOwnerLinks(draftId,planId).executionReviewUrl);
    const login=await postOwner('/owner/image/execution-login',{...ids,password});assert.equal(login.status,303);
    const cookie=(login.headers['set-cookie'] as string[])[0].split(';')[0];
    assert.equal((await send('GET',link.pathname+link.search,'',{cookie})).body,'exact execution review');
    assert.equal((await postOwner('/owner/image/authorize-execution',{...ids,hash,csrf,confirm:'publish'},cookie,'https://evil.example')).status,403);
    assert.equal(grants,0);assert.equal(applies,0);
    const consent=await postOwner('/owner/image/authorize-execution',{...ids,hash,csrf,confirm:'publish'},cookie);assert.equal(consent.status,200);assert.equal(grants,1);assert.equal(applies,0);
    const result=await send('POST','/mcp',call,{authorization});assert.equal(result.status,200);assert.ok(result.body.includes('synthetic only'));assert.equal(applies,1);
    revoked=true;assert.equal((await send('POST','/mcp',call,{authorization})).status,401);assert.equal(applies,1);
  }finally{await h.close();}
});
