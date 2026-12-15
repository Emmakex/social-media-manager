// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Read-only status over a systemd accepted stream. Filesystem ACL on the
// root-owned socket is the local transport boundary, not OAuth authorization.
import { type Readable } from 'node:stream';
import { createReadStream } from 'node:fs';
import { createConnection,type Socket } from 'node:net';
import { lstat,realpath } from 'node:fs/promises';
import { createVideoStatusRequest,parseVideoStatusRequest,createVideoStatusReply,
  parseVideoStatusReply,decodeVideoStatusFrame,encodeVideoStatusFrame,VIDEO_STATUS_FRAME_MS } from './video-status-contract.ts';
import { VIDEO_WORKER_MESSAGE_MAX } from './video-worker-contract.ts';
function deny():never{throw Error('video status unavailable');}
export function readVideoStatusFrame(input:Readable,ms=VIDEO_STATUS_FRAME_MS){
  return new Promise<unknown>((ok,fail)=>{
    let n=0,done=false;const chunks:Buffer[]=[];
    const timer=setTimeout(()=>finish(false),ms);
    function finish(success:boolean){
      if(done)return;done=true;clearTimeout(timer);
      input.off('data',data);input.off('end',end);input.off('error',error);input.off('close',error);
      if(!success){input.pause();input.destroy();fail(Error('video status unavailable'));return;}
      try{ok(decodeVideoStatusFrame(Buffer.concat(chunks,n)));}catch{fail(Error('video status unavailable'));}
    }
    function data(b:unknown){
      if(!(b instanceof Uint8Array)||b.byteLength>VIDEO_WORKER_MESSAGE_MAX-n){finish(false);return;}
      n+=b.byteLength;chunks.push(Buffer.from(b));
    }
    function end(){finish(true);}
    function error(){finish(false);}
    input.on('data',data);input.once('end',end);input.once('error',error);input.once('close',error);
  });
}
export async function serveVideoStatusCandidate(input:Readable,status:()=>unknown){
  const q=parseVideoStatusRequest(await readVideoStatusFrame(input));
  return encodeVideoStatusFrame(createVideoStatusReply(q,await status()));
}
const PATH='/run/smm-video-status.sock';
export async function requestInstalledVideoStatusCandidate(){
  const uid=process.getuid?.();
  if(!uid||uid===65534)deny();
  const parent=await lstat('/run'),s=await lstat(PATH);
  if(await realpath('/run')!=='/run'||!parent.isDirectory()||parent.uid!==0||(parent.mode&0o022)!==0||
     !s.isSocket()||s.uid!==uid||(s.mode&0o7777)!==0o600)deny();
  const q=createVideoStatusRequest();
  const socket:Socket=createConnection({path:PATH,allowHalfOpen:true});
  socket.on('error',()=>{});
  try{
    const reply=readVideoStatusFrame(socket);
    socket.end(encodeVideoStatusFrame(q));
    return parseVideoStatusReply(await reply,q);
  }finally{socket.destroy();}
}
// Read fd 0 without closing the shared accepted socket write side at EOF.
export async function serveVideoStatusStdioCandidate(status:()=>unknown){
  const reply=await serveVideoStatusCandidate(createReadStream('',{fd:0,autoClose:false}),status);
  await new Promise<void>((ok,fail)=>process.stdout.write(reply,e=>e?fail(e):ok()));
}
