// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// No external requests or real credentials.
import test from 'node:test';
import assert from 'node:assert/strict';
import { OwnerSessions,scopedOwnerSession } from '../src/runtime/owner-session.ts';
import { OwnerWeb } from '../src/runtime/owner-web.ts';
import { OwnerImageWeb } from '../src/runtime/owner-image-web.ts';
import { OwnerImageExecutionWeb } from '../src/runtime/owner-image-execution-web.ts';
import { stripOwnerCookie } from '../src/runtime/owner-ingress.ts';
import { IMAGE_REVIEW_HEADERS } from '../src/runtime/owner-image-review.ts';
const origin='https://social.kairoseth.com',password='b'.repeat(64),hash='a'.repeat(64);
const ids={draftId:'12345678-1234-4234-8234-123456789abc',planId:'22345678-1234-4234-8234-123456789abc'};
const form='application/x-www-form-urlencoded';
test('one owner login, independent action challenge, no replay or sliding expiration',async()=>{
  let now=1000,logins=0;
  const root=new OwnerSessions(async p=>{logins++;return p===password;},()=>now);
  const text=scopedOwnerSession(root,'text-approval'),review=scopedOwnerSession(root,'image-review'),execution=scopedOwnerSession(root,'image-execution');
  const t=await text.login(password);assert.ok(t);
  const b={...ids,hash,expiresAt:now+700000};
  assert.ok(review.authenticated(t)&&execution.authenticated(t));
  const c=review.issue(t,b);
  assert.equal(execution.consume(t,c,b),false);
  assert.equal(text.consume(t,c,b),false);
  assert.equal(review.consume(t,c,b),true);
  assert.equal(review.consume(t,c,b),false);
  const next=execution.issue(t,b);
  assert.equal(review.consume(t,next,b),false);
  assert.equal(execution.consume(t,next,b),true);
  now+=600001;
  assert.equal(text.authenticated(t),false);
  assert.equal(review.authenticated(t),false);
  assert.equal(execution.authenticated(t),false);
  assert.equal(logins,1);
});
test('shared browser session moves from text to image review and execution with a single login',async()=>{
  let now=1000,logins=0,reviews=0,grants=0;
  const root=new OwnerSessions(async p=>{logins++;return p===password;},()=>now);
  const text=scopedOwnerSession(root,'text-approval'),review=scopedOwnerSession(root,'image-review'),execution=scopedOwnerSession(root,'image-execution');
  const b={...ids,hash,expiresAt:now+700000};
  const textWeb=new OwnerWeb(text,{
    review:async()=>({...b,account:'linkedin-personal',text:'Synthetic',visibility:'PUBLIC' as const}),
    approve:async()=>({...b,state:'approved' as const})
  },true);
  const render=(csrf:string)=>({status:200,headers:IMAGE_REVIEW_HEADERS,body:'<input name="csrf" value="'+csrf+'">'});
  const imageWeb=new OwnerImageWeb(review,{
    review:async(_c,t)=>render(review.issue(t,b)),
    approve:async(_c,t,d,p,h,csrf)=>{if(!review.consume(t,csrf,{draftId:d,planId:p,hash:h}))throw Error('denied');reviews++;return {...ids,hash,state:'reviewed' as const,executionEligible:false as const};}
  },origin,true);
  const executionWeb=new OwnerImageExecutionWeb(execution,{
    review:async(_c,t)=>render(execution.issue(t,b)),
    authorize:async(_c,t,q,csrf)=>{if(!execution.consume(t,csrf,q))throw Error('denied');grants++;return {...ids,state:'authorized' as const,expiresAt:b.expiresAt,publicationPerformed:false as const};}
  },origin,true);
  const login=await textWeb.handle({method:'POST',url:'/owner/login',origin,contentType:form,body:new URLSearchParams({...ids,password}).toString()});
  assert.equal(login.status,303);
  const cookie=login.headers['set-cookie'].split(';')[0];
  assert.match(cookie,/^__Host-smm-owner=[a-f0-9]{64}$/);
  assert.equal(stripOwnerCookie(cookie),undefined);
  const params='?'+new URLSearchParams(ids);
  const get=(url:string)=>({method:'GET',url:url+params,cookie});
  const post=(url:string,csrf:string,confirm:string)=>({method:'POST',url,cookie,origin,contentType:form,body:new URLSearchParams({...ids,hash,csrf,confirm}).toString()});
  const textPage=await textWeb.handle(get('/owner/review'));assert.equal(textPage.status,200);
  const textCsrf=/name="csrf" value="([a-f0-9]{64})"/.exec(textPage.body)![1];
  const textApproved=await textWeb.handle(post('/owner/approve',textCsrf,'yes'));
  assert.equal(textApproved.status,200);assert.equal(textApproved.headers['set-cookie'],undefined);
  const preview=await imageWeb.handle(get('/owner/image/review'));assert.equal(preview.status,200);
  const csrf=/name="csrf" value="([a-f0-9]{64})"/.exec(preview.body)![1];
  assert.equal((await executionWeb.handle(post('/owner/image/authorize-execution',csrf,'publish'))).status,409);
  assert.equal(grants,0);
  const approved=await imageWeb.handle(post('/owner/image/approve',csrf,'yes'));
  assert.equal(approved.status,200);assert.equal(approved.headers['set-cookie'],undefined);assert.equal(reviews,1);
  assert.equal((await imageWeb.handle(post('/owner/image/approve',csrf,'yes'))).status,409);
  const page=await executionWeb.handle(get('/owner/image/execution-review'));assert.equal(page.status,200);
  const execCsrf=/name="csrf" value="([a-f0-9]{64})"/.exec(page.body)![1];
  const req=post('/owner/image/authorize-execution',execCsrf,'publish');
  assert.equal((await executionWeb.handle({...req,origin:'https://other.example'})).status,403);
  const auth=await executionWeb.handle(req);assert.equal(auth.status,200);
  assert.equal(auth.headers['set-cookie'],undefined);assert.equal(grants,1);
  assert.equal((await executionWeb.handle(req)).status,409);
  assert.equal(logins,1);
  now+=600001;
  const expired=await imageWeb.handle(get('/owner/image/review'));assert.match(expired.body,/Acceso a la revisión multimedia/);
});
