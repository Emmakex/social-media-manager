// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Operator-only synthetic rehearsal against the installed decoder.
import { openVideoFixedInputControllerCandidate } from './video-fixed-input-controller.ts';
import { requestSystemdVideoDecoderCandidate } from './video-worker-socket.ts';
import { lstat } from 'node:fs/promises';
const root='/var/lib/smm-video-broker';
async function run(){
  const [journalRoot,sha,length]=process.argv.slice(2);
  if(process.argv.length!==5||!process.getuid?.()||process.getuid()===65534||
     !/^\/var\/tmp\/smm-vcontroller-lab\.[A-Za-z0-9]{8}\/journal$/.test(journalRoot??'')||
     !/^[a-f0-9]{64}$/.test(sha??'')||!/^[1-9]\d{0,8}$/.test(length??''))throw Error('invalid rehearsal');
  const st=await lstat(root);
  if(st.uid!==process.getuid()||(st.mode&0o7777)!==0o700)throw Error('not broker owner');
  let calls=0;
  const executor:Parameters<typeof openVideoFixedInputControllerCandidate>[1]=async q=>{
    calls++;return requestSystemdVideoDecoderCandidate(q);
  };
  const b=await openVideoFixedInputControllerCandidate(root,executor,Date.now,journalRoot);
  let jobId:string;
  try{
    if(b.status().state!=='idle')throw Error('journal not fresh');
    const q=await b.submit();jobId=q.jobId;
    if(q.sha256!==sha||q.byteLength!==Number(length))throw Error('wrong fixture');
    const r=await b.dispatch(q);
    if(r.width!==128||r.height!==192||r.fps!==24||Math.abs(r.duration-2)>0.1||
       r.sha256!==sha||r.publicationEnabled||b.status().state!=='validated')throw Error('wrong receipt');
    let rejected=false;try{await b.dispatch(q);}catch{rejected=true;}
    if(!rejected||calls!==1)throw Error('replay');
    console.log('VIDEO_INSTALLED_CONTROLLER_DECODE_OK');
    console.log('VIDEO_INSTALLED_CONTROLLER_DUPLICATE_DENIED');
  }finally{b.close();}
  const reopened=await openVideoFixedInputControllerCandidate(root,executor,Date.now,journalRoot);
  try{
    const status=reopened.status();
    if(status.state!=='validated'||status.jobId!==jobId||status.receipt?.sha256!==sha||calls!==1)throw Error('not durable');
    console.log('VIDEO_INSTALLED_CONTROLLER_DURABLE_RECEIPT_OK');
  }finally{reopened.close();}
}
try{await run();}catch{console.error('VIDEO_INSTALLED_CONTROLLER_SMOKE_FAILED');process.exitCode=1;}
