// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Module data only: existing MCP, issuer, callback and OAuth credentials.
import { constants as C } from 'node:fs';
import { open,lstat,realpath } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { parseOwnerVerifier } from './owner-session.ts';
import { parseImageDbSecrets } from '../storage/image-unified-mongo.ts';
export function parseIntegratedMediaConfig(raw:unknown){
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('invalid media module configuration');
  const o=raw as Record<string,unknown>,keys=['mode','database','reviewVerifier','executionVerifier'];
  if(Object.keys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k))||o.mode!=='integrated-media')throw Error('invalid module binding');
  const database=parseImageDbSecrets(o.database),reviewVerifier=parseOwnerVerifier(o.reviewVerifier),executionVerifier=parseOwnerVerifier(o.executionVerifier);
  if(reviewVerifier.salt===executionVerifier.salt||reviewVerifier.digest===executionVerifier.digest)throw Error('independent browser verifiers required');
  return Object.freeze({database,reviewVerifier,executionVerifier});
}
export async function readIntegratedMediaConfig(dir:string){
  const st=await lstat(dir);
  if(resolve(dir)!==dir||await realpath(dir)!==dir||!st.isDirectory()||st.uid!==process.getuid?.()||(st.mode&0o7777)!==0o700)throw Error('unsafe module directory');
  const f=await open(join(dir,'multimedia.json'),C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
  try{
    const s=await f.stat();if(!s.isFile()||s.uid!==process.getuid?.()||(s.mode&0o7777)!==0o600||s.nlink!==1||s.size<1||s.size>16384)throw Error('unsafe module config');
    const b=Buffer.alloc(s.size+1);let n=0;
    while(n<b.length){const r=await f.read(b,n,b.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead;}
    if(n!==s.size)throw Error('module config changed');
    const raw=new TextDecoder('utf-8',{fatal:true}).decode(b.subarray(0,n)),v:unknown=JSON.parse(raw);
    if(raw!==JSON.stringify(v)+'\n')throw Error('noncanonical module config');
    return parseIntegratedMediaConfig(v);
  }finally{await f.close();}
}
