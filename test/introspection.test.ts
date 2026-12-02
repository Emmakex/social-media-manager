// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createIntrospector } from '../src/auth/introspection.ts';
import { McpResourcePolicy } from '../src/auth/mcp-resource.ts';

const cfg={endpoint:'https://identity.example.test/introspect',clientId:'client:lab',clientSecret:'synthetic +secret'};
const json=(value:unknown)=>new Response(JSON.stringify(value),{headers:{'content-type':'application/json'}});
test('introspection sends token only to configured HTTPS endpoint with authenticated POST',async()=>{
  let calls=0;
  const introspect=createIntrospector(cfg,async(input,init)=>{
    calls++;
    assert.equal(input,cfg.endpoint);
    assert.equal(init?.method,'POST');
    assert.equal(init?.redirect,'error');
    assert.equal(init?.cache,'no-store');
    assert.ok(init?.signal);
    const headers=new Headers(init?.headers);
    assert.equal(headers.get('authorization'),'Basic '+Buffer.from('client%3Alab:synthetic+%2Bsecret').toString('base64'));
    assert.equal(headers.get('content-type'),'application/x-www-form-urlencoded');
    assert.equal(new URLSearchParams(String(init?.body)).get('token'),'synthetic-token');
    assert.equal(new URLSearchParams(String(init?.body)).get('token_type_hint'),'access_token');
    return json({active:true});
  });
  assert.deepEqual(await introspect('synthetic-token'),{active:true});
  assert.equal(calls,1);
});
test('configuration and malformed tokens are rejected without sending requests',async()=>{
  const send:typeof fetch=async()=>{assert.fail('unexpected network request');};
  for(const endpoint of ['http://identity.example.test/introspect','https://user:pass@identity.example.test/introspect','https://identity.example.test/introspect?target=x','https://identity.example.test/introspect#x']){
    assert.throws(()=>createIntrospector({...cfg,endpoint},send));
  }
  assert.throws(()=>createIntrospector({...cfg,timeoutMs:0},send));
  assert.throws(()=>createIntrospector({...cfg,clientSecret:''},send));
  const introspect=createIntrospector(cfg,send);
  for(const token of ['','bad token','x'.repeat(8193)])await assert.rejects(introspect(token),{message:'Token introspection unavailable'});
});
test('remote failures, redirect responses, invalid JSON and unexpected content type fail closed',async()=>{
  const responses=[
    ()=>new Response('private response',{status:401}),
    ()=>new Response(null,{status:302,headers:{location:'https://other.example.test/'}}),
    ()=>new Response('invalid json',{headers:{'content-type':'application/json'}}),
    ()=>new Response('{}',{headers:{'content-type':'text/plain'}}),
    ()=>json({active:'true'}),
    ()=>json([])
  ];
  for(const response of responses){
    await assert.rejects(createIntrospector(cfg,async()=>response())('synthetic-token'),{message:'Token introspection unavailable'});
  }
  await assert.rejects(createIntrospector(cfg,async()=>{throw Error('private network error');})('synthetic-token'),{message:'Token introspection unavailable'});
});
test('declared and actual response sizes are bounded',async()=>{
  const tooLarge=()=>new Response('x'.repeat(33000),{headers:{'content-type':'application/json'}});
  const declared=()=>new Response('{}',{headers:{'content-type':'application/json','content-length':'33000'}});
  for(const response of [tooLarge,declared])await assert.rejects(createIntrospector(cfg,async()=>response())('synthetic-token'),{message:'Token introspection unavailable'});
});
test('adapter and resource policy reject inactive tokens and enforce mapped identity and scope',async()=>{
  const resource='https://social.example.test/mcp',issuer='https://identity.example.test/';
  let active=true;
  const introspect=createIntrospector(cfg,async()=>json({active,iss:issuer,aud:resource,sub:'synthetic-subject',exp:1700000060,scope:'social:read'}));
  const policy=new McpResourcePolicy({resource,issuer},{introspect,resolveBinding:async()=>({actorId:'server-actor',workspaceId:'server-workspace',enabled:true}),now:()=>1700000000000});
  assert.equal((await policy.authorize('Bearer synthetic-token','social_get_receipt')).ok,true);
  const denied=await policy.authorize('Bearer synthetic-token','social_apply_publish');
  assert.equal(denied.ok,false);
  if(!denied.ok)assert.equal(denied.status,403);
  active=false;
  assert.equal((await policy.authorize('Bearer synthetic-token','social_get_receipt')).ok,false);
});
