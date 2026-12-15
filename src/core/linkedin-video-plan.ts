// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline immutable draft contract for the future video MCP review workflow.
// No filesystem, provider call, owner approval, or publication authority.
// The descriptor must come from the trusted validation broker.
import { createHash } from 'node:crypto';
import { encodeLinkedInCommentary } from '../providers/linkedin-little-text.ts';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const hex=/^[a-f0-9]{64}$/;
function exact(v:unknown,keys:readonly string[]):Record<string,unknown>{
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.getPrototypeOf(v)!==Object.prototype)throw Error('invalid video plan object');
  const o=v as Record<string,unknown>;
  if(Reflect.ownKeys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k)||!('value' in Object.getOwnPropertyDescriptor(o,k)!)))throw Error('invalid video plan fields');
  return o;
}
const matches=(v:unknown,r:RegExp):v is string=>typeof v==='string'&&r.test(v);
const pos=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
const text=(v:unknown,max:number):v is string=>typeof v==='string'&&!!v.trim()&&Array.from(v).length<=max&&!/[\p{Cs}\x00-\x08\x0b-\x1f\x7f-\x9f]/u.test(v);
export type VideoPlan=Readonly<{schema:'linkedin-single-video-v1';workspaceId:'smm-owner-workspace';draftId:string;planId:string;accountId:string;revision:1;title:string;text:string;visibility:'PUBLIC';expiresAt:number;video:Readonly<{sha256:string;byteLength:number}>}>;
export function parseVideoPlan(v:unknown):VideoPlan{
  const p=exact(v,['schema','workspaceId','draftId','planId','accountId','revision','title','text','visibility','expiresAt','video']);
  const a=exact(p.video,['sha256','byteLength']);
  if(p.schema!=='linkedin-single-video-v1'||p.workspaceId!=='smm-owner-workspace'||!matches(p.draftId,uuid)||!matches(p.planId,uuid)||
    !matches(p.accountId,/^linkedin-personal:[a-f0-9]{64}$/)||p.revision!==1||!text(p.title,200)||/[\p{Cc}\p{Cf}]/u.test(p.title)||
    !text(p.text,3000)||p.visibility!=='PUBLIC'||!pos(p.expiresAt)||!matches(a.sha256,hex)||!pos(a.byteLength)||a.byteLength<16||a.byteLength>160*1024*1024)throw Error('invalid video plan');
  return Object.freeze({schema:p.schema,workspaceId:p.workspaceId,draftId:p.draftId,planId:p.planId,accountId:p.accountId,revision:1,title:p.title,text:p.text,visibility:'PUBLIC',expiresAt:p.expiresAt,video:Object.freeze({sha256:a.sha256,byteLength:a.byteLength})});
}
export function videoPlanHash(v:unknown){
  const p=parseVideoPlan(v);
  // Bind both user-visible text and exact provider encoding version.
  return createHash('sha256').update(JSON.stringify([p.schema,p.workspaceId,p.draftId,p.planId,p.accountId,p.revision,p.title,p.text,encodeLinkedInCommentary(p.text),p.visibility,p.expiresAt,p.video.sha256,p.video.byteLength,'202610'])).digest('hex');
}
export function assertApprovedVideoPlan(v:unknown,hash:string,descriptor:Readonly<{sha256:string;byteLength:number}>,now:number){
  const p=parseVideoPlan(v);
  if(!pos(now)||p.expiresAt<=now||!hex.test(hash)||hash!==videoPlanHash(p)||p.video.sha256!==descriptor.sha256||p.video.byteLength!==descriptor.byteLength)throw Error('invalid approval binding');
  return p;
}
