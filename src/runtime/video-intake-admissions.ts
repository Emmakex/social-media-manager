// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Durable receive-only admission ledger candidate; no automatic deletion.
// Trusted dedicated broker UID and external flock required for installation.
import { DatabaseSync } from 'node:sqlite';
import { constants as C } from 'node:fs';
import { lstat,realpath,open } from 'node:fs/promises';
import { resolve,join } from 'node:path';
import { parseVideoIntakeApprovalCandidate } from './video-intake-approval.ts';
const NAME='video-intake-admissions.sqlite',MAX_ROWS=4096;
function deny():never{throw Error('video intake admission unavailable or already consumed');}
export async function openVideoIntakeAdmissionsCandidate(root:string,now=Date.now){
  const dir=await lstat(root);
  if(resolve(root)!==root||await realpath(root)!==root||!dir.isDirectory()||dir.uid!==process.getuid?.()||(dir.mode&0o7777)!==0o700)deny();
  const path=join(root,NAME);
  const f=await open(path,C.O_RDWR|C.O_CREAT|C.O_NOFOLLOW|C.O_NONBLOCK,0o600);
  try{
    const s=await f.stat();
    if(!s.isFile()||s.nlink!==1||s.uid!==process.getuid?.()||(s.mode&0o7777)!==0o600)deny();
  }finally{await f.close();}
  const db=new DatabaseSync(path);
  try{
    db.exec("PRAGMA busy_timeout=2000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF;");
    db.exec("CREATE TABLE IF NOT EXISTS intake_admission (approval_id TEXT PRIMARY KEY, sha256 TEXT NOT NULL, byte_length INTEGER NOT NULL, issued_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, consumed_at INTEGER NOT NULL) STRICT;");
  }catch{db.close();deny();}
  let closed=false;
  return Object.freeze({
    // Consume before receiving any bytes, even if subsequent transfer fails.
    // No release or retry method. Clock expiry never erases replay evidence.
    consume(raw:unknown){
      if(closed)deny();
      db.exec('BEGIN IMMEDIATE');
      try{
        const t=now(),a=parseVideoIntakeApprovalCandidate(raw,t);
        const row=db.prepare('SELECT count(*) AS n FROM intake_admission').get();
        if(!row||typeof row.n!=='number'||row.n>=MAX_ROWS)deny();
        db.prepare('INSERT INTO intake_admission(approval_id,sha256,byte_length,issued_at,expires_at,consumed_at) VALUES(?,?,?,?,?,?)')
          .run(a.approvalId,a.sha256,a.byteLength,a.issuedAt,a.expiresAt,t);
        db.exec('COMMIT');
        return Object.freeze({consumed:true as const,publicationEnabled:false as const});
      }catch{try{db.exec('ROLLBACK');}catch{}deny();}
    },
    close(){if(!closed){db.close();closed=true;}}
  });
}
