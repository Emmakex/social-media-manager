// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner-private append-only publication authority and shared legacy deduplication.
import { createHash } from 'node:crypto';
import { constants as C } from 'node:fs';
import { open,lstat,realpath } from 'node:fs/promises';
import { join,resolve } from 'node:path';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,hex=/^[a-f0-9]{64}$/;
export type PostGrant=Readonly<{schema:'video-post-grant-v1';draftId:string;planId:string;accountId:string;owner:string;sha256:string;hash:string;epoch:string;approvedAt:number;expiresAt:number}>;
function deny():never{throw Error('video publication authority unavailable');}
export function parsePostGrant(v:unknown):PostGrant{
  if(!v||typeof v!=='object'||Array.isArray(v))deny();
  const p=v as PostGrant;
  if(Object.keys(p).length!==10||p.schema!=='video-post-grant-v1'||!uuid.test(p.draftId)||!uuid.test(p.planId)||
    !/^linkedin-personal:[a-f0-9]{64}$/.test(p.accountId)||!/^urn:li:person:[A-Za-z0-9_-]{1,128}$/.test(p.owner)||
    !hex.test(p.sha256)||!hex.test(p.hash)||!hex.test(p.epoch)||!Number.isSafeInteger(p.approvedAt)||p.approvedAt<1||
    !Number.isSafeInteger(p.expiresAt)||p.expiresAt<=p.approvedAt||p.expiresAt-p.approvedAt>900000)deny();
  return Object.freeze({schema:p.schema,draftId:p.draftId,planId:p.planId,accountId:p.accountId,owner:p.owner,sha256:p.sha256,hash:p.hash,epoch:p.epoch,approvedAt:p.approvedAt,expiresAt:p.expiresAt});
}
export type PostOutcome=Readonly<{state:'accepted'|'failed'|'unknown';providerId:string|null;httpStatus:number|null}>;
function outcome(v:unknown):PostOutcome{
  if(!v||typeof v!=='object'||Array.isArray(v))deny();const p=v as PostOutcome;
  if(Object.keys(p).length!==3||!['accepted','failed','unknown'].includes(p.state)||
    (p.httpStatus!==null&&(!Number.isInteger(p.httpStatus)||p.httpStatus<100||p.httpStatus>599))||
    (p.state==='accepted'?(p.httpStatus!==201||typeof p.providerId!=='string'||!/^urn:li:(share|ugcPost):[0-9]{1,30}$/.test(p.providerId)):p.providerId!==null))deny();
  return Object.freeze({state:p.state,providerId:p.providerId,httpStatus:p.httpStatus});
}
export function createVideoPostStore(root:string,now=Date.now){
  const uid=process.getuid?.();
  const dir=async()=>{const s=await lstat(root);if(!uid||uid===65534||resolve(root)!==root||await realpath(root)!==root||!s.isDirectory()||s.uid!==uid||(s.mode&0o7777)!==0o700)deny();};
  const grantPath=(id:string)=>{if(!uuid.test(id))deny();return join(root,'publish-'+id+'.grant.json');};
  // This is intentionally identical to the already-deployed original video CLI.
  const postPath=(g:PostGrant)=>join(root,createHash('sha256').update(JSON.stringify(['video-post-once',g.owner,g.sha256])).digest('hex')+'.post.jsonl');
  async function syncDir(){const d=await open(root,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);try{await d.sync();}finally{await d.close();}}
  async function read(path:string,max:number){
    await dir();const f=await open(path,C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
    try{const a=await f.stat({bigint:true});if(!a.isFile()||a.uid!==BigInt(uid!)||a.nlink!==1n||(a.mode&0o7777n)!==0o600n||a.size<1n||a.size>BigInt(max))deny();
      const b=Buffer.alloc(Number(a.size)+1);let n=0;while(n<b.length){const x=await f.read(b,n,b.length-n,n);if(!x.bytesRead)break;n+=x.bytesRead;}
      const z=await f.stat({bigint:true}),p=await lstat(path,{bigint:true});
      if(n!==Number(a.size)||[z,p].some(x=>x.dev!==a.dev||x.ino!==a.ino||x.uid!==a.uid||x.nlink!==a.nlink||x.mode!==a.mode||x.size!==a.size||x.mtimeNs!==a.mtimeNs||x.ctimeNs!==a.ctimeNs))deny();
      return new TextDecoder('utf-8',{fatal:true}).decode(b.subarray(0,n));
    }finally{await f.close();}
  }
  async function readGrant(id:string){const text=await read(grantPath(id),8192),g=parsePostGrant(JSON.parse(text));if(g.planId!==id||text!==JSON.stringify(g)+'\n')deny();return g;}
  async function unused(g:PostGrant){await dir();try{await lstat(postPath(g));deny();}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}}
  return Object.freeze({
    async grant(raw:PostGrant){const g=parsePostGrant(raw);await unused(g);const f=await open(grantPath(g.planId),C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o600);
      try{await f.writeFile(JSON.stringify(g)+'\n');await f.sync();await syncDir();}finally{await f.close();}},
    readGrant,unused,
    async claim(raw:PostGrant,video:string){
      const g=parsePostGrant(raw);if(JSON.stringify(await readGrant(g.planId))!==JSON.stringify(g)||!/^urn:li:video:[A-Za-z0-9_-]{1,128}$/.test(video))deny();
      await dir();const f=await open(postPath(g),C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW|C.O_APPEND,0o600);
      const record=async(data:unknown)=>{await f.writeFile(JSON.stringify({at:now(),data})+'\n');await f.sync();};
      try{await record({stage:'claimed',reviewHash:g.hash,sha256:g.sha256,video,planId:g.planId});await syncDir();}
      catch(e){await f.close();throw e;}
      let stage=0;
      return Object.freeze({
        async started(){if(stage!==0)deny();stage=1;await record({stage:'post-started',reviewHash:g.hash});},
        async finish(v:PostOutcome){if(stage!==1)deny();stage=2;await record({stage:'outcome',reviewHash:g.hash,...outcome(v)});},
        close:()=>f.close()
      });
    },
    async status(g:PostGrant){
      let t:string;try{t=await read(postPath(g),32768);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return {state:'not-started' as const,providerId:null,httpStatus:null};throw e;}
      // Partial/malformed or another plan's journal is never interpreted as permission to retry.
      try{if(!t.endsWith('\n'))deny();const rows=t.trimEnd().split('\n').map(l=>JSON.parse(l).data);
        if(rows[0]?.stage!=='claimed'||rows[0].reviewHash!==g.hash||rows[0].planId!==g.planId||rows[0].sha256!==g.sha256)return {state:'already-attempted' as const,providerId:null,httpStatus:null};
        if(rows.length!==3||rows[1].stage!=='post-started'||rows[1].reviewHash!==g.hash||rows[2].stage!=='outcome'||rows[2].reviewHash!==g.hash)deny();
        return outcome({state:rows[2].state,providerId:rows[2].providerId,httpStatus:rows[2].httpStatus});
      }catch{return {state:'unknown' as const,providerId:null,httpStatus:null};}
    }
  });
}
export type VideoPostStore=ReturnType<typeof createVideoPostStore>;
