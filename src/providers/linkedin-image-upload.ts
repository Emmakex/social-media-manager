// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline-tested candidate only. No live runtime wiring or post creation.
// Caller must resolve fresh owner credentials and acquire a durable exclusive claim
// before invoking any provider write. Never retry an ambiguous operation.
import { assertApprovedImagePlan,type ImagePlan } from '../core/linkedin-image-plan.ts';
const endpoint='https://api.linkedin.com/v2/assets?action=registerUpload';
const assetPattern=/^urn:li:digitalmediaAsset:([A-Za-z0-9_-]{1,128})$/;
const mechanism='com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest';
const responseLimit=32768;
type Identity=Readonly<{accountId:string;subject:string;accessToken:string;expiresAt:number}>;
type UploadOutcome=Readonly<{state:'uploaded'|'failed'|'unknown';stage:'preflight'|'register'|'upload';asset?:string;readinessVerified:false}>;
type Registration={asset:string;url:string;stillImage:boolean};
function object(v:unknown):Record<string,unknown>{
  if(!v||typeof v!=='object'||Array.isArray(v))throw Error('invalid provider object');
  return v as Record<string,unknown>;
}
export function parseImageRegistration(v:unknown):Registration{
  const value=object(object(v).value);
  const a=typeof value.asset==='string'?assetPattern.exec(value.asset):null;
  if(!a)throw Error('invalid asset');
  const mechanisms=object(value.uploadMechanism);
  if(Object.keys(mechanisms).length!==1)throw Error('unexpected upload mechanism');
  const m=object(mechanisms[mechanism]);
  if(typeof m.uploadUrl!=='string'||m.uploadUrl.length>4096||/[\x00-\x20\x7f\\#]/.test(m.uploadUrl))throw Error('invalid upload URL');
  const u=new URL(m.uploadUrl);
  const api=u.origin==='https://api.linkedin.com'&&u.pathname==='/mediaUpload/'+a[1]+'/feedshare-uploadedImage/0';
  const dms=u.origin==='https://www.linkedin.com'&&u.pathname==='/dms-uploads/'+a[1]+'/feedshare-uploadedImage/0';
  if((!api&&!dms)||u.username||u.password||!u.search||u.searchParams.getAll('sync').length!==1||
     u.searchParams.get('sync')!=='1')throw Error('unsupported upload destination or mode');
  const headers=object(m.headers);
  const keys=Object.keys(headers);
  if(keys.length>1||(keys.length===1&&(keys[0]!=='media-type-family'||headers[keys[0]]!=='STILLIMAGE')))throw Error('unsupported upload headers');
  return {asset:a[0],url:m.uploadUrl,stillImage:keys.length===1};
}
async function boundedJson(r:Response):Promise<unknown>{
  const length=r.headers.get('content-length');
  if(!/^application\/json(?:\s*;|$)/i.test(r.headers.get('content-type')??'')||
     (length!==null&&(!/^\d+$/.test(length)||Number(length)>responseLimit))||!r.body){
    await r.body?.cancel().catch(()=>{});throw Error('invalid response');
  }
  const reader=r.body.getReader();const parts:Uint8Array[]=[];let total=0;
  try{
    while(true){const {done,value}=await reader.read();if(done)break;
      total+=value.byteLength;if(total>responseLimit)throw Error('response too large');parts.push(value);}
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
const outcome=(state:UploadOutcome['state'],stage:UploadOutcome['stage'],asset?:string):UploadOutcome=>
  Object.freeze({state,stage,...(asset?{asset}:{}),readinessVerified:false});
const rejected=(status:number)=>[400,401,403,404,413,415,422].includes(status);
export async function uploadClaimedImageCandidate(input:{plan:ImagePlan;approvedHash:string;bytes:Uint8Array;identity:Identity},send:typeof fetch,now=Date.now):Promise<UploadOutcome>{
  let plan:ImagePlan;let bytes:Buffer;let identity:Identity;
  const validTime=()=>Number.isSafeInteger(now())&&now()>0&&now()<plan.expiresAt&&identity.expiresAt>Math.floor(now()/1000)+60;
  try{
    bytes=Buffer.from(input.bytes);
    plan=assertApprovedImagePlan(input.plan,input.approvedHash,bytes,now());
    identity=Object.freeze({...input.identity});
    if(identity.accountId!==plan.accountId||!/^[A-Za-z0-9_-]{1,128}$/.test(identity.subject)||
      typeof identity.accessToken!=='string'||!identity.accessToken||identity.accessToken.length>8192||
      /[^\x21-\x7e]/.test(identity.accessToken)||!Number.isSafeInteger(identity.expiresAt)||!validTime())throw Error('invalid identity');
  }catch{return outcome('failed','preflight');}
  const auth='Bearer '+identity.accessToken;
  let registration:Registration;
  try{
    const r=await send(endpoint,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000),
      headers:{authorization:auth,'content-type':'application/json','x-restli-protocol-version':'2.0.0'},
      body:JSON.stringify({registerUploadRequest:{owner:'urn:li:person:'+identity.subject,
        recipes:['urn:li:digitalmediaRecipe:feedshare-image'],serviceRelationships:[{relationshipType:'OWNER',identifier:'urn:li:userGeneratedContent'}],
        supportedUploadMechanism:['SYNCHRONOUS_UPLOAD']}})});
    if(r.redirected||r.status!==200){await r.body?.cancel().catch(()=>{});return outcome(!r.redirected&&rejected(r.status)?'failed':'unknown','register');}
    registration=parseImageRegistration(await boundedJson(r));
  }catch{return outcome('unknown','register');}
  if(!validTime())return outcome('failed','upload',registration.asset);
  try{
    const headers:Record<string,string>={authorization:auth,'content-type':plan.image.mime};
    if(registration.stillImage)headers['media-type-family']='STILLIMAGE';
    const r=await send(registration.url,{method:'PUT',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000),headers,body:new Uint8Array(bytes)});
    await r.body?.cancel().catch(()=>{});
    if(r.redirected)return outcome('unknown','upload',registration.asset);
    if(r.status===201)return outcome('uploaded','upload',registration.asset);
    return outcome(rejected(r.status)?'failed':'unknown','upload',registration.asset);
  }catch{return outcome('unknown','upload',registration.asset);}
}
