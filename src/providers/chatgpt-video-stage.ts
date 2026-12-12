// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Isolated stream staging candidate; no network, MCP registration or publication.
import { createHash } from 'node:crypto';
import { constants as C } from 'node:fs';
import { lstat,realpath,mkdtemp,open,rm } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { VIDEO_LARGE_OFFLINE_MAX_BYTES } from './linkedin-rest-video-contract.ts';
type Reply=Readonly<{status:number;headers:Record<string,string|string[]|undefined>;body:AsyncIterable<Uint8Array>}>;
export const VIDEO_STAGE_MAX_BYTES=VIDEO_LARGE_OFFLINE_MAX_BYTES;
function denied():never{throw Error('video staging rejected');}
function lengthOf(r:Reply):number{
  const h=r.headers,raw=h['content-length'];
  if(r.status!==200||h['content-type']!=='video/mp4'||h['content-range']!==undefined||
     (h['content-encoding']!==undefined&&h['content-encoding']!=='identity')||
     typeof raw!=='string'||!/^[1-9]\d{0,8}$/.test(raw))denied();
  const n=Number(raw);
  if(!Number.isSafeInteger(n)||n<16||n>VIDEO_STAGE_MAX_BYTES)denied();
  return n;
}
// Root must be operator-created, private and canonical. Caller owns lifecycle of
// successful results. A signature is only a container hint, not decoder validation.
export async function stageVideoReplyCandidate(root:string,r:Reply,signal?:AbortSignal){
  let dir:string|undefined;
  const check=()=>{if(signal?.aborted)denied();};
  try{
    check();const length=lengthOf(r);
    const st=await lstat(root);
    if(resolve(root)!==root||await realpath(root)!==root||!st.isDirectory()||
       st.uid!==process.getuid?.()||(st.mode&0o7777)!==0o700)denied();
    dir=await mkdtemp(join(root,'video-'));
    const path=join(dir,'source.mp4');
    const f=await open(path,C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o600);
    const hash=createHash('sha256'),prefix=Buffer.alloc(12);
    let size=0,prefixBytes=0;
    try{
      for await(const chunk of r.body){
        check();
        if(!(chunk instanceof Uint8Array)||chunk.byteLength>length-size)denied();
        if(!chunk.byteLength)continue;
        // Copy bounded pieces before asynchronous writes; never accumulate a video.
        for(let off=0;off<chunk.byteLength;){
          check();
          const b=Buffer.from(chunk.subarray(off,off+64*1024));
          if(prefixBytes<prefix.length){
            const n=Math.min(b.length,prefix.length-prefixBytes);
            b.copy(prefix,prefixBytes,0,n);prefixBytes+=n;
          }
          let written=0;
          while(written<b.length){
            check();
            const w=await f.write(b,written,b.length-written,size+written);
            if(w.bytesWritten<=0)denied();
            written+=w.bytesWritten;
          }
          hash.update(b);size+=b.length;off+=b.length;
        }
      }
      check();
      if(size!==length||prefixBytes!==12||prefix.toString('ascii',4,8)!=='ftyp'||
        prefix.readUInt32BE(0)<16||prefix.readUInt32BE(0)>size)denied();
      await f.sync();check();
      const final=await f.stat();
      if(!final.isFile()||final.nlink!==1||final.size!==size||(final.mode&0o7777)!==0o600)denied();
    }finally{await f.close();}
    check();
    return Object.freeze({directory:dir,path,byteLength:size,sha256:hash.digest('hex'),
      containerHint:'mp4' as const,decoderVerified:false as const,publicationEnabled:false as const});
  }catch{
    if(dir!==undefined)await rm(dir,{recursive:true,force:true});
    throw Error('video staging rejected or unavailable');
  }
}
