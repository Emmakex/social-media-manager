// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Operator-only synthetic cross-UID systemd rehearsal. Fixed lab paths only.
import { createReadStream } from 'node:fs';
import { lstat,realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { openVideoIntakeApprovalCandidate } from './video-intake-approval.ts';
import { openVideoIntakeAdmissionsCandidate } from './video-intake-admissions.ts';
import { acceptVideoIntakeCandidate } from './video-intake-handler.ts';
import { inspectVideoIntakeCandidate } from './video-private-intake.ts';
import { spawnSync } from 'node:child_process';
import { VIDEO_BROKER_LOCK } from './video-installed-storage.ts';
function deny():never{throw Error('VIDEO_CROSS_UID_INTAKE_REJECTED');}
async function run(){
  const lab=process.argv[2],uid=process.getuid?.();
  if(process.argv.length!==3||!uid||uid===65534||
     !/^\/var\/tmp\/smm-vintake-lab\.[A-Za-z0-9]{8}$/.test(lab)||await realpath(lab)!==lab)deny();
  const root=join(lab,'state'),authority=join(lab,'authority');
  const st=await lstat(root);
  if(st.uid!==uid||!st.isDirectory()||(st.mode&0o7777)!==0o700||await realpath(root)!==root)deny();
  // This is a diagnostic only; the fixed systemd ExecStart holds the flock.
  if(spawnSync('/usr/bin/flock',['-n','-E','75',VIDEO_BROKER_LOCK,'/usr/bin/true'],{timeout:5000}).status!==75)deny();
  const initial=await lstat(root,{bigint:true});
  const storage=async()=>{
    const s=await lstat(root,{bigint:true});
    if(s.dev!==initial.dev||s.ino!==initial.ino||s.uid!==initial.uid||s.mode!==initial.mode)deny();
  };
  if((await inspectVideoIntakeCandidate(root)).state!=='empty')deny();
  const grant=await openVideoIntakeApprovalCandidate(authority);
  const ledger=await openVideoIntakeAdmissionsCandidate(root);
  const aborter=new AbortController();
  const input=new PassThrough({highWaterMark:64*1024});
  const fd=createReadStream('',{fd:0,autoClose:false,highWaterMark:64*1024});
  input.on('error',()=>{});
  fd.on('error',()=>{aborter.abort();input.destroy();});
  const abort=()=>{aborter.abort();input.destroy();fd.destroy();};
  let idle:ReturnType<typeof setTimeout>|undefined;
  const reset=()=>{if(idle)clearTimeout(idle);idle=setTimeout(abort,10000);};
  const total=setTimeout(abort,Math.max(1,Math.min(120000,grant.expiresAt-Date.now())));
  try{
    // Durable consumption is committed before the input is read.
    const approved=await grant.consume(ledger);
    reset();
    fd.on('data',reset);
    fd.once('end',()=>{if(idle)clearTimeout(idle);});
    fd.pipe(input);
    await acceptVideoIntakeCandidate(root,input,approved,grant.check,storage,aborter.signal);
    if(aborter.signal.aborted)deny();
    await new Promise<void>((ok,fail)=>process.stdout.write(JSON.stringify({
      version:1,state:'queued',decoderVerified:false,publicationEnabled:false
    }),e=>e?fail(e):ok()));
  }finally{clearTimeout(total);if(idle)clearTimeout(idle);fd.unpipe(input);input.destroy();fd.destroy();ledger.close();}
}
try{await run();}catch{console.error('VIDEO_CROSS_UID_INTAKE_REJECTED');process.exitCode=1;}
