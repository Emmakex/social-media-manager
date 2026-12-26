// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline candidate. No production wiring, publishing, or provider credentials.
const ACTOR='smm-owner', WORKSPACE='smm-owner-workspace';
export const MEDIA_INGEST_SCOPE='social:media:ingest';
const MAX=5*1024*1024, PIXELS=16_000_000, TTL=24*60*60*1000;
type Mime='image/png'|'image/jpeg';
type InputMime=Mime|'image/webp';
const failureStages=['ENTRY','INPUT','INITIAL_AUTH','INITIAL_GATE','TARGET','DOWNLOAD','DOWNLOADED_BYTES','AFTER_DOWNLOAD_AUTH','AFTER_DOWNLOAD_GATE','NORMALIZER_SOCKET','NORMALIZER_OUTPUT','BEFORE_STORE_AUTH','BEFORE_STORE_GATE','STORE','AFTER_STORE_AUTH','AFTER_STORE_GATE','RECEIPT'] as const;
export type MediaFailureStage=typeof failureStages[number];
export class MediaIngestionFailure extends Error {
  readonly stage:MediaFailureStage;
  constructor(stage:string){super('Image ingestion unavailable or rejected. Do not retry automatically.');this.stage=failureStages.find(s=>s===stage)??'ENTRY';}
}
export type MediaAccess=Readonly<{context:{actorId:string;workspaceId:string;channel:string};scopes:readonly string[]}>;
export type MediaPolicy=Readonly<{enabled:boolean;epoch:string;host:string;allowedHosts?:readonly string[];expiresAt:number}>;
type Reference={download_url:string;file_id:string;mime_type?:InputMime;file_name?:string};
type Normalized=Readonly<{bytes:Uint8Array;mime:Mime;width:number;height:number}>;
type Asset=Readonly<{workspaceId:string;expiresAt:number;image:{assetId:string;sha256:string;byteLength:number;mime:Mime;width:number;height:number;altText:string}}>;
export type MediaDependencies={authorize:()=>Promise<MediaAccess>;readPolicy:()=>Promise<MediaPolicy>;retrieve:(url:string,hosts:readonly string[],mime?:InputMime)=>Promise<{bytes:Uint8Array;mime:InputMime}>;normalize:(bytes:Buffer)=>Promise<Uint8Array>;parseNormalized:(output:Uint8Array)=>Normalized;persist:(workspaceId:string,input:Normalized&{altText:string},ttlMs:number)=>Promise<Asset>;now?:()=>number};
import { createHash } from 'node:crypto';
import { IMAGE_EU_CONTENT_HOST,isExactImageV3Hosts } from '../core/image-destinations.ts';
const mime=(v:unknown):v is InputMime=>v==='image/png'||v==='image/jpeg'||v==='image/webp';
const pos=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v);
const text=(v:unknown,max:number,empty=false):v is string=>typeof v==='string'&&(empty||!!v.trim())&&Array.from(v).length<=max&&!/[\p{Cf}\p{Cs}\x00-\x08\x0b-\x1f\x7f-\x9f]/u.test(v);
function record(v:unknown,allowed:string[],required:string[]){
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)throw Error('invalid input');
  const o=v as Record<string,unknown>;
  if(Reflect.ownKeys(o).some(k=>typeof k!=='string'||!allowed.includes(k)||!('value' in Object.getOwnPropertyDescriptor(o,k)!))||required.some(k=>!Object.hasOwn(o,k)))throw Error('invalid input');return o;
}
function reference(v:unknown):Reference{
  const o=record(v,['download_url','file_id','mime_type','file_name'],['download_url','file_id']);
  if(typeof o.download_url!=='string'||o.download_url.length<1||o.download_url.length>8192||/[\x00-\x20\x7f\\#]/.test(o.download_url)||!text(o.file_id,512)|| (o.mime_type!==undefined&&!mime(o.mime_type))||(o.file_name!==undefined&&!text(o.file_name,512)))throw Error('invalid reference');
  return {download_url:o.download_url,file_id:o.file_id,mime_type:o.mime_type,file_name:o.file_name};
}
function authorized(a:MediaAccess){if(!a||a.context?.actorId!==ACTOR||a.context.workspaceId!==WORKSPACE||a.context.channel!=='mcp'||!Array.isArray(a.scopes)||!a.scopes.includes('social:read')||!a.scopes.includes(MEDIA_INGEST_SCOPE))throw Error('forbidden');}
function checkedPolicy(p:MediaPolicy,now:number){
  if(!p||p.enabled!==true||!text(p.epoch,128)||typeof p.host!=='string'||!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(p.host)||!pos(p.expiresAt)||p.expiresAt<=now)throw Error('media disabled');
  const hosts=p.allowedHosts??[p.host];
  const v3=isExactImageV3Hosts(hosts);
  // The new content host and any three-host policy require the exact compiled
  // image v3 list. Legacy one/two-host behavior is otherwise unchanged.
  if(!Array.isArray(hosts)||hosts.length<1||(hosts.length>2&&!v3)||(hosts.includes(IMAGE_EU_CONTENT_HOST)&&!v3)||hosts[0]!==p.host||new Set(hosts).size!==hosts.length||
     hosts.some(h=>typeof h!=='string'||!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(h)))throw Error('invalid media destinations');
  return Object.freeze({enabled:true,epoch:p.epoch,host:p.host,allowedHosts:Object.freeze([...hosts]),expiresAt:p.expiresAt});
}
// Default: fixed reason codes and a narrowly shaped Azure storage account
// hostname to private operator logs. A local opt-in diagnostic can report only
// a canonical DNS hostname. Never log path, query, credentials or raw URL.
function target(raw:string,hosts:readonly string[],referenceOnly:boolean){
  let u:URL;
  try{u=new URL(raw);}catch{console.error('MEDIA_TARGET_REJECTED reason=INVALID_URL');throw Error('target rejected');}
  const reason=u.protocol!=='https:'?'PROTOCOL':u.port?'PORT':u.username||u.password?'CREDENTIALS':u.hash?'FRAGMENT':u.href!==raw?'NONCANONICAL':!hosts.includes(u.hostname)?'HOST_MISMATCH':null;
  // Local operator opt-in: identify a canonical DNS hostname without fetching
  // any bytes, even when the target is already on the existing allowlist.
  // The host is diagnostic evidence only; it is logged privately, never granted.
  if(referenceOnly&&(reason===null||reason==='HOST_MISMATCH')){
    if(/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(u.hostname))
      console.error('MEDIA_TARGET_DIAGNOSTIC_HOST='+u.hostname);
    console.error('MEDIA_TARGET_REJECTED reason=REFERENCE_ONLY');
    throw Error('target rejected');
  }
  if(reason){
    console.error('MEDIA_TARGET_REJECTED reason='+reason);
    if(reason==='HOST_MISMATCH'&&/^[a-z0-9]{3,24}\.blob\.core\.windows\.net$/.test(u.hostname))
      console.error('MEDIA_TARGET_STORAGE_HOST='+u.hostname);
    throw Error('target rejected');
  }
  return u.hostname;
}
export function createMediaIngestion(deps:MediaDependencies){
  // Operator environment can only narrow image intake; defaults to unchanged behavior.
  const referenceOnly=process.env.SMM_MEDIA_REFERENCE_ONLY==='1';
  let busy=false;
  const now=()=>{const t=(deps.now??Date.now)();if(!pos(t))throw Error('invalid clock');return t;};
  let stage='ENTRY';
  const gate=async(checkpoint:'INITIAL'|'AFTER_DOWNLOAD'|'BEFORE_STORE'|'AFTER_STORE',previous?:MediaPolicy)=>{stage=checkpoint+'_AUTH';authorized(await deps.authorize());stage=checkpoint+'_GATE';const p=checkedPolicy(await deps.readPolicy(),now());if(previous&&(p.epoch!==previous.epoch||p.host!==previous.host||JSON.stringify(p.allowedHosts)!==JSON.stringify(previous.allowedHosts)||p.expiresAt!==previous.expiresAt))throw Error('policy changed');return p;};
  return async(input:unknown)=>{
    if(busy)throw Error('Image ingestion unavailable or rejected.');
    busy=true;
    try{
      stage='INPUT';
      const args=record(input,['image','alt_text'],['image','alt_text']);
      const ref=reference(args.image);if(!text(args.alt_text,1000,true))throw Error('invalid alt text');const altText=args.alt_text;
      const policy=await gate('INITIAL');stage='TARGET';const selectedHost=target(ref.download_url,policy.allowedHosts,referenceOnly);
      // Actual DNS pinning, response limits and TLS verification belong to retrieveChatGPTImage.
      stage='DOWNLOAD';
      const original=await deps.retrieve(ref.download_url,[selectedHost],ref.mime_type);
      stage='DOWNLOADED_BYTES';
      if(!(original.bytes instanceof Uint8Array)||!pos(original.bytes.byteLength)||original.bytes.byteLength>MAX||!mime(original.mime)||(ref.mime_type!==undefined&&original.mime!==ref.mime_type))throw Error('invalid download');
      await gate('AFTER_DOWNLOAD',policy);
      stage='NORMALIZER_SOCKET';
      const output=await deps.normalize(Buffer.from(original.bytes));
      stage='NORMALIZER_OUTPUT';
      const result=deps.parseNormalized(output);
      if(!(result.bytes instanceof Uint8Array)||!pos(result.bytes.byteLength)||result.bytes.byteLength>MAX||result.mime!==(original.mime==='image/webp'?'image/png':original.mime)||!pos(result.width)||!pos(result.height)||result.width>PIXELS/result.height)throw Error('invalid normalization');
      const normalized={bytes:Buffer.from(result.bytes),mime:result.mime,width:result.width,height:result.height,altText};
      const digest=createHash('sha256').update(normalized.bytes).digest('hex');
      // Fresh authorization and unchanged policy immediately before the only mutation.
      await gate('BEFORE_STORE',policy);const started=now();
      stage='STORE';
      const asset=await deps.persist(WORKSPACE,normalized,TTL);
      // Revocation during a committed write cannot undo it safely; suppress receipt.
      // The private asset remains subject to expiry and quota; never auto-retry.
      await gate('AFTER_STORE',policy);
      stage='RECEIPT';
      const i=asset.image;
      if(asset.workspaceId!==WORKSPACE||!uuid(i.assetId)||i.sha256!==digest||i.byteLength!==normalized.bytes.byteLength||i.mime!==normalized.mime||i.width!==normalized.width||i.height!==normalized.height||i.altText!==altText||!pos(asset.expiresAt)||asset.expiresAt<=now()||asset.expiresAt>now()+TTL||asset.expiresAt<started)throw Error('invalid receipt');
      return {assetId:i.assetId,sha256:i.sha256,byteLength:i.byteLength,mime:i.mime,width:i.width,height:i.height,altText:i.altText,expiresAt:asset.expiresAt,normalized:true,publicationEnabled:false,provenanceVerified:false};
    }catch{console.error('MEDIA_INGEST_REJECTED stage='+stage);throw new MediaIngestionFailure(stage);}finally{busy=false;}
  };
}
