// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline candidate. No default trusted host; configure only reviewed exact destinations.
// A signed reference is not proof of file provenance. No logging or redirects.
import { Resolver } from 'node:dns/promises';
import { request } from 'node:https';
import { isIP,BlockList } from 'node:net';
import { checkServerIdentity } from 'node:tls';
import { MAX_IMAGE_BYTES } from '../core/linkedin-image-plan.ts';
const blocked=new BlockList();
for(const [ip,prefix] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]] as const)blocked.addSubnet(ip,prefix,'ipv4');
const dnsName=/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export function publicIpv4(address:string){return isIP(address)===4&&!blocked.check(address,'ipv4');}
export function reviewedDownloadTarget(raw:string,hosts:readonly string[]){
  if(!hosts.length||hosts.length>16||hosts.some(h=>!dnsName.test(h))||typeof raw!=='string'||raw.length>8192||/[\x00-\x20\x7f\\#]/.test(raw)||!raw.startsWith('https://'))throw Error('download target rejected');
  const u=new URL(raw);
  if(u.href!==raw||u.protocol!=='https:'||u.port||u.username||u.password||!hosts.includes(u.hostname))throw Error('download target rejected');
  return u;
}
export type DownloadImageMime='image/png'|'image/jpeg'|'image/webp';
type Mime=DownloadImageMime;
type Reply=Readonly<{status:number;headers:Record<string,string|string[]|undefined>;body:AsyncIterable<Uint8Array>}>;
export async function collectImageReply(r:Reply):Promise<{bytes:Buffer;mime:Mime}>{
  const {headers:h}=r;
  const mime=h['content-type'];
  const length=h['content-length'];
  if(r.status!==200||(mime!=='image/png'&&mime!=='image/jpeg'&&mime!=='image/webp')||h['content-range']!==undefined||
     (h['content-encoding']!==undefined&&h['content-encoding']!=='identity')||
     (length!==undefined&&(typeof length!=='string'||!/^[1-9]\d{0,7}$/.test(length)||Number(length)>MAX_IMAGE_BYTES)))throw Error('download response rejected');
  const chunks:Buffer[]=[];let size=0;
  for await(const chunk of r.body){
    if(!(chunk instanceof Uint8Array))throw Error('invalid response chunk');
    size+=chunk.byteLength;if(size>MAX_IMAGE_BYTES)throw Error('download size limit');
    if(chunk.byteLength)chunks.push(Buffer.from(chunk));
  }
  if(!size||(length!==undefined&&size!==Number(length)))throw Error('download length mismatch');
  const bytes=Buffer.concat(chunks,size);
  if(mime==='image/png'?!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):
    mime==='image/webp'?bytes.length<20||bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WEBP'||bytes.readUInt32LE(4)+8!==bytes.length:
    !bytes.subarray(0,2).equals(Buffer.from([255,216]))||!bytes.subarray(-2).equals(Buffer.from([255,217])))throw Error('download signature mismatch');
  return {bytes,mime};
}
// IPv4-only initially. Every A record must be public, then connect to one
// pinned numeric address directly. SNI and certificate identity remain the
// reviewed hostname. No second DNS lookup, proxy, cookies or bearer token.
export async function retrieveChatGPTImage(raw:string,hosts:readonly string[],declaredMime?:string){
  const u=reviewedDownloadTarget(raw,hosts);
  if(declaredMime!==undefined&&declaredMime!=='image/png'&&declaredMime!=='image/jpeg'&&declaredMime!=='image/webp')throw Error('unsupported declared format');
  const resolver=new Resolver({timeout:2000,tries:1});
  const controller=new AbortController();
  const timer=setTimeout(()=>{controller.abort();resolver.cancel();},12000);
  try{
    const addresses=await resolver.resolve4(u.hostname);
    if(controller.signal.aborted||!addresses.length||addresses.length>32||addresses.some(a=>!publicIpv4(a)))throw Error('download DNS rejected');
    const address=addresses[0];
    const result=await new Promise<{bytes:Buffer;mime:Mime}>((resolve,reject)=>{
      const req=request({hostname:address,port:443,servername:u.hostname,
        checkServerIdentity:(_host,cert)=>checkServerIdentity(u.hostname,cert),rejectUnauthorized:true,
        method:'GET',path:u.pathname+u.search,agent:false,signal:controller.signal,
        maxHeaderSize:16384,headers:{host:u.hostname,accept:'image/png, image/jpeg, image/webp','accept-encoding':'identity'}},res=>{
        // Reject duplicate relevant headers (Node may otherwise coalesce them).
        const names=['content-type','content-length','content-encoding','content-range'];
        for(const name of names)if(res.rawHeaders.filter((v,i)=>i%2===0&&v.toLowerCase()===name).length>1){res.destroy();reject(Error('download header rejected'));return;}
        void collectImageReply({status:res.statusCode??0,headers:res.headers,body:res}).then(resolve,()=>{res.destroy();reject(Error('download rejected'));});
      });
      req.on('error',()=>reject(Error('download unavailable')));
      req.setTimeout(4000,()=>req.destroy());
      req.end();
    });
    if(declaredMime!==undefined&&result.mime!==declaredMime)throw Error('download MIME mismatch');
    return result;
  }catch{throw Error('image retrieval rejected or unavailable');}
  finally{clearTimeout(timer);resolver.cancel();}
}
