// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner web transport adapter. Caller must enforce exact Host and trusted TLS ingress.
import type { IncomingMessage,ServerResponse } from 'node:http';
import type { OwnerWeb } from './owner-web.ts';
import type { OwnerImageWeb } from './owner-image-web.ts';
export function stripOwnerCookie(value:string|undefined){
  if(!value)return undefined;
  const kept=value.split(';').map(s=>s.trim()).filter(s=>s&&!/^__Host-smm-(?:image-execution-|image-)?owner\s*=/.test(s));
  return kept.length?kept.join('; '):undefined;
}
export function isOwnerRoute(method:string,url:string){
  return method==='GET'&&url.startsWith('/owner/review?')||
    method==='POST'&&(url==='/owner/login'||url==='/owner/approve');
}
export async function dispatchOwner(req:IncomingMessage,res:ServerResponse,web:Pick<OwnerWeb,'handle'>|Pick<OwnerImageWeb,'handle'>){
  const reject=(status:number)=>{res.writeHead(status,{'content-type':'text/plain; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});res.end('Solicitud no válida');};
  const seen=new Set<string>();
  const sensitive=new Set(['host','origin','cookie','content-type','content-length','transfer-encoding','authorization']);
  for(let i=0;i<req.rawHeaders.length;i+=2){
    const k=req.rawHeaders[i].toLowerCase();
    if(sensitive.has(k)&&seen.has(k)){reject(400);return;}
    seen.add(k);
  }
  if(req.headers.authorization!==undefined||req.headers['transfer-encoding']!==undefined||
    (req.headers['content-length']!==undefined&&!/^\d{1,4}$/.test(req.headers['content-length']))||
    Number(req.headers['content-length']??0)>4096){reject(400);return;}
  const chunks:Buffer[]=[];let n=0;
  for await(const part of req){const b=Buffer.from(part);n+=b.length;if(n>4096){reject(413);return;}chunks.push(b);}
  const result=await web.handle({method:req.method??'',url:req.url??'',origin:req.headers.origin,cookie:req.headers.cookie,
    contentType:req.headers['content-type'],body:Buffer.concat(chunks).toString('utf8')});
  res.writeHead(result.status,result.headers);res.end(result.body);
}
