// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Operator-only bootstrap of a fresh empty production journal; no job creation.
import { lstat,readdir } from 'node:fs/promises';
import { openVideoJobJournalCandidate } from './video-job-journal.ts';
import { requestInstalledVideoStatusCandidate } from './video-status-transport.ts';
const root='/var/lib/smm-video-broker';
async function run(){
  if(process.argv.length!==3||!process.getuid?.()||process.getuid()===65534)throw Error('wrong invocation');
  if(process.argv[2]==='verify'){
    const r=await requestInstalledVideoStatusCandidate();
    if(r.state!=='idle'||r.ingestionEnabled||r.publicationEnabled)throw Error('unexpected status');
    console.log('VIDEO_STATUS_PERMANENT_IDLE_OK');return;
  }
  if(process.argv[2]!=='init')throw Error('wrong operation');
  const st=await lstat(root);
  if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o7777)!==0o700||
     (await readdir(root)).join(',')!=='input'||(await readdir(root+'/input')).length!==0)throw Error('state not fresh');
  const j=await openVideoJobJournalCandidate(root);
  try{if(j.status().state!=='idle')throw Error('unexpected state');}finally{j.close();}
  console.log('VIDEO_STATUS_EMPTY_JOURNAL_READY');
}
try{await run();}catch{console.error('VIDEO_STATUS_PROVISION_FAILED');process.exitCode=1;}
