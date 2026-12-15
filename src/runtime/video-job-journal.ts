// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Local durable single-slot journal candidate. No IPC, decoder, asset deletion,
// OAuth or publication. Trusted controller only; never expose claim tokens.
import { DatabaseSync } from 'node:sqlite';
import { constants as C } from 'node:fs';
import { lstat,realpath,open } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createVideoWorkerRequest,parseVideoWorkerRequest,parseVideoWorkerReceipt,
  VIDEO_WORKER_JOB_MS,type VideoWorkerRequest } from './video-worker-contract.ts';

const NAME='video-jobs.sqlite';
function deny():never{throw Error('video journal rejected or unavailable');}
function hex(v:string){if(typeof v!=='string'||!/^[a-f0-9]{64}$/.test(v))deny();return v;}
type State='queued'|'claimed'|'validated'|'failed';
type Row={job_id:string;request_json:string;created_at:number;state:State;claim_token:string|null;receipt_json:string|null;finished_at:number|null};
async function privateDatabase(root:string,readOnly:boolean){
  const d=await lstat(root);
  if(resolve(root)!==root||await realpath(root)!==root||!d.isDirectory()||d.uid!==process.getuid?.()||(d.mode&0o7777)!==0o700)deny();
  const path=join(root,NAME);
  const f=await open(path,(readOnly?C.O_RDONLY:C.O_RDWR|C.O_CREAT)|C.O_NOFOLLOW|C.O_NONBLOCK,0o600);
  try{
    const s=await f.stat();
    if(!s.isFile()||s.nlink!==1||s.uid!==process.getuid?.()||(s.mode&0o7777)!==0o600)deny();
  }finally{await f.close();}
  // Parent must be exclusively controlled by the trusted local controller UID.
  // This is not a defense against a malicious process running as the same UID.
  return path;
}
export async function openVideoJobJournalCandidate(root:string,now=Date.now,readOnly=false){
  const db=new DatabaseSync(await privateDatabase(root,readOnly),{readOnly});
  try{
    if(readOnly){db.exec("PRAGMA busy_timeout=1000; PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;");}
    else{
    db.exec("PRAGMA busy_timeout=2000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF;");
    db.exec("CREATE TABLE IF NOT EXISTS video_job (slot INTEGER PRIMARY KEY CHECK(slot=1),job_id TEXT NOT NULL,request_json TEXT NOT NULL,created_at INTEGER NOT NULL,state TEXT NOT NULL CHECK(state IN ('queued','claimed','validated','failed')),claim_token TEXT,receipt_json TEXT,finished_at INTEGER) STRICT;");
    }
  }catch{db.close();deny();}
  let closed=false;
  function clock(){
    if(closed)deny();
    const t=now();if(!Number.isSafeInteger(t)||t<1||t>Number.MAX_SAFE_INTEGER-VIDEO_WORKER_JOB_MS)deny();return t;
  }
  function tx<T>(fn:()=>T,query=false):T{
    if(closed||(readOnly&&!query))deny();
    db.exec(query?'BEGIN':'BEGIN IMMEDIATE');
    try{const out=fn();db.exec('COMMIT');return out;}
    catch{try{db.exec('ROLLBACK');}catch{}deny();}
  }
  function row():Row|undefined{
    return db.prepare('SELECT job_id,request_json,created_at,state,claim_token,receipt_json,finished_at FROM video_job WHERE slot=1').get() as Row|undefined;
  }
  function request(r:Row):VideoWorkerRequest{
    const q=parseVideoWorkerRequest(JSON.parse(r.request_json),r.created_at);
    if(q.jobId!==r.job_id||q.expiresAt!==r.created_at+VIDEO_WORKER_JOB_MS)deny();return q;
  }
  function exact(jobId:string){
    const r=row();if(!r||r.job_id!==hex(jobId))deny();return r;
  }
  function live(r:Row,t:number){
    const q=request(r);
    if(t<r.created_at||t>=q.expiresAt)deny();return q;
  }
  function claimed(r:Row,token:string){
    if(r.state!=='claimed'||r.claim_token!==hex(token))deny();
  }
  return Object.freeze({
    submit(sha256:string,byteLength:number){
      return tx(()=>{
        if(row())deny();
        const t=clock(),q=createVideoWorkerRequest(sha256,byteLength,t);
        db.prepare("INSERT INTO video_job(slot,job_id,request_json,created_at,state) VALUES(1,?,?,?,'queued')")
          .run(q.jobId,JSON.stringify(q),t);
        return q;
      });
    },
    claim(jobId:string,expected?:VideoWorkerRequest){
      return tx(()=>{
        const r=exact(jobId),q=live(r,clock());
        if(r.state!=='queued')deny();
        if(expected!==undefined){
          const supplied=parseVideoWorkerRequest(expected,clock());
          if(JSON.stringify(supplied)!==JSON.stringify(q))deny();
        }
        const token=randomBytes(32).toString('hex');
        db.prepare("UPDATE video_job SET state='claimed',claim_token=? WHERE slot=1").run(token);
        return Object.freeze({request:q,claimToken:token});
      });
    },
    complete(jobId:string,token:string,raw:unknown){
      return tx(()=>{
        const r=exact(jobId);claimed(r,token);
        const t=clock(),q=live(r,t),receipt=parseVideoWorkerReceipt(raw,q,t);
        db.prepare("UPDATE video_job SET state='validated',claim_token=NULL,receipt_json=?,finished_at=? WHERE slot=1")
          .run(JSON.stringify(receipt),t);
        return receipt;
      });
    },
    // Trusted caller must have stopped/reaped the worker. A lost claim is not
    // reissued automatically. No provider or media operation is attempted here.
    failAfterWorkerStopped(jobId:string,token:string){
      return tx(()=>{
        const r=exact(jobId);claimed(r,token);
        const t=clock();if(t<r.created_at)deny();
        db.prepare("UPDATE video_job SET state='failed',claim_token=NULL,finished_at=? WHERE slot=1").run(t);
      });
    },
    // Explicit recovery for a lost process-local token; only after independently
    // verifying worker termination. Never automatically recover on deadline.
    recoverAfterWorkerStopped(jobId:string){
      return tx(()=>{
        const r=exact(jobId),t=clock(),q=request(r);
        if((r.state!=='claimed'&&r.state!=='queued')||t<q.expiresAt)deny();
        db.prepare("UPDATE video_job SET state='failed',claim_token=NULL,finished_at=? WHERE slot=1").run(t);
      });
    },
    status(){
      return tx(()=>{
        const t=clock(),r=row();
        if(!r)return Object.freeze({state:'idle' as const,publicationEnabled:false as const});
        const q=request(r);if(t<r.created_at)deny();
        const receipt=r.state==='validated'&&r.receipt_json!==null&&r.finished_at!==null
          ?parseVideoWorkerReceipt(JSON.parse(r.receipt_json),q,r.finished_at):null;
        if(r.state==='validated'&&!receipt)deny();
        return Object.freeze({state:r.state,jobId:q.jobId,sha256:q.sha256,byteLength:q.byteLength,
          expiresAt:q.expiresAt,expired:t>=q.expiresAt,receipt,publicationEnabled:false as const});
      },true);
    },
    // Explicit trusted cleanup acknowledgement, not physical deletion evidence.
    // Keep the reservation until the controller verifies the asset is removed.
    releaseAfterDeletion(jobId:string){
      return tx(()=>{
        const r=exact(jobId);
        if(r.state!=='validated'&&r.state!=='failed')deny();
        db.prepare('DELETE FROM video_job WHERE slot=1').run();
      });
    },
    close(){if(!closed){db.close();closed=true;}}
  });
}
