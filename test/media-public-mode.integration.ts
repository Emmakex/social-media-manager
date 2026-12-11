// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Real public gateway, synthetic config and cert, ephemeral loopback. No issuer or provider calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,rm,writeFile,chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { request } from 'node:http';
import { startPublicConnection } from '../src/runtime/public-connection.ts';
import { resource,issuer,clientId,origin,asMetadataPath,metadataPath } from '../src/runtime/connection-routing.ts';
import { MEDIA_ROOT } from '../src/runtime/media-runtime.ts';
test('media public gateway starts without draft DB, provider vault, issuer contact or receive gate',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'smm-public-media-'));let app:Awaited<ReturnType<typeof startPublicConnection>>|undefined;
 try{
 await chmod(dir,0o700);await mkdir(join(dir,MEDIA_ROOT),{mode:0o700});
 const cfg={resource,issuer,clientId:resource,clientSecret:'a'.repeat(64),subject:'12345678-1234-4234-8234-123456789abc',actorId:'smm-owner',workspaceId:'smm-owner-workspace'};
 const plan={resource,issuer,clientId,scope:'social:read',publicationEnabled:false,redirectUri:'https://chatgpt.com/connector/oauth/synthetic'};
 for(const [name,value] of [['resource.json',cfg],['plan.json',plan]] as const)await writeFile(join(dir,name),JSON.stringify(value),{mode:0o600});
 const ca=join(dir,'cert.pem');execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost','-keyout',join(dir,'key.pem'),'-out',ca],{stdio:'ignore'});
 await assert.rejects(startPublicConnection(dir,ca,0,'media',true),/owner review/);
 await assert.rejects(startPublicConnection(dir,ca,0,'media',false,true),/file probe/);
 app=await startPublicConnection(dir,ca,0,'media');
 const call=(path:string,method='GET',body?:unknown)=>new Promise<{status:number;value:any}>((ok,fail)=>{
  const data=body===undefined?undefined:JSON.stringify(body);
  const req=request({hostname:'127.0.0.1',port:app!.port,path,method,headers:{host:new URL(origin).host,...(data?{'content-type':'application/json','content-length':Buffer.byteLength(data)}:{})}},res=>{const parts:Buffer[]=[];res.on('data',x=>parts.push(Buffer.from(x)));res.on('error',fail);res.on('end',()=>{try{ok({status:res.statusCode!,value:JSON.parse(Buffer.concat(parts).toString())});}catch(e){fail(e);}});});req.setTimeout(5000,()=>req.destroy(Error('test deadline')));req.on('error',fail);req.end(data);
 });
 for(const path of [asMetadataPath,metadataPath]){const r=await call(path);assert.equal(r.status,200);assert.deepEqual(r.value.scopes_supported,['social:read','social:media:ingest']);}
 const r=await call('/mcp','POST',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'social_ingest_image',arguments:{}}});assert.equal(r.status,401);
 assert.equal((await call('/mcp','POST',{jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'social_apply_publish',arguments:{}}})).status,401);
 assert.equal((await call('/owner/review')).status,404);
 }finally{await app?.close();await rm(dir,{recursive:true,force:true});}
});
