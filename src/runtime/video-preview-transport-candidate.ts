// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Unmounted candidate. Trust boundary is a dedicated systemd socket with
// filesystem ACL, not a nonce or checksum. Never expose the socket to MCP.
// Broker launcher must hold the exclusive broker flock and fixed storage guard.
import { type Readable } from 'node:stream';
import { createConnection,type Socket } from 'node:net';
import { lstat,realpath } from 'node:fs/promises';
import { write } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { createVideoSocketInputCandidate } from './video-socket-input.ts';
import { createVideoPreviewRequest,encodeVideoPreviewRequest,decodeVideoPreviewRequest,encodeVideoPreviewReply,decodeVideoPreviewReply,
  VIDEO_PREVIEW_REQUEST_MAX,VIDEO_PREVIEW_REPLY_PREFIX,VIDEO_PREVIEW_TIMEOUT } from './video-preview-contract.ts';
import { readValidatedVideoPreviewRangeCandidate } from './video-validated-ranges.ts';
type Descriptor=Readonly<{sha256:string;byteLength:number}>;
type Read=(d:Descriptor,first:number,last:number,signal:AbortSignal)=>Promise<Buffer>;
function deny():never{throw Error('video preview transport unavailable');}
export function readBoundedPreviewFrame(input:Readable,max:number,signal:AbortSignal):Promise<Buffer>{
  return new Promise((ok,fail)=>{
    let n=0,done=false;const chunks:Buffer[]=[];
    const finish=(success:boolean)=>{
      if(done)return;done=true;
      input.off('data',data);input.off('end',end);input.off('error',error);input.off('close',error);signal.removeEventListener('abort',error);
      if(!success){input.pause();input.destroy();fail(Error('video preview transport unavailable'));return;}
      ok(Buffer.concat(chunks,n));
    };
    const data=(b:unknown)=>{
      if(!(b instanceof Uint8Array)||b.byteLength>max-n){finish(false);return;}
      n+=b.byteLength;chunks.push(Buffer.from(b));
    };
    const end=()=>finish(true),error=()=>finish(false);
    input.on('data',data);input.once('end',end);input.once('error',error);input.once('close',error);
    signal.addEventListener('abort',error,{once:true});
    if(signal.aborted||input.destroyed)finish(false);
  });
}
export async function serveVideoPreviewCandidate(input:Readable,read:Read,external:AbortSignal){
  const signal=AbortSignal.any([external,AbortSignal.timeout(VIDEO_PREVIEW_TIMEOUT)]);
  const q=decodeVideoPreviewRequest(await readBoundedPreviewFrame(input,VIDEO_PREVIEW_REQUEST_MAX,signal));
  if(signal.aborted)deny();
  const bytes=await read(Object.freeze({sha256:q.sha256,byteLength:q.byteLength}),q.first,q.last,signal);
  if(signal.aborted)deny();
  return encodeVideoPreviewReply(q,bytes);
}
// Trusted caller supplies already-connected local socket. Not a browser path parameter.
export async function exchangeVideoPreviewCandidate(socket:Socket,d:Descriptor,first:number,last:number,external:AbortSignal){
  socket.on('error',()=>{});
  try{
    const q=createVideoPreviewRequest(d,first,last);
    const signal=AbortSignal.any([external,AbortSignal.timeout(VIDEO_PREVIEW_TIMEOUT)]);
    if(signal.aborted)deny();
    const response=readBoundedPreviewFrame(socket,VIDEO_PREVIEW_REPLY_PREFIX+last-first+1,signal);
    socket.end(encodeVideoPreviewRequest(q));
    const result=decodeVideoPreviewReply(q,await response);
    if(signal.aborted)deny();
    return result;
  }finally{socket.destroy();}
}
const PATH='/run/smm-video-preview.sock';
export async function requestInstalledVideoPreviewCandidate(d:Descriptor,first:number,last:number,signal:AbortSignal){
  const uid=process.getuid?.();
  if(!uid||uid===65534||signal.aborted)deny();
  const parent=await lstat('/run'),s=await lstat(PATH);
  if(await realpath('/run')!=='/run'||!parent.isDirectory()||parent.uid!==0||(parent.mode&0o022)!==0||
     !s.isSocket()||s.uid!==uid||(s.mode&0o7777)!==0o600)deny();
  if(signal.aborted)deny();
  return exchangeVideoPreviewCandidate(createConnection({path:PATH,allowHalfOpen:true}),d,first,last,signal);
}
// Intended for accepted systemd stream with fixed broker-owned source.
// No standalone invocation, socket provisioning or live gateway registration.
export async function serveInstalledVideoPreviewStdioCandidate(signal:AbortSignal){
  const uid=process.getuid?.();if(!uid||uid===65534)deny();
  const input=createVideoSocketInputCandidate(signal).input;
  input.on('error',()=>{});
  try{
    const reply=await serveVideoPreviewCandidate(input,
      (d,first,last,s)=>readValidatedVideoPreviewRangeCandidate('/var/lib/smm-video-broker',d,first,last,Date.now,s),signal);
    await writePreviewReplyCandidate(reply,signal);
  }finally{input.destroy();}
}

// Accepted descriptors may be nonblocking. Bounded partial writes; EAGAIN
// continues the same local frame, never a new request. No stdout logging.
type WriteOnce=(b:Buffer,offset:number,length:number)=>Promise<number>;
const writeStdout:WriteOnce=(b,offset,length)=>new Promise((ok,fail)=>write(1,b,offset,length,null,(e,n)=>e?fail(e):ok(n)));
export async function writePreviewReplyCandidate(frame:Buffer,signal:AbortSignal,writeOnce:WriteOnce=writeStdout){
  if(!Buffer.isBuffer(frame)||frame.length<=VIDEO_PREVIEW_REPLY_PREFIX||frame.length>VIDEO_PREVIEW_REPLY_PREFIX+4*1024*1024)deny();
  let offset=0;
  while(offset<frame.length){
    if(signal.aborted)deny();
    const length=Math.min(64*1024,frame.length-offset);
    let n:number;
    try{n=await writeOnce(frame,offset,length);}
    catch(e){
      if(!['EAGAIN','EWOULDBLOCK','EINTR'].includes((e as NodeJS.ErrnoException).code??''))deny();
      await delay(5,undefined,{signal});continue;
    }
    if(!Number.isSafeInteger(n)||n<=0||n>length)deny();
    offset+=n;
  }
  if(signal.aborted)deny();
}
