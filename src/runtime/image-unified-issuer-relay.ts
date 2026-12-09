// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Only the exact private Keycloak TLS listener. No redirect following or
// generic proxy. Caller already validates host and sensitive headers.
import { request } from 'node:https';
import type { IncomingMessage,ServerResponse,IncomingHttpHeaders } from 'node:http';
import { IMAGE_UNIFIED_ISSUER_PORT } from './image-unified-config.ts';
import { IMAGE_UNIFIED_ORIGIN } from './image-unified-routing.ts';
import { selectMultimediaIssuerRoute,multimediaAuthorizationMetadata,validMultimediaOAuthForm,stripMultimediaOwnerCookies } from './image-unified-issuer-routing.ts';
const fail=(res:ServerResponse,status:number)=>{if(!res.headersSent&&!res.destroyed){res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end('{"error":"oauth_request_unavailable"}');}else if(!res.destroyed)res.destroy();};
const copy=(h:IncomingHttpHeaders,keys:string[])=>Object.fromEntries(keys.filter(k=>h[k]!==undefined).map(k=>[k,h[k]]));
export function createMultimediaIssuerRelay(callback:string,ca:Buffer){
  if(!/^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(callback))throw Error('exact callback required');
  const certificate=Buffer.from(ca);
  return Object.freeze({
    async handle(req:IncomingMessage,res:ServerResponse){
      const method=req.method??'',route=selectMultimediaIssuerRoute(method,req.url??'',callback);
      if(!route)return false;
      if(req.headers['mcp-session-id']!==undefined){fail(res,400);return true;}
      const chunks:Buffer[]=[];let total=0;
      try{
        for await(const part of req){const b=Buffer.from(part);total+=b.length;if(total>65536)throw Error('body limit');chunks.push(b);}
      }catch{fail(res,400);return true;}
      const data=Buffer.concat(chunks);
      if(method!=='POST'&&data.length){fail(res,400);return true;}
      if(route.kind==='metadata'){
        res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(multimediaAuthorizationMetadata()));return true;
      }
      const confidential=route.kind==='token'||route.kind==='revoke';
      if(method==='POST'){
        if(!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(req.headers['content-type']??'')){fail(res,415);return true;}
        if(confidential&&!validMultimediaOAuthForm(route.kind as 'token'|'revoke',data.toString('utf8'),callback,req.headers.authorization)){fail(res,400);return true;}
        if(route.kind==='login'&&(req.headers.origin!==IMAGE_UNIFIED_ORIGIN||req.headers.authorization!==undefined)){fail(res,403);return true;}
      }
      if(!confidential&&req.headers.authorization!==undefined){fail(res,400);return true;}
      const headers=copy(req.headers,['accept','accept-language','content-type','user-agent','origin','referer']);
      if(confidential)headers.authorization=req.headers.authorization;
      else {
        const cookie=stripMultimediaOwnerCookies(req.headers.cookie);
        if(cookie)headers.cookie=cookie;
      }
      headers.host='localhost:'+IMAGE_UNIFIED_ISSUER_PORT;
      if(method==='POST')headers['content-length']=String(data.length);
      await new Promise<void>(resolve=>{
        const upstream=request({hostname:'127.0.0.1',port:IMAGE_UNIFIED_ISSUER_PORT,servername:'localhost',ca:certificate,rejectUnauthorized:true,
          method,path:route.path,headers},up=>{
          const h=copy(up.headers,['content-type','content-length','content-encoding','cache-control','location','set-cookie','www-authenticate','content-security-policy','x-frame-options','x-content-type-options','referrer-policy','expires','etag','last-modified']);
          if(typeof h.location==='string'){
            let target:URL;try{target=new URL(h.location,IMAGE_UNIFIED_ORIGIN);}catch{up.destroy();fail(res,502);resolve();return;}
            if(target.username||target.password||target.hash||(target.origin!==IMAGE_UNIFIED_ORIGIN&&!(target.origin==='https://chatgpt.com'&&target.origin+target.pathname===callback))){
              up.destroy();fail(res,502);resolve();return;
            }
          }
          if(route.kind!=='asset')h['cache-control']='no-store';
          if(res.destroyed){up.destroy();resolve();return;}
          res.writeHead(up.statusCode??502,h);let size=0;
          up.on('data',part=>{size+=part.length;if(size>4*1024*1024){up.destroy();res.destroy();}});
          up.on('error',()=>{res.destroy();resolve();});up.on('end',resolve);up.pipe(res);
        });
        upstream.setTimeout(15000,()=>upstream.destroy(Error('issuer timeout')));
        upstream.on('error',()=>{fail(res,502);resolve();});
        res.once('close',()=>{upstream.destroy();resolve();});upstream.end(data);
      });
      return true;
    }
  });
}
