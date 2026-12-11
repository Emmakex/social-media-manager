// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline candidate: all asset access must go through one exclusive root lock.
// Trusted, dedicated UID and parent directory required. No runtime wiring.
import { lstat, realpath, mkdir, rmdir, opendir, unlink, open } from 'node:fs/promises';
import { constants as C } from 'node:fs';
import { isAbsolute, resolve, join } from 'node:path';
const WORKSPACE='smm-owner-workspace';
const LOCK='.smm-quota-lock';
const UUID='[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}';
const ASSET=new RegExp(`^(${UUID})\\.asset$`);
const PENDING=new RegExp(`^\\.pending-${UUID}$`);
const MAX_BYTES=5*1024*1024;
const MAX_RECORD=MAX_BYTES+8196;
export const DEFAULT_MEDIA_QUOTA=Object.freeze({bytes:256*1024*1024,files:40,pendingGraceMs:60*60*1000});
type Input=Readonly<{bytes:Uint8Array;mime:'image/png'|'image/jpeg';width:number;height:number;altText:string}>;
type Store<Put,Read>={putNormalized(w:string,input:Input,ttlMs:number):Promise<Put>;read(w:string,id:string):Promise<Read>;removeExpired(w:string,id:string):Promise<boolean>};
type Policy=Readonly<{bytes:number;files:number;pendingGraceMs:number}>;
type Entry={name:string;id?:string;size:number;mtimeMs:number};
const pos=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
export class QuotaImageStore<Put,Read>{
  #root:string; #uid:number; #store:Store<Put,Read>; #policy:Policy; #now:()=>number;
  constructor(root:string,store:Store<Put,Read>,policy:Policy=DEFAULT_MEDIA_QUOTA,now=Date.now){
    if(typeof process.getuid!=='function'||!isAbsolute(root)||resolve(root)!==root||!pos(policy.bytes)||policy.bytes>DEFAULT_MEDIA_QUOTA.bytes||!pos(policy.files)||policy.files>DEFAULT_MEDIA_QUOTA.files||!pos(policy.pendingGraceMs)||policy.pendingGraceMs<1000||policy.pendingGraceMs>86400000)throw Error('invalid quota configuration');
    this.#root=root;this.#uid=process.getuid();this.#store=store;this.#policy=Object.freeze({...policy});this.#now=now;
  }
  #authorize(w:string){if(w!==WORKSPACE)throw Error('forbidden asset workspace');const now=this.#now();if(!pos(now))throw Error('invalid clock');return now;}
  async #rootCheck(){const s=await lstat(this.#root);if(!s.isDirectory()||s.uid!==this.#uid||(s.mode&0o7777)!==0o700||await realpath(this.#root)!==this.#root)throw Error('unsafe asset root');}
  async #sync(){const fd=await open(this.#root,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);try{await fd.sync();}finally{await fd.close();}}
  async #locked<T>(w:string,fn:()=>Promise<T>):Promise<T>{
    this.#authorize(w);await this.#rootCheck();const lock=join(this.#root,LOCK);
    // Never steal a stale lock: crash recovery requires an operator to stop all writers.
    try{await mkdir(lock,{mode:0o700});}catch(e){if((e as NodeJS.ErrnoException).code==='EEXIST')throw Error('asset store busy or recovery required');throw e;}
    try{await this.#sync();return await fn();}finally{await rmdir(lock);await this.#sync();}
  }
  async #scan():Promise<Entry[]>{
    await this.#rootCheck();const entries:Entry[]=[];const dir=await opendir(this.#root);
    for await(const d of dir){
      if(d.name===LOCK)continue;
      if(entries.length>=128)throw Error('asset inventory exceeds safety limit');
      const a=ASSET.exec(d.name);if(!a&&!PENDING.test(d.name))throw Error('unexpected asset entry; manual review required');
      const s=await lstat(join(this.#root,d.name));
      if(!s.isFile()||s.uid!==this.#uid||(s.mode&0o7777)!==0o600||s.nlink!==1||s.size>MAX_RECORD||!Number.isFinite(s.mtimeMs))throw Error('unsafe asset entry; manual review required');
      entries.push({name:d.name,id:a?.[1],size:s.size,mtimeMs:s.mtimeMs});
    }return entries;
  }
  async #sweep(w:string){
    const before=await this.#scan();let expired=0,orphaned=0;
    for(const entry of before){
      if(entry.id){if(await this.#store.removeExpired(w,entry.id))expired++;}
      else if(entry.mtimeMs<=this.#authorize(w)-this.#policy.pendingGraceMs){await unlink(join(this.#root,entry.name));await this.#sync();orphaned++;}
    }
    const after=await this.#scan();return {expired,orphaned,files:after.length,bytes:after.reduce((n,e)=>n+e.size,0)};
  }
  async sweep(w:string){return this.#locked(w,()=>this.#sweep(w));}
  async putNormalized(w:string,input:Input,ttlMs:number):Promise<Put>{
    this.#authorize(w);if(!(input.bytes instanceof Uint8Array)||!pos(input.bytes.byteLength)||input.bytes.byteLength>MAX_BYTES||!pos(ttlMs)||ttlMs>86400000)throw Error('invalid asset input');
    const snapshot={...input,bytes:Buffer.from(input.bytes)};
    return this.#locked(w,async()=>{const q=await this.#sweep(w);if(q.files>=this.#policy.files||q.bytes+snapshot.bytes.byteLength+8196>this.#policy.bytes)throw Error('asset quota exceeded');return this.#store.putNormalized(w,snapshot,ttlMs);});
  }
  async read(w:string,id:string):Promise<Read>{return this.#locked(w,()=>this.#store.read(w,id));}
  async removeExpired(w:string,id:string):Promise<boolean>{return this.#locked(w,()=>this.#store.removeExpired(w,id));}
}
