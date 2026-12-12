// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Temporary socket activation smoke client, run as nobody with no sudo.
// Only the operator-generated fixture and temporary lab socket are accepted.
import { createConnection } from 'node:net';
import { lstat } from 'node:fs/promises';
import { createVideoWorkerRequest,encodeVideoWorkerMessage,decodeVideoWorkerMessage,
  parseVideoWorkerReceipt,VIDEO_WORKER_MESSAGE_MAX } from './video-worker-contract.ts';
async function run(){
  const [path,length,sha]=process.argv.slice(2);
  if(process.argv.length!==5||process.getuid?.()!==65534||
     !/^\/run\/smm-vdecoder-lab-[a-zA-Z0-9]{8}\.sock$/.test(path??'')||
     !/^[1-9]\d{0,8}$/.test(length??'')||!/^[a-f0-9]{64}$/.test(sha??''))throw Error('lab only');
  const st=await lstat(path);
  if(!st.isSocket()||st.uid!==65534||(st.mode&0o7777)!==0o600)throw Error('socket permissions');
  const q=createVideoWorkerRequest(sha,Number(length),Date.now());
  const sock=createConnection({path,allowHalfOpen:true});
  try{
    const reply=await new Promise<Buffer>((ok,fail)=>{
      const chunks:Buffer[]=[];let n=0;
      const timer=setTimeout(()=>{sock.destroy();fail(Error('deadline'));},350000);
      sock.on('data',(b:Buffer)=>{
        n+=b.length;if(n>VIDEO_WORKER_MESSAGE_MAX){sock.destroy();fail(Error('oversize'));return;}
        chunks.push(Buffer.from(b));
      });
      sock.once('error',fail);
      sock.once('end',()=>ok(Buffer.concat(chunks,n)));
      sock.once('close',()=>{clearTimeout(timer);fail(Error('closed'));});
      sock.end(encodeVideoWorkerMessage(q));
    });
    const r=parseVideoWorkerReceipt(decodeVideoWorkerMessage(reply),q,Date.now());
    if(r.width!==128||r.height!==192||r.fps!==24||Math.abs(r.duration-2)>0.1)throw Error('fixture profile');
    console.log('VIDEO_SOCKET_ACTIVATION_DECODE_OK');
    console.log('VIDEO_SOCKET_ACTIVATION_DIGEST_OK');
  }finally{sock.destroy();}
}
try{await run();}catch{console.error('VIDEO_SOCKET_ACTIVATION_CLIENT_FAILED');process.exitCode=1;}
