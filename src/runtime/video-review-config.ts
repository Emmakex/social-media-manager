// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Explicit owner video review only. No provider submission authority.
import { constants as C } from 'node:fs';
import { open,lstat,realpath } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { parseVideoDbSecrets } from '../storage/video-unified-mongo.ts';
export function parseVideoReviewConfig(raw:unknown){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('invalid video review configuration');
  const o=raw as Record<string,unknown>,keys=['mode','database','publicationEnabled'];
  if(Object.keys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k))||o.mode!=='video-review'||o.publicationEnabled!==false)throw Error('invalid review binding');
  return Object.freeze({database:parseVideoDbSecrets(o.database)});
}
export async function readVideoReviewConfig(dir:string){
  const st=await lstat(dir);
  if(resolve(dir)!==dir||await realpath(dir)!==dir||!st.isDirectory()||st.uid!==process.getuid?.()||(st.mode&0o7777)!==0o700)throw Error('unsafe module directory');
  const f=await open(join(dir,'video-review.json'),C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
  try{
    const s=await f.stat();if(!s.isFile()||s.uid!==process.getuid?.()||(s.mode&0o7777)!==0o600||s.nlink!==1||s.size<1||s.size>16384)throw Error('unsafe module config');
    const b=Buffer.alloc(s.size+1);let n=0;
    while(n<b.length){const r=await f.read(b,n,b.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead;}
    if(n!==s.size)throw Error('module config changed');
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(b.subarray(0,n)),v:unknown=JSON.parse(raw);
    if(raw!==JSON.stringify(v)+'\n')throw Error('noncanonical module config');
    return parseVideoReviewConfig(v);
  }finally{await f.close();}
}
