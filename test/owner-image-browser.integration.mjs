// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Isolated real Chrome browser test: no public DNS, real account or provider.
// Uses runner-installed Chrome and Node's native WebSocket; no new dependencies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer,request } from 'node:https';
import { spawn,execFileSync } from 'node:child_process';
import { createHash,randomUUID,X509Certificate } from 'node:crypto';
import { mkdtemp,mkdir,chmod,readFile,rm,lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { OwnerImageWeb } from '../src/runtime/owner-image-web.ts';
import { OwnerSessions } from '../src/runtime/owner-session.ts';
import { dispatchOwner } from '../src/runtime/owner-ingress.ts';
import { OwnerImageApprovalService } from '../src/service/owner-image-approval.ts';
import { PrivateImageStore } from '../src/storage/private-image-store.ts';
import { QuotaImageStore,DEFAULT_MEDIA_QUOTA } from '../src/storage/quota-image-store.ts';
import { ImageReviewLedger } from '../src/storage/image-review-ledger.ts';
import { parseImagePlan } from '../src/core/linkedin-image-plan.ts';

if(process.env.SMM_BROWSER_INTEGRATION!=='1')throw Error('explicit isolated browser opt-in required');
const chrome=process.env.SMM_BROWSER_BIN;
if(!['/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/bin/chromium','/usr/bin/chromium-browser'].includes(chrome))
  throw Error('reviewed runner browser path required');
if(process.getuid?.()===0)throw Error('browser fixture must run unprivileged');
const workspace='smm-owner-workspace',password='b'.repeat(64),account='linkedin-personal:'+'a'.repeat(64);
const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQLIwEAAG6APQlexPzAAAAAElFTkSuQmCC','base64');

async function poll(fn,label,ms=12000){
  const until=performance.now()+ms;
  while(performance.now()<until){
    try{const value=await fn();if(value)return value;}catch{/* navigation or startup may be incomplete */}
    await delay(100);
  }
  throw Error('browser observation failed: '+label);
}
async function connectCdp(url){
  const socket=new WebSocket(url);
  await new Promise((ok,fail)=>{
    const timer=setTimeout(()=>{socket.close();fail(Error('CDP connection timeout'));},5000);
    socket.addEventListener('open',()=>{clearTimeout(timer);ok();},{once:true});
    socket.addEventListener('error',()=>{clearTimeout(timer);fail(Error('CDP connection failed'));},{once:true});
  });
  let id=0;
  const pending=new Map(),requests=[],failures=[],responses=[];
  socket.addEventListener('message',e=>{
    const message=JSON.parse(e.data);
    if(message.method==='Network.requestWillBeSent')requests.push(message.params.request.url);
    if(message.method==='Network.loadingFailed')failures.push({type:message.params.type,error:message.params.errorText,blocked:message.params.blockedReason});
    if(message.method==='Network.responseReceived')responses.push({type:message.params.type,status:message.params.response.status});
    if(message.method==='Network.requestWillBeSent'&&message.params.redirectResponse)
      responses.push({type:message.params.type,status:message.params.redirectResponse.status});
    const p=pending.get(message.id);
    if(!p)return;
    pending.delete(message.id);clearTimeout(p.timer);
    if(message.error)p.fail(Error('CDP command rejected'));
    else p.ok(message.result);
  });
  socket.addEventListener('close',()=>{
    for(const p of pending.values()){clearTimeout(p.timer);p.fail(Error('CDP connection closed'));}
    pending.clear();
  });
  const call=(method,params={})=>new Promise((ok,fail)=>{
    if(socket.readyState!==WebSocket.OPEN){fail(Error('CDP connection unavailable'));return;}
    const n=++id;
    const timer=setTimeout(()=>{pending.delete(n);fail(Error('CDP command timed out: '+method));},5000);
    pending.set(n,{ok,fail,timer});
    try{socket.send(JSON.stringify({id:n,method,params}));}
    catch(e){pending.delete(n);clearTimeout(timer);fail(e);}
  });
  const evaluate=async expression=>{
    const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if(r.exceptionDetails)throw Error('browser evaluation failed');
    return r.result.value;
  };
  return {call,evaluate,requests,failures,responses,close:()=>socket.close()};
}

// Dedicated process group created by spawn(detached:true). Never use pkill or
// a shared browser profile. Browser.close is preferred to forced termination.
function signalFixtureGroup(browser,signal){
  if(!Number.isSafeInteger(browser.pid)||browser.pid<=1)return false;
  try{process.kill(-browser.pid,signal);return true;}
  catch(e){if(e.code==='ESRCH')return false;throw e;}
}
async function stopFixtureBrowser(browser,exited,cdp){
  if(!browser)return;
  if(cdp&&browser.exitCode===null&&browser.signalCode===null){
    const closing=cdp.call('Browser.close').catch(()=>undefined);
    await Promise.race([closing,exited,delay(2500)]);
    await Promise.race([exited,delay(2500)]);
  }
  cdp?.close();
  // Chrome's main process can exit before the profile-writing children.
  if(signalFixtureGroup(browser,'SIGTERM')){
    await delay(500);
    if(signalFixtureGroup(browser,0)){
      signalFixtureGroup(browser,'SIGKILL');
      await delay(500);
    }
  }
  await Promise.race([exited,delay(2000)]);
  if(browser.pid&&browser.exitCode===null&&browser.signalCode===null)
    throw Error('fixture browser did not exit');
}
async function removeFixture(dir){
  // Bounded filesystem retries are cleanup only, never a retry of review/approval.
  await rm(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  await delay(300);
  try{await lstat(dir);}
  catch(e){if(e.code==='ENOENT')return;throw e;}
  throw Error('fixture directory remains after cleanup');
}

test('real HTTPS Chrome owner image review: native forms, secure cookie, exact preview and logout',{timeout:90000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'smm-browser-review-'));
  let server,browser,cdp,exited,reviewUrl,labOrigin,testFailure;
  const serverResults=[];
  try{
    await chmod(dir,0o700);
    const root=join(dir,'media-assets');await mkdir(root,{mode:0o700});
    const keyPath=join(dir,'key.pem'),certPath=join(dir,'cert.pem');
    execFileSync('/usr/bin/openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes',
      '-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1',
      '-keyout',keyPath,'-out',certPath],{stdio:'ignore',timeout:10000});
    await chmod(keyPath,0o600);
    const key=await readFile(keyPath),cert=await readFile(certPath);
    // Trust only this ephemeral fixture key, not arbitrary invalid certificates.
    const pin=createHash('sha256').update(new X509Certificate(cert).publicKey.export({type:'spki',format:'der'})).digest('base64');
    const store=new QuotaImageStore(root,await PrivateImageStore.connect(root),DEFAULT_MEDIA_QUOTA);
    const asset=await store.putNormalized(workspace,{bytes,mime:'image/png',width:1,height:1,altText:'Synthetic browser ALT'},300000);
    const plan=parseImagePlan({schema:'linkedin-single-image-v1',workspaceId:workspace,draftId:randomUUID(),planId:randomUUID(),
      accountId:account,revision:1,text:'Synthetic browser review <test>',visibility:'PUBLIC',expiresAt:asset.expiresAt,image:asset.image});
    const records=new Map(),posts=[];
    const sessions=new OwnerSessions(async p=>p===password);
    const service=new OwnerImageApprovalService({sessions,resolveAccount:async()=>account,
      readPlan:async(w,d,p)=>w===workspace&&d===plan.draftId&&p===plan.planId?plan:null,
      assets:{read:(w,id)=>store.read(w,id)},ledger:new ImageReviewLedger({
        async insertOne(r){if(records.has(r._id))throw Error('duplicate');records.set(r._id,structuredClone(r));},
        async findOne(w,d,p){const r=records.get(p);return r&&r.workspaceId===w&&r.draftId===d?structuredClone(r):null;}
      })});
    let web,expectedHost,origin;
    server=createServer({key,cert,maxHeaderSize:8192},(req,res)=>{
      res.once('finish',()=>{if(serverResults.length<32)serverResults.push({method:req.method,
        route:(req.url??'').split('?')[0],status:res.statusCode,hostMatched:req.headers.host===expectedHost});});
      if(req.headers.host!==expectedHost||!web){res.writeHead(400);res.end();return;}
      if(req.method==='POST')posts.push({path:req.url,origin:req.headers.origin,referer:req.headers.referer});
      void dispatchOwner(req,res,web).catch(()=>{if(!res.headersSent)res.writeHead(500);res.end();});
    });
    server.requestTimeout=10000;
    await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
    expectedHost='127.0.0.1:'+server.address().port;origin='https://'+expectedHost;
    web=new OwnerImageWeb(sessions,service,origin);
    for(const invalid of ['http://127.0.0.1:1234','https://localhost:1234','https://other.example','https://127.0.0.1:1234/path'])
      assert.throws(()=>new OwnerImageWeb(sessions,service,invalid));
    reviewUrl=origin+'/owner/image/review?'+new URLSearchParams({draftId:plan.draftId,planId:plan.planId});
    labOrigin=origin;
    // Independently certify the exact local HTTPS handler and redirect with ordinary certificate validation.
    const get=url=>new Promise((ok,fail)=>{
      const req=request(url,{ca:cert,method:'GET',timeout:5000},res=>{
        const chunks=[];res.on('data',b=>chunks.push(b));res.on('error',fail);
        res.on('end',()=>ok({status:res.statusCode,location:res.headers.location,body:Buffer.concat(chunks).toString('utf8')}));
      });
      req.on('error',fail);req.on('timeout',()=>req.destroy(Error('HTTPS preflight timeout')));req.end();
    });
    const direct=await get(reviewUrl+'&utm_source=chatgpt.com');
    assert.equal(direct.status,303);
    assert.equal(new URL(direct.location,origin).href,reviewUrl);
    const canonical=await get(reviewUrl);
    assert.equal(canonical.status,200);assert.match(canonical.body,/type="password"/);
    console.log('HTTPS_CANONICAL_PREFLIGHT_OK');
    serverResults.length=0;
    const profile=join(dir,'profile');
    browser=spawn(chrome,['--headless=new','--disable-background-networking','--disable-component-update','--disable-sync',
      '--no-first-run','--no-default-browser-check','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,
      '--ignore-certificate-errors-spki-list='+pin,'about:blank'],{stdio:'ignore',detached:true});
    exited=new Promise(ok=>{browser.once('exit',ok);browser.once('error',ok);});
    const port=await poll(async()=>{
      if(browser.exitCode!==null)throw Error('browser exited');
      const p=Number((await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]);
      return Number.isInteger(p)&&p>0&&p<=65535?p:0;
    },'local DevTools port');
    const ws=await poll(async()=>{
      const res=await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(2000)});
      const targets=await res.json();
      const page=targets.find(t=>t.type==='page');
      if(!page)return false;
      const u=new URL(page.webSocketDebuggerUrl);
      if(u.protocol!=='ws:'||u.hostname!=='127.0.0.1'||Number(u.port)!==port)throw Error('nonlocal DevTools target');
      return u.href;
    },'local browser target');
    cdp=await connectCdp(ws);
    await cdp.call('Page.enable');await cdp.call('Runtime.enable');await cdp.call('Network.enable');
    const nav=await cdp.call('Page.navigate',{url:reviewUrl+'&utm_source=chatgpt.com'});
    assert.equal(nav.errorText,undefined,'browser navigation rejected');
    console.log('BROWSER_NAVIGATION_ACCEPTED');
    await poll(()=>cdp.evaluate('location.href==='+JSON.stringify(reviewUrl)+' && !!document.querySelector("input[type=password]")'),'canonical login form');
    assert.equal(await cdp.evaluate('isSecureContext'),true);
    assert.equal(await cdp.evaluate('document.querySelector("img")===null'),true);
    // Actual form submission by browser: no manually fabricated Origin/Cookie headers.
    await cdp.evaluate('document.querySelector("input[type=password]").value='+JSON.stringify(password)+'; document.querySelector("button[type=submit]").click(); true');
    await poll(()=>cdp.evaluate('!!document.querySelector("img") && document.querySelector("img").complete && document.querySelector("img").naturalWidth===1'),'authenticated image decoded');
    assert.equal(await cdp.evaluate('document.querySelector("img").alt'),'Synthetic browser ALT');
    assert.equal(await cdp.evaluate('document.querySelector("img").src'),'data:image/png;base64,'+bytes.toString('base64'));
    assert.equal(await cdp.evaluate('document.querySelector("pre").textContent'),'Synthetic browser review <test>');
    assert.equal(await cdp.evaluate('document.cookie.includes("__Host-smm-image-owner=")'),false);
    const jar=await cdp.call('Network.getCookies',{urls:[reviewUrl]});
    const cookie=jar.cookies.find(c=>c.name==='__Host-smm-image-owner');
    assert.ok(cookie&&cookie.secure&&cookie.httpOnly&&cookie.sameSite==='Strict'&&cookie.path==='/');
    assert.equal(await cdp.evaluate('document.querySelector("form").checkValidity()'),false);
    await cdp.evaluate('document.querySelector("button[type=submit]").click(); true');
    await delay(150);assert.equal(records.size,0);assert.equal(posts.length,1);
    await cdp.evaluate('document.querySelector("input[name=confirm]").click(); document.querySelector("button[type=submit]").click(); true');
    await poll(()=>cdp.evaluate('document.querySelector("h1")?.textContent==="Revisión registrada"'),'recorded review confirmation');
    assert.equal(records.size,1);assert.equal([...records.values()][0].executionEligible,false);
    assert.deepEqual(posts.map(p=>({path:p.path,origin:p.origin,referer:p.referer})),[
      {path:'/owner/image/login',origin,referer:origin+'/'},
      {path:'/owner/image/approve',origin,referer:origin+'/'}
    ]);
    const cleared=await cdp.call('Network.getCookies',{urls:[reviewUrl]});
    assert.equal(cleared.cookies.some(c=>c.name==='__Host-smm-image-owner'),false);
    await cdp.call('Page.navigate',{url:reviewUrl});
    await poll(()=>cdp.evaluate('!!document.querySelector("input[type=password]")'),'session cleared');
    assert.equal(await cdp.evaluate('document.querySelector("img")===null'),true);
    assert.equal(records.size,1);
    assert.ok(cdp.requests.every(u=>u.startsWith(origin+'/')||u.startsWith('data:')||u==='about:blank'));
    console.log('REAL_HTTPS_BROWSER_REVIEW_OK_NO_PUBLICATION');
  }catch(e){
    testFailure=e;
    // Diagnostic output contains only synthetic route names, statuses and booleans;
    // never print the HTML, credential, cookie, CSRF, query string or full request.
    let page=null;
    if(cdp){
      try{page=await cdp.evaluate('({canonical:location.href==='+JSON.stringify(reviewUrl)+
        ',loopback:location.origin==='+JSON.stringify(labOrigin)+
        ',ready:document.readyState,secure:isSecureContext,login:!!document.querySelector("input[type=password]"),image:!!document.querySelector("img")})');}
      catch{/* retain other observations */}
    }
    console.log('BROWSER_FIXTURE_DIAGNOSTICS '+JSON.stringify({serverResults,page,
      responses:cdp?.responses.slice(-16),failures:cdp?.failures.slice(-16)}));
    throw e;
  }finally{
    const cleanupFailures=[];
    try{await stopFixtureBrowser(browser,exited,cdp);}catch(e){cleanupFailures.push(e);}
    finally{cdp?.close();}
    try{
      if(server){server.closeAllConnections();await new Promise((ok,fail)=>server.close(e=>e?fail(e):ok()));}
    }catch(e){cleanupFailures.push(e);}
    try{await removeFixture(dir);}catch(e){cleanupFailures.push(e);}
    if(cleanupFailures.length)throw new AggregateError(
      testFailure?[testFailure,...cleanupFailures]:cleanupFailures,'browser fixture cleanup failed');
    console.log('BROWSER_FIXTURE_CLEANUP_OK');
  }
});
