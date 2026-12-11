// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Real SDK / loopback transport with synthetic issuer and no provider credentials.
import test from 'node:test';
import assert from 'node:assert/strict';
import { McpResourcePolicy } from '../src/auth/mcp-resource.ts';
import { startOAuthHttpLab } from '../src/mcp/oauth-http-lab.ts';
import { authorizationMetadata,selectRoute,validOAuthForm,resource,issuer,clientId,authorizationPath } from '../src/runtime/connection-routing.ts';
import type { PublicationService } from '../src/service/publication-service.ts';
import { createMediaPipeline } from '../src/service/media-pipeline.ts';
import { mkdtemp,rm,readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const scopes=['social:read','social:media:ingest'];
test('OAuth metadata, authorization and refresh scope agree in media mode',()=>{
 assert.deepEqual(authorizationMetadata('media').scopes_supported,scopes);
 const callback='https://chatgpt.com/connector/oauth/synthetic';
 const query=(scope:string)=>authorizationPath+'?'+new URLSearchParams({client_id:clientId,response_type:'code',redirect_uri:callback,scope,state:'state',code_challenge:'a'.repeat(43),code_challenge_method:'S256',resource});
 assert.ok(selectRoute('GET',query(scopes.join(' ')),callback,'media'));
 assert.equal(selectRoute('GET',query('social:read social:draft social:apply'),callback,'media'),null);
 const auth='Basic '+Buffer.from(clientId+':synthetic').toString('base64');
 const refresh=(scope:string)=>new URLSearchParams({grant_type:'refresh_token',refresh_token:'synthetic',scope}).toString();
 assert.equal(validOAuthForm('token',refresh(scopes.join(' ')),callback,auth,'media'),true);
 assert.equal(validOAuthForm('token',refresh('social:read social:draft'),callback,auth,'media'),false);
});
test('real SDK advertises ingestion to read grant, challenges missing scope, and never exposes publication',async()=>{
 const root=await mkdtemp(join(tmpdir(),'smm-sdk-media-'));let server:Awaited<ReturnType<typeof startOAuthHttpLab>>|undefined;
 try{
 const png=Buffer.from([137,80,78,71,13,10,26,10,1,2,3]); // synthetic signatures; real decoder tested separately in OVH
 const normalized=Buffer.concat([Buffer.from(JSON.stringify({mime:'image/png',width:1,height:1,byteLength:png.length})+'\n'),png]);
 // Pin gate expiry across all authorization rechecks.
 const expiry=Date.now()+60000;
 let downloads=0;let downloadedMime:'image/png'|'image/webp'='image/png';
 const stablePipeline=await createMediaPipeline({root,readPolicy:async()=>({enabled:true,epoch:'sdk-lab',host:'files.example.test',expiresAt:expiry}),retrieve:async()=>{downloads++;return {bytes:png,mime:downloadedMime}},normalize:async()=>normalized});
 const policy=new McpResourcePolicy({resource,issuer},{connectionOnly:true,draftOnly:true,mediaOnly:true,introspect:async t=>({active:t==='media-token'||t==='read-token'||t==='mixed-token',iss:issuer,sub:'owner',aud:resource,exp:Math.floor(Date.now()/1000)+60,scope:t==='media-token'?scopes.join(' '):t==='mixed-token'?scopes.join(' ')+' social:apply':'social:read'}),resolveBinding:async()=>({actorId:'smm-owner',workspaceId:'smm-owner-workspace',enabled:true})});
 const forbidden=new Proxy({} as PublicationService,{get(){throw Error('publication must never be reached')}});
 server=await startOAuthHttpLab(forbidden,policy,{connectionOnly:true,draftOnly:true,mediaIngestion:stablePipeline});
 let id=0;
 const rpc=async(token:string,method:string,params:unknown={})=>{const res=await fetch(server!.url,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json',accept:'application/json, text/event-stream','mcp-protocol-version':'2025-03-26'},body:JSON.stringify({jsonrpc:'2.0',id:++id,method,params})});return {status:res.status,json:await res.json() as any};};
 const read=await rpc('read-token','tools/list');assert.equal(read.status,200);assert.deepEqual(read.json.result.tools.map((t:{name:string})=>t.name).sort(),['social_get_status','social_ingest_image']);
 const readDescriptor=read.json.result.tools.find((t:{name:string})=>t.name==='social_ingest_image');assert.deepEqual(readDescriptor._meta.securitySchemes,[{type:'oauth2',scopes}]);
 const list=await rpc('media-token','tools/list');assert.equal(list.status,200);assert.deepEqual(list.json.result.tools.map((t:{name:string})=>t.name).sort(),['social_get_status','social_ingest_image']);
 const descriptor=list.json.result.tools.find((t:{name:string})=>t.name==='social_ingest_image');assert.deepEqual(descriptor._meta['openai/fileParams'],['image']);
 const args={image:{file_id:'fixture',download_url:'https://files.example.test/image',mime_type:'image/png'},alt_text:'fixture'};
 const oversized=await rpc('media-token','tools/call',{name:'social_ingest_image',arguments:{...args,extra:Array.from({length:128},()=>({key:'fixture'}))}});
 assert.equal(oversized.status,200);assert.equal(oversized.json.result.isError,true);assert.equal(downloads,0);assert.deepEqual(await readdir(root),[]);
 const denied=await rpc('read-token','tools/call',{name:'social_ingest_image',arguments:args});
 assert.equal(denied.status,200);assert.equal(denied.json.result.isError,true);
 const challenges=denied.json.result._meta['mcp/www_authenticate'];assert.equal(challenges.length,1);
 assert.match(challenges[0],/error="insufficient_scope"/);assert.match(challenges[0],/error_description="Authorize media ingestion"/);
 assert.match(challenges[0],/scope="social:read social:media:ingest"/);
 assert.equal((await rpc('mixed-token','tools/list')).status,403);
 assert.equal((await rpc('mixed-token','tools/call',{name:'social_ingest_image',arguments:args})).status,403);
 assert.equal((await rpc('invalid-token','tools/list')).status,401);
 assert.equal((await rpc('invalid-token','tools/call',{name:'social_ingest_image',arguments:args})).status,401);
 assert.equal(downloads,0);
 assert.equal((await rpc('media-token','tools/call',{name:'social_apply_publish',arguments:{}})).status,403);
 assert.deepEqual(await readdir(root),[]);
 const r=await rpc('media-token','tools/call',{name:'social_ingest_image',arguments:args});assert.equal(r.status,200);assert.notEqual(r.json.result.isError,true);
 const asset=JSON.parse(r.json.result.content[0].text);assert.equal(asset.publicationEnabled,false);assert.equal((await stablePipeline.readForReview(asset.assetId)).meta.image.sha256,asset.sha256);
 assert.equal((await readdir(root)).length,1);assert.equal(downloads,1);
 downloadedMime='image/webp';
 const webp=await rpc('media-token','tools/call',{name:'social_ingest_image',arguments:{...args,image:{...args.image,mime_type:'image/webp'}}});
 assert.equal(webp.status,200);assert.notEqual(webp.json.result.isError,true);
 const converted=JSON.parse(webp.json.result.content[0].text);assert.equal(converted.mime,'image/png');assert.equal(converted.publicationEnabled,false);
 const deniedTarget=await rpc('media-token','tools/call',{name:'social_ingest_image',arguments:{...args,image:{...args.image,download_url:'https://unapproved.example.test/image?token=PRIVATE_SENTINEL'}}});
 assert.equal(deniedTarget.json.result.isError,true);assert.match(deniedTarget.json.result.content[0].text,/Stage: TARGET/);assert.doesNotMatch(deniedTarget.json.result.content[0].text,/PRIVATE_SENTINEL/);
 assert.equal(downloads,2);assert.equal((await readdir(root)).length,2);
 }finally{await server?.close();await rm(root,{recursive:true,force:true});}
});
