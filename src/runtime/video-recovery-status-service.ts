// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Read-only recovery-aware status. Does not open, list or stat input media.
import { openVideoJobJournalCandidate } from './video-job-journal.ts';
import { serveVideoStatusStdioCandidate } from './video-status-transport.ts';
import { videoIntakeRecoveryPendingCandidate } from './video-intake-recovery-marker.ts';
import { pathToFileURL } from 'node:url';
const recovery=Object.freeze({state:'recovery-required' as const,publicationEnabled:false as const});
export async function readVideoRecoveryAwareStatusCandidate(root:string){
  if(await videoIntakeRecoveryPendingCandidate(root))return recovery;
  const j=await openVideoJobJournalCandidate(root,Date.now,true);
  try{
    const s=j.status();
    // Conservative if a transfer began while sampling the journal.
    if(await videoIntakeRecoveryPendingCandidate(root))return recovery;
    return s;
  }finally{j.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const uid=process.getuid?.();
    if(!uid||uid===65534||process.argv.length!==2)throw Error('invalid identity');
    await serveVideoStatusStdioCandidate(()=>readVideoRecoveryAwareStatusCandidate('/var/lib/smm-video-broker'));
  }catch{console.error('VIDEO_RECOVERY_STATUS_UNAVAILABLE');process.exitCode=1;}
}
