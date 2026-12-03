// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Disposable CI or explicitly guarded private synthetic smoke ingress. Never public.
import { createServer, request } from 'node:https';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IncomingHttpHeaders } from 'node:http';
import { checkAuthorizationEntry } from '../src/auth/authorization-entry.ts';

import { assertSyntheticSmokeEnvironment } from './private-smoke-guard.ts';
const lab=await assertSyntheticSmokeEnvironment();
const cert=readFileSync(join(lab,'tls.crt'));
const key=readFileSync(join(lab,'tls.key'));
const issuer='https://localhost:18443';
const confidential=process.env.SMM_CONFIDENTIAL_CLIENT==='1';
if(confidential&&(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'))throw Error('confidential fixture is CI-only');
const base='/realms/smm-lab';
const authorization=base+'/protocol/openid-connect/auth';
const discovery=base+'/.well-known/openid-configuration';
const allowed=new Map([[authorization,'GET'],[discovery,'GET'],[base+'/login-actions/authenticate','POST'],[base+'/protocol/openid-connect/token','POST'],[base+'/protocol/openid-connect/token/introspect','POST']]);
function clean(headers:IncomingHttpHeaders){
  const out={...headers};
  const hop=String(out.connection??'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
  for(const name of [...hop,'connection','keep-alive','proxy-authenticate','proxy-authorization','te','trailer','transfer-encoding','upgrade','forwarded','x-forwarded-for','x-forwarded-host','x-forwarded-proto','x-forwarded-port'])delete out[name];
  return out;
}
const server=createServer({key,cert,requestTimeout:15000},(req,res)=>{
  const reply=(status:number,error:string)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify({error}));};
  if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!=='localhost:18443'||!req.url||!req.url.startsWith('/')){reply(403,'forbidden');return;}
  let url:URL;
  try{url=new URL(req.url,issuer);}catch{reply(400,'invalid_request');return;}
  if(url.origin!==issuer||req.url.split('?')[0]!==url.pathname||allowed.get(url.pathname)!==req.method){reply(404,'not_found');return;}
  if(url.pathname===authorization){
    const error=checkAuthorizationEntry(url.searchParams,'https://social.example.test/mcp',confidential?'smm-chatgpt':'smm-lab-rp',confidential?'https://chatgpt.com/connector/oauth/smm-ci-fixture':'http://127.0.0.1:18444/callback');
    if(error){reply(400,error);return;}
  }
  if(Number(req.headers['content-length']??0)>65536){reply(413,'invalid_request');return;}
  const chunks:Buffer[]=[];let size=0;
  req.on('data',chunk=>{
    const b=Buffer.from(chunk);size+=b.length;
    if(size>65536){req.destroy();return;}
    chunks.push(b);
  });
  req.on('end',()=>{
    const body=Buffer.concat(chunks);
    const headers=clean(req.headers);
    headers.host='localhost:18443';
    if(body.length||req.method==='POST')headers['content-length']=String(body.length);
    else delete headers['content-length'];
    const upstream=request({hostname:'127.0.0.1',port:18445,servername:'localhost',ca:cert,rejectUnauthorized:true,method:req.method,path:url.pathname+url.search,headers},up=>{
      res.writeHead(up.statusCode??502,clean(up.headers));
      up.pipe(res);
    });
    upstream.setTimeout(15000,()=>upstream.destroy());
    upstream.on('error',()=>{if(!res.headersSent)reply(502,'issuer_unavailable');else res.destroy();});
    res.on('close',()=>upstream.destroy());
    upstream.end(body);
  });
  req.on('error',()=>{if(!res.destroyed)res.destroy();});
});
server.headersTimeout=5000;
server.listen(18443,'127.0.0.1');
