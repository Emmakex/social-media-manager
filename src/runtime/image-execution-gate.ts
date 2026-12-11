// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Operator-controlled, short-lived activation epoch. Absent or unsafe gate
// fails closed. This reader cannot create, renew or enable a gate.
import { constants as C } from 'node:fs';
import { lstat,realpath,open } from 'node:fs/promises';
import { isAbsolute,resolve,join } from 'node:path';
export const IMAGE_EXECUTION_GATE='image-execution.json';
export function parseImageExecutionGate(raw:unknown,now=Date.now()){
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.getPrototypeOf(raw)!==Object.prototype)throw Error('invalid execution gate');
  const o=raw as Record<string,unknown>;
  const keys=['mode','enabled','epoch','expiresAt','version'];
  if(Reflect.ownKeys(o).length!==keys.length||keys.some(k=>!Object.hasOwn(o,k)||!('value' in Object.getOwnPropertyDescriptor(o,k)!))||
    o.mode!=='image-execution'||o.enabled!==true||o.version!=='202610'||typeof o.epoch!=='string'||!/^[a-f0-9]{64}$/.test(o.epoch)||
    typeof o.expiresAt!=='number'||!Number.isSafeInteger(o.expiresAt)||!Number.isSafeInteger(now)||now<=0||
    o.expiresAt<=now||o.expiresAt-now>1800000)throw Error('invalid execution gate');
  return Object.freeze({epoch:o.epoch,expiresAt:o.expiresAt});
}
export async function readImageExecutionEpoch(dir:string,now=Date.now):Promise<string|null>{
  try{
    if(!isAbsolute(dir)||resolve(dir)!==dir||await realpath(dir)!==dir)throw Error('unsafe gate root');
    const st=await lstat(dir);
    if(!st.isDirectory()||st.uid!==process.getuid?.()||(st.mode&0o7777)!==0o700)throw Error('unsafe gate root');
    const f=await open(join(dir,IMAGE_EXECUTION_GATE),C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
    try{
      const s=await f.stat();
      if(!s.isFile()||s.uid!==process.getuid?.()||(s.mode&0o7777)!==0o600||s.nlink!==1||s.size<1||s.size>4096)throw Error('unsafe gate file');
      const buf=Buffer.alloc(s.size+1);let n=0;
      while(n<buf.length){const r=await f.read(buf,n,buf.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead;}
      if(n!==s.size)throw Error('gate size changed');
      const raw=new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,n)),v:unknown=JSON.parse(raw);
      if(raw!==JSON.stringify(v)&&raw!==JSON.stringify(v)+'\n')throw Error('noncanonical gate');
      return parseImageExecutionGate(v,now()).epoch;
    }finally{await f.close();}
  }catch{return null;}
}
