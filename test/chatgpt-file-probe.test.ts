// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildChatGPTFileProbe } from '../src/mcp/chatgpt-file-probe.ts';
import type { Context } from '../src/service/publication-service.ts';
const context:Context={actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'mcp'};
const file={file_id:'synthetic-file-id',download_url:'https://example.invalid/synthetic?secret=synthetic-token',mime_type:'image/png',file_name:'private.png'};
async function fixture(){
  let scopes=['social:read'];
  const server=buildChatGPTFileProbe(async()=>({context,scopes}));
  const client=new Client({name:'file-probe-test',version:'1.0.0'});
  const [a,b]=InMemoryTransport.createLinkedPair();await server.connect(a);await client.connect(b);
  return {client,setScopes:(s:string[])=>{scopes=s;},close:async()=>{await client.close();await server.close();}};
}
test('descriptor declares official file inputs and exposes diagnostic only',async()=>{
  const f=await fixture();
  try{
    const {tools}=await f.client.listTools();assert.equal(tools.length,1);
    const t=tools[0];assert.equal(t.name,'social_check_image_reference');
    assert.deepEqual(t._meta?.['openai/fileParams'],['image']);
    assert.equal(t.annotations?.readOnlyHint,true);
    const r=await f.client.callTool({name:t.name,arguments:{image:file}});
    assert.notEqual(r.isError,true);
    const result=JSON.stringify(r);
    assert.ok(result.includes('referenceReceived'));assert.ok(result.includes('bytesRetrieved'));
    for(const secret of [file.file_id,file.download_url,'synthetic-token',file.file_name])assert.ok(!result.includes(secret));
    const minimal=await f.client.callTool({name:t.name,arguments:{image:{file_id:file.file_id,download_url:file.download_url}}});
    assert.notEqual(minimal.isError,true);
  }finally{await f.close();}
});
test('probe rejects invalid schemas, unsafe URL shapes and absent read scope',async()=>{
  const f=await fixture();
  try{
    for(const image of [{file_id:file.file_id},{download_url:file.download_url},{...file,approved:true},{...file,download_url:'http://example.invalid'},{...file,download_url:'https://user:pass@example.invalid'}]){
      const r=await f.client.callTool({name:'social_check_image_reference',arguments:{image}});
      assert.equal(r.isError,true);
    }
    f.setScopes(['social:draft']);const r=await f.client.callTool({name:'social_check_image_reference',arguments:{image:file}});assert.equal(r.isError,true);
  }finally{await f.close();}
});
