// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Actual loopback HTTP transport, synthetic validated bytes, no public server or provider.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer,request } from 'node:http';
import { once } from 'node:events';
import { OwnerVideoWeb } from '../src/runtime/owner-video-web.ts';
import { OwnerVideoPreviewCandidate } from '../src/runtime/owner-video-preview-candidate.ts';
import { dispatchOwnerVideoCandidate,isOwnerVideoRoute } from '../src/runtime/owner-video-ingress-candidate.ts';
import { OwnerSessions,scopedOwnerSession } from '../src/runtime/owner-session.ts';
import { OwnerVideoReviewService } from '../src/service/owner-video-review.ts';
const host='social.kairoseth.com',origin='https://'+host,password='f'.repeat(64);
const ids={draftId:'12345678-1234-4234-8234-123456789abc',planId:'22345678-1234-4234-8234-123456789abc'};
const identity={accountId:'linkedin-personal:'+'a'.repeat(64),owner:'urn:li:person:fixture'};
const p={schema:'linkedin-single-video-v1',workspaceId:'smm-owner-workspace',...ids,accountId:identity.accountId,revision:1,title:'Video',text:'Texto completo',visibility:'PUBLIC',expiresAt:2000,video:{sha256:'b'.repeat(64),byteLength:32}};
test('owner video HTTP player uses exact private range endpoint, cannot publish or escape ingress',async()=>{
  let now=1000,reads=0,records=0;
  const sessions=scopedOwnerSession(new OwnerSessions(async s=>s===password,()=>now),'video-review');
  const service=new OwnerVideoReviewService({sessions,now:()=>now,readPlan:async()=>p,resolveIdentity:async()=>identity,
    readUploadedReceipt:async()=>({owner:identity.owner,video:'urn:li:video:fixture',...p.video,parts:1}),recordReview:async()=>{records++;}});
  const bytes=Buffer.from(Array.from({length:32},(_,i)=>i));
  const preview=new OwnerVideoPreviewCandidate(service,async(d,first,last)=>{reads++;assert.deepEqual(d,p.video);return bytes.subarray(first,last+1);});
  const web=new OwnerVideoWeb(sessions,service,preview);
  const server=createServer((req,res)=>{void dispatchOwnerVideoCandidate(req,res,web);});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  try{
    const addr=server.address();assert.ok(addr&&typeof addr!=='string');
    const call=(method:string,path:string,headers:Record<string,string|string[]>={},body='')=>new Promise<{status:number;headers:import('node:http').IncomingHttpHeaders;body:Buffer}>((ok,fail)=>{
      const req=request({host:'127.0.0.1',port:addr.port,method,path,headers:{host,...headers,...(body?{'content-length':String(Buffer.byteLength(body))}:{})}},res=>{
        const chunks:Buffer[]=[];res.on('data',b=>chunks.push(Buffer.from(b)));res.on('end',()=>ok({status:res.statusCode!,headers:res.headers,body:Buffer.concat(chunks)}));res.on('error',fail);
      });req.on('error',fail);req.end(body);
    });
    const post=(path:string,fields:Record<string,string>,cookie?:string)=>call('POST',path,{origin,'content-type':'application/x-www-form-urlencoded',...(cookie?{cookie}:{})},new URLSearchParams(fields).toString());
    const form='/owner/video/review?'+new URLSearchParams(ids);
    const pageBefore=await call('GET',form);
    assert.equal(pageBefore.status,200);
    assert.equal(pageBefore.headers['referrer-policy'],'strict-origin');
    assert.match(pageBefore.body.toString(),/<meta name="referrer" content="strict-origin">/);
    const loginBody=new URLSearchParams({...ids,password}).toString();
    for(const wrong of ['null','https://foreign.example']){
      assert.equal((await call('POST','/owner/video/login',{origin:wrong,'content-type':'application/x-www-form-urlencoded'},loginBody)).status,403);
    }
    assert.equal((await call('POST','/owner/video/login',{'content-type':'application/x-www-form-urlencoded'},loginBody)).status,403);
    const login=await post('/owner/video/login',{...ids,password});assert.equal(login.status,303);
    const cookie=login.headers['set-cookie']?.[0].split(';')[0];assert.ok(cookie);
    const review='/owner/video/review?'+new URLSearchParams(ids);
    const page=await call('GET',review,{cookie});assert.equal(page.status,200);
    assert.ok(page.body.toString().includes('<video controls playsinline preload="metadata"'));
    assert.match(String(page.headers['content-security-policy']),/media-src 'self'/);
    const h=/name="hash" value="([a-f0-9]{64})"/.exec(page.body.toString())?.[1],csrf=/name="csrf" value="([a-f0-9]{64})"/.exec(page.body.toString())?.[1];assert.ok(h&&csrf);
    const media='/owner/video/media?'+new URLSearchParams({...ids,hash:h});
    assert.ok(page.body.toString().includes(media.replaceAll('&','&amp;')));
    assert.equal(isOwnerVideoRoute('GET',media),true);assert.equal(isOwnerVideoRoute('POST','/owner/video/publish'),false);
    assert.equal((await call('GET',media,{range:'bytes=0-15'})).status,403);
    assert.equal((await call('GET',media,{cookie,range:'bytes=0-15','sec-fetch-site':'cross-site'})).status,403);
    assert.equal((await call('GET',media,{cookie,range:['bytes=0-15','bytes=16-31']})).status,400);
    assert.equal((await call('GET',media,{cookie,range:'bytes=0-15',host:'other.example'})).status,403);
    assert.equal((await call('GET',media+'&extra=1',{cookie,range:'bytes=0-15'})).status,403);
    assert.equal(reads,0);
    const r=await call('GET',media,{cookie,range:'bytes=0-15','sec-fetch-site':'same-origin'});
    assert.equal(r.status,206);assert.equal(r.headers['content-range'],'bytes 0-15/32');assert.equal(r.headers['cache-control'],'private, no-store');assert.equal(r.headers['referrer-policy'],'no-referrer');assert.deepEqual(r.body,bytes.subarray(0,16));
    const r2=await call('GET',media,{cookie,range:'bytes=16-'});assert.equal(r2.status,206);assert.deepEqual(r2.body,bytes.subarray(16));
    assert.equal(records,0);
    const approved=await post('/owner/video/approve',{...ids,hash:h,csrf,confirm:'yes'},cookie);assert.equal(approved.status,200);assert.equal(records,1);
    assert.equal((await post('/owner/video/publish',{...ids,hash:h},cookie)).status,403);
    now=2000;assert.equal((await call('GET',media,{cookie,range:'bytes=0-15'})).status,409);assert.equal(reads,2);
  }finally{await new Promise<void>((ok,fail)=>server.close(e=>e?fail(e):ok()));}
});
