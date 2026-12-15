// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Durable local broker candidate. No direct native process creation or public
// tool registration. The executor must be a trusted systemd lifecycle adapter.
import { openVideoJobJournalCandidate } from './video-job-journal.ts';
import { startVideoWorkerSocketCandidate,requestVideoWorkerCandidate } from './video-worker-socket.ts';
import { parseVideoWorkerReceipt,type VideoWorkerRequest } from './video-worker-contract.ts';

type Executor=(request:VideoWorkerRequest,signal:AbortSignal)=>Promise<unknown>;
function denied():never{throw Error('video broker rejected or unavailable');}
export async function openVideoBrokerCandidate(root:string,execute:Executor,now=Date.now){
  const journal=await openVideoJobJournalCandidate(root,now);
  let listener:Awaited<ReturnType<typeof startVideoWorkerSocketCandidate>>;
  try{
    listener=await startVideoWorkerSocketCandidate(root,async(q,signal)=>{
      if(signal.aborted)denied();
      // Exact comparison and acquisition happen in one durable transaction.
      // No claim token crosses the socket.
      const claim=journal.claim(q.jobId,q);
      try{
        if(signal.aborted)denied();
        const raw=await execute(claim.request,signal);
        if(signal.aborted)denied();
        const receipt=parseVideoWorkerReceipt(raw,claim.request,now());
        // Commit before sending the socket reply. A lost reply is not a
        // reason to dispatch again; the journal is the source of truth.
        return journal.complete(q.jobId,claim.claimToken,receipt);
      }catch{
        // Failure/cancellation does not prove the native child has stopped.
        // Leave the durable claim intact for independent recovery.
        denied();
      }
    },now);
  }catch{journal.close();denied();}
  let closed=false;
  return Object.freeze({
    submit(sha256:string,byteLength:number){
      if(closed)denied();return journal.submit(sha256,byteLength);
    },
    dispatch(q:VideoWorkerRequest){
      if(closed)denied();return requestVideoWorkerCandidate(root,q,now);
    },
    status(){
      if(closed)denied();return journal.status();
    },
    async close(){
      if(closed)return;closed=true;
      try{await listener.close();}finally{journal.close();}
    }
  });
}
