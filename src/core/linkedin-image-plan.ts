// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline contract for normalized image bytes. Not a decoder, store or publishing transport.
import { createHash } from 'node:crypto';
export const MAX_IMAGE_BYTES=5*1024*1024;
export const MAX_IMAGE_PIXELS=16_000_000;
const workspace='smm-owner-workspace';
const uuid=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
const digest=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const sha=(b:Uint8Array|string)=>createHash('sha256').update(b).digest('hex');
const validString=(v:unknown,max:number,empty=false):v is string=>typeof v==='string'&&(empty||!!v.trim())&&Array.from(v).length<=max&&!/[\p{Cf}\p{Cs}\x00-\x08\x0b-\x1f\x7f-\x9f]/u.test(v);
const pos=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
function exact(v:unknown,keys:string[]):Record<string,unknown>{
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)throw Error('invalid object');
  const o=v as Record<string,unknown>;
  if(Reflect.ownKeys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k)||!('value' in Object.getOwnPropertyDescriptor(o,k)!)))throw Error('invalid fields');
  return o;
}
export type ImageDescriptor=Readonly<{assetId:string;sha256:string;byteLength:number;mime:'image/jpeg'|'image/png';width:number;height:number;altText:string}>;
export type ImagePlan=Readonly<{schema:'linkedin-single-image-v1';workspaceId:string;draftId:string;planId:string;accountId:string;revision:1;text:string;visibility:'PUBLIC';expiresAt:number;image:ImageDescriptor}>;
const imageKeys=['assetId','sha256','byteLength','mime','width','height','altText'];
export function parseImageDescriptor(v:unknown):ImageDescriptor{
  const a=exact(v,imageKeys);
  if(!uuid(a.assetId)||!digest(a.sha256)||!pos(a.byteLength)||a.byteLength>MAX_IMAGE_BYTES||
    (a.mime!=='image/jpeg'&&a.mime!=='image/png')||!pos(a.width)||!pos(a.height)||
    a.width>MAX_IMAGE_PIXELS/a.height||!validString(a.altText,1000,true))throw Error('invalid image descriptor');
  return Object.freeze({assetId:a.assetId,sha256:a.sha256,byteLength:a.byteLength,mime:a.mime,width:a.width,height:a.height,altText:a.altText});
}
export function parseImagePlan(v:unknown):ImagePlan{
  const p=exact(v,['schema','workspaceId','draftId','planId','accountId','revision','text','visibility','expiresAt','image']);
  if(p.schema!=='linkedin-single-image-v1'||p.workspaceId!==workspace||!uuid(p.draftId)||!uuid(p.planId)||
    typeof p.accountId!=='string'||!/^linkedin-personal:[a-f0-9]{64}$/.test(p.accountId)||p.revision!==1||
    !validString(p.text,3000)||p.visibility!=='PUBLIC'||!pos(p.expiresAt))throw Error('invalid image plan');
  return Object.freeze({schema:p.schema,workspaceId:p.workspaceId,draftId:p.draftId,planId:p.planId,accountId:p.accountId,
    revision:1,text:p.text,visibility:'PUBLIC',expiresAt:p.expiresAt,image:parseImageDescriptor(p.image)});
}
export function imagePlanHash(v:unknown):string{
  const p=parseImagePlan(v),a=p.image;
  return sha(JSON.stringify([p.schema,p.workspaceId,p.draftId,p.planId,p.accountId,p.revision,p.text,p.visibility,p.expiresAt,
    a.assetId,a.sha256,a.byteLength,a.mime,a.width,a.height,a.altText]));
}
// Caller must supply bytes previously fully decoded and normalized in an isolated decoder.
// This only binds exact bytes; a matching digest does not establish that they are a valid image.
export function assertImageBytes(v:unknown,bytes:Uint8Array):void{
  const a=parseImageDescriptor(v);
  if(!(bytes instanceof Uint8Array)||bytes.byteLength!==a.byteLength||sha(bytes)!==a.sha256)throw Error('image integrity failure');
}
export function assertApprovedImagePlan(v:unknown,approvedHash:string,bytes:Uint8Array,now:number):ImagePlan{
  const p=parseImagePlan(v);
  if(!pos(now)||p.expiresAt<=now||!digest(approvedHash)||imagePlanHash(p)!==approvedHash)throw Error('invalid or expired approval binding');
  assertImageBytes(p.image,bytes);
  return p;
}
