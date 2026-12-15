// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline broker-owned intake. No network, OAuth, decoder activation or publication.
// Same-UID trust boundary: only the dedicated controller may write this directory.
import { constants as C } from 'node:fs';
import { lstat,realpath,readdir,open,link,unlink } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { VIDEO_STAGE_MAX_BYTES } from '../providers/chatgpt-video-stage.ts';
import { openVideoJobJournalCandidate } from './video-job-journal.ts';
function deny():never{throw Error('video intake rejected or recovery required');}
type Reply=Readonly<{status:number;headers:Record<string,string|string[]|undefined>;body:AsyncIterable<Uint8Array>}>;
async function privateDir(path:string){
  const s=await lstat(path);
  if(resolve(path)!==path||await realpath(path)!==path||!s.isDirectory()||
    s.uid!==process.getuid?.()||(s.mode&0o7777)!==0o700)deny();
}
async function syncDir(path:string){
  const fd=await open(path,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);
  try{await fd.sync();}finally{await fd.close();}
}
function contentLength(r:Reply){
  const h=r.headers,raw=h['content-length'];
  if(r.status!==200||h['content-type']!=='video/mp4'||h['content-range']!==undefined||
     (h['content-encoding']!==undefined&&h['content-encoding']!=='identity')||
     h['transfer-encoding']!==undefined||typeof raw!=='string'||!/^[1-9]\d{0,8}$/.test(raw))deny();
  const n=Number(raw);if(!Number.isSafeInteger(n)||n<16||n>VIDEO_STAGE_MAX_BYTES)deny();return n;
}
type Expected=Readonly<{sha256:string;byteLength:number}>;
function expected(r:Reply,e:Expected){
  if(typeof e.sha256!=='string'||!/^[a-f0-9]{64}$/.test(e.sha256)||e.byteLength!==contentLength(r))deny();
}
export async function inspectVideoIntakeCandidate(root:string){
  const input=join(root,'input');
  await privateDir(root);await privateDir(input);
  const j=await openVideoJobJournalCandidate(root,Date.now,true);
  try{
    const status=j.status(),names=await readdir(input);
    // Any orphan, partial or unexpected file blocks the slot. Never delete or retry.
    if(status.state==='idle')return Object.freeze({state:names.length===0?'empty':'recovery-required',publicationEnabled:false});
    if(names.length!==1||names[0]!=='source.mp4')return Object.freeze({state:'recovery-required',publicationEnabled:false});
    const s=await lstat(join(input,'source.mp4'));
    if(!s.isFile()||s.nlink!==1||s.uid!==process.getuid?.()||(s.mode&0o7777)!==0o444||s.size!==status.byteLength)
      return Object.freeze({state:'recovery-required',publicationEnabled:false});
    return Object.freeze({state:'occupied',publicationEnabled:false});
  }finally{j.close();}
}
// A single durable reservation, fixed names, no auto-release after an uncertain failure.
// Caller must supply the independently approved size and digest, not a remote header alone.
// authorize is a trusted local authority recheck; it is never supplied by an MCP request.
export async function receiveVideoIntakeCandidate(root:string,r:Reply,e:Expected,
  authorize:()=>Promise<void>,signal?:AbortSignal){
  expected(r,e);
  const input=join(root,'input'),pending=join(input,'.incoming.mp4'),source=join(input,'source.mp4');
  const check=async()=>{if(signal?.aborted)deny();await authorize();if(signal?.aborted)deny();};
  await check();
  if((await inspectVideoIntakeCandidate(root)).state!=='empty')deny();
  const j=await openVideoJobJournalCandidate(root);
  try{
    if(j.status().state!=='idle')deny();
    // Atomic exclusive create serializes all cooperating intake processes.
    const f=await open(pending,C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o600);
    let digest:string;
    try{
      await syncDir(input);
      // A stale preflight racing an earlier completed intake must not overwrite it.
      const names=await readdir(input);
      if(names.length!==1||names[0]!=='.incoming.mp4'||j.status().state!=='idle')deny();
      const hash=createHash('sha256'),prefix=Buffer.alloc(12);
      let n=0;
      for await(const chunk of r.body){
        await check();
        if(!(chunk instanceof Uint8Array)||chunk.byteLength>e.byteLength-n)deny();
        for(let off=0;off<chunk.byteLength;){
          if(signal?.aborted)deny();
          const b=Buffer.from(chunk.subarray(off,off+64*1024));
          if(n<12)b.copy(prefix,n,0,Math.min(b.length,12-n));
          let pos=0;
          while(pos<b.length){
            if(signal?.aborted)deny();
            const w=await f.write(b,pos,b.length-pos,n+pos);if(w.bytesWritten<=0)deny();pos+=w.bytesWritten;
          }
          hash.update(b);n+=b.length;off+=b.length;
        }
      }
      digest=hash.digest('hex');
      if(n!==e.byteLength||digest!==e.sha256||prefix.toString('ascii',4,8)!=='ftyp'||
        prefix.readUInt32BE(0)<16||prefix.readUInt32BE(0)>n)deny();
      await check();
      await f.chmod(0o444);await f.sync();
      const st=await f.stat({bigint:true}),named=await lstat(pending,{bigint:true});
      if(!st.isFile()||st.nlink!==1n||st.uid!==BigInt(process.getuid!())||
        (st.mode&0o7777n)!==0o444n||st.size!==BigInt(n)||st.ino!==named.ino||st.dev!==named.dev)deny();
      // No-replace hardlink; temporary two-link state is intentionally fail-closed on crash.
      await link(pending,source);
      await unlink(pending);
      await syncDir(input);
      const final=await lstat(source,{bigint:true});
      if(!final.isFile()||final.nlink!==1n||final.ino!==st.ino||final.dev!==st.dev||
         final.size!==st.size||final.mode!==st.mode||final.uid!==st.uid)deny();
    }finally{await f.close();}
    await check();
    const q=j.submit(digest,e.byteLength);
    return Object.freeze({request:q,decoderVerified:false as const,publicationEnabled:false as const});
  }catch{deny();}finally{j.close();}
}
