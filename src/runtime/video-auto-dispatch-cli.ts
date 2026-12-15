// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Fixed root-installed systemd entrypoint; no arguments or user paths.
import { dispatchInstalledQueuedVideoCandidate } from './video-auto-dispatch.ts';
try{
  if(process.argv.length!==2)throw Error();
  const r=await dispatchInstalledQueuedVideoCandidate();
  // Redacted state only, no identifiers, credentials or paths.
  console.log('VIDEO_AUTO_DISPATCH_STATE='+r.state);
  if(r.state==='recovery-required')process.exitCode=2;
}catch{console.error('VIDEO_AUTO_DISPATCH_STOPPED_CHECK_STATUS');process.exitCode=1;}
