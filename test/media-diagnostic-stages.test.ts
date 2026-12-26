import test from 'node:test';
import assert from 'node:assert/strict';
import { createMediaIngestion,MediaIngestionFailure,type MediaDependencies } from '../src/service/media-ingestion.ts';
import { IMAGE_V3_HOSTS,IMAGE_EU_CONTENT_HOST } from '../src/core/image-destinations.ts';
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
 try{for(const [stage,override,input] of cases){logs.length=0;await assert.rejects(createMediaIngestion({...fixture(),...override})(input),(error:unknown)=>error instanceof MediaIngestionFailure&&error.stage===stage&&error.message==='Image ingestion unavailable or rejected. Do not retry automatically.');assert.deepEqual(logs,stage==='TARGET'?['MEDIA_TARGET_REJECTED reason=HOST_MISMATCH','MEDIA_INGEST_REJECTED stage=TARGET']:['MEDIA_INGEST_REJECTED stage='+stage]);assert.doesNotMatch(logs.join(' '),new RegExp(secret));}}finally{console.error=previous;}
});

test('WebP input can only persist normalized PNG and retains the original gate',async()=>{
 const input={...args,image:{...args.image,mime_type:'image/webp'}};
 let writes=0;
 const d=fixture();
 d.retrieve=async()=>({bytes,mime:'image/webp'});
 d.persist=async(workspaceId,image,ttl)=>{
  writes++;assert.equal(image.mime,'image/png');
  return {workspaceId,expiresAt:1000+ttl,image:{assetId:'12345678-1234-4234-8234-123456789abc',sha256:(await import('node:crypto')).createHash('sha256').update(image.bytes).digest('hex'),byteLength:image.bytes.byteLength,mime:image.mime,width:image.width,height:image.height,altText:image.altText}};
 };
 const result=await createMediaIngestion(d)(input);
 assert.equal(result.mime,'image/png');assert.equal(result.publicationEnabled,false);assert.equal(writes,1);
 d.parseNormalized=()=>({bytes,mime:'image/jpeg',width:1,height:1});
 await assert.rejects(createMediaIngestion(d)(input),(e:unknown)=>e instanceof MediaIngestionFailure&&e.stage==='NORMALIZER_OUTPUT');assert.equal(writes,1);
});

test('target rejection records only fixed reason and narrowly shaped storage hostname, never URL secrets',async()=>{
 const logs:string[]=[];const previous=console.error;console.error=(...a:unknown[])=>{logs.push(a.join(' '));};
 try{
  for(const [url,reason,storage] of [
   ['https://otherstorage123.blob.core.windows.net/path?token='+secret,'HOST_MISMATCH','otherstorage123.blob.core.windows.net'],
   ['https://unapproved.example.test/'+secret,'HOST_MISMATCH',null],
   ['https://files.example.test/a/../image?token='+secret,'NONCANONICAL',null],
   ['http://files.example.test/image?token='+secret,'PROTOCOL',null],
  ] as const){
   logs.length=0;
   await assert.rejects(createMediaIngestion(fixture())({...args,image:{...args.image,download_url:url}}),(e:unknown)=>e instanceof MediaIngestionFailure&&e.stage==='TARGET');
   assert.deepEqual(logs,['MEDIA_TARGET_REJECTED reason='+reason,...(storage?['MEDIA_TARGET_STORAGE_HOST='+storage]:[]),'MEDIA_INGEST_REJECTED stage=TARGET']);
   assert.doesNotMatch(logs.join(' '),new RegExp(secret));
  }
 }finally{console.error=previous;}
});

test('operator opt-in reference-only image intake reports a canonical hostname without retrieving or storing',async()=>{
 const previousFlag=process.env.SMM_MEDIA_REFERENCE_ONLY;
 const logs:string[]=[];const previousLog=console.error;
 process.env.SMM_MEDIA_REFERENCE_ONLY='1';
 console.error=(...a:unknown[])=>{logs.push(a.join(' '));};
 let externalCalls=0;
 const notInvoked=async()=>{externalCalls++;throw Error(secret);};
 const deps={...fixture(),retrieve:notInvoked,normalize:notInvoked,persist:notInvoked};
 try{
  for(const [url,host] of [
   ['https://files.example.test/image?token='+secret,'files.example.test'],
   ['https://unknown.example.test/image?token='+secret,'unknown.example.test'],
   ['https://newstorage123.blob.core.windows.net/path?token='+secret,'newstorage123.blob.core.windows.net'],
   ['https://127.0.0.1/image?token='+secret,null],
  ] as const){
   logs.length=0;
   await assert.rejects(createMediaIngestion(deps)({...args,image:{...args.image,download_url:url}}),
     (e:unknown)=>e instanceof MediaIngestionFailure&&e.stage==='TARGET');
   assert.deepEqual(logs,[...(host?['MEDIA_TARGET_DIAGNOSTIC_HOST='+host]:[]),
     'MEDIA_TARGET_REJECTED reason=REFERENCE_ONLY','MEDIA_INGEST_REJECTED stage=TARGET']);
   assert.doesNotMatch(logs.join(' '),new RegExp(secret));
  }
  logs.length=0;
  await assert.rejects(createMediaIngestion(deps)({...args,image:{...args.image,download_url:'https://files.example.test/a/../image?token='+secret}}),
    (e:unknown)=>e instanceof MediaIngestionFailure&&e.stage==='TARGET');
  assert.deepEqual(logs,['MEDIA_TARGET_REJECTED reason=NONCANONICAL','MEDIA_INGEST_REJECTED stage=TARGET']);
  logs.length=0;
  await assert.rejects(createMediaIngestion({...deps,authorize:async()=>fail()})(args),
    (e:unknown)=>e instanceof MediaIngestionFailure&&e.stage==='INITIAL_AUTH');
  assert.deepEqual(logs,['MEDIA_INGEST_REJECTED stage=INITIAL_AUTH']);
  logs.length=0;
  await assert.rejects(createMediaIngestion({...deps,readPolicy:async()=>fail()})(args),
    (e:unknown)=>e instanceof MediaIngestionFailure&&e.stage==='INITIAL_GATE');
  assert.deepEqual(logs,['MEDIA_INGEST_REJECTED stage=INITIAL_GATE']);
  assert.equal(externalCalls,0);
 }finally{
  console.error=previousLog;
  if(previousFlag===undefined)delete process.env.SMM_MEDIA_REFERENCE_ONLY;
  else process.env.SMM_MEDIA_REFERENCE_ONLY=previousFlag;
 }
});

test('ingestion boundary rejects arbitrary three-host lists and the content host outside exact image v3',async()=>{
 let retrieved=0;
 const d=fixture();
 d.retrieve=async()=>{retrieved++;throw Error(secret);};
 for(const hosts of [
  ['files.example.test','other.example.test','third.example.test'],
  [IMAGE_EU_CONTENT_HOST],
  [IMAGE_V3_HOSTS[0],IMAGE_EU_CONTENT_HOST],
  [IMAGE_V3_HOSTS[0],IMAGE_EU_CONTENT_HOST,IMAGE_V3_HOSTS[1]],
  [...IMAGE_V3_HOSTS,'other.example.test']
 ]){
  d.readPolicy=async()=>({enabled:true,epoch:'fixture',host:hosts[0],allowedHosts:hosts,expiresAt:2000});
  await assert.rejects(createMediaIngestion(d)(args),(e:unknown)=>e instanceof MediaIngestionFailure&&e.stage==='INITIAL_GATE');
 }
 assert.equal(retrieved,0);
});
