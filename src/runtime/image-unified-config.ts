// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Fixed proposed resource and issuer. No credentials in CLI or public metadata.
import { constants as C } from 'node:fs';
import { open,lstat,realpath } from 'node:fs/promises';
import { join,isAbsolute,resolve } from 'node:path';
import { X509Certificate } from 'node:crypto';
import { request } from 'node:https';
import { IMAGE_UNIFIED_ORIGIN,IMAGE_UNIFIED_RESOURCE } from './image-unified-routing.ts';
import { parseOwnerVerifier } from './owner-session.ts';
import { parseImageDbSecrets } from '../storage/image-unified-mongo.ts';
import { createIntrospector } from '../auth/introspection.ts';
export const IMAGE_UNIFIED_ISSUER=IMAGE_UNIFIED_ORIGIN+'/realms/smm-multimedia';
export const IMAGE_UNIFIED_CLIENT='smm-multimedia-chatgpt';
export const IMAGE_UNIFIED_ISSUER_PORT=18448;
export const IMAGE_UNIFIED_HTTP_PORT=18088;
const endpoint=IMAGE_UNIFIED_ISSUER+'/protocol/openid-connect/token/introspect';
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export function parseUnifiedImageConfig(raw:unknown){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('invalid multimedia configuration');
  const o=raw as Record<string,unknown>,keys=['mode','resource','issuer','clientId','callback','subject','resourceSecret','database','reviewVerifier','executionVerifier'];
  if(Object.keys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k))||
    o.mode!=='multimedia'||o.resource!==IMAGE_UNIFIED_RESOURCE||o.issuer!==IMAGE_UNIFIED_ISSUER||o.clientId!==IMAGE_UNIFIED_CLIENT||
    typeof o.callback!=='string'||!/^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(o.callback)||
    typeof o.subject!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(o.subject)||!hex(o.resourceSecret))throw Error('invalid multimedia binding');
  const database=parseImageDbSecrets(o.database),reviewVerifier=parseOwnerVerifier(o.reviewVerifier),executionVerifier=parseOwnerVerifier(o.executionVerifier);
  if(reviewVerifier.salt===executionVerifier.salt||reviewVerifier.digest===executionVerifier.digest||
    Object.values(database).includes(o.resourceSecret))throw Error('independent credentials required');
  return Object.freeze({resource:IMAGE_UNIFIED_RESOURCE,issuer:IMAGE_UNIFIED_ISSUER,clientId:IMAGE_UNIFIED_CLIENT,
    callback:o.callback,subject:o.subject,resourceSecret:o.resourceSecret,database,reviewVerifier,executionVerifier});
}
async function privateBytes(path:string,max:number){
  const f=await open(path,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
  try{
    const s=await f.stat();
    if(!s.isFile()||s.uid!==process.getuid?.()||(s.mode&0o7777)!==0o600||s.nlink!==1||s.size<1||s.size>max)throw Error('unsafe multimedia configuration');
    const b=Buffer.alloc(s.size+1);let n=0;
    while(n<b.length){const r=await f.read(b,n,b.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead;}
    if(n!==s.size)throw Error('configuration length changed');
    return b.subarray(0,n);
  }finally{await f.close();}
}
export async function readUnifiedImageConfig(dir:string){
  if(!isAbsolute(dir)||resolve(dir)!==dir||await realpath(dir)!==dir)throw Error('unsafe configuration directory');
  const st=await lstat(dir);
  if(!st.isDirectory()||st.uid!==process.getuid?.()||(st.mode&0o7777)!==0o700)throw Error('unsafe configuration directory');
  const text=new TextDecoder('utf-8',{fatal:true}).decode(await privateBytes(join(dir,'multimedia.json'),16384));
  const raw:unknown=JSON.parse(text);
  if(text!==JSON.stringify(raw)&&text!==JSON.stringify(raw)+'\n')throw Error('noncanonical multimedia configuration');
  const cfg=parseUnifiedImageConfig(raw),ca=await privateBytes(join(dir,'issuer-ca.pem'),16384);
  const cert=new X509Certificate(ca);
  if(!cert.checkHost('localhost')||Date.parse(cert.validFrom)>Date.now()||Date.parse(cert.validTo)<Date.now()+600000)throw Error('invalid private issuer certificate');
  return {cfg,ca};
}
export function createUnifiedImageIntrospector(cfg:ReturnType<typeof parseUnifiedImageConfig>,ca:Buffer){
  // Separate confidential resource client, not the ChatGPT relying party.
  const certificate=Buffer.from(ca);
  return createIntrospector({endpoint,clientId:IMAGE_UNIFIED_RESOURCE,clientSecret:cfg.resourceSecret},async(input,init)=>{
    if(input!==endpoint||init?.method!=='POST'||init.redirect!=='error'||init.cache!=='no-store'||typeof init.body!=='string')throw Error('introspection route denied');
    const data=init.body,headers=Object.fromEntries(new Headers(init.headers).entries());
    headers.host='localhost:'+IMAGE_UNIFIED_ISSUER_PORT;headers['content-length']=String(Buffer.byteLength(data));
    return new Promise<Response>((ok,fail)=>{
      const req=request({hostname:'127.0.0.1',port:IMAGE_UNIFIED_ISSUER_PORT,servername:'localhost',ca:certificate,rejectUnauthorized:true,
        method:'POST',path:new URL(endpoint).pathname,headers,signal:init.signal??undefined},res=>{
        let n=0;const chunks:Buffer[]=[];
        res.on('data',part=>{const b=Buffer.from(part);n+=b.length;if(n>32768){res.destroy(Error('response limit'));return;}chunks.push(b);});
        res.on('error',fail);res.on('end',()=>{try{ok(new Response(new Uint8Array(Buffer.concat(chunks)),{status:res.statusCode??502,headers:{'content-type':String(res.headers['content-type']??'')}}));}catch(e){fail(e);}});
      });
      req.on('error',fail);req.setTimeout(3000,()=>req.destroy(Error('introspection timeout')));req.end(data);
    });
  });
}
