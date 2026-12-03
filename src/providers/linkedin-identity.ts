// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner enrollment only. No posting, refresh, scraping or user authentication via ID token.
export const linkedInScopes=['openid','profile','w_member_social'] as const;
export type Credentials={clientId:string;clientSecret:string;accessToken:string};
export type VerifiedMember={subject:string;displayName:string;expiresAt:number;scopes:readonly string[]};
const introspection='https://www.linkedin.com/oauth/v2/introspectToken';
const userinfo='https://api.linkedin.com/v2/userinfo';
function record(x:unknown):x is Record<string,unknown>{return !!x&&typeof x==='object'&&!Array.isArray(x);}
function printable(x:unknown,max:number):x is string{return typeof x==='string'&&x.length>0&&x.length<=max&&!/[\x00-\x20\x7f]/.test(x);}
export function parseCredentials(x:unknown):Credentials{
  if(!record(x)||Object.keys(x).length!==3||!printable(x.clientId,256)||!printable(x.clientSecret,4096)||
    !printable(x.accessToken,8192)||!/^[A-Za-z0-9._~+\/-]+=*$/.test(x.accessToken))throw Error('invalid credentials');
  return {clientId:x.clientId,clientSecret:x.clientSecret,accessToken:x.accessToken};
}
async function requestJson(send:typeof fetch,url:string,init:RequestInit){
  try{
    const r=await send(url,{...init,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});
    if(!r.ok||r.redirected||!/^application\/json(?:\s*;|$)/i.test(r.headers.get('content-type')??'')||!r.body||
      Number(r.headers.get('content-length')??0)>65536){await r.body?.cancel().catch(()=>{});throw Error();}
    const reader=r.body.getReader(),chunks:Uint8Array[]=[];let size=0;
    try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;
      if(size>65536)throw Error();chunks.push(value);}}
    catch{await reader.cancel().catch(()=>{});throw Error();}
    finally{reader.releaseLock();}
    const x:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
    if(!record(x))throw Error();return x;
  }catch{throw Error('LinkedIn verification unavailable');}
}
export async function verifyLinkedInMember(input:unknown,send:typeof fetch=fetch,now=Date.now):Promise<VerifiedMember>{
  const c=parseCredentials(input);
  const claims=await requestJson(send,introspection,{method:'POST',
    headers:{'content-type':'application/x-www-form-urlencoded',accept:'application/json'},
    body:new URLSearchParams({client_id:c.clientId,client_secret:c.clientSecret,token:c.accessToken}).toString()});
  if(claims.active!==true||claims.auth_type!=='3L'||claims.client_id!==c.clientId||
    (claims.status!==undefined&&claims.status!=='active')||
    typeof claims.expires_at!=='number'||!Number.isSafeInteger(claims.expires_at)||claims.expires_at<=Math.floor(now()/1000)+60||
    typeof claims.scope!=='string'||claims.scope.length>4096)throw Error('LinkedIn token binding or lifetime rejected');
  const scopes=claims.scope.split(',').map(s=>s.trim());
  if(scopes.length!==linkedInScopes.length||new Set(scopes).size!==scopes.length||
    linkedInScopes.some(s=>!scopes.includes(s)))throw Error('LinkedIn scopes do not match enrollment policy');
  // Identity comes from official UserInfo using the inspected member token, not an unverified JWT.
  const info=await requestJson(send,userinfo,{method:'GET',headers:{authorization:'Bearer '+c.accessToken,accept:'application/json'}});
  if(!printable(info.sub,256)||typeof info.name!=='string'||!info.name.trim()||info.name.length>256||
    /[\p{Cc}\p{Cf}]/u.test(info.name))throw Error('LinkedIn identity rejected');
  return Object.freeze({subject:info.sub,displayName:info.name.trim(),expiresAt:claims.expires_at,scopes:Object.freeze([...linkedInScopes])});
}
