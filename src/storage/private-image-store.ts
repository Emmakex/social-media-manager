// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline private asset store. Only trusted, fully decoded/normalized bytes may enter.
// Dedicated service UID and trusted parent directory are prerequisites.
// No HTTP exposure, remote fetching, provider calls or publication capability.
import { constants as C } from 'node:fs';
import { lstat, realpath, open, link, unlink } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { isAbsolute, resolve, join } from 'node:path';
import { parseImageDescriptor, assertImageBytes, MAX_IMAGE_BYTES, type ImageDescriptor } from '../core/linkedin-image-plan.ts';

const workspace='smm-owner-workspace';
const maxHeader=8192;
export const MAX_ASSET_TTL_MS=24*60*60*1000;
const uuid=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
const positive=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
type Metadata=Readonly<{schema:'private-image-v1';workspaceId:string;createdAt:number;expiresAt:number;image:ImageDescriptor}>;
type NormalizedInput=Readonly<{bytes:Uint8Array;mime:ImageDescriptor['mime'];width:number;height:number;altText:string}>;
function parseMetadata(v:unknown):Metadata{
  if(!v||typeof v!=='object'||Array.isArray(v))throw Error('invalid asset metadata');
  const o=v as Record<string,unknown>,keys=['schema','workspaceId','createdAt','expiresAt','image'];
  if(Object.keys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k))||
    o.schema!=='private-image-v1'||o.workspaceId!==workspace||!positive(o.createdAt)||!positive(o.expiresAt)||
    o.expiresAt<=o.createdAt||o.expiresAt-o.createdAt>MAX_ASSET_TTL_MS)throw Error('invalid asset metadata');
  return Object.freeze({schema:'private-image-v1',workspaceId:workspace,createdAt:o.createdAt,expiresAt:o.expiresAt,image:parseImageDescriptor(o.image)});
}
export class PrivateImageStore{
  #root:string;
  #uid:number;
  #now:()=>number;
  private constructor(root:string,uid:number,now:()=>number){this.#root=root;this.#uid=uid;this.#now=now;}
  static async connect(root:string,now=Date.now){
    if(typeof process.getuid!=='function'||!isAbsolute(root)||resolve(root)!==root)throw Error('private absolute root required');
    const store=new PrivateImageStore(root,process.getuid(),now);
    await store.#checkRoot();return store;
  }
  async #checkRoot(){
    const st=await lstat(this.#root);
    if(!st.isDirectory()||st.uid!==this.#uid||(st.mode&0o7777)!==0o700||await realpath(this.#root)!==this.#root)throw Error('unsafe asset root');
  }
  #authorize(workspaceId:string){
    if(workspaceId!==workspace)throw Error('forbidden asset workspace');
    const n=this.#now();if(!positive(n))throw Error('invalid clock');return n;
  }
  #path(id:string){
    if(!uuid(id))throw Error('invalid asset identifier');
    return join(this.#root,id+'.asset');
  }
  async #syncRoot(){
    const dir=await open(this.#root,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);
    try{await dir.sync();}finally{await dir.close();}
  }
  async putNormalized(workspaceId:string,input:NormalizedInput,ttlMs:number):Promise<Metadata>{
    const createdAt=this.#authorize(workspaceId);
    await this.#checkRoot();
    if(!positive(ttlMs)||ttlMs>MAX_ASSET_TTL_MS||!Number.isSafeInteger(createdAt+ttlMs)||
      !(input.bytes instanceof Uint8Array)||!input.bytes.byteLength||input.bytes.byteLength>MAX_IMAGE_BYTES)throw Error('invalid asset input');
    // Own a detached snapshot before hashing/writing. No caller buffer is retained.
    const bytes=Buffer.from(input.bytes);
    const image=parseImageDescriptor({assetId:randomUUID(),sha256:createHash('sha256').update(bytes).digest('hex'),
      byteLength:bytes.length,mime:input.mime,width:input.width,height:input.height,altText:input.altText});
    const meta=parseMetadata({schema:'private-image-v1',workspaceId,createdAt,expiresAt:createdAt+ttlMs,image});
    const header=Buffer.from(JSON.stringify(meta),'utf8');
    if(header.length>maxHeader)throw Error('asset header too large');
    const prefix=Buffer.alloc(4);prefix.writeUInt32BE(header.length);
    const tmp=join(this.#root,'.pending-'+randomUUID());
    const dest=this.#path(image.assetId);
    const fd=await open(tmp,C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o600);
    try{
      try{await fd.chmod(0o600);await fd.writeFile(Buffer.concat([prefix,header,bytes]));await fd.sync();}
      finally{await fd.close();}
      // Atomic publish without replacing an existing immutable asset.
      await link(tmp,dest);
      await unlink(tmp);
      await this.#syncRoot();
      return meta;
    }finally{
      await unlink(tmp).catch((e:NodeJS.ErrnoException)=>{if(e.code!=='ENOENT')throw e;});
    }
  }
  async #load(assetId:string){
    await this.#checkRoot();
    const fd=await open(this.#path(assetId),C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
    try{
      const st=await fd.stat();
      if(!st.isFile()||st.uid!==this.#uid||(st.mode&0o7777)!==0o600||st.nlink!==1||
        st.size<6||st.size>4+maxHeader+MAX_IMAGE_BYTES)throw Error('unsafe asset file');
      // Bounded read, including one extra byte to detect growth.
      const data=Buffer.alloc(st.size+1);
      let offset=0;
      while(offset<data.length){
        const {bytesRead}=await fd.read(data,offset,data.length-offset,offset);
        if(!bytesRead)break;offset+=bytesRead;
      }
      if(offset!==st.size)throw Error('asset size changed');
      const headerLength=data.readUInt32BE(0);
      if(!headerLength||headerLength>maxHeader||4+headerLength>=offset)throw Error('invalid asset header');
      const meta=parseMetadata(JSON.parse(data.subarray(4,4+headerLength).toString('utf8')));
      if(meta.image.assetId!==assetId)throw Error('asset identity mismatch');
      const bytes=Buffer.from(data.subarray(4+headerLength,offset));
      assertImageBytes(meta.image,bytes);
      return {meta,bytes};
    }finally{await fd.close();}
  }
  async read(workspaceId:string,assetId:string){
    this.#authorize(workspaceId);
    const result=await this.#load(assetId);
    if(result.meta.expiresAt<=this.#authorize(workspaceId))throw Error('asset expired');
    return result;
  }
  // Offline maintenance only. Before enabling live claims, coordinate retention
  // with plan expiry and submission lifecycle. Corrupt assets require manual review.
  async removeExpired(workspaceId:string,assetId:string):Promise<boolean>{
    this.#authorize(workspaceId);
    const {meta}=await this.#load(assetId);
    if(meta.expiresAt>this.#authorize(workspaceId))return false;
    await unlink(this.#path(assetId));await this.#syncRoot();return true;
  }
}
