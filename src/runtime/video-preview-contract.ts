// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Local binary preview protocol. No paths, provider IDs, tokens, writes or publication.
import { createHash,randomBytes,timingSafeEqual } from 'node:crypto';
export const VIDEO_PREVIEW_MAX=4*1024*1024;
export const VIDEO_PREVIEW_REQUEST_MAX=512;
export const VIDEO_PREVIEW_REPLY_PREFIX=128;
export const VIDEO_PREVIEW_TIMEOUT=12000;
function deny():never{throw Error('video preview transport unavailable');}
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const int=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v);
const keys=['version','operation','nonce','sha256','byteLength','first','last'] as const;
export type VideoPreviewRequest=Readonly<{version:1;operation:'preview-range';nonce:string;sha256:string;byteLength:number;first:number;last:number}>;
export function parseVideoPreviewRequest(v:unknown):VideoPreviewRequest{
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)deny();
  const o=v as Record<string,unknown>;
  if(Reflect.ownKeys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k)||!('value' in Object.getOwnPropertyDescriptor(o,k)!)))deny();
  if(o.version!==1||o.operation!=='preview-range'||!hex(o.nonce)||!hex(o.sha256)||!int(o.byteLength)||o.byteLength<16||o.byteLength>160*1024*1024||
    !int(o.first)||!int(o.last)||o.first<0||o.last<o.first||o.last>=o.byteLength||o.last-o.first+1>VIDEO_PREVIEW_MAX)deny();
  return Object.freeze({version:1,operation:'preview-range',nonce:o.nonce,sha256:o.sha256,byteLength:o.byteLength,first:o.first,last:o.last});
}
export function createVideoPreviewRequest(d:Readonly<{sha256:string;byteLength:number}>,first:number,last:number){
  return parseVideoPreviewRequest({version:1,operation:'preview-range',nonce:randomBytes(32).toString('hex'),sha256:d.sha256,byteLength:d.byteLength,first,last});
}
export function encodeVideoPreviewRequest(q:VideoPreviewRequest){return Buffer.from(JSON.stringify(parseVideoPreviewRequest(q)));}
export function decodeVideoPreviewRequest(bytes:Buffer){
  if(bytes.length<1||bytes.length>VIDEO_PREVIEW_REQUEST_MAX)deny();
  const q=parseVideoPreviewRequest(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));
  // Canonical encoding also rejects duplicate keys, trailing bytes and alternate representations.
  if(!bytes.equals(encodeVideoPreviewRequest(q)))deny();
  return q;
}
function digest(q:VideoPreviewRequest,bytes:Buffer){
  return createHash('sha256').update(encodeVideoPreviewRequest(q)).update(bytes).digest('hex');
}
export function encodeVideoPreviewReply(q:VideoPreviewRequest,bytes:Buffer){
  q=parseVideoPreviewRequest(q);
  if(!Buffer.isBuffer(bytes)||bytes.length!==q.last-q.first+1)deny();
  return Buffer.concat([Buffer.from(q.nonce+digest(q,bytes),'ascii'),bytes]);
}
export function decodeVideoPreviewReply(q:VideoPreviewRequest,frame:Buffer){
  q=parseVideoPreviewRequest(q);
  if(!Buffer.isBuffer(frame)||frame.length!==VIDEO_PREVIEW_REPLY_PREFIX+q.last-q.first+1)deny();
  const bytes=frame.subarray(VIDEO_PREVIEW_REPLY_PREFIX);
  const expected=Buffer.from(q.nonce+digest(q,bytes),'ascii');
  if(!timingSafeEqual(expected,frame.subarray(0,VIDEO_PREVIEW_REPLY_PREFIX)))deny();
  return Buffer.from(bytes);
}
