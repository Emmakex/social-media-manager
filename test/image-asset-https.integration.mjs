// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Actual TLS over IPv4 loopback, disposable certificates and sealed fixtures.
// Never contacts LinkedIn or reads the real owner vault.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:https';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp,mkdir,readFile,rm,readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { saveOwnerEnrollment } from '../src/providers/linkedin-vault.ts';
import { linkedInScopes } from '../src/providers/linkedin-identity.ts';
import { prepareLinkedInAssetPilotCandidate,runLinkedInAssetPilotCandidate,runLinkedInIssuedCapabilityLoopbackLab,ASSET_PILOT_FIXTURE_SHA256 } from '../src/providers/linkedin-image-asset-pilot.ts';
import { assertAssetPilotLoopbackLab,createAssetPilotLoopbackLabTransport } from '../src/providers/linkedin-image-asset-https.ts';
import { inspectAssetPilotJournal,claimAssetPilot,assetPilotDirectory } from '../src/storage/image-asset-pilot-journal.ts';

assertAssetPilotLoopbackLab();
const now=1700000000000,clock=()=>now,expiresAt=now+120000;
const credentials={clientId:'tls-fixture-app',clientSecret:'tls-fixture-secret',accessToken:'tls-fixture-token'};
const member={subject:'TLS_FIXTURE_MEMBER',displayName:'TLS Fixture Owner',expiresAt:now/1000+3600,scopes:linkedInScopes};
const claims={active:true,auth_type:'3L',client_id:credentials.clientId,expires_at:member.expiresAt,scope:linkedInScopes.join(',')};
const image='urn:li:image:TLS_FIXTURE_IMAGE';
const intro='https://www.linkedin.com/oauth/v2/introspectToken';

async function cert(root,name,san){
  const key=join(root,name+'.key'),crt=join(root,name+'.crt');
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1',
    '-subj','/CN=Asset Pilot TLS Fixture','-addext','subjectAltName='+san,
    '-keyout',key,'-out',crt],{stdio:'ignore',timeout:15000});
  return {key:await readFile(key),cert:await readFile(crt)};
}
async function withServer(tls,handler,fn){
  const server=createServer({...tls,minVersion:'TLSv1.2'},handler);
  const sockets=new Set();
  server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));});
  await new Promise((resolve,reject)=>{
    server.once('error',reject);server.listen(0,'127.0.0.1',()=>resolve());
  });
  const a=server.address();assert.ok(a&&typeof a==='object'&&a.address==='127.0.0.1');
  try{return await fn(a.port);}finally{
    await new Promise((resolve,reject)=>{
      server.close(e=>e?reject(e):resolve());
      for(const s of sockets)s.destroy();
    });
  }
}
function json(res,value,status=200){
  const body=Buffer.from(JSON.stringify(value));
  res.writeHead(status,{'content-type':'application/json','content-length':String(body.length)});res.end(body);
}
async function fixture(root,name,tls,scenario){
  const artifact=scenario==='feedshare-success'?'feedshare-uploadedImage':'uploaded-image';
  const issued=scenario.startsWith('issued-');
  const uploadPath=issued?'/dms-uploads/opaque-key/region/variant/artifact/part/0?ut=synthetic%2Ffixture&v=beta':
    '/dms-uploads/TLS_FIXTURE_IMAGE/'+artifact+'/0?sync=0&ut=synthetic-fixture';
  const uploadUrl='https://www.linkedin.com'+uploadPath;
  const home=join(root,name);await mkdir(home,{mode:0o700});
  await mkdir(join(home,'.smm-linkedin-image-pilot'),{mode:0o700});
  await saveOwnerEnrollment(join(home,'.smm-linkedin-personal'),credentials,member);
  const fourth=scenario.startsWith('issued-fourth-');
  const slot=fourth?'issued-04':'original';
  const parent=join(home,'.smm-linkedin-image-pilot');
  const prior=['original','diagnostic-02','compatibility-03'];
  if(fourth){
    for(const [i,oldSlot] of prior.entries()){
      const old=await prepareLinkedInAssetPilotCandidate(home,expiresAt,clock,oldSlot);
      const h=await claimAssetPilot(join(parent,assetPilotDirectory(oldSlot)),old,old.hash,now);
      await h.initializing(now);await h.registered('urn:li:image:PREVIOUS_'+i,now);
      await h.finish('unknown',now,[undefined,'CAPABILITY_PATH_DENIED','PATH_SEGMENT_COUNT_DENIED'][i]);
    }
  }
  const dir=join(parent,assetPilotDirectory(slot));
  const binding=await prepareLinkedInAssetPilotCandidate(home,expiresAt,clock,slot);
  const snapshot=async()=>Promise.all(prior.map(async s=>{
    const p=join(parent,assetPilotDirectory(s));
    return Promise.all((await readdir(p)).sort().map(n=>readFile(join(p,n))));
  }));
  const before=fourth?await snapshot():null;
  const ops=[],connections=new Set();let serverError;
  const handler=async(req,res)=>{
    try{
      assert.equal(req.socket.encrypted,true);
      assert.ok(['TLSv1.2','TLSv1.3'].includes(req.socket.getProtocol()));
      assert.equal(req.socket.remoteAddress,'127.0.0.1');
      assert.equal(req.headers.connection,'close');
      assert.equal(req.headers['accept-encoding'],'identity');
      assert.ok(!connections.has(req.socket),'socket must never be reused');
      connections.add(req.socket);
      const parts=[];let total=0;
      for await(const part of req){total+=part.length;assert.ok(total<=16384);parts.push(part);}
      const body=Buffer.concat(parts);
      if(req.method!=='GET')assert.equal(Number(req.headers['content-length']),body.length);
      const route=req.url;
      if(route==='/oauth/v2/introspectToken'){
        ops.push('introspect');assert.equal(req.method,'POST');
        assert.equal(req.headers.authorization,undefined);
        const p=new URLSearchParams(body.toString('utf8'));
        assert.equal(p.get('client_id'),credentials.clientId);
        assert.equal(p.get('client_secret'),credentials.clientSecret);
        assert.equal(p.get('token'),credentials.accessToken);
        if(scenario==='redirect'){
          res.writeHead(302,{location:'https://must-not-follow.invalid/'});res.end();return;
        }
        if(scenario==='oversized-header'){
          res.writeHead(200,{'content-type':'application/json','content-length':'70000'});res.end();return;
        }
        if(scenario==='oversized-stream'){
          res.writeHead(200,{'content-type':'application/json'});res.write(Buffer.alloc(70000,0x61));res.end();return;
        }
        if(scenario==='compressed'){
          res.writeHead(200,{'content-type':'application/json','content-encoding':'gzip'});res.end('not permitted');return;
        }
        if(scenario==='truncated'){
          res.writeHead(200,{'content-type':'application/json','content-length':'100'});res.end('{}');return;
        }
        json(res,claims);return;
      }
      assert.equal(req.headers.authorization,'Bearer '+credentials.accessToken);
      if(route==='/v2/userinfo'){
        ops.push('userinfo');assert.equal(req.method,'GET');assert.equal(body.length,0);
        json(res,{sub:member.subject,name:member.displayName});return;
      }
      if(route==='/rest/images?action=initializeUpload'){
        ops.push('initialize');assert.equal(req.method,'POST');
        assert.equal(req.headers['linkedin-version'],'202610');
        assert.equal(req.headers['x-restli-protocol-version'],'2.0.0');
        assert.equal(body.toString('utf8'),JSON.stringify({initializeUploadRequest:{owner:'urn:li:person:'+member.subject}}));
        assert.equal((await inspectAssetPilotJournal(dir)).stage,'initializing');
        json(res,{value:{image,uploadUrl:scenario==='bad-capability'||scenario==='issued-bad-origin'?'https://not-allowed.invalid/':
          (scenario==='issued-bad-path'||scenario==='issued-fourth-bad-path')?uploadUrl.replace('/region/','/a%2fb/'):uploadUrl,
          uploadUrlExpiresAt:expiresAt}});return;
      }
      if(route===uploadPath){
        ops.push('upload');assert.equal(req.method,'PUT');assert.equal(req.headers['content-type'],'image/png');
        assert.equal(body.length,838);assert.equal(createHash('sha256').update(body).digest('hex'),ASSET_PILOT_FIXTURE_SHA256);
        const r=await inspectAssetPilotJournal(dir);assert.equal(r.stage,'uploading');assert.equal(r.image,image);
        if(scenario==='upload-drop'){req.socket.destroy();return;}
        res.writeHead(scenario==='upload-rejected'?403:201,{'content-length':'0'});res.end();return;
      }
      assert.fail('unexpected request route');
    }catch(e){serverError=e;req.socket.destroy();}
  };
  return withServer(tls,handler,async port=>{
    const transport=createAssetPilotLoopbackLabTransport(port,tls.cert,clock);
    const input={root:home,expiresAt,confirmedHash:binding.hash,slot};
    const receipt=issued?await runLinkedInIssuedCapabilityLoopbackLab(input,port,tls.cert,clock):
      await runLinkedInAssetPilotCandidate(input,transport,clock);
    if(serverError)throw serverError;
    assert.equal(receipt.publicationEnabled,false);
    assert.equal(receipt.readinessVerified,false);
    assert.equal(receipt.retryAllowed,false);
    assert.equal(receipt.journalConfirmed,true);
    const previous=ops.slice();
    await assert.rejects(issued?runLinkedInIssuedCapabilityLoopbackLab(input,port,tls.cert,clock):runLinkedInAssetPilotCandidate(input,transport,clock));
    assert.deepEqual(ops,previous);
    assert.equal(connections.size,ops.length);
    if(fourth){
      assert.deepEqual(await snapshot(),before);
      assert.equal((await inspectAssetPilotJournal(dir)).diagnostic,receipt.diagnostic);
      assert.equal(receipt.diagnostic,scenario==='issued-fourth-bad-path'?'CAPABILITY_PATH_DENIED':'UPLOAD_ACCEPTED_UNVERIFIED');
    }
    return {receipt,ops};
  });
}
test('real loopback HTTPS asset-only pipeline: single connection per request and fail-closed journal', {timeout:90000},async()=>{
  const root=await mkdtemp(join(tmpdir(),'smm-asset-tls-'));
  try{
    const tls=await cert(root,'valid','IP:127.0.0.1');
    const complete=['introspect','userinfo','initialize','introspect','userinfo','upload'];
    const cases=[
      ['success','uploaded-unverified',image,complete],
      ['feedshare-success','uploaded-unverified',image,complete],
      ['issued-success','uploaded-unverified',image,complete],
      ['issued-fourth-success','uploaded-unverified',image,complete],
      ['issued-fourth-bad-path','unknown',image,complete.slice(0,3)],
      ['issued-bad-origin','unknown',image,complete.slice(0,3)],
      ['issued-bad-path','unknown',image,complete.slice(0,3)],
      ['redirect','unknown',null,['introspect']],
      ['oversized-header','unknown',null,['introspect']],
      ['oversized-stream','unknown',null,['introspect']],
      ['compressed','unknown',null,['introspect']],
      ['truncated','unknown',null,['introspect']],
      ['bad-capability','unknown',image,complete.slice(0,3)],
      ['upload-rejected','failed',image,complete],
      ['upload-drop','unknown',image,complete]
    ];
    for(const [scenario,state,id,ops] of cases){
      const r=await fixture(root,scenario,tls,scenario);
      assert.equal(r.receipt.state,state,scenario);assert.equal(r.receipt.image,id,scenario);
      assert.deepEqual(r.ops,ops,scenario);
    }
    console.log('IMAGE_ASSET_REAL_TLS_EXACT_SEQUENCE_NO_REPLAY_OK');
  }finally{await rm(root,{recursive:true,force:true});}
});
test('TLS trust, hostname and abort failures never reopen request sequence', {timeout:30000},async()=>{
  const root=await mkdtemp(join(tmpdir(),'smm-asset-tls-negative-'));
  const first={method:'POST',redirect:'error',cache:'no-store',
    headers:{accept:'application/json','content-type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({client_id:credentials.clientId,client_secret:credentials.clientSecret,token:credentials.accessToken}).toString()};
  try{
    const tls=await cert(root,'valid','IP:127.0.0.1');
    const unrelated=await cert(root,'unrelated','IP:127.0.0.1');
    const wrongName=await cert(root,'wrong-name','DNS:wrong.invalid');
    for(const [serverTLS,ca] of [[tls,unrelated.cert],[wrongName,wrongName.cert]]){
      let requests=0;
      await withServer(serverTLS,(_req,res)=>{requests++;json(res,claims);},async port=>{
        const send=createAssetPilotLoopbackLabTransport(port,ca,clock);
        await assert.rejects(send(intro,{...first,signal:AbortSignal.timeout(2000)}));
        await assert.rejects(send(intro,{...first,signal:AbortSignal.timeout(2000)}));
        assert.equal(requests,0);
      });
    }
    let requests=0;
    await withServer(tls,(_req,_res)=>{requests++;},async port=>{
      const send=createAssetPilotLoopbackLabTransport(port,tls.cert,clock);
      await assert.rejects(send(intro,{...first,signal:AbortSignal.timeout(300)}));
      const count=requests;assert.equal(count,1);
      await assert.rejects(send(intro,{...first,signal:AbortSignal.timeout(2000)}));
      assert.equal(requests,count);
    });
    console.log('IMAGE_ASSET_TLS_CA_HOSTNAME_TIMEOUT_DENIALS_OK');
  }finally{await rm(root,{recursive:true,force:true});}
});
