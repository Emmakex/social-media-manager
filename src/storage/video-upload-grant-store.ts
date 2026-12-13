// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Immutable owner-local upload plans and grants in the existing private upload
// journal directory. Exclusive insert, fsync, no overwrite/delete/retry.
import { constants as C } from 'node:fs';
import { open,lstat,realpath } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { parseVideoUploadPlan,parseVideoUploadGrant,type VideoUploadPlan,type VideoUploadGrant,uploadApprovalHash } from '../core/video-upload-approval.ts';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
function deny():never{throw Error('video upload grant store unavailable');}
export function createVideoUploadGrantStore(root:string){
  const uid=process.getuid?.();
  const dir=async()=>{
    const s=await lstat(root);
    if(!uid||uid===65534||resolve(root)!==root||await realpath(root)!==root||!s.isDirectory()||s.uid!==uid||(s.mode&0o7777)!==0o700)deny();
  };
  const path=(id:string,kind:'plan'|'grant'|'start'|'result')=>{
    if(!uuid.test(id))deny();
    return join(root,'upload-'+id+'.'+kind+'.json');
  };
  const same=(a:Awaited<ReturnType<typeof lstat>>,b:Awaited<ReturnType<typeof lstat>>)=>a.dev===b.dev&&a.ino===b.ino&&a.uid===b.uid&&a.mode===b.mode&&a.nlink===b.nlink&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
  async function read(id:string,kind:'plan'|'grant'|'start'|'result'){
    await dir();const p=path(id,kind),f=await open(p,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
    try{
      const s=await f.stat();
      if(!s.isFile()||s.uid!==uid||(s.mode&0o7777)!==0o600||s.nlink!==1||s.size<1||s.size>8192)deny();
      const b=Buffer.alloc(s.size+1);let n=0;
      while(n<b.length){const r=await f.read(b,n,b.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead;}
      if(n!==s.size||!same(s,await f.stat())||!same(s,await lstat(p)))deny();
      await dir();
      const text=new TextDecoder('utf-8',{fatal:true}).decode(b.subarray(0,n)),raw:unknown=JSON.parse(text);
      if(text!==JSON.stringify(raw)+'\n')deny();
      return raw;
    }finally{await f.close();}
  }
  async function insert(id:string,kind:'plan'|'grant'|'start'|'result',v:unknown){
    await dir();const f=await open(path(id,kind),C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o600);
    try{
      await f.writeFile(JSON.stringify(v)+'\n');await f.sync();
      const d=await open(root,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);try{await d.sync();}finally{await d.close();}
    }finally{await f.close();}
  }
  const readPlan=async(id:string)=>{
    const p=parseVideoUploadPlan(await read(id,'plan'));if(p.planId!==id)deny();return p;
  };
  // A launch marker is permanent, even if the worker dies before network IO.
  // The provider attempt journal independently prevents replay of the same original.
  const optional=async(id:string,kind:'start'|'result')=>{
    try{return await read(id,kind);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;}
  };
  return Object.freeze({
    async start(p:VideoUploadPlan,hash:string){
      const current=await readPlan(p.planId);
      if(uploadApprovalHash(current)!==hash||hash!==uploadApprovalHash(p))deny();
      await insert(p.planId,'start',{schema:'video-upload-start-v1',planId:p.planId,hash});
    },
    async finish(p:VideoUploadPlan,hash:string,state:'available'|'processing'|'stopped'){
      if(!['available','processing','stopped'].includes(state)||hash!==uploadApprovalHash(p))deny();
      const marker=await read(p.planId,'start');
      if(JSON.stringify(marker)!==JSON.stringify({schema:'video-upload-start-v1',planId:p.planId,hash}))deny();
      await insert(p.planId,'result',{schema:'video-upload-result-v1',planId:p.planId,hash,state});
    },
    async jobState(p:VideoUploadPlan){
      const hash=uploadApprovalHash(p),marker=await optional(p.planId,'start'),result=await optional(p.planId,'result');
      if(!marker){if(result)deny();return 'not-started' as const;}
      if(JSON.stringify(marker)!==JSON.stringify({schema:'video-upload-start-v1',planId:p.planId,hash}))deny();
      if(!result)return 'started' as const;
      const r=result as Record<string,unknown>;
      if(r.schema!=='video-upload-result-v1'||r.planId!==p.planId||r.hash!==hash||
        Object.keys(r).length!==4||!['available','processing','stopped'].includes(String(r.state)))deny();
      return r.state as 'available'|'processing'|'stopped';
    },
    async createPlan(v:VideoUploadPlan){const p=parseVideoUploadPlan(v);await insert(p.planId,'plan',p);},
    readPlan,
    async recordGrant(v:VideoUploadGrant){
      const g=parseVideoUploadGrant(v),p=await readPlan(g.plan.planId);
      if(uploadApprovalHash(p)!==g.hash)deny();
      await insert(p.planId,'grant',g);
    },
    async readGrant(id:string){
      const g=parseVideoUploadGrant(await read(id,'grant')),p=await readPlan(id);
      if(g.plan.planId!==id||g.hash!==uploadApprovalHash(p))deny();return g;
    }
  });
}
export type VideoUploadGrantStore=ReturnType<typeof createVideoUploadGrantStore>;
