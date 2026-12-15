// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Read-only facade for a systemd accepted descriptor. Never close or shut down
// the shared socket; stdout owns the independent response side.
import { read } from 'node:fs';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
type ReadOnce=(buffer:Buffer)=>Promise<number>;
const readStdin:ReadOnce=buffer=>new Promise((resolve,reject)=>{
  read(0,buffer,0,buffer.length,null,(error,n)=>error?reject(error):resolve(n));
});
export function createVideoSocketInputCandidate(signal:AbortSignal,readOnce:ReadOnce=readStdin){
  let transientReads=0;
  let failureCode='none';
  async function* chunks(){
    while(!signal.aborted){
      const b=Buffer.allocUnsafe(64*1024);
      let n:number;
      try{n=await readOnce(b);}
      catch(e){
        const code=(e as NodeJS.ErrnoException)?.code;
        // A nonblocking accepted socket may temporarily have no bytes. This
        // is not EOF or a new transfer. The caller retains its idle/total
        // deadlines and all per-chunk authorization and storage checks.
        if(code==='EAGAIN'||code==='EWOULDBLOCK'||code==='EINTR'){
          transientReads++;
          await delay(5,undefined,{signal});
          continue;
        }
        failureCode=code&&['ECONNRESET','EIO','EBADF','EACCES','EINVAL','EPERM','ENOTCONN'].includes(code)?code:'other';
        throw Error('video socket read failed');
      }
      if(signal.aborted)throw Error('video socket read cancelled');
      if(!Number.isInteger(n)||n<0||n>b.length){failureCode='invalid-read';throw Error('video socket read failed');}
      if(n===0)return;
      yield b.subarray(0,n);
    }
    throw Error('video socket read cancelled');
  }
  const input=Readable.from(chunks(),{objectMode:false,highWaterMark:64*1024});
  return Object.freeze({input,diagnostics:()=>Object.freeze({transientReads,failureCode})});
}
