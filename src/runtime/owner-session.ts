// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner-only browser session candidate. No credentials shared with the MCP client.
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
const hex=(s:string)=>/^[a-f0-9]{64}$/.test(s);
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
const random=()=>randomBytes(32).toString('hex');
export type PasswordVerifier=Readonly<{salt:string;digest:string}>;
export function parseOwnerVerifier(v:unknown):PasswordVerifier{
  if(!v||typeof v!=='object'||Array.isArray(v))throw Error('invalid owner verifier');
  const o=v as Record<string,unknown>;
  if(Object.keys(o).length!==2||typeof o.salt!=='string'||!hex(o.salt)||typeof o.digest!=='string'||!/^[a-f0-9]{128}$/.test(o.digest))throw Error('invalid owner verifier');
  return Object.freeze({salt:o.salt,digest:o.digest});
}
async function derive(password:string,salt:string):Promise<Buffer>{
  return new Promise((ok,fail)=>scrypt(password,Buffer.from(salt,'hex'),64,{N:32768,r:8,p:1,maxmem:64*1024*1024},(e,k)=>e?fail(e):ok(k)));
}
export async function makeOwnerVerifier(password:string){
  if(!hex(password))throw Error('generated 256-bit owner password required');
  const salt=random();const k=await derive(password,salt);
  try{return {salt,digest:k.toString('hex')};}finally{k.fill(0);}
}
export async function verifyOwnerPassword(v:PasswordVerifier,password:string){
  if(!hex(password))return false;
  const k=await derive(password,v.salt);
  try{return timingSafeEqual(k,Buffer.from(v.digest,'hex'));}finally{k.fill(0);}
}
type Binding={draftId:string;planId:string;hash:string;expiresAt:number};
type Challenge=Binding & {digest:string;deadline:number};
type Session={digest:string;deadline:number;challenge?:Challenge};
export class OwnerSessions{
  #session?:Session;
  #attempts:number[]=[];
  #busy=false;
  #verify:(p:string)=>Promise<boolean>;
  #now:()=>number;
  constructor(verify:(p:string)=>Promise<boolean>,now=Date.now){this.#verify=verify;this.#now=now;}
  async login(password:string){
    const now=this.#now();
    this.#attempts=this.#attempts.filter(t=>t>now-300000);
    if(this.#busy||this.#attempts.length>=5)return null;
    this.#attempts.push(now);
    if(!hex(password))return null;
    this.#busy=true;
    try{
      if(!await this.#verify(password))return null;
      const token=random();
      this.#session={digest:digest(token),deadline:this.#now()+600000};
      this.#attempts=[];
      return token;
    }finally{this.#busy=false;}
  }
  #get(token:string|undefined){
    const s=this.#session;
    if(!s||!token||!hex(token)||s.deadline<=this.#now()||!timingSafeEqual(Buffer.from(s.digest,'hex'),Buffer.from(digest(token),'hex')))return null;
    return s;
  }
  authenticated(token:string|undefined){return this.#get(token)!==null;}
  issue(token:string|undefined,b:Binding){
    const s=this.#get(token);
    if(!s||b.expiresAt<=this.#now())throw Error('expired owner session or draft');
    const csrf=random();
    s.challenge={...b,digest:digest(csrf),deadline:Math.min(b.expiresAt,s.deadline,this.#now()+300000)};
    return csrf;
  }
  consume(token:string|undefined,csrf:string,b:Omit<Binding,'expiresAt'>){
    const s=this.#get(token),c=s?.challenge;
    if(!s||!c||c.deadline<=this.#now()||!hex(csrf)||c.draftId!==b.draftId||c.planId!==b.planId||c.hash!==b.hash||
       !timingSafeEqual(Buffer.from(c.digest,'hex'),Buffer.from(digest(csrf),'hex')))return false;
    delete s.challenge;
    return true;
  }
  logout(token:string|undefined){if(this.#get(token))this.#session=undefined;}
}

/** One authenticated owner, independent action-bound one-use challenges.
 * The underlying session keeps a single active challenge and fixed deadline.
 * A new preview invalidates the previous challenge across every action.
 */
export type OwnerSessionPort=Pick<OwnerSessions,'login'|'authenticated'|'issue'|'consume'|'logout'>;
export function scopedOwnerSession(session:OwnerSessions,purpose:'text-approval'|'image-review'|'image-execution'|'video-review'|'video-upload'|'video-publication'|'video-receive'|'video-cleanup'):OwnerSessionPort{
  const bind=(hash:string)=>digest(JSON.stringify(['smm-owner-action-v1',purpose,hash]));
  return Object.freeze({
    login:(password:string)=>session.login(password),
    authenticated:(token:string|undefined)=>session.authenticated(token),
    issue:(token:string|undefined,b:Binding)=>session.issue(token,{...b,hash:bind(b.hash)}),
    consume:(token:string|undefined,csrf:string,b:Omit<Binding,'expiresAt'>)=>session.consume(token,csrf,{...b,hash:bind(b.hash)}),
    logout:(token:string|undefined)=>session.logout(token)
  });
}
