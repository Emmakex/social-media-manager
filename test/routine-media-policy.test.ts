// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,chmod,writeFile,rm,unlink,symlink,link,readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoutineMediaAuthority,parseRoutineMediaPolicy,ROUTINE_POLICY,ROUTINE_MEDIA_HOST,ROUTINE_MEDIA_UK_HOST,ROUTINE_IMAGE_CONTENT_HOST,ROUTINE_REQUEST_MS } from '../src/runtime/routine-media-policy.ts';
import { createMediaRuntime,MEDIA_ROOT,MEDIA_GATE } from '../src/runtime/media-runtime.ts';
const initial=1700000000000;
const policy={mode:'owner-confirmed-media-v1',epoch:'a'.repeat(64),host:ROUTINE_MEDIA_HOST,ingestionEnabled:true,executionEnabled:true};
const write=(path:string,v:unknown=policy)=>writeFile(path,JSON.stringify(v)+'\n',{mode:0o600});
async function fixture(fn:(dir:string,path:string)=>Promise<void>){
  const dir=await mkdtemp(join(tmpdir(),'smm-routine-'));
  try{await chmod(dir,0o700);await mkdir(join(dir,MEDIA_ROOT),{mode:0o700});await fn(dir,join(dir,ROUTINE_POLICY));}
  finally{await rm(dir,{recursive:true,force:true});}
}
test('routine policy has exact host, booleans and no publication grant fields',()=>{
  assert.equal(parseRoutineMediaPolicy(policy).host,ROUTINE_MEDIA_HOST);
  for(const bad of [{...policy,host:'*.blob.core.windows.net'},{...policy,epoch:'x'},{...policy,executionEnabled:'true'},{...policy,grantId:'fake'},{...policy,publicationEnabled:true}])assert.throws(()=>parseRoutineMediaPolicy(bad));
});
test('policy absent/unsafe/revoked fails closed and epochs rotate on changes/restart',async()=>fixture(async(dir,path)=>{
  let now=initial;const a=createRoutineMediaAuthority(dir,()=>now);
  assert.equal(await a.executionEpoch(),null);
  await assert.rejects(a.ingestion(now+100));
  await write(path);
  const first=await a.executionEpoch();assert.ok(first);
  assert.equal((await a.ingestion(now+ROUTINE_REQUEST_MS)).epoch,first);
  await assert.rejects(a.ingestion(now+ROUTINE_REQUEST_MS+1));
  await assert.rejects(a.ingestion(now));
  assert.notEqual(await createRoutineMediaAuthority(dir,()=>now).executionEpoch(),first);
  await write(path,{...policy,executionEnabled:false});
  assert.equal(await a.executionEpoch(),null);
  await write(path,policy);
  const second=await a.executionEpoch();assert.ok(second);assert.notEqual(second,first);
  await chmod(path,0o644);assert.equal(await a.executionEpoch(),null);await chmod(path,0o600);
  const third=await a.executionEpoch();assert.ok(third);assert.notEqual(third,second);
  await link(path,join(dir,'alias'));assert.equal(await a.executionEpoch(),null);await unlink(join(dir,'alias'));
  await unlink(path);assert.equal(await a.executionEpoch(),null);
  await write(join(dir,'other'));await symlink(join(dir,'other'),path);assert.equal(await a.executionEpoch(),null);
}));
test('routine ingestion uses exact host, fresh scope and fixed deadline; no legacy fallback',async()=>fixture(async(dir,path)=>{
  let now=initial,calls=0,scopes=['social:read','social:media:ingest'],revoke=false,expire=false;
  const a=createRoutineMediaAuthority(dir,()=>now);
  const bytes=Buffer.from([137,80,78,71,13,10,26,10,1,2,3]);
  const normalized=Buffer.concat([Buffer.from(JSON.stringify({mime:'image/png',width:1,height:1,byteLength:bytes.length})+'\n'),bytes]);
  const args={image:{file_id:'fixture',download_url:'https://'+ROUTINE_MEDIA_HOST+'/image',mime_type:'image/png'},alt_text:'fixture'};
  const authorize=async()=>({context:{actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'mcp'},scopes});
  await write(join(dir,MEDIA_GATE),{mode:'media-ingestion',enabled:true,epoch:'b'.repeat(64),host:ROUTINE_MEDIA_HOST,expiresAt:now+60000,publicationEnabled:false});
  const runtime=await createMediaRuntime(dir,{now:()=>now,routinePolicy:a.ingestion,normalize:async()=>normalized,retrieve:async()=>{calls++;if(revoke)await unlink(path);if(expire)now+=ROUTINE_REQUEST_MS;return {bytes,mime:'image/png' as const};}});
  try{
    await assert.rejects(runtime.ingest(args,authorize));assert.equal(calls,0);
    await write(path);
    scopes=['social:read'];await assert.rejects(runtime.ingest(args,authorize));assert.equal(calls,0);
    scopes=['social:read','social:media:ingest'];
    await assert.rejects(runtime.ingest({...args,image:{...args.image,download_url:'https://other.example/image'}},authorize));assert.equal(calls,0);
    await write(path,{...policy,ingestionEnabled:false});await assert.rejects(runtime.ingest(args,authorize));assert.equal(calls,0);
    await write(path);revoke=true;await assert.rejects(runtime.ingest(args,authorize));assert.deepEqual(await readdir(join(dir,MEDIA_ROOT)),[]);
    revoke=false;await write(path);expire=true;await assert.rejects(runtime.ingest(args,authorize));assert.deepEqual(await readdir(join(dir,MEDIA_ROOT)),[]);
    expire=false;
    const r=await runtime.ingest(args,authorize);assert.equal(r.publicationEnabled,false);assert.equal(r.normalized,true);
    assert.deepEqual(await readdir(join(dir,MEDIA_ROOT)),[r.assetId+'.asset']);
  }finally{await runtime.close();}
}));

test('second exact destination requires explicit v2 operator policy; no wildcard or automatic expansion',async()=>fixture(async(dir,path)=>{
 const {host:_,...flags}=policy;
 const v2={...flags,mode:'owner-confirmed-media-v2',hosts:[ROUTINE_MEDIA_HOST,ROUTINE_MEDIA_UK_HOST]};
 assert.deepEqual(parseRoutineMediaPolicy(policy).allowedHosts,[ROUTINE_MEDIA_HOST]);
 assert.deepEqual(parseRoutineMediaPolicy(v2).allowedHosts,[ROUTINE_MEDIA_HOST,ROUTINE_MEDIA_UK_HOST]);
 for(const hosts of [[ROUTINE_MEDIA_HOST,'*.blob.core.windows.net'],[ROUTINE_MEDIA_HOST,ROUTINE_MEDIA_UK_HOST,'other.example'],[ROUTINE_MEDIA_UK_HOST,ROUTINE_MEDIA_HOST],[ROUTINE_MEDIA_HOST,ROUTINE_MEDIA_HOST]])assert.throws(()=>parseRoutineMediaPolicy({...v2,hosts}));
 const a=createRoutineMediaAuthority(dir,()=>initial);
 await write(path,policy);
 const original=await a.executionEpoch();
 const bytes=Buffer.from([137,80,78,71,13,10,26,10,1,2,3]);
 const normalized=Buffer.concat([Buffer.from(JSON.stringify({mime:'image/png',width:1,height:1,byteLength:bytes.length})+'\n'),bytes]);
 const seen:string[][]=[];
 const runtime=await createMediaRuntime(dir,{now:()=>initial,routinePolicy:a.ingestion,normalize:async()=>normalized,retrieve:async(_url,hosts)=>{seen.push([...hosts]);return {bytes,mime:'image/png' as const};}});
 const authorize=async()=>({context:{actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'mcp'},scopes:['social:read','social:media:ingest']});
 const input=(host:string)=>({image:{file_id:'fixture',download_url:'https://'+host+'/image',mime_type:'image/png'},alt_text:'fixture'});
 try{
  await assert.rejects(runtime.ingest(input(ROUTINE_MEDIA_UK_HOST),authorize));assert.deepEqual(seen,[]);
  await write(path,v2);assert.notEqual(await a.executionEpoch(),original);
  for(const host of [ROUTINE_MEDIA_HOST,ROUTINE_MEDIA_UK_HOST]){
   const result=await runtime.ingest(input(host),authorize);assert.equal(result.publicationEnabled,false);
  }
  await assert.rejects(runtime.ingest(input(ROUTINE_MEDIA_UK_HOST+'.example'),authorize));
  assert.deepEqual(seen,[[ROUTINE_MEDIA_HOST],[ROUTINE_MEDIA_UK_HOST]]);
  await write(path,policy);await assert.rejects(runtime.ingest(input(ROUTINE_MEDIA_UK_HOST),authorize));assert.equal(seen.length,2);
 }finally{await runtime.close();}
}));

test('image-only v3 accepts precisely the third reviewed hostname, with explicit policy migration',async()=>fixture(async(dir,path)=>{
 const {host:_,...flags}=policy;
 const v2={...flags,mode:'owner-confirmed-media-v2',hosts:[ROUTINE_MEDIA_HOST,ROUTINE_MEDIA_UK_HOST]};
 const v3={...flags,epoch:'c'.repeat(64),mode:'owner-confirmed-media-v3',hosts:[...v2.hosts,ROUTINE_IMAGE_CONTENT_HOST]};
 assert.deepEqual(parseRoutineMediaPolicy(v3).allowedHosts,v3.hosts);
 assert.deepEqual(parseRoutineMediaPolicy(v2).allowedHosts,v2.hosts);
 for(const bad of [
  {...policy,host:ROUTINE_IMAGE_CONTENT_HOST},
  {...v2,hosts:v3.hosts},
  {...v2,hosts:[ROUTINE_MEDIA_HOST,ROUTINE_IMAGE_CONTENT_HOST]},
  {...v3,hosts:v2.hosts},
  {...v3,hosts:[...v2.hosts,'*.oaiusercontent.com']},
  {...v3,hosts:[...v2.hosts,'sdmntprukwest.oaiusercontent.com']},
  {...v3,hosts:[...v2.hosts,ROUTINE_IMAGE_CONTENT_HOST+'.example']},
  {...v3,hosts:[...v2.hosts,ROUTINE_IMAGE_CONTENT_HOST,'.example']},
  {...v3,hosts:[ROUTINE_MEDIA_HOST,ROUTINE_IMAGE_CONTENT_HOST,ROUTINE_MEDIA_UK_HOST]},
  {...v3,hosts:[ROUTINE_MEDIA_HOST,ROUTINE_MEDIA_UK_HOST,ROUTINE_MEDIA_UK_HOST]},
  {...v3,host:ROUTINE_MEDIA_HOST},
 ])assert.throws(()=>parseRoutineMediaPolicy(bad));
 const a=createRoutineMediaAuthority(dir,()=>initial);
 await write(path,v2);
 const original=await a.executionEpoch();
 const bytes=Buffer.from([137,80,78,71,13,10,26,10,1,2,3]);
 const normalized=Buffer.concat([Buffer.from(JSON.stringify({mime:'image/png',width:1,height:1,byteLength:bytes.length})+'\n'),bytes]);
 const seen:string[][]=[];
 let changeDuringDownload=false;
 const runtime=await createMediaRuntime(dir,{now:()=>initial,routinePolicy:a.ingestion,normalize:async()=>normalized,
  retrieve:async(_url,hosts)=>{seen.push([...hosts]);if(changeDuringDownload)await write(path,{...v2,epoch:'d'.repeat(64)});return {bytes,mime:'image/png' as const};}});
 const authorize=async()=>({context:{actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'mcp'},scopes:['social:read','social:media:ingest']});
 const input=(host:string)=>({image:{file_id:'fixture',download_url:'https://'+host+'/image?fixture=1',mime_type:'image/png'},alt_text:'fixture'});
 try{
  await assert.rejects(runtime.ingest(input(ROUTINE_IMAGE_CONTENT_HOST),authorize));assert.deepEqual(seen,[]);
  await write(path,v3);assert.notEqual(await a.executionEpoch(),original);
  for(const host of v3.hosts){
   const result=await runtime.ingest(input(host),authorize);assert.equal(result.publicationEnabled,false);assert.equal(result.normalized,true);
  }
  for(const host of ['sdmntprukwest.oaiusercontent.com',ROUTINE_IMAGE_CONTENT_HOST+'.example',ROUTINE_IMAGE_CONTENT_HOST+'.'])
   await assert.rejects(runtime.ingest(input(host),authorize));
  assert.deepEqual(seen,v3.hosts.map(h=>[h]));
  const before=await readdir(join(dir,MEDIA_ROOT));
  changeDuringDownload=true;
  await assert.rejects(runtime.ingest(input(ROUTINE_IMAGE_CONTENT_HOST),authorize));
  assert.deepEqual(await readdir(join(dir,MEDIA_ROOT)),before);
  await assert.rejects(runtime.ingest(input(ROUTINE_IMAGE_CONTENT_HOST),authorize));
  assert.equal(seen.length,4);
 }finally{await runtime.close();}
}));
