// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Unmounted asset-only transport. One new HTTPS connection per request.
// No fetch/redirect/proxy/retry layer, no Posts, GET image, refresh or deletion.
import { request as httpsRequest } from 'node:https';
import { createHash } from 'node:crypto';
import { hostname, networkInterfaces } from 'node:os';
import { ASSET_PILOT_FIXTURE_SHA256 } from './linkedin-image-asset-pilot.ts';
import { parseRestImageInitialization,parseProviderIssuedImageCapability } from './linkedin-rest-image-contract.ts';

const introspection='https://www.linkedin.com/oauth/v2/introspectToken';
const userinfo='https://api.linkedin.com/v2/userinfo';
const initialize='https://api.linkedin.com/rest/images?action=initializeUpload';
const limit=65536;
const sequence=[
  [introspection,'POST'],[userinfo,'GET'],[initialize,'POST'],
  [introspection,'POST'],[userinfo,'GET']
] as const;
type WireRequest=Readonly<{url:string;method:'POST'|'GET'|'PUT';headers:Readonly<Record<string,string>>;
  body:Buffer;signal:AbortSignal;timeoutMs:number}>;
type WireReply=Readonly<{status:number;contentType:string|null;body:Buffer}>;
type Exchange=(r:WireRequest)=>Promise<WireReply>;

// An injected exchange is for isolated tests only. The real exchange below
// never follows redirects and makes exactly one https.request per invocation.
export function createAssetPilotRequestPolicy(exchange:Exchange,now=Date.now):typeof fetch{
  return createRequestPolicy(exchange,now,parseRestImageInitialization);
}
function createRequestPolicy(exchange:Exchange,now:()=>number,parseCapability:typeof parseRestImageInitialization):typeof fetch{
  let index=0,active=false,closed=false,uploadUrl:string|null=null,uploadExpiry=0;
  let bearer:string|null=null;
  return async(input,init)=>{
    if(active||closed)throw Error('asset transport unavailable');
    active=true;
    try{
      if(typeof input!=='string'||!init||init.redirect!=='error'||init.cache!=='no-store'||
        !(init.signal instanceof AbortSignal)||init.signal.aborted)throw Error('invalid request options');
      const step=sequence[index];
      const isUpload=index===sequence.length;
      const expectedUrl=step?.[0]??(isUpload?uploadUrl:null);
      const method=step?.[1]??(isUpload?'PUT':null);
      if(!expectedUrl||input!==expectedUrl||init.method!==method||
        (isUpload&&now()>=uploadExpiry))throw Error('asset request sequence denied');
      const h=new Headers(init.headers);
      const expectedHeaders=index===0||index===3?
        ['accept','content-type']:index===2?
        ['accept','authorization','content-type','linkedin-version','x-restli-protocol-version']:isUpload?
        ['authorization','content-type']:['accept','authorization'];
      if([...h.keys()].length!==expectedHeaders.length||expectedHeaders.some(k=>!h.has(k)))
        throw Error('unexpected asset headers');
      if(!isUpload&&h.get('accept')!=='application/json')throw Error('invalid accept');
      let body:Buffer;
      if(index===0||index===3){
        if(h.get('content-type')!=='application/x-www-form-urlencoded'||typeof init.body!=='string'||init.body.length>16384)
          throw Error('invalid introspection request');
        const p=new URLSearchParams(init.body);
        const keys=[...p.keys()].sort();
        if(keys.join(',')!=='client_id,client_secret,token'||!p.get('client_id')||!p.get('client_secret')||
          !/^[A-Za-z0-9._~+\/-]+=*$/.test(p.get('token')??''))throw Error('invalid introspection fields');
        const auth='Bearer '+p.get('token');
        if(bearer!==null&&bearer!==auth)throw Error('token changed');
        bearer=auth;body=Buffer.from(init.body);
      }else{
        if(!bearer||h.get('authorization')!==bearer)throw Error('token binding rejected');
        if(index===2){
          if(h.get('content-type')!=='application/json'||h.get('linkedin-version')!=='202610'||
            h.get('x-restli-protocol-version')!=='2.0.0'||typeof init.body!=='string'||init.body.length>2048)
            throw Error('invalid initialize request');
          const payload=JSON.parse(init.body);
          const owner=payload?.initializeUploadRequest?.owner;
          if(typeof owner!=='string'||!/^urn:li:person:[A-Za-z0-9_-]{1,128}$/.test(owner)||
            init.body!==JSON.stringify({initializeUploadRequest:{owner}}))throw Error('invalid initialize body');
          body=Buffer.from(init.body);
        }else if(isUpload){
          if(h.get('content-type')!=='image/png'||!(init.body instanceof Uint8Array)||init.body.byteLength!==838)
            throw Error('invalid upload body');
          body=Buffer.from(init.body);
          if(createHash('sha256').update(body).digest('hex')!==ASSET_PILOT_FIXTURE_SHA256)throw Error('fixture digest rejected');
        }else{
          if(init.body!==undefined&&init.body!==null)throw Error('unexpected GET body');
          body=Buffer.alloc(0);
        }
      }
      const headers=Object.freeze(Object.fromEntries(h.entries()));
      // Consume the step BEFORE invoking the exchange. No failure can reopen it.
      const current=index++;
      const r=await exchange({url:input,method:method as WireRequest['method'],headers,body,signal:init.signal,
        timeoutMs:isUpload?15000:10000});
      if(!Number.isInteger(r.status)||r.status<200||r.status>599||r.body.length>limit)
        throw Error('invalid response envelope');
      if(r.status!==200||isUpload)closed=true;
      if(current===2&&r.status===200){
        // Preserve the original registration body for the caller's orphan
        // journal even when the transient upload capability is invalid.
        try{
          if(!/^application\/json(?:\s*;|$)/i.test(r.contentType??''))throw Error();
          const cap=parseCapability(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(r.body)),now());
          uploadUrl=cap.uploadUrl;uploadExpiry=cap.uploadUrlExpiresAt;
        }catch{closed=true;}
      }
      const noBody=[204,205,304].includes(r.status);
      if(noBody&&r.body.length)throw Error('unexpected response body');
      return new Response(noBody?null:new Uint8Array(r.body),{status:r.status,
        headers:r.contentType?{'content-type':r.contentType}:{}});
    }catch{closed=true;throw Error('asset transport stopped');}
    finally{active=false;}
  };
}
async function exchangeHttps(r:WireRequest,labCA?:Buffer):Promise<WireReply>{
  // No global agent or proxy. A new connection, default hostname/certificate
  // verification, TLS 1.2+, and a single end() call. Never recurse or retry.
  return new Promise((resolve,reject)=>{
    const req=httpsRequest(new URL(r.url),{
      method:r.method,agent:false,rejectUnauthorized:true,minVersion:'TLSv1.2',
      ...(labCA?{ca:labCA}:{}),
      headers:{...r.headers,connection:'close','accept-encoding':'identity',
        ...(r.method==='GET'?{}:{'content-length':String(r.body.length)})},
      signal:r.signal
    },res=>{
      const parts:Buffer[]=[];let total=0;
      const rawLength=res.headers['content-length'];
      const encoding=res.headers['content-encoding'];
      if((rawLength!==undefined&&(!/^\d+$/.test(rawLength)||Number(rawLength)>limit))||
        (encoding!==undefined&&encoding!=='identity')){
        res.destroy();req.destroy();reject(Error('response rejected'));return;
      }
      res.on('data',(chunk:Buffer)=>{
        total+=chunk.length;
        if(total>limit){res.destroy();req.destroy();reject(Error('response too large'));return;}
        parts.push(chunk);
      });
      res.on('error',()=>reject(Error('response interrupted')));
      res.on('aborted',()=>reject(Error('response aborted')));
      res.on('end',()=>{
        if(!res.complete||!res.statusCode||(rawLength!==undefined&&Number(rawLength)!==total)){
          reject(Error('incomplete response'));return;
        }
        resolve({status:res.statusCode,contentType:res.headers['content-type']??null,body:Buffer.concat(parts)});
      });
    });
    req.on('error',()=>reject(Error('HTTPS request failed')));
    req.on('upgrade',(_res,socket)=>{socket.destroy();req.destroy();reject(Error('upgrade rejected'));});
    req.setTimeout(r.timeoutMs,()=>req.destroy(Error('HTTPS inactivity timeout')));
    // An absolute deadline is supplied by the caller's AbortSignal.timeout().
    req.end(r.method==='GET'?undefined:r.body);
  });
}
export function createAssetPilotHttpsTransport():typeof fetch{
  return createAssetPilotRequestPolicy(exchangeHttps);
}
// Dedicated owner-only candidate, no injected exchange or alternate CA.
export function createIssuedAssetPilotHttpsTransport():typeof fetch{
  return createRequestPolicy(exchangeHttps,Date.now,parseProviderIssuedImageCapability);
}


// The OVH path requires an explicitly isolated network namespace, an
// unprivileged process, and no CI impersonation. Both paths remain fixture-only.
export function assertAssetPilotLoopbackLab():void{
  const mode=process.env.SMM_IMAGE_ASSET_TLS_LAB;
  const ci=mode==='1'&&process.env.GITHUB_ACTIONS==='true'&&
    process.env.RUNNER_ENVIRONMENT==='github-hosted';
  const interfaces=Object.entries(networkInterfaces());
  const ovh=mode==='ovh-isolated'&&process.platform==='linux'&&
    hostname()==='kairoseth-devops-01'&&typeof process.getuid==='function'&&process.getuid()!==0&&
    process.env.GITHUB_ACTIONS===undefined&&process.env.RUNNER_ENVIRONMENT===undefined&&
    interfaces.length===1&&interfaces[0][0]==='lo'&&
    !!interfaces[0][1]?.some(a=>a.internal&&a.address==='127.0.0.1')&&
    (interfaces[0][1]??[]).every(a=>a.internal);
  if(!ci&&!ovh)throw Error('isolated TLS lab required');
}

// Test-only adapter exercises the SAME private HTTPS exchange against a
// disposable IPv4 loopback server, with an explicit ephemeral certificate.
// No production URL is passed to the socket layer in this mode.
export function createAssetPilotLoopbackLabTransport(port:number,ca:Buffer,now=Date.now,mode:'strict'|'issued-capability'='strict'):typeof fetch{
  assertAssetPilotLoopbackLab();
  if(!Number.isInteger(port)||port<1024||port>65535||
    !Buffer.isBuffer(ca)||ca.length<128||ca.length>8192)throw Error('isolated TLS lab required');
  if(mode!=='strict'&&mode!=='issued-capability')throw Error('invalid lab mode');
  const certificate=Buffer.from(ca);
  return createRequestPolicy(async r=>{
    if(r.url===introspection){
      const p=new URLSearchParams(r.body.toString('utf8'));
      if(p.get('client_id')!=='tls-fixture-app'||p.get('client_secret')!=='tls-fixture-secret'||
        p.get('token')!=='tls-fixture-token')throw Error('non-fixture enrollment denied');
    }else if(r.headers.authorization!=='Bearer tls-fixture-token'){
      throw Error('non-fixture authorization denied');
    }
    if(r.url===initialize&&r.body.toString('utf8')!==JSON.stringify({
      initializeUploadRequest:{owner:'urn:li:person:TLS_FIXTURE_MEMBER'}}))throw Error('non-fixture owner denied');
    const remote=new URL(r.url);
    const local=new URL('https://127.0.0.1:'+port);
    local.pathname=remote.pathname;local.search=remote.search;
    return exchangeHttps({...r,url:local.href},certificate);
  },now,mode==='issued-capability'?parseProviderIssuedImageCapability:parseRestImageInitialization);
}

// Dedicated three-step read-only exchange. No caller-supplied host, CA,
// alternate route, redirects, proxy or retry. Legacy GET header hypothesis:
// Rest.li 2.0, deliberately no LinkedIn-Version. Identity POST is introspection.
export function createImageReadinessHttpsTransport(image:string):typeof fetch{
  return createReadinessRequestPolicy(image,false);
}
export function createVersionedImageReadinessHttpsTransport(image:string):typeof fetch{
  return createReadinessRequestPolicy(image,true);
}
function createReadinessRequestPolicy(image:string,versioned:boolean):typeof fetch{
  if(!/^urn:li:image:[A-Za-z0-9_-]{1,128}$/.test(image))throw Error('invalid image');
  const target='https://api.linkedin.com/rest/images/'+encodeURIComponent(image);
  let index=0,closed=false,active=false,bearer='';
  const steps=[[introspection,'POST'],[userinfo,'GET'],[target,'GET']] as const;
  return async(input,init)=>{
    if(closed||active)throw Error('read transport unavailable');
    active=true;
    try{
      const step=steps[index];
      if(!step||input!==step[0]||init?.method!==step[1]||init.redirect!=='error'||init.cache!=='no-store'||
        !(init.signal instanceof AbortSignal)||init.signal.aborted)throw Error('read sequence denied');
      const h=new Headers(init.headers);
      const keys=index===0?['accept','content-type']:index===1?['accept','authorization']:['accept','authorization','x-restli-protocol-version',...(versioned?['linkedin-version']:[])];
      if([...h.keys()].length!==keys.length||keys.some(k=>!h.has(k))||h.get('accept')!=='application/json')throw Error('read headers denied');
      let body=Buffer.alloc(0);
      if(index===0){
        if(h.get('content-type')!=='application/x-www-form-urlencoded'||typeof init.body!=='string'||init.body.length>16384)throw Error('introspection denied');
        const p=new URLSearchParams(init.body);
        if([...p.keys()].sort().join(',')!=='client_id,client_secret,token'||!p.get('client_id')||!p.get('client_secret')||
          !/^[A-Za-z0-9._~+\/-]+=*$/.test(p.get('token')??''))throw Error('introspection fields denied');
        bearer='Bearer '+p.get('token');body=Buffer.from(init.body);
      }else if(!bearer||h.get('authorization')!==bearer||init.body!=null||
        (index===2&&(h.get('x-restli-protocol-version')!=='2.0.0'||(versioned&&h.get('linkedin-version')!=='202610'))))throw Error('read authorization denied');
      const current=index++;
      const r=await exchangeHttps({url:step[0],method:step[1],headers:Object.freeze(Object.fromEntries(h.entries())),body,signal:init.signal,timeoutMs:10000});
      if(current===2||r.status!==200)closed=true;
      if(r.status<200||r.status>599||r.body.length>limit)throw Error('invalid read response');
      const empty=[204,205,304].includes(r.status);
      if(empty&&r.body.length)throw Error('invalid empty response');
      return new Response(empty?null:new Uint8Array(r.body),{status:r.status,headers:r.contentType?{'content-type':r.contentType}:{}});
    }catch{closed=true;throw Error('read transport stopped');}finally{active=false;}
  };
}
