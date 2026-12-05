// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir,rm,readdir,writeFile,chmod,unlink,symlink,link } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseMediaGate,readMediaGate,createMediaRuntime,MEDIA_ROOT,MEDIA_GATE } from '../src/runtime/media-runtime.ts';
const now0=1700000000000;
const gate={mode:'media-ingestion',enabled:true,epoch:'a'.repeat(64),host:'files.example.test',expiresAt:now0+60000,publicationEnabled:false};
const bytes=Buffer.from([137,80,78,71,13,10,26,10,1,2,3]);
const normalized=Buffer.concat([Buffer.from(JSON.stringify({mime:'image/png',width:1,height:1,byteLength:bytes.length})+'\n'),bytes]);
const authorize=async()=>({context:{actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'mcp'},scopes:['social:read','social:media:ingest']});
const args={image:{file_id:'fixture',download_url:'https://files.example.test/image',mime_type:'image/png'},alt_text:'fixture'};
const generic=/unavailable|rejected/;
async function fixture(fn:(dir:string,root:string,path:string)=>Promise<void>){
 const dir=await mkdtemp(join(tmpdir(),'smm-runtime-'));const root=join(dir,MEDIA_ROOT),path=join(dir,MEDIA_GATE);
 try{await chmod(dir,0o700);await mkdir(root,{mode:0o700});await fn(dir,root,path);}finally{await rm(dir,{recursive:true,force:true});}
}
const save=(path:string,v:unknown=gate)=>writeFile(path,JSON.stringify(v)+'\n',{mode:0o600});
const defaults={now:()=>now0,retrieve:async()=>({bytes,mime:'image/png' as const}),normalize:async()=>normalized};
test('temporary gate accepts exact fields and denies publication, expiry, unreviewed shapes',()=>{
 assert.equal(parseMediaGate(gate,now0).host,gate.host);
 for(const v of [{...gate,enabled:false},{...gate,publicationEnabled:true},{...gate,mode:'publication'},{...gate,host:'*.example.test'},{...gate,host:'https://files.example.test'},{...gate,epoch:'x'},{...gate,expiresAt:now0},{...gate,expiresAt:now0+1800001},{...gate,extra:1}])assert.throws(()=>parseMediaGate(v,now0));
});
test('gate file must be canonical, private, regular, unlinked and owner-only',async()=>fixture(async(dir,root,path)=>{
 await save(path);assert.equal((await readMediaGate(dir,now0)).epoch,gate.epoch);
 await chmod(path,0o644);await assert.rejects(readMediaGate(dir,now0));await chmod(path,0o600);
 await link(path,join(dir,'alias'));await assert.rejects(readMediaGate(dir,now0));await unlink(join(dir,'alias'));
 await writeFile(path,JSON.stringify(gate).replace('{','{"enabled":true,'));await assert.rejects(readMediaGate(dir,now0));
 await unlink(path);await save(join(dir,'other'));await symlink(join(dir,'other'),path);await assert.rejects(readMediaGate(dir,now0));
 await chmod(dir,0o755);await assert.rejects(readMediaGate(dir,now0));await chmod(dir,0o700);
}));
test('absent gate or unavailable socket rejects before download; valid gate stores only private asset',async()=>fixture(async(dir,root,path)=>{
 let calls=0,ready=false;
 const runtime=await createMediaRuntime(dir,{...defaults,checkReady:async()=>{if(!ready)throw Error('offline');},retrieve:async()=>{calls++;return defaults.retrieve();}});
 try{await assert.rejects(runtime.ingest(args,authorize),generic);await save(path);await assert.rejects(runtime.ingest(args,authorize),generic);assert.equal(calls,0);ready=true;
 const r=await runtime.ingest(args,authorize);assert.equal(r.publicationEnabled,false);assert.equal(calls,1);assert.deepEqual(await readdir(root),[r.assetId+'.asset']);
 }finally{await runtime.close();}
}));
test('gate removal during download prevents persistence',async()=>fixture(async(dir,root,path)=>{
 await save(path);const runtime=await createMediaRuntime(dir,{...defaults,retrieve:async()=>{await unlink(path);return defaults.retrieve();}});
 try{await assert.rejects(runtime.ingest(args,authorize),generic);assert.deepEqual(await readdir(root),[]);}finally{await runtime.close();}
}));
test('periodic maintenance entry expires assets even when gate is removed',async()=>fixture(async(dir,root,path)=>{
 let now=now0;await save(path);const runtime=await createMediaRuntime(dir,{...defaults,now:()=>now});
 try{const r=await runtime.ingest(args,authorize);await unlink(path);now=r.expiresAt;await runtime.maintain();assert.deepEqual(await readdir(root),[]);}finally{await runtime.close();}
}));
test('maintenance failure denies ingestion until clean sweep; startup rejects unknown entries',async()=>fixture(async(dir,root,path)=>{
 await save(path);const runtime=await createMediaRuntime(dir,defaults);const extra=join(root,'unexpected');
 try{await writeFile(extra,'unexpected',{mode:0o600});await runtime.maintain();await assert.rejects(runtime.ingest(args,authorize),generic);await assert.rejects(createMediaRuntime(dir,defaults));await unlink(extra);await runtime.maintain();assert.equal((await runtime.ingest(args,authorize)).publicationEnabled,false);}finally{await runtime.close();}
}));
test('one active operation, maintenance skips active request, close revokes and drains',async()=>fixture(async(dir,root,path)=>{
 await save(path);let release!:()=>void,entered!:()=>void;const started=new Promise<void>(ok=>{entered=ok;});const hold=new Promise<void>(ok=>{release=ok;});
 const runtime=await createMediaRuntime(dir,{...defaults,retrieve:async()=>{entered();await hold;return defaults.retrieve();}});
 try{const pending=runtime.ingest(args,authorize);const rejected=assert.rejects(pending,generic);await started;await assert.rejects(runtime.ingest(args,authorize),generic);await runtime.maintain();const closed=runtime.close();release();await rejected;await closed;assert.deepEqual(await readdir(root),[]);await assert.rejects(runtime.ingest(args,authorize),generic);}finally{release();await runtime.close();}
}));
