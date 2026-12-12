// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildVideoReferenceProbe } from '../src/mcp/video-reference-probe.ts';
import type { Context } from '../src/service/publication-service.ts';
import { ROUTINE_MEDIA_HOST,ROUTINE_MEDIA_UK_HOST } from '../src/runtime/routine-media-policy.ts';
const context:Context={actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'mcp'};
const file={file_id:'private-fixture-id',download_url:'https://'+ROUTINE_MEDIA_HOST+'/private-fixture?sig=secret-fixture',mime_type:'video/mp4',file_name:'private-fixture.mp4'};
async function fixture(){
  let c:Context=context,scopes=['social:read'];
  const s=buildVideoReferenceProbe(async()=>({context:c,scopes}));
  const client=new Client({name:'video-probe-test',version:'1.0.0'});
  const [a,b]=InMemoryTransport.createLinkedPair();await s.connect(a);await client.connect(b);
  const call=(video:unknown)=>client.callTool({name:'social_check_video_reference',arguments:{video}});
  return {client,call,setContext:(v:Context)=>{c=v;},setScopes:(v:string[])=>{scopes=v;},close:async()=>{await client.close();await s.close();}};
}
test('isolated SDK exposes only reference diagnostic with fileParams video',async()=>{
  const f=await fixture();try{
    const {tools}=await f.client.listTools();assert.equal(tools.length,1);
    assert.equal(tools[0].name,'social_check_video_reference');
    assert.deepEqual(tools[0]._meta?.['openai/fileParams'],['video']);
    assert.equal(tools[0].annotations?.readOnlyHint,true);
    const r=await f.call(file);assert.notEqual(r.isError,true);
    const s=JSON.stringify(r);
    for(const v of [file.file_id,file.download_url,file.file_name,'secret-fixture',ROUTINE_MEDIA_HOST])assert.ok(!s.includes(v));
    for(const v of ['referenceReceived','bytesRetrieved','provenanceVerified','publicationEnabled','known-eu'])assert.ok(s.includes(v));
    assert.ok(s.includes('false'));
  }finally{await f.close();}
});
test('diagnostic classifies unknown hosts and declared MIME without trusting them',async()=>{
  const f=await fixture();try{
    for(const [video,expected] of [
      [{...file,download_url:file.download_url.replace(ROUTINE_MEDIA_HOST,ROUTINE_MEDIA_UK_HOST)},'known-uk'],
      [{...file,download_url:'https://example.invalid/x'},'unreviewed'],
      [{...file,mime_type:'image/png'},'unsupported'],
      [{file_id:file.file_id,download_url:file.download_url},'missing']
    ] as const){const r=await f.call(video);assert.notEqual(r.isError,true);assert.ok(JSON.stringify(r).includes(expected));}
  }finally{await f.close();}
});
test('reference diagnostic rejects unsafe URL, malformed schema and non-owner or absent scope',async()=>{
  const f=await fixture();try{
    for(const video of [{...file,download_url:'http://example.invalid/x'},
      {...file,download_url:'https://user:pass@example.invalid/x'},
      {...file,download_url:'https://example.invalid:444/x'},
      {...file,download_url:'https://example.invalid/x#fragment'},
      {...file,download_url:'https://127.0.0.1/x'},
      {...file,file_id:' '},{...file,extra:true},{file_id:file.file_id}]){
      assert.equal((await f.call(video)).isError,true);
    }
    f.setContext({...context,actorId:'other'});assert.equal((await f.call(file)).isError,true);
    f.setContext(context);f.setScopes(['social:draft']);assert.equal((await f.call(file)).isError,true);
  }finally{await f.close();}
});
