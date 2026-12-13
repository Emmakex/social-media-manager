// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Isolated real Chrome / H264+AAC browser test; synthetic media, journal and upload receipt.
// Actual owner web, HTTPS ingress, bounded Unix transport and full digest reader.
// No production DNS, provider, credentials, database or publication.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:https';
import { createServer as createUnixServer,createConnection } from 'node:net';
import { once } from 'node:events';
import { spawn,execFileSync } from 'node:child_process';
import { createHash,randomUUID,X509Certificate } from 'node:crypto';
import { mkdtemp,mkdir,chmod,readFile,rm,lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { OwnerSessions } from '../src/runtime/owner-session.ts';
import { createOwnerVideoReviewComposition } from '../src/service/owner-video-composition.ts';
import { VideoDraftStore } from '../src/storage/video-draft-storage.ts';
import { dispatchOwnerVideoCandidate } from '../src/runtime/owner-video-ingress-candidate.ts';
import { openVideoJobJournalCandidate } from '../src/runtime/video-job-journal.ts';
import { readValidatedVideoPreviewRangeCandidate } from '../src/runtime/video-validated-ranges.ts';
import { serveVideoPreviewCandidate,exchangeVideoPreviewCandidate } from '../src/runtime/video-preview-transport-candidate.ts';

if(process.env.SMM_BROWSER_INTEGRATION!=='1'||process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')
  throw Error('explicit isolated GitHub-hosted browser opt-in required');
const chrome=process.env.SMM_BROWSER_BIN;
if(!['/usr/bin/google-chrome','/usr/bin/google-chrome-stable','/usr/bin/chromium','/usr/bin/chromium-browser'].includes(chrome)||!process.getuid?.())
  throw Error('reviewed unprivileged browser required');
const origin='https://social.kairoseth.com',host='social.kairoseth.com',workspace='smm-owner-workspace';
const password='b'.repeat(64),accountId='linkedin-personal:'+'a'.repeat(64),owner='urn:li:person:fixture';
const hash=b=>createHash('sha256').update(b).digest('hex');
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


test('real MP4 Chrome playback, seek, exact caption and owner review over private Unix transport',{timeout:120000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'smm-video-browser-'));
  let server,unix,browser,cdp,exited,testFailure;
  const peers=new Set(),ranges=[],responses=[],records=new Map(),drafts=new Map();
  try{
    await chmod(dir,0o700);
    const root=join(dir,'broker'),input=join(root,'input'),source=join(input,'source.mp4');
    await mkdir(root,{mode:0o700});await mkdir(input,{mode:0o700});
    // Real synthetic 8s portrait MP4, CBR filler ensures it crosses the 4 MiB response limit.
    execFileSync('/usr/bin/ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-f','lavfi','-i','testsrc2=size=720x1280:rate=24',
      '-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','8','-c:v','libx264','-preset','ultrafast','-threads','2',
      '-pix_fmt','yuv420p','-b:v','8M','-minrate','8M','-maxrate','8M','-bufsize','8M','-x264-params','nal-hrd=cbr:force-cfr=1',
      '-g','24','-c:a','aac','-ac','2','-ar','48000','-b:a','128k','-movflags','+faststart',source],{stdio:'ignore',timeout:30000});
    execFileSync('/usr/bin/ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-xerror','-i',source,'-f','null','-'],{stdio:'ignore',timeout:30000});
    const bytes=await readFile(source);
    assert.ok(bytes.length>4*1024*1024&&bytes.length<16*1024*1024,'fixture must span multiple bounded ranges');
    await chmod(source,0o444);
    const descriptor={sha256:hash(bytes),byteLength:bytes.length};
    const journal=await openVideoJobJournalCandidate(root);
    try{
      const q=journal.submit(descriptor.sha256,descriptor.byteLength),c=journal.claim(q.jobId);
      journal.complete(q.jobId,c.claimToken,{version:1,jobId:q.jobId,...descriptor,decoderVerified:true,publicationEnabled:false,
        width:720,height:1280,duration:8,fps:24,videoCodec:'h264',audioCodec:'aac',channels:2,sampleRate:48000});
    }finally{journal.close();}
    const journalPath=join(root,'video-jobs.sqlite'),before=hash(await readFile(journalPath));
    const socketPath=join(dir,'preview.sock');
    unix=createUnixServer({allowHalfOpen:true},socket=>{
      peers.add(socket);socket.on('error',()=>{});
      const abort=new AbortController();socket.once('close',()=>{peers.delete(socket);abort.abort();});
      void serveVideoPreviewCandidate(socket,async(d,first,last,s)=>{
        assert.deepEqual(d,descriptor);
        const result=await readValidatedVideoPreviewRangeCandidate(root,d,first,last,Date.now,s);
        assert.deepEqual(result,bytes.subarray(first,last+1));ranges.push({first,last});
        return result;
      },abort.signal).then(reply=>socket.end(reply),()=>socket.destroy());
    });
    unix.listen(socketPath);await once(unix,'listening');await chmod(socketPath,0o600);
    const draftPort={async insertOne(r){if(drafts.has(r._id))throw Error('duplicate');drafts.set(r._id,structuredClone(r));},
      async findOne(w,id){const r=drafts.get(id);return r?.workspaceId===w?structuredClone(r):null;}};
    const reviewPort={async insertOne(r){if(records.has(r._id))throw Error('duplicate');records.set(r._id,structuredClone(r));},
      async findOne(w,d,p){const r=records.get(p);return r?.workspaceId===w&&r.draftId===d?structuredClone(r):null;}};
    const plan={schema:'linkedin-single-video-v1',workspaceId:workspace,draftId:randomUUID(),planId:randomUUID(),accountId,
      revision:1,title:'Synthetic video review',text:'Texto completo <fixture>\n\n#Escenora',visibility:'PUBLIC',expiresAt:Date.now()+300000,video:descriptor};
    await new VideoDraftStore(draftPort).create(plan);
    const sessions=new OwnerSessions(async p=>p===password);
    const web=createOwnerVideoReviewComposition({sessions,draftPort,reviewPort,resolveIdentity:async()=>({accountId,owner}),
      readUploadedReceipt:async()=>({owner,video:'urn:li:video:fixture',...descriptor,parts:Math.ceil(bytes.length/(4*1024*1024))}),
      readRange:(d,first,last,signal)=>exchangeVideoPreviewCandidate(createConnection({path:socketPath,allowHalfOpen:true}),d,first,last,signal)});
    const keyPath=join(dir,'key.pem'),certPath=join(dir,'cert.pem');
    execFileSync('/usr/bin/openssl',['req','-x509','-newkey','rsa:2048','-sha256','-nodes','-days','1',
      '-subj','/CN='+host,'-addext','subjectAltName=DNS:'+host,'-keyout',keyPath,'-out',certPath],{stdio:'ignore',timeout:10000});
    await chmod(keyPath,0o600);
    const key=await readFile(keyPath),cert=await readFile(certPath);
    const pin=hash(new X509Certificate(cert).publicKey.export({type:'spki',format:'der'}));
    const pin64=Buffer.from(pin,'hex').toString('base64');
    server=createServer({key,cert,maxHeaderSize:8192},(req,res)=>{
      res.once('finish',()=>{if(responses.length<128)responses.push({route:(req.url??'').split('?')[0],status:res.statusCode,
        range:typeof req.headers.range==='string',length:Number(res.getHeader('content-length')??0),
        ...(req.method==='POST'?{originMatched:req.headers.origin===origin,originNull:req.headers.origin==='null',originMissing:req.headers.origin===undefined,refererOriginOnly:req.headers.referer===origin+'/'}:{})});});
      if(req.headers.host!==host||req.socket.remoteAddress!=='127.0.0.1'){res.writeHead(403);res.end();return;}
      void dispatchOwnerVideoCandidate(req,res,web).catch(()=>{if(!res.headersSent)res.writeHead(500);res.end();});
    });
    server.listen(0,'127.0.0.1');await once(server,'listening');
    const port=server.address().port,reviewUrl=origin+'/owner/video/review?'+new URLSearchParams({draftId:plan.draftId,planId:plan.planId});
    // Map the exact production hostname *only inside this disposable browser* to loopback.
    // No browser DNS or proxy access to production; pin only the generated certificate.
    const profile=join(dir,'profile');
    browser=spawn(chrome,['--headless=new','--disable-background-networking','--disable-component-update','--disable-sync',
      '--no-first-run','--no-default-browser-check','--no-proxy-server',
      '--host-resolver-rules=MAP '+host+' 127.0.0.1:'+port+', MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,
      '--ignore-certificate-errors-spki-list='+pin64,'about:blank'],{stdio:'ignore',detached:true});
    exited=new Promise(ok=>{browser.once('exit',ok);browser.once('error',ok);});
    const debugPort=await poll(async()=>{
      if(browser.exitCode!==null)throw Error('browser exited');
      const p=Number((await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]);
      return Number.isInteger(p)&&p>0&&p<=65535?p:0;
    },'local DevTools port');
    const ws=await poll(async()=>{
      const res=await fetch('http://127.0.0.1:'+debugPort+'/json/list',{signal:AbortSignal.timeout(2000)});
      const page=(await res.json()).find(t=>t.type==='page');if(!page)return false;
      const u=new URL(page.webSocketDebuggerUrl);
      if(u.protocol!=='ws:'||u.hostname!=='127.0.0.1'||Number(u.port)!==debugPort)throw Error('nonlocal DevTools target');
      return u.href;
    },'local browser target');
    cdp=await connectCdp(ws);
    await cdp.call('Page.enable');await cdp.call('Runtime.enable');await cdp.call('Network.enable');
    await cdp.call('Page.navigate',{url:reviewUrl+'&utm_source=chatgpt.com'});
    await poll(()=>cdp.evaluate('location.href==='+JSON.stringify(reviewUrl)+' && !!document.querySelector("input[type=password]")'),'canonical login form');
    assert.equal(await cdp.evaluate('isSecureContext'),true);
    assert.equal(await cdp.evaluate('document.querySelector("video")===null'),true);
    assert.equal(ranges.length,0);
    await cdp.evaluate('document.querySelector("input[type=password]").value='+JSON.stringify(password)+'; document.querySelector("button[type=submit]").click(); true');
    await poll(()=>cdp.evaluate('!!document.querySelector("video") && document.querySelector("video").readyState>=2'),'decoded first MP4 frame',20000);
    assert.deepEqual(await cdp.evaluate('Array.from(document.querySelectorAll("pre"),x=>x.textContent)'),[plan.title,plan.text]);
    assert.deepEqual(await cdp.evaluate('(()=>{const v=document.querySelector("video");return [v.videoWidth,v.videoHeight]})()'),[720,1280]);
    assert.equal(await cdp.evaluate('document.cookie.includes("__Host-smm-owner=")'),false);
    const jar=await cdp.call('Network.getCookies',{urls:[reviewUrl]});
    const cookie=jar.cookies.find(c=>c.name==='__Host-smm-owner');
    assert.ok(cookie&&cookie.secure&&cookie.httpOnly&&cookie.sameSite==='Strict');
    // Real media element playback and seek, not just HTTP response or metadata.
    await cdp.evaluate('(()=>{const v=document.querySelector("video");v.muted=true;v.play().catch(()=>{});return true})()');
    await poll(()=>cdp.evaluate('document.querySelector("video").currentTime>0.5'),'video playing',15000);
    await cdp.evaluate('(()=>{const v=document.querySelector("video");v.currentTime=6;return true})()');
    await poll(()=>cdp.evaluate('(()=>{const v=document.querySelector("video");return !v.seeking&&v.currentTime>6.2&&!v.error})()'),'video seeking and playing',20000);
    await cdp.evaluate('document.querySelector("video").pause(); true');
    assert.ok(ranges.length>=2&&ranges.some(r=>r.last>=4*1024*1024),'browser must access media beyond first response cap');
    assert.ok(ranges.every(r=>r.last-r.first+1<=4*1024*1024));
    let covered=0;
    for(const range of [...ranges].sort((a,b)=>a.first-b.first)){
      assert.ok(range.first<=covered,'gap in media coverage');
      covered=Math.max(covered,range.last+1);
    }
    assert.equal(covered,bytes.length,'complete original covered by verified ranges');
    console.log('VIDEO_BROWSER_FULL_MP4_PLAYBACK_AND_SEEK_OK');
    assert.ok(responses.some(r=>r.route==='/owner/video/media'&&r.status===206&&r.range));
    assert.equal(records.size,0);
    assert.equal(await cdp.evaluate('document.querySelector("form").checkValidity()'),false);
    await cdp.evaluate('document.querySelector("input[name=confirm]").click(); document.querySelector("button[type=submit]").click(); true');
    await poll(()=>cdp.evaluate('document.querySelector("h1")?.textContent==="Revisión registrada"'),'recorded review confirmation');
    assert.equal(records.size,1);assert.equal([...records.values()][0].executionEligible,false);
    for(const route of ['/owner/video/login','/owner/video/approve']){
      const p=responses.filter(r=>r.route===route);
      assert.equal(p.length,1);assert.equal(p[0].originMatched,true);assert.equal(p[0].refererOriginOnly,true);
    }
    assert.equal(hash(await readFile(journalPath)),before);assert.equal(hash(await readFile(source)),descriptor.sha256);
    // Native controls may request inline data assets; these do not use a network.
    // Keep an exact origin allowlist for HTTP(S), permit only local inline URLs.
    const allowed=u=>u.startsWith(origin+'/')||u==='about:blank'||u.startsWith('data:')||u.startsWith('blob:'+origin+'/');
    const unexpected=cdp.requests.filter(u=>!allowed(u)).map(u=>{
      try{const p=new URL(u);return {scheme:p.protocol,host:p.hostname};}
      catch{return {scheme:'invalid',host:''};}
    });
    assert.deepEqual(unexpected,[],'unexpected browser request destinations (scheme/host only)');
    console.log('VIDEO_BROWSER_NETWORK_DESTINATIONS_OK');
    console.log('REAL_HTTPS_MP4_PLAYBACK_SEEK_REVIEW_OK_NO_PUBLICATION');
  }catch(e){testFailure=e;
    let page=null;
    try{page=await cdp?.evaluate('(()=>{const v=document.querySelector("video");return {ready:document.readyState,login:!!document.querySelector("input[type=password]"),video:!!v,mediaReady:v?.readyState,error:v?.error?.code,time:v?.currentTime}})()');}catch{}
    console.log('VIDEO_BROWSER_DIAGNOSTICS '+JSON.stringify({responses,ranges,page,networkFailures:cdp?.failures.slice(-12)}));
    throw e;
  }finally{
    const failures=[];
    try{await stopFixtureBrowser(browser,exited,cdp);}catch(e){failures.push(e);}
    try{if(server){server.closeAllConnections();await new Promise(ok=>server.close(ok));}}catch(e){failures.push(e);}
    try{for(const socket of peers)socket.destroy();if(unix)await new Promise(ok=>unix.close(ok));}catch(e){failures.push(e);}
    try{await removeFixture(dir);}catch(e){failures.push(e);}
    if(failures.length)throw new AggregateError(testFailure?[testFailure,...failures]:failures,'video fixture cleanup failed');
  }
});
