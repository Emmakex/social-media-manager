// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Real loopback HTTP transport, synthetic private bytes and independent owner session.
// No public listener, TLS termination, live credentials, provider or browser automation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer,request,type IncomingHttpHeaders } from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtemp,mkdir,chmod,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OwnerImageWeb } from '../src/runtime/owner-image-web.ts';
import { OwnerSessions } from '../src/runtime/owner-session.ts';
import { dispatchOwner } from '../src/runtime/owner-ingress.ts';
import { OwnerImageApprovalService } from '../src/service/owner-image-approval.ts';
import { PrivateImageStore } from '../src/storage/private-image-store.ts';
import { QuotaImageStore,DEFAULT_MEDIA_QUOTA } from '../src/storage/quota-image-store.ts';
import { ImageReviewLedger,type ImageReviewRecord } from '../src/storage/image-review-ledger.ts';
import { parseImagePlan,imagePlanHash } from '../src/core/linkedin-image-plan.ts';

const origin='https://social.kairoseth.com',host='social.kairoseth.com';
const password='b'.repeat(64),workspace='smm-owner-workspace';
const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6VEAAAAASUVORK5CYII=','base64');
const account='linkedin-personal:'+'a'.repeat(64);
const text='Synthetic HTTP review <script>test</script>';
const formType='application/x-www-form-urlencoded';

async function fixture(fn:(f:Awaited<ReturnType<typeof setup>>)=>Promise<void>){
  const dir=await mkdtemp(join(tmpdir(),'smm-image-http-'));
  const root=join(dir,'media-assets');
  try{
    await chmod(dir,0o700);await mkdir(root,{mode:0o700});
    const f=await setup(root);
    try{await fn(f);}finally{await new Promise<void>(ok=>f.server.close(()=>ok()));}
  }finally{await rm(dir,{recursive:true,force:true});}
}
async function setup(root:string){
  let now=1700000000000,logins=0,reads=0,accountId=account;
  const store=new QuotaImageStore(root,await PrivateImageStore.connect(root,()=>now),DEFAULT_MEDIA_QUOTA,()=>now);
  const asset=await store.putNormalized(workspace,{bytes,mime:'image/png',width:1,height:1,altText:'Synthetic ALT <tag>'},60000);
  const plan=parseImagePlan({schema:'linkedin-single-image-v1',workspaceId:workspace,draftId:randomUUID(),planId:randomUUID(),
    accountId:account,revision:1,text,visibility:'PUBLIC',expiresAt:asset.expiresAt,image:asset.image});
  const records=new Map<string,ImageReviewRecord>();
  const sessions=new OwnerSessions(async p=>{logins++;return p===password;},()=>now);
  const service=new OwnerImageApprovalService({sessions,now:()=>now,resolveAccount:async()=>accountId,
    readPlan:async(w,d,p)=>{reads++;return w===workspace&&d===plan.draftId&&p===plan.planId?plan:null;},
    assets:{read:(w,id)=>store.read(w,id)},ledger:new ImageReviewLedger({
      async insertOne(r){if(records.has(r._id))throw Error('duplicate');records.set(r._id,structuredClone(r));},
      async findOne(w,d,p){const r=records.get(p);return r&&r.workspaceId===w&&r.draftId===d?structuredClone(r):null;}
    })});
  const web=new OwnerImageWeb(sessions,service);
  const server=createServer({maxHeaderSize:8192},(req,res)=>{
    // Lab stands in for trusted ingress; no forwarded headers are consulted.
    if(req.headers.host!==host){res.writeHead(400);res.end();return;}
    void dispatchOwner(req,res,web).catch(()=>{if(!res.headersSent)res.writeHead(500);res.end();});
  });
  server.requestTimeout=10000;
  await new Promise<void>((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
  const a=server.address();assert.ok(a&&typeof a!=='string');
  const port=a.port;
  type Headers=Record<string,string|string[]>;
  function call(method:string,path:string,headers:Headers={},body=''){
    return new Promise<{status:number;headers:IncomingHttpHeaders;body:string}>((ok,fail)=>{
      const req=request({hostname:'127.0.0.1',port,method,path,headers:{host,'content-length':String(Buffer.byteLength(body)),...headers}},res=>{
        const chunks:Buffer[]=[];res.on('data',b=>chunks.push(Buffer.from(b)));res.on('error',fail);
        res.on('end',()=>ok({status:res.statusCode!,headers:res.headers,body:Buffer.concat(chunks).toString('utf8')}));
      });req.on('error',fail);req.setTimeout(5000,()=>req.destroy(Error('test request timeout')));req.end(body);
    });
  }
  const ids={draftId:plan.draftId,planId:plan.planId};
  const url='/owner/image/review?'+new URLSearchParams(ids);
  const post=(path:string,fields:Record<string,string>,headers:Headers={})=>call('POST',path,{origin,'content-type':formType,...headers},new URLSearchParams(fields).toString());
  async function login(){
    const r=await post('/owner/image/login',{...ids,password});
    assert.equal(r.status,303);assert.equal(r.headers.location,url);
    const cookie=r.headers['set-cookie']?.[0];assert.ok(cookie);
    assert.match(cookie,/^__Host-smm-image-owner=[a-f0-9]{64}; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=600$/);
    return cookie.split(';')[0];
  }
  async function preview(cookie:string){
    const r=await call('GET',url,{cookie});assert.equal(r.status,200);
    const csrf=/name="csrf" value="([a-f0-9]{64})"/.exec(r.body)?.[1];assert.ok(csrf);
    return {r,fields:{...ids,hash:imagePlanHash(plan),csrf,confirm:'yes'}};
  }
  return {server,call,post,login,preview,ids,url,records,logins:()=>logins,reads:()=>reads,
    expire:()=>{now=plan.expiresAt;},changeAccount:()=>{accountId='other';}};
}

test('loopback HTTP image owner review requires independent secure session and one-time confirmation',async()=>fixture(async f=>{
  const publicView=await f.call('GET',f.url);
  assert.equal(publicView.status,200);assert.match(publicView.body,/Acceso a la revisión multimedia/);
  assert.ok(!publicView.body.includes('data:image/'));assert.equal(f.reads(),0);
  const tracked=await f.call('GET',f.url+'&utm_source=chatgpt.com');
  assert.equal(tracked.status,303);assert.equal(tracked.headers.location,f.url);assert.equal(f.reads(),0);
  for(const suffix of ['&next=https://other.example','&utm_source=other','&draftId='+f.ids.draftId])
    assert.equal((await f.call('GET',f.url+suffix)).status,403);
  const loginFields={...f.ids,password};
  const rejectedHeaders:Record<string,string|string[]>[]=[{origin:'null'},{origin:'https://other.example'},{authorization:'Bearer synthetic'},{origin:[origin,'https://other.example']},{host:'other.example'}];
  for(const h of rejectedHeaders){
    const r=await f.post('/owner/image/login',loginFields,h);assert.ok(r.status===400||r.status===403);
  }
  assert.equal((await f.post('/owner/image/login',loginFields,{'content-type':'application/json'})).status,403);
  assert.equal((await f.call('POST','/owner/image/login',{origin,'content-type':formType},'x'.repeat(4097))).status,400);
  assert.equal(f.logins(),0);
  const cookie=await f.login();
  for(const badCookie of [cookie.replace('__Host-smm-image-owner','__Host-smm-owner'),cookie+'; '+cookie]){
    const r=await f.call('GET',f.url,{cookie:badCookie});assert.ok(!r.body.includes('data:image/'));
  }
  const {r,fields}=await f.preview(cookie);
  assert.equal(r.headers['cache-control'],'no-store');
  assert.equal(r.headers['referrer-policy'],'strict-origin');
  const csp=r.headers['content-security-policy'];assert.equal(typeof csp,'string');
  assert.match(csp as string,/default-src 'none'; img-src data:/);
  assert.ok(r.body.includes('data:image/png;base64,'+bytes.toString('base64')));
  assert.ok(r.body.includes('Synthetic HTTP review &lt;script&gt;test&lt;/script&gt;'));
  assert.ok(r.body.includes('alt="Synthetic ALT &lt;tag&gt;"'));
  assert.ok(!r.body.includes('<script>'));
  const approve='/owner/image/approve';
  assert.equal((await f.post('/owner/approve',fields,{cookie})).status,403);
  assert.equal((await f.post(approve,fields)).status,403);
  assert.equal((await f.post(approve,fields,{cookie,origin:'null'})).status,403);
  assert.equal((await f.post(approve,{...fields,confirm:'no'},{cookie})).status,403);
  assert.equal((await f.post(approve,{...fields,extra:'publish'},{cookie})).status,403);
  assert.equal((await f.call('POST',approve,{origin,cookie,'content-type':formType},new URLSearchParams(fields)+'&hash='+fields.hash)).status,403);
  assert.equal((await f.post(approve,{...fields,hash:'f'.repeat(64)},{cookie})).status,409);
  assert.equal(f.records.size,0);
  const accepted=await f.post(approve,fields,{cookie});assert.equal(accepted.status,200);
  assert.match(accepted.body,/No se ha enviado contenido a LinkedIn/);
  assert.match(accepted.headers['set-cookie']?.[0]??'',/Max-Age=0$/);
  assert.equal(f.records.size,1);
  assert.equal([...f.records.values()][0].executionEligible,false);
  assert.equal((await f.post(approve,fields,{cookie})).status,403);
  assert.equal(f.records.size,1);
}));

test('expired draft or changed account cannot register HTTP review evidence',async()=>fixture(async f=>{
  const cookie=await f.login(),{fields}=await f.preview(cookie);
  f.changeAccount();
  assert.equal((await f.post('/owner/image/approve',fields,{cookie})).status,409);
  f.expire();
  assert.equal((await f.call('GET',f.url,{cookie})).status,409);
  assert.equal((await f.post('/owner/image/approve',fields,{cookie})).status,409);
  assert.equal(f.records.size,0);
}));
