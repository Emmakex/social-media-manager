// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Unmounted exact-route adapter for the trusted TLS ingress. Does not access
// broker storage. Never forward the owner cookie, query, or Range to another host.
import type { IncomingMessage,ServerResponse } from 'node:http';
import type { OwnerVideoWeb } from './owner-video-web.ts';
const host='social.kairoseth.com';
export function isOwnerVideoRoute(method:string,url:string){
  if(url.length>2048||!url.startsWith('/owner/video/')||/[\\#\r\n]/.test(url))return false;
  let u:URL;try{u=new URL(url,'https://'+host);}catch{return false;}
  if(u.host!==host||u.pathname!==url.split('?')[0])return false;
  return method==='GET'&&['/owner/video/review','/owner/video/media','/owner/video/upload/review','/owner/video/upload/media','/owner/video/receive/review','/owner/video/cleanup/review'].includes(u.pathname)&&!!u.search||
    method==='POST'&&['/owner/video/login','/owner/video/approve','/owner/video/upload/login','/owner/video/upload/approve','/owner/video/receive/login','/owner/video/receive/approve','/owner/video/cleanup/login','/owner/video/cleanup/approve'].includes(u.pathname)&&!u.search;
}
export async function dispatchOwnerVideoCandidate(req:IncomingMessage,res:ServerResponse,web:Pick<OwnerVideoWeb,'handle'>){
  const reject=(status:number)=>{
    if(res.destroyed||res.headersSent)return;
    res.writeHead(status,{'content-type':'text/plain; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});res.end('Solicitud no válida');
  };
  if(req.headers.host!==host||!isOwnerVideoRoute(req.method??'',req.url??'')){reject(403);return;}
  const seen=new Set<string>(),sensitive=new Set(['host','origin','cookie','content-type','content-length','transfer-encoding','authorization','range','if-range','sec-fetch-site']);
  for(let i=0;i<req.rawHeaders.length;i+=2){
    const k=req.rawHeaders[i].toLowerCase();
    if(sensitive.has(k)&&seen.has(k)){reject(400);return;}seen.add(k);
  }
  const length=req.headers['content-length'];
  if(req.headers.authorization!==undefined||req.headers['transfer-encoding']!==undefined||req.headers['if-range']!==undefined||
    (length!==undefined&&!/^\d{1,4}$/.test(length))||Number(length??0)>4096){reject(400);return;}
  const media=(req.url??'').startsWith('/owner/video/media?')||(req.url??'').startsWith('/owner/video/upload/media?');
  if((req.headers.range!==undefined&&!media)||(media&&Number(length??0)!==0)){reject(400);return;}
  const abort=new AbortController(),cancel=()=>abort.abort();
  req.once('aborted',cancel);res.once('close',cancel);
  try{
    const chunks:Buffer[]=[];let n=0;
    for await(const part of req){const b=Buffer.from(part);n+=b.length;if(n>4096||(media&&n)){reject(413);return;}chunks.push(b);}
    if(abort.signal.aborted)return;
    const result=await web.handle({method:req.method??'',url:req.url??'',origin:req.headers.origin,cookie:req.headers.cookie,
      contentType:req.headers['content-type'],body:Buffer.concat(chunks).toString('utf8'),range:req.headers.range,
      fetchSite:typeof req.headers['sec-fetch-site']==='string'?req.headers['sec-fetch-site']:undefined,signal:abort.signal});
    if(abort.signal.aborted||res.destroyed)return;
    res.writeHead(result.status,result.headers);res.end(result.body);
  }catch{reject(409);}
  finally{req.off('aborted',cancel);res.off('close',cancel);}
}
