// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Real end-to-end subprocess test in CI or guarded private synthetic staging.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { assertSyntheticSmokeEnvironment } from './private-smoke-guard.ts';
const lab=await assertSyntheticSmokeEnvironment();
const chunks:Buffer[]=[];
for await(const chunk of process.stdin)chunks.push(Buffer.from(chunk));
const {token}=JSON.parse(Buffer.concat(chunks).toString('utf8')) as {token:string};
assert.ok(typeof token==='string'&&token.length>0);
const url=new URL('http://127.0.0.1:18080/mcp');
const metadata=new URL('/.well-known/oauth-protected-resource/mcp',url);
let child:ChildProcess|undefined;
let client:Client|undefined;
async function stop(){
  if(client){try{await client.close();}finally{client=undefined;}}
  if(child){
    const p=child;child=undefined;
    if(p.exitCode===null&&p.signalCode===null){
      const ended=once(p,'exit');
      p.kill('SIGTERM');
      const clean=await Promise.race([ended.then(()=>true),delay(5000,false,{ref:false})]);
      if(!clean){p.kill('SIGKILL');await ended;throw Error('staging did not stop gracefully');}
      assert.equal(p.exitCode,0,'staging process did not exit cleanly');
    }else throw Error('staging process ended prematurely');
  }
}
async function start(){
  child=spawn(process.execPath,['--experimental-strip-types','src/runtime/staging.ts',join(lab,'staging.json')],{stdio:['ignore','ignore','ignore']});
  let ready=false;
  for(let i=0;i<60;i++){
    if(child.exitCode!==null||child.signalCode!==null)throw Error('staging startup failed');
    try{const r=await fetch(metadata,{signal:AbortSignal.timeout(1000)});if(r.ok){const m=await r.json() as {resource:string;scopes_supported:string[]};assert.equal(m.resource,'https://social.example.test/mcp');assert.ok(!m.scopes_supported.includes('social:apply'));ready=true;break;}}catch{}
    await delay(250);
  }
  assert.ok(ready,'staging metadata unavailable');
  client=new Client({name:'real-staging-ci',version:'0.1.0'});
  await client.connect(new StreamableHTTPClientTransport(url,{requestInit:{headers:{authorization:'Bearer '+token}}}));
  const tools=(await client.listTools()).tools.map(t=>t.name).sort();
  assert.deepEqual(tools,['social_create_draft','social_get_receipt','social_plan_publish','social_preview_post']);
}
async function call(name:string,args:Record<string,string>){
  assert.ok(client);
  const r=await client.callTool({name,arguments:args});
  assert.notEqual(r.isError,true,'tool rejected');
  const content=r.content;
  assert.ok(Array.isArray(content));
  const entry=content[0] as {type:string;text:string};
  assert.equal(entry.type,'text');
  return JSON.parse(entry.text) as Record<string,unknown>;
}
async function raw(name:string,args:Record<string,string>,bearer?:string){
  return fetch(url,{method:'POST',headers:{'content-type':'application/json',accept:'application/json, text/event-stream',...(bearer?{authorization:'Bearer '+bearer}:{})},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
}
try{
  await start();
  assert.equal((await raw('social_create_draft',{text:'blocked'})).status,401);
  assert.equal((await raw('social_create_draft',{text:'blocked'},'invalid-token')).status,401);
  const text='Synthetic persistent draft — private verification only';
  const d=await call('social_create_draft',{text});
  assert.ok(typeof d.draftId==='string');
  const draftId=d.draftId;
  const p=await call('social_plan_publish',{draftId,accountId:'mock-staging'});
  assert.ok(typeof p.planId==='string'&&typeof p.hash==='string');
  const planId=p.planId, hash=p.hash;
  assert.equal(p.simulation,true);
  assert.equal((await raw('social_apply_publish',{draftId,planId,hash},token)).status,403);
  const before=await call('social_get_receipt',{draftId,planId});
  assert.equal(before.state,'planned');
  assert.equal(before.providerId,null);
  await stop();
  await start();
  const after=await call('social_preview_post',{draftId,planId});
  assert.equal(after.text,text);
  assert.equal(after.hash,hash);
  assert.equal(after.state,'planned');
  assert.equal(after.simulation,true);
  const receipt=await call('social_get_receipt',{draftId,planId});
  assert.equal(receipt.providerId,null);
  console.log('PASS: real Keycloak token + authenticated MongoDB + MCP executable + persistent plan after process restart; publication blocked');
}catch{
  console.error('STAGING E2E FAILED (sanitized)');process.exitCode=1;
}finally{await stop().catch(()=>{console.error('STAGING CLEANUP FAILED');process.exitCode=1;});}
