// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Local transport candidate. The fixed path and its parent must be protected by the administrator.
import { createConnection } from 'node:net';
import { isAbsolute, normalize } from 'node:path';
const MAX_INPUT=5*1024*1024, MAX_OUTPUT=MAX_INPUT+257;
export function createSocketImageRunner(path:string,deadlineMs=15000){
  if(!isAbsolute(path)||normalize(path)!==path||path.includes('\0')||Buffer.byteLength(path)>107||!Number.isSafeInteger(deadlineMs)||deadlineMs<1||deadlineMs>15000)throw Error('invalid media transport configuration');
  let busy=false;
  return async(input:Buffer):Promise<Buffer>=>{
    if(busy||!Buffer.isBuffer(input)||input.length<1||input.length>MAX_INPUT)throw Error('media transport rejected');
    busy=true;
    try{
      const bytes=Buffer.from(input);
      return await new Promise<Buffer>((resolve,reject)=>{
        const socket=createConnection({path,allowHalfOpen:true});
        let settled=false, sent=false, size=0;
        const chunks:Buffer[]=[];
        const timer=setTimeout(()=>finish(false),deadlineMs);
        function finish(ok:boolean){
          if(settled)return;settled=true;clearTimeout(timer);socket.destroy();
          if(ok)resolve(Buffer.concat(chunks,size));else reject(Error('media transport rejected'));
          chunks.length=0;
        }
        socket.once('connect',()=>socket.end(bytes));
        socket.once('finish',()=>{sent=true;});
        socket.on('data',(chunk:Buffer)=>{
          if(settled)return;
          size+=chunk.length;
          if(size>MAX_OUTPUT){finish(false);return;}
          chunks.push(chunk);
        });
        socket.once('end',()=>finish(sent&&size>0));
        socket.on('error',()=>finish(false));
        socket.once('close',()=>finish(false));
      });
    }finally{busy=false;}
  };
}
