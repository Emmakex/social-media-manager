import test from 'node:test';
import assert from 'node:assert/strict';
import { createMediaIngestion,type MediaDependencies } from '../src/service/media-ingestion.ts';
const secret='PRIVATE_TEST_SENTINEL';
const args={image:{file_id:secret,download_url:'https://files.example.test/image?token='+secret,mime_type:'image/png'},alt_text:secret};
const bytes=Buffer.from('fixture');
const fail=()=>{throw Error(secret);};
const fixture=():MediaDependencies=>({now:()=>1000,authorize:async()=>({context:{actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'mcp'},scopes:['social:read','social:media:ingest']}),readPolicy:async()=>({enabled:true,epoch:'fixture',host:'files.example.test',expiresAt:2000}),retrieve:async()=>({bytes,mime:'image/png'}),normalize:async()=>bytes,parseNormalized:()=>({bytes,mime:'image/png',width:1,height:1}),persist:async()=>fail()});
test('fixed stage diagnostics identify errors without leaking raw exception or input',async()=>{
 const cases:[string,Partial<MediaDependencies>,unknown][]=[
 ['INPUT',{}, {image:secret,alt_text:secret}],
 ['INITIAL_AUTH',{authorize:async()=>fail()},args],
 ['INITIAL_GATE',{readPolicy:async()=>fail()},args],
 ['TARGET',{}, {...args,image:{...args.image,download_url:'https://unapproved.example.test/'+secret}}],
 ['DOWNLOAD',{retrieve:async()=>fail()},args],
 ['DOWNLOADED_BYTES',{retrieve:async()=>({bytes:Buffer.alloc(0),mime:'image/png'})},args],
 ['NORMALIZER_SOCKET',{normalize:async()=>fail()},args],
 ['NORMALIZER_OUTPUT',{parseNormalized:()=>fail()},args],
 ['STORE',{},args]
 ];
 const logs:string[]=[];const previous=console.error;console.error=(...a:unknown[])=>{logs.push(a.join(' '));};
 try{for(const [stage,override,input] of cases){logs.length=0;await assert.rejects(createMediaIngestion({...fixture(),...override})(input),{message:'Image ingestion unavailable or rejected. Do not retry automatically.'});assert.deepEqual(logs,['MEDIA_INGEST_REJECTED stage='+stage]);assert.doesNotMatch(logs.join(' '),new RegExp(secret));}}finally{console.error=previous;}
});
