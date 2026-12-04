// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { OwnerSessions,makeOwnerVerifier,parseOwnerVerifier,verifyOwnerPassword } from '../src/runtime/owner-session.ts';
import { OwnerWeb } from '../src/runtime/owner-web.ts';
const d='12345678-1234-4234-8234-123456789abc',p='22345678-1234-4234-8234-123456789abc',h='a'.repeat(64),password='b'.repeat(64);
const origin='https://social.kairoseth.com';
test('owner password verifier is salted and accepts only correct generated secret',async()=>{
  const v=parseOwnerVerifier(await makeOwnerVerifier(password));
  assert.equal(await verifyOwnerPassword(v,password),true);
  assert.equal(await verifyOwnerPassword(v,'c'.repeat(64)),false);
  assert.equal(await verifyOwnerPassword(v,'weak'),false);
  assert.throws(()=>parseOwnerVerifier({...v,password}));
});
test('session has bounded login attempts, expiration, and one-time bound challenge',async()=>{
  let now=1000;const s=new OwnerSessions(async x=>x===password,()=>now);
  for(let i=0;i<5;i++)assert.equal(await s.login('c'.repeat(64)),null);
  assert.equal(await s.login(password),null);
  now+=300001;const t=await s.login(password);assert.ok(t);
  const c=s.issue(t,{draftId:d,planId:p,hash:h,expiresAt:now+1000});
  assert.equal(s.consume(t,c,{draftId:d,planId:p,hash:'c'.repeat(64)}),false);
  assert.equal(s.consume(t,c,{draftId:d,planId:p,hash:h}),true);
  assert.equal(s.consume(t,c,{draftId:d,planId:p,hash:h}),false);
  now+=600001;assert.equal(s.authenticated(t),false);
});
test('owner web requires same-origin login, secure session, exact CSRF and explicit approval',async()=>{
  let approvals=0;const s=new OwnerSessions(async x=>x===password,()=>1000);
  const web=new OwnerWeb(s,{
    review:async(ctx,di,pi)=>{assert.equal(ctx.channel,'owner-ui');return {draftId:di,planId:pi,hash:h,text:'<script>test</script>',visibility:'PUBLIC',account:'linkedin-personal',expiresAt:2000};},
    approve:async(ctx,di,pi,hi)=>{assert.equal(ctx.channel,'owner-ui');assert.equal(di,d);assert.equal(pi,p);assert.equal(hi,h);approvals++;return {draftId:di,planId:pi,state:'approved',hash:hi,expiresAt:2000};}
  });
  const url='/owner/review?draftId='+d+'&planId='+p;
  const get=await web.handle({method:'GET',url});assert.match(get.body,/Acceso del propietario/);assert.equal(approvals,0);assert.equal(get.headers['referrer-policy'],'strict-origin');assert.match(get.body,/<meta name="referrer" content="strict-origin">/);
  const login={method:'POST',url:'/owner/login',origin,contentType:'application/x-www-form-urlencoded',body:new URLSearchParams({draftId:d,planId:p,password}).toString()};
  assert.equal((await web.handle({...login,origin:'https://other.example'})).status,403);
  assert.equal((await web.handle({...login,origin:'null'})).status,403);
  const session=await web.handle(login);assert.equal(session.status,303);assert.equal(session.headers.location,url);
  assert.match(session.headers['set-cookie'],/Secure; HttpOnly; SameSite=Strict/);
  const cookie=session.headers['set-cookie'].split(';')[0];
  const review=await web.handle({method:'GET',url,cookie});assert.equal(review.status,200);assert.ok(review.body.includes('&lt;script&gt;'));assert.equal(review.headers['referrer-policy'],'strict-origin');assert.match(review.body,/<meta name="referrer" content="strict-origin">/);
  const csrf=/name="csrf" value="([a-f0-9]{64})"/.exec(review.body)![1];
  const fields={draftId:d,planId:p,hash:h,csrf,confirm:'yes'};
  const req={method:'POST',url:'/owner/approve',origin,cookie,contentType:'application/x-www-form-urlencoded',body:new URLSearchParams(fields).toString()};
  assert.equal((await web.handle({...req,origin:undefined})).status,403);
  assert.equal((await web.handle({...req,body:new URLSearchParams({...fields,confirm:'no'}).toString()})).status,403);
  assert.equal((await web.handle({...req,body:req.body+'&hash='+h})).status,403);
  assert.equal(approvals,0);
  assert.equal((await web.handle(req)).status,200);assert.equal(approvals,1);
  assert.equal((await web.handle(req)).status,403);assert.equal(approvals,1);
});

test('owner review canonicalizes only exact ChatGPT attribution without side effects',async()=>{
  let reviews=0,approvals=0,logins=0;
  const sessions=new OwnerSessions(async()=>{logins++;return true;},()=>1000);
  const web=new OwnerWeb(sessions,{
    review:async()=>{reviews++;throw Error('must not review');},
    approve:async()=>{approvals++;throw Error('must not approve');}
  });
  const url='/owner/review?draftId='+d+'&planId='+p;
  const tracked=await web.handle({method:'GET',url:url+'&utm_source=chatgpt.com'});
  assert.equal(tracked.status,303);
  assert.equal(tracked.headers.location,url);
  assert.equal(tracked.headers['cache-control'],'no-store');
  assert.equal(tracked.headers['set-cookie'],undefined);
  for(const suffix of [
    '&utm_source=other.example',
    '&utm_source=chatgpt.com&utm_source=chatgpt.com',
    '&utm_source=chatgpt.com&next=https://evil.example',
    '&utm_source=chatgpt.com&draftId='+d,
    '&utm_medium=chat',
    '&hash='+h
  ])assert.equal((await web.handle({method:'GET',url:url+suffix})).status,403);
  assert.equal((await web.handle({method:'GET',url:'/owner/review?draftId=invalid&planId='+p+'&utm_source=chatgpt.com'})).status,403);
  assert.equal((await web.handle({method:'GET',url:url+'&utm_source=chatgpt.com',body:'x'})).status,403);
  for(const route of ['/owner/login','/owner/approve']){
    assert.equal((await web.handle({method:'POST',url:route+'?utm_source=chatgpt.com',origin,contentType:'application/x-www-form-urlencoded',body:new URLSearchParams({draftId:d,planId:p,password}).toString()})).status,403);
  }
  assert.equal((await web.handle({method:'POST',url:'/owner/login',origin,contentType:'application/x-www-form-urlencoded',body:new URLSearchParams({draftId:d,planId:p,password,utm_source:'chatgpt.com'}).toString()})).status,403);
  assert.equal(reviews,0);assert.equal(approvals,0);assert.equal(logins,0);
});
