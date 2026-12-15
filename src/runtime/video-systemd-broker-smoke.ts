// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Operator-only synthetic rehearsal. Never expose this command adapter to MCP.
// The trusted shell supplies the fixed systemd-run prefix; only a validated
// canonical job message is appended. No shell evaluation of job data.
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { openVideoBrokerCandidate } from './video-broker-candidate.ts';
import { encodeVideoWorkerMessage,decodeVideoWorkerMessage,VIDEO_WORKER_MESSAGE_MAX,type VideoWorkerRequest } from './video-worker-contract.ts';
async function run(){
  const [scratch,bytes,sha,exe,...args]=process.argv.slice(2);
  if(!scratch||!/^[1-9]\d{0,8}$/.test(bytes??'')||!/^[a-f0-9]{64}$/.test(sha??'')||
    exe!=='/usr/bin/sudo'||args[0]!=='-n'||args[1]!=='/usr/bin/systemd-run'||
    args.at(-1)!=='/app/src/runtime/video-systemd-worker-smoke.ts'||process.getuid?.()===0)throw Error('operator rehearsal required');
  const root=join(scratch,'broker');
  await mkdir(root,{mode:0o700});
  let calls=0;
  async function execute(q:VideoWorkerRequest,signal:AbortSignal){
    calls++;
    return await new Promise<unknown>((ok,fail)=>{
      execFile(exe,[...args,encodeVideoWorkerMessage(q).toString('utf8')],{
        shell:false,encoding:'buffer',maxBuffer:VIDEO_WORKER_MESSAGE_MAX,
        timeout:350000,killSignal:'SIGKILL',signal
      },(error,stdout)=>{
        if(error){fail(Error('systemd worker execution failed'));return;}
        try{ok(decodeVideoWorkerMessage(stdout));}catch{fail(Error('invalid systemd worker receipt'));}
      });
    });
  }
  const b=await openVideoBrokerCandidate(root,execute);
  try{
    const q=b.submit(sha,Number(bytes));
    const r=await b.dispatch(q);
    if(!r.decoderVerified||r.publicationEnabled||r.sha256!==sha||b.status().state!=='validated'||calls!==1)throw Error('broker receipt failed');
    let rejected=false;try{await b.dispatch(q);}catch{rejected=true;}
    if(!rejected||calls!==1)throw Error('duplicate dispatch not rejected');
    console.log('VIDEO_SYSTEMD_BROKER_VALIDATED');
    console.log('VIDEO_SYSTEMD_WORKER_NETWORK_DENIED');
    console.log('VIDEO_SYSTEMD_DUPLICATE_REJECTED');
  }finally{await b.close();}
  const reopened=await openVideoBrokerCandidate(root,execute);
  try{
    const s=reopened.status();
    if(s.state!=='validated'||s.receipt?.sha256!==sha||s.publicationEnabled||calls!==1)throw Error('durable receipt lost');
    console.log('VIDEO_SYSTEMD_DURABLE_RECEIPT_OK');
  }finally{await reopened.close();}
}
try{await run();}catch{console.error('VIDEO_SYSTEMD_BROKER_SMOKE_FAILED');process.exitCode=1;}
