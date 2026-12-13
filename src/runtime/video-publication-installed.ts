// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Live transport only in explicitly enabled publication mode, with current enrollment.
import { join } from 'node:path';
import { readOwnerEnrollment } from '../providers/linkedin-enrollment-reader.ts';
import { verifyLinkedInMember } from '../providers/linkedin-identity.ts';
import { createVideoIdentityHttpsTransportCandidate,probeUploadedVideoAvailabilityCandidate,createSingleVideoPostTransport } from '../providers/linkedin-video-upload-https.ts';
import { createVideoPostStore } from '../storage/video-post-store.ts';
import { createVideoPublication } from '../service/video-publication.ts';
export function createInstalledVideoPublication(d:Omit<Parameters<typeof createVideoPublication>[0],'store'|'verifyAvailable'|'send'>){
  const home='/home/ubuntu',vault=join(home,'.smm-linkedin-personal');
  // A verified token may not be swapped before send. No credential in grants or receipts.
  let verified:Awaited<ReturnType<typeof readOwnerEnrollment>>|undefined;
  const current=async(i:{accountId:string;owner:string})=>{
    const e=await readOwnerEnrollment(vault);
    if(e.accountId!==i.accountId||'urn:li:person:'+e.subject!==i.owner||e.accountId!==(await d.resolveIdentity()).accountId)throw Error('account changed');
    return e;
  };
  return createVideoPublication({...d,store:createVideoPostStore(join(home,'.smm-linkedin-video-attempts')),
    async verifyAvailable(i,r,s){
      verified=undefined;
      const e=await current(i),m=await verifyLinkedInMember(e.credentials,createVideoIdentityHttpsTransportCandidate(e.credentials,s));
      if(m.subject!==e.subject||m.expiresAt!==e.expiresAt||s.aborted)throw Error('identity changed');
      if(await probeUploadedVideoAvailabilityCandidate(r.owner,r.video,e.credentials.accessToken,s)!=='available')throw Error('video not available');
      verified=e;
    },
    async send(i,r,text,title,s){
      const e=await current(i),v=verified;verified=undefined;
      if(!v||JSON.stringify(e)!==JSON.stringify(v)||s.aborted)throw Error('verified enrollment changed');
      await d.gate();
      if(s.aborted)throw Error('expired');
      return createSingleVideoPostTransport(r.owner,r.video,text,title,e.credentials.accessToken,s)();
    }
  });
}
