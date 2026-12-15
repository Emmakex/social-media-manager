// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Fixed broker transport; root-owned socket, no request-supplied path.
import { randomBytes } from 'node:crypto';
import { createConnection,type Socket } from 'node:net';
import { lstat,realpath } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { readBoundedPreviewFrame } from './video-preview-transport-candidate.ts';
import { decodeVideoWorkerMessage } from './video-worker-contract.ts';
import { parseCleanupRequest,parseCleanupReply,type CleanupGrant,type CleanupRequest } from './video-cleanup-contract.ts';
import { planValidatedCleanup,applyValidatedCleanup } from './video-cleanup-broker.ts';
const MAX=4096,PATH='/run/smm-video-cleanup.sock';
function deny():never{throw Error('video cleanup transport unavailable');}
export async function serveVideoCleanup(input:Readable,d:Parameters<typeof planValidatedCleanup>[0]){
  const q=parseCleanupRequest(decodeVideoWorkerMessage(await readBoundedPreviewFrame(input,MAX,d.signal)),(d.now??Date.now)());
  const out=q.operation==='plan'?{version:1,nonce:q.nonce,state:'validated',target:await planValidatedCleanup(d),publicationEnabled:false}:
    {version:1,nonce:q.nonce,...await applyValidatedCleanup(d,q.grant)};
  return Buffer.from(JSON.stringify(parseCleanupReply(out,q)));
}
export async function exchangeVideoCleanup(socket:Socket,q:CleanupRequest,outer:AbortSignal){
  socket.on('error',()=>{});
  const signal=AbortSignal.any([outer,AbortSignal.timeout(30000)]);
  try{
    if(signal.aborted)deny();
    const reply=readBoundedPreviewFrame(socket,MAX,signal);socket.end(JSON.stringify(q));
    return parseCleanupReply(decodeVideoWorkerMessage(await reply),q);
  }finally{socket.destroy();}
}
export async function requestInstalledVideoCleanup(grant:CleanupGrant|null,signal:AbortSignal){
  const uid=process.getuid?.();if(!uid||uid===65534||signal.aborted)deny();
  const parent=await lstat('/run'),s=await lstat(PATH);
  if(await realpath('/run')!=='/run'||!parent.isDirectory()||parent.uid!==0||(parent.mode&0o022)!==0||
    !s.isSocket()||s.uid!==uid||(s.mode&0o7777)!==0o600)deny();
  const nonce=randomBytes(32).toString('hex'),q=parseCleanupRequest(grant?{version:1,operation:'discard',nonce,grant}:{version:1,operation:'plan',nonce},Date.now());
  if(signal.aborted)deny();return exchangeVideoCleanup(createConnection({path:PATH,allowHalfOpen:true}),q,signal);
}
