// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash,randomUUID } from 'node:crypto';
import { OwnerSessions } from '../src/runtime/owner-session.ts';
import { OwnerImageUploadWeb,MAX_BROWSER_UPLOAD_BODY } from '../src/runtime/owner-image-upload-web.ts';
const origin='https://social.kairoseth.com',url='/owner/image/upload',password='a'.repeat(64);
const bytes=Buffer.from([137,80,78,71,13,10,26,10,1,2,3]); // synthetic; real decoding covered by media CI
async function fixture(){
  let now=1000,calls=0;
  const sessions=new OwnerSessions(async p=>p===password,()=>now);
  const assetId=randomUUID();
  const web=new OwnerImageUploadWeb(sessions,{async ingest(w,input,alt,ttl){
    calls++;assert.equal(w,'smm-owner-workspace');assert.deepEqual(Buffer.from(input),bytes);assert.equal(ttl,3600000);
    return {schema:'private-image-v1',workspaceId:w,createdAt:now,expiresAt:now+ttl,image:{
      assetId,sha256:createHash('sha256').update(input).digest('hex'),byteLength:input.byteLength,mime:'image/png',width:1,height:1,altText:alt}};
  }},()=>now);
  const login=await web.handle({method:'POST',url:url+'/login',origin,contentType:'application/x-www-form-urlencoded',body:Buffer.from('password='+password)});
  assert.equal(login.status,303);
  const cookie=login.headers['set-cookie']!.split(';')[0];
  const challenge=async()=>{
    const r=await web.handle({method:'GET',url,cookie});assert.equal(r.status,200);
    const nonce=/name="nonce" value="([^"]+)"/.exec(r.body)?.[1],csrf=/name="csrf" value="([^"]+)"/.exec(r.body)?.[1];
    assert.ok(nonce&&csrf);return {nonce,csrf};
  };
  return {web,cookie,challenge,assetId,calls:()=>calls,expire:()=>{now+=600000;}};
}
async function request(cookie:string,challenge:{nonce:string;csrf:string},change?:(f:FormData)=>void){
  const f=new FormData();
  f.set('nonce',challenge.nonce);f.set('csrf',challenge.csrf);f.set('altText','Accessible description');f.set('confirm','yes');
  f.set('image',new Blob([bytes],{type:'image/png'}),'private.png');change?.(f);
  const r=new Request(origin+url,{method:'POST',body:f});
  return {method:'POST',url,origin,cookie,contentType:r.headers.get('content-type')!,body:new Uint8Array(await r.arrayBuffer())};
}
test('owner login and actual multipart upload return only private identifier and close session',async()=>{
  const f=await fixture(),challenge=await f.challenge(),req=await request(f.cookie,challenge);
  const result=await f.web.handle(req);
  assert.equal(result.status,200);assert.ok(result.body.includes(f.assetId));assert.ok(result.body.includes('No se ha publicado nada.'));
  assert.ok(!result.body.includes('private.png'));assert.ok(!result.body.includes(password));
  assert.equal(result.headers['cache-control'],'no-store');assert.match(result.headers['set-cookie']!,/Max-Age=0/);
  assert.equal((await f.web.handle(req)).status,403);assert.equal(f.calls(),1);
});
test('upload requires valid origin, session, exact fields, explicit confirmation and bounded body',async()=>{
  const f=await fixture(),ch=await f.challenge(),req=await request(f.cookie,ch);
  for(const bad of [
    {...req,origin:'https://evil.example'},{...req,cookie:undefined},{...req,body:Buffer.alloc(MAX_BROWSER_UPLOAD_BODY+1)},
    {...req,contentType:'application/json'},await request(f.cookie,{...ch,csrf:'f'.repeat(64)}),
    await request(f.cookie,ch,x=>x.append('image',new Blob([bytes],{type:'image/png'}),'duplicate.png')),
    await request(f.cookie,ch,x=>x.set('confirm','no')),await request(f.cookie,ch,x=>x.set('altText','x'.repeat(1001))),
    await request(f.cookie,ch,x=>x.set('image',new Blob([bytes],{type:'image/gif'}),'bad.gif'))
  ])assert.equal((await f.web.handle(bad)).status,403);
  assert.equal(f.calls(),0);
  f.expire();assert.equal((await f.web.handle(req)).status,403);assert.equal(f.calls(),0);
});
test('GET routes are canonical and cannot ingest; concurrent replay cannot submit twice',async()=>{
  const f=await fixture();
  const redirect=await f.web.handle({method:'GET',url:url+'?utm_source=chatgpt.com'});assert.equal(redirect.status,303);assert.equal(redirect.headers.location,url);
  assert.equal((await f.web.handle({method:'GET',url:url+'?other=1'})).status,403);
  const login=await f.web.handle({method:'GET',url});assert.equal(login.status,200);assert.ok(login.body.includes('type="password"'));assert.equal(f.calls(),0);
  const req=await request(f.cookie,await f.challenge());
  const r=await Promise.all([f.web.handle(req),f.web.handle(req)]);
  assert.equal(r.filter(x=>x.status===200).length,1);assert.equal(f.calls(),1);
});
